/**
 * 作業種別と契約外の工数（SPEC §30）
 *
 * - 分類表（task-types.csv）で作業種別を契約内／契約外に分ける（createTaskClassifier）
 * - 契約外の作業時間は契約の実績に入れず、時間だけを工数の明細（WorkRow）に残す
 * - 契約内の実績額は、契約・月・メンバーの実績行を作業種別の時間で最大剰余法により按分する（合計が実績と一致）
 * - 画面は workRows（data/work-hours.json）を期間・軸で合算する（aggregateWork / workByTask / workMonthlySeries）
 */
import { isValidISODate, monthOfDate, monthRange } from "./calendar.js";
import { NONE_CUSTOMER_KEY, NONE_CUSTOMER_LABEL, customerKey } from "./customers.js";
import { createEffectiveIndex, effectiveDateOf, isLeftRecord, leaveKindOf, leftMonthOf, memberAt, type EffectiveIndex, type MasterIndex } from "./masters.js";
import { PLAN_GAP_MIN_HOURS, PLAN_GAP_RATIO, planGapKindOf, type PlanGapKind, type PlanGapThresholds } from "./planGaps.js";
import { createKeywordRouter } from "./mapping.js";
import { normalizeCode, normalizeKeyword, normalizeName } from "./normalize.js";
import type { ProjectMatcher } from "./projectFromTask.js";
import type { TaskNameExtractor } from "./taskFromName.js";
import { monthStatusFromMeta } from "./status.js";
import type { ContractResult, KeywordUnmatchedGroup, LeaveKind, MappingRule, MemberMonth, MemberRecord, Model, MonthStatus, Period, TaskCategory, TaskTypeRule, TeamNode, Warning, Worklog, WorkRow, YearMonth } from "./types.js";
import { T, fmt } from "../i18n/index.js";
import { addMemberHours, memberHoursList, type MemberHoursAcc } from "./worklogMembers.js";

// ---------------------------------------------------------------------------
// 分類（§30.1）
// ---------------------------------------------------------------------------

/** category 列の値 → 区分。不正なら null（契約内／契約外、contract／outside。前後空白・大文字小文字は問わない） */
export function parseTaskCategory(value: string | null | undefined): TaskCategory | null {
  const v = (value ?? "").normalize("NFKC").trim().toLowerCase();
  // 画面の呼び名は「運用保守」「運用保守以外」（§50）。旧表記の 契約内・契約外 も受け付ける
  if (v === "運用保守" || v === "契約内" || v === "contract") return "contract";
  if (v === "運用保守以外" || v === "契約外" || v === "outside") return "outside";
  return null;
}

export interface TaskClassification {
  category: TaskCategory;
  /** 契約外の種別（§50.1。group、無ければ分類表の task の表記）。契約内は "" */
  group: string;
  /** 内訳に出す作業種別の表記（完全一致・分類表に無い = 作業名そのまま、含む（§62.2）= 当たった行の task） */
  label: string;
  /** 分類表に無い（契約内として数える）。分類表が空のときは常に false */
  unclassified: boolean;
  /** 作業名のキーワードに合致せず運用保守以外にした（§62.1） */
  keywordMiss?: boolean;
  /** 作業名の目印の後ろに括弧が無い・期間の表記だけ（§101。タスク分類なし。未分類ではない） */
  noTask?: boolean;
}

export interface TaskClassifier {
  /** 分類表に 1 行以上ある、または紐付けルールに作業名のキーワードがある */
  readonly enabled: boolean;
  /** 作業種別（作業名）だけで分類する（分類表のみ） */
  classify(task: string): TaskClassification;
  /** 作業時間を分類する。紐付けルールのキーワード（§62.1）があればそれを優先する */
  classifyWorklog(w: Pick<Worklog, "customerName" | "projectName" | "task" | "taskCode"> & { date?: string }): TaskClassification;
}

/**
 * 分類表（と紐付けルールの作業名キーワード）から分類器を作る。
 * 照合は 完全一致（正規化後）→ 含む（§62.2。ファイルの順で最初の行）。正規化後に同じ作業種別が複数あれば先の行を使う
 */
export function createTaskClassifier(rules: readonly TaskTypeRule[] | undefined, mappings: readonly MappingRule[] = [], projects?: ProjectMatcher, taskNames?: TaskNameExtractor): TaskClassifier {
  const index = new Map<string, { category: TaskCategory; group: string }>();
  const contains: Array<{ key: string; task: string; category: TaskCategory; group: string }> = [];
  for (const r of rules ?? []) {
    const key = normalizeName(r.task);
    if (key === "" || index.has(key)) continue;
    const entry = { category: r.category, group: r.category === "outside" ? outsideTypeOf(r) : "" };
    index.set(key, entry);
    if (r.match === "contains") contains.push({ key: normalizeKeyword(r.task), task: r.task.trim(), ...entry });
  }
  const hasTypes = index.size > 0;
  const router = createKeywordRouter(mappings, projects);
  const cache = new Map<string, TaskClassification>();
  const classify = (task: string): TaskClassification => {
    let c = cache.get(task);
    if (c) return c;
    // 作業名の目印の後ろの括弧内（§101）。目印のある作業名は括弧内で分類し、分類表に無くても未分類にしない
    const fromName = taskNames?.enabled ? taskNames.extract(task) : undefined;
    if (fromName && fromName.task === null) c = { category: "contract", group: "", label: T.work.noTask, unclassified: false, noTask: true };
    else {
      const name = fromName ? (fromName.task as string) : task;
      const hit = index.get(normalizeName(name));
      if (hit) c = { category: hit.category, group: hit.group, label: name, unclassified: false };
      else {
        const t = normalizeKeyword(name);
        const part = t === "" ? undefined : contains.find((r) => t.includes(r.key));
        c = part ? { category: part.category, group: part.group, label: part.task, unclassified: false } : { category: "contract", group: "", label: name, unclassified: hasTypes && !fromName };
      }
    }
    cache.set(task, c);
    return c;
  };
  const byWorklog = new Map<string, TaskClassification>();
  return {
    enabled: hasTypes || router.enabled || taskNames?.enabled === true,
    classify,
    classifyWorklog(w) {
      if (!router.enabled) return classify(w.task);
      // 作業コードの行・行の期間（§92）があれば、結果がコード・月で変わるのでキーに含める
      let key = `${w.customerName}${SEP}${w.projectName}${SEP}${w.task}`;
      if (router.dependsOnCode) key += `${SEP}${normalizeCode(w.taskCode)}`;
      if (router.dependsOnMonth) key += `${SEP}${(w.date ?? "").slice(0, 7)}`;
      let c = byWorklog.get(key);
      if (c) return c;
      const base = classify(w.task);
      const m = router.match(w);
      if (m === "hit") c = { category: "contract", group: "", label: base.label, unclassified: false };
      else if (m === "miss") c = { category: "outside", group: base.category === "outside" ? base.group : OTHER_OUTSIDE_TYPE, label: base.label, unclassified: false, keywordMiss: true };
      // 作業名に運用保守の目印が無く、紐付けの行も無い（§97）
      else if (m === "unmarked") c = { category: "outside", group: base.category === "outside" ? base.group : OTHER_OUTSIDE_TYPE, label: base.label, unclassified: false };
      else c = base;
      byWorklog.set(key, c);
      return c;
    },
  };
}

/**
 * 契約外として契約の紐付けから外す作業時間か（hours・日付が正しく、分類が契約外）。
 * 顧客名の無い作業（会社業務など）も契約外なら残す（§50.2。契約内の顧客名なしは従来どおり除外）
 */
export function isOutsideWorklog(w: Worklog, classifier: TaskClassifier): boolean {
  if (!classifier.enabled) return false;
  if (typeof w.hours !== "number" || !Number.isFinite(w.hours) || w.hours <= 0) return false;
  if (!isValidISODate(w.date)) return false;
  return classifier.classifyWorklog(w).category === "outside";
}

/** キーワードに合致せず運用保守以外にした作業を (顧客名, 案件名, 作業名)（正規化後）でまとめる（§62.3。時間の多い順） */
export function keywordUnmatchedGroups(worklogs: readonly Worklog[], classifier: TaskClassifier): KeywordUnmatchedGroup[] {
  const acc = new Map<string, KeywordUnmatchedGroup>();
  const people = new Map<KeywordUnmatchedGroup, MemberHoursAcc>();
  for (const w of worklogs) {
    if (!isOutsideWorklog(w, classifier)) continue;
    const c = classifier.classifyWorklog(w);
    if (!c.keywordMiss) continue;
    // 表記ゆれ（法人格・全角半角）は 1 行にまとめ、表記は最初の行のもの
    const key = [normalizeName(w.customerName), normalizeName(w.projectName), normalizeKeyword(w.task)].join(SEP);
    let g = acc.get(key);
    if (g) {
      g.hours += w.hours;
      g.count += 1;
      if (w.date < g.firstDate) g.firstDate = w.date;
      if (w.date > g.lastDate) g.lastDate = w.date;
    } else {
      g = { customerName: w.customerName, projectName: w.projectName, task: w.task, type: c.group, hours: w.hours, count: 1, firstDate: w.date, lastDate: w.date, members: [] };
      acc.set(key, g);
      people.set(g, new Map());
    }
    addMemberHours(people.get(g) as MemberHoursAcc, w);
  }
  for (const g of acc.values()) g.members = memberHoursList(people.get(g) as MemberHoursAcc);
  return [...acc.values()].sort((a, b) => b.hours - a.hours || cmp(a.customerName, b.customerName) || cmp(a.projectName, b.projectName) || cmp(a.task, b.task));
}

// ---------------------------------------------------------------------------
// 契約外の種別（§50.1）
// ---------------------------------------------------------------------------

/** 分類表の行の契約外の種別（group、空なら task の表記） */
export function outsideTypeOf(rule: Pick<TaskTypeRule, "task" | "group">): string {
  const g = (rule.group ?? "").trim();
  return g !== "" ? g : rule.task.trim();
}

/**
 * 運用保守以外の受け皿の種別「その他」（§50.6）。分類表で種別の決まらない運用保守以外の作業（目印・キーワードに合わない作業）はこの種別に入る。
 * 分類（提案・設計など）を増やすときは task-types.csv に運用保守以外の行（group）を足すだけでよく、この受け皿は残る
 */
export const OTHER_OUTSIDE_TYPE: string = T.work.otherType;

/**
 * 計画に使える運用保守以外の種別（§50.6）= 分類表の種別（outsideTypes）＋ 受け皿の「その他」（末尾。分類表に同じ種別があればその位置のまま）。
 * 受け皿を足すのは、作業を運用保守以外に分ける仕組みがある（catchAll）か、分類表に運用保守以外の種別があるとき。
 * どちらも無ければ空（種別なしの 1 欄。§50.3）。リソース計画の候補・検証・model.outsideTypes はすべてこの一覧を使う
 */
export function planOutsideTypes(rules: readonly TaskTypeRule[] | undefined, catchAll = false): string[] {
  const list = outsideTypes(rules);
  if (!catchAll && list.length === 0) return list;
  const other = normalizeName(OTHER_OUTSIDE_TYPE);
  if (!list.some((t) => normalizeName(t) === other)) list.push(OTHER_OUTSIDE_TYPE);
  return list;
}

/** 契約外の種別の一覧（契約外の行の種別。正規化して重複を除き、ファイルの順） */
export function outsideTypes(rules: readonly TaskTypeRule[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rules ?? []) {
    if (r.category !== "outside") continue;
    const t = outsideTypeOf(r);
    const key = normalizeName(t);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** メンバー別の契約外の行の ID（§50.3。契約ID と重ならない接頭辞） */
export const OUTSIDE_ROW_PREFIX = "~outside:";
export function outsideRowId(type: string): string {
  return `${OUTSIDE_ROW_PREFIX}${type}`;
}
/** メンバー別の行が契約外か */
export function isOutsideRow(row: { outsideType?: string | undefined }): boolean {
  return typeof row.outsideType === "string";
}

/** 未分類の作業種別の警告（作業種別ごとに 1 件。時間の多い順） */
export function unclassifiedTaskWarnings(worklogs: readonly Worklog[], classifier: TaskClassifier): Warning[] {
  if (!classifier.enabled) return [];
  const acc = new Map<string, { task: string; hours: number; count: number }>();
  for (const w of worklogs) {
    if (!classifier.classifyWorklog(w).unclassified) continue;
    const key = normalizeName(w.task);
    const a = acc.get(key);
    if (a) {
      a.hours += w.hours;
      a.count += 1;
    } else acc.set(key, { task: w.task, hours: w.hours, count: 1 });
  }
  return [...acc.values()]
    .sort((a, b) => b.hours - a.hours || (a.task < b.task ? -1 : a.task > b.task ? 1 : 0))
    .map((a) => ({
      code: "TASK_UNCLASSIFIED" as const,
      message: fmt(T.calcWarnings.taskUnclassified, { task: a.task === "" ? T.work.emptyTask : a.task, count: a.count, hours: Math.round(a.hours * 100) / 100 }),
      ref: { task: a.task },
      hours: a.hours,
      count: a.count,
    }));
}

// ---------------------------------------------------------------------------
// 工数の明細（§30.2）
// ---------------------------------------------------------------------------

/**
 * 整数 total を weights の比で按分する（最大剰余法）。合計は必ず total。
 * 同じ剰余は添字の小さい方を優先（決定的）。weights の合計が 0 以下なら先頭に全額。
 */
export function apportion(total: number, weights: readonly number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const sum = weights.reduce((s, w) => s + (w > 0 ? w : 0), 0);
  if (!(sum > 0)) return weights.map((_, i) => (i === 0 ? total : 0));
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = weights.map((w) => (abs * (w > 0 ? w : 0)) / sum);
  const out = raw.map((r) => Math.floor(r));
  let rest = abs - out.reduce((s, v) => s + v, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; rest > 0 && k < order.length; k++, rest--) out[(order[k] as { i: number }).i]! += 1;
  return out.map((v) => v * sign);
}

const SEP = "\u0000";

interface OutsideInput {
  worklog: Worklog;
  month: YearMonth;
  /** 紐付けルールに当たった関連契約（無ければ null） */
  contractId: string | null;
}

/**
 * 工数の明細を作る。
 * @param results 契約の計算結果（months[].worklogs・costLines を使う。stripWorklogs する前のもの）
 * @param outside 契約外の作業時間（関連契約付き）
 */
export function buildWorkRows(results: readonly ContractResult[], outside: readonly OutsideInput[], classifier: TaskClassifier, masters: MasterIndex): WorkRow[] {
  const rows: WorkRow[] = [];
  const contractById = new Map(results.map((r) => [r.contract.contractId, r.contract]));

  // 契約内: 契約・月・メンバーの実績額を作業種別の時間で按分
  for (const r of results) {
    const cKey = customerKey(r.contract.customerName);
    for (const cm of r.months) {
      if (cm.worklogs.length === 0) continue;
      // 作業種別の表記（§62.2 の含むなら分類表の task）ごとの時間。未分類はその表記の作業時間のどれかが未分類なら立てる
      // 原価の行（メンバー・単価・所属。月の途中で変わった人は 2 行以上。§186）ごとの、作業種別の時間
      const partKey = (memberId: string, rate: number, teamId: string | null) => `${memberId}\u0000${rate}\u0000${teamId ?? ""}`;
      const teamAt = new Map<string, string | null>();
      const byPart = new Map<string, Map<string, number>>();
      const unclassified = new Set<string>();
      for (const w of cm.worklogs) {
        const tk = `${w.memberId}\u0000${w.date}`;
        let teamId = teamAt.get(tk);
        if (teamId === undefined) teamAt.set(tk, (teamId = memberAt(masters, w.memberId, w.date)?.teamId || null));
        const k = partKey(w.memberId, w.hourlyRate, teamId);
        let tasks = byPart.get(k);
        if (!tasks) byPart.set(k, (tasks = new Map()));
        const c = classifier.classifyWorklog(w);
        tasks.set(c.label, (tasks.get(c.label) ?? 0) + w.hours);
        if (c.unclassified) unclassified.add(c.label);
      }
      // 同じ単価・所属で出どころだけ違う行は 1 つにまとめて按分する
      const lines = new Map<string, { line: (typeof cm.costLines)[number]; amount: number }>();
      for (const line of cm.costLines) {
        const k = partKey(line.memberId, line.hourlyRate, line.memberTeamId);
        const acc = lines.get(k);
        if (acc) acc.amount += line.amount;
        else lines.set(k, { line, amount: line.amount });
      }
      for (const [k, { line, amount }] of lines) {
        const tasks = byPart.get(k);
        if (!tasks) continue;
        const names = [...tasks.keys()].sort();
        const hours = names.map((t) => tasks.get(t) as number);
        const amounts = apportion(amount, hours);
        names.forEach((task, i) => {
          rows.push({
            month: cm.month,
            memberId: line.memberId,
            memberName: line.memberName,
            teamId: line.memberTeamId,
            contractId: r.contract.contractId,
            customerKey: cKey,
            customerName: r.contract.customerName,
            task,
            category: "contract",
            unclassified: unclassified.has(task),
            hours: hours[i] as number,
            amount: amounts[i] as number,
          });
        });
      }
    }
  }

  // 契約外: 時間だけ（金額は出さない）
  const acc = new Map<string, WorkRow>();
  for (const o of outside) {
    const w = o.worklog;
    const contract = o.contractId ? contractById.get(o.contractId) : undefined;
    const customerName = contract ? contract.customerName : w.customerName;
    const cKey = customerKey(customerName);
    const task = classifier.classifyWorklog(w).label;
    // 所属は作業時間の日付の時点（§186。月の途中で異動した人は前後で行を分ける）
    const teamId = memberAt(masters, w.memberId, w.date)?.teamId || null;
    const key = [o.month, w.memberId, o.contractId ?? "", cKey, task, teamId ?? ""].join(SEP);
    const hit = acc.get(key);
    if (hit) {
      hit.hours += w.hours;
      continue;
    }
    const member = memberAt(masters, w.memberId, o.month);
    acc.set(key, {
      month: o.month,
      memberId: w.memberId,
      memberName: member?.name ?? w.memberName,
      teamId,
      contractId: o.contractId,
      customerKey: cKey,
      customerName,
      task,
      category: "outside",
      unclassified: false,
      hours: w.hours,
      amount: null,
    });
  }
  rows.push(...acc.values());

  return rows.sort(compareWorkRows);
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareWorkRows(a: WorkRow, b: WorkRow): number {
  return (
    cmp(a.month, b.month) ||
    cmp(a.memberId, b.memberId) ||
    cmp(a.contractId ?? "￿", b.contractId ?? "￿") ||
    cmp(a.customerKey, b.customerKey) ||
    cmp(a.category, b.category) ||
    cmp(a.task, b.task) ||
    cmp(a.teamId ?? "", b.teamId ?? "")
  );
}

// ---------------------------------------------------------------------------
// 集計（画面側。WorkRow[] に対して実行する）
// ---------------------------------------------------------------------------

/** 作業時間の まとめ方（contract = 案件。§150） */
export type WorkAxis = "team" | "customer" | "contract" | "member";

/** 工数の合計（時間）。人月は personMonths で換算する */
export interface WorkTotals {
  contractHours: number;
  outsideHours: number;
  totalHours: number;
  /** 契約内の実績額（按分の合計） */
  contractAmount: number;
  /** 契約外の割合（合計 0 → null） */
  outsideShare: number | null;
  /** 期間内に工数のある人数 */
  memberCount: number;
  /** 期間内の経過月数（m <= asOf 月） */
  elapsedMonths: number;
  /** 1人あたり月平均の時間（人数・経過月 0 → null） */
  hoursPerMemberMonth: number | null;
}

export interface WorkFilter {
  period: Period;
  /** 省略 = 全員 */
  memberIds?: ReadonlySet<string> | readonly string[];
  /** 契約に紐付く行だけ（契約外は関連契約で判定）。省略 = 全行 */
  contractIds?: ReadonlySet<string> | readonly string[];
  /** 顧客キー。省略 = 全顧客 */
  customerKeys?: ReadonlySet<string> | readonly string[];
}

const toSet = (v: ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> | null => (v === undefined ? null : v instanceof Set ? v : new Set(v as readonly string[]));

/** 期間・条件に合う行 */
export function filterWorkRows(rows: readonly WorkRow[], filter: WorkFilter): WorkRow[] {
  const members = toSet(filter.memberIds);
  const contracts = toSet(filter.contractIds);
  const customers = toSet(filter.customerKeys);
  return rows.filter(
    (r) =>
      r.month >= filter.period.from &&
      r.month <= filter.period.to &&
      (!members || members.has(r.memberId)) &&
      (!contracts || (r.contractId !== null && contracts.has(r.contractId))) &&
      (!customers || customers.has(r.customerKey)),
  );
}

/** 期間の経過月数（期間内で m <= asOfMonth） */
export function elapsedMonthCount(period: Period, asOfMonth: YearMonth): number {
  if (period.from > asOfMonth) return 0;
  const to = period.to < asOfMonth ? period.to : asOfMonth;
  return monthRange(period.from, to).length;
}

/** 行の合計 */
export function workTotals(rows: readonly WorkRow[], elapsedMonths: number): WorkTotals {
  let contractHours = 0;
  let outsideHours = 0;
  let contractAmount = 0;
  const members = new Set<string>();
  for (const r of rows) {
    if (r.category === "outside") outsideHours += r.hours;
    else {
      contractHours += r.hours;
      contractAmount += r.amount ?? 0;
    }
    if (r.hours > 0) members.add(r.memberId);
  }
  const totalHours = contractHours + outsideHours;
  const memberCount = members.size;
  return {
    contractHours,
    outsideHours,
    totalHours,
    contractAmount,
    outsideShare: totalHours > 0 ? outsideHours / totalHours : null,
    memberCount,
    elapsedMonths,
    hoursPerMemberMonth: memberCount > 0 && elapsedMonths > 0 ? totalHours / memberCount / elapsedMonths : null,
  };
}

/** 時間 → 人月（標準基準 §30.2） */
export function personMonths(hours: number, standardHoursPerMonth: number): number {
  return standardHoursPerMonth > 0 ? hours / standardHoursPerMonth : 0;
}

export interface WorkTaskLine {
  task: string;
  category: TaskCategory;
  unclassified: boolean;
  hours: number;
  /** 契約内のみ。契約外は null */
  amount: number | null;
  /** 同じ区分の合計に占める時間の割合（合計 0 → null） */
  share: number | null;
  /** 月 → 時間 */
  byMonth: Record<YearMonth, number>;
}

/** 作業種別ごとの内訳。契約内 → 契約外、それぞれ時間の多い順（同じなら作業種別の文字順） */
export function workByTask(rows: readonly WorkRow[]): WorkTaskLine[] {
  const acc = new Map<string, WorkTaskLine>();
  const totals: Record<TaskCategory, number> = { contract: 0, outside: 0 };
  for (const r of rows) {
    const key = `${r.category}${SEP}${r.task}`;
    let line = acc.get(key);
    if (!line) acc.set(key, (line = { task: r.task, category: r.category, unclassified: r.unclassified, hours: 0, amount: r.category === "outside" ? null : 0, share: null, byMonth: {} }));
    line.hours += r.hours;
    if (line.amount !== null) line.amount += r.amount ?? 0;
    line.byMonth[r.month] = (line.byMonth[r.month] ?? 0) + r.hours;
    totals[r.category] += r.hours;
  }
  const lines = [...acc.values()];
  for (const l of lines) l.share = totals[l.category] > 0 ? l.hours / totals[l.category] : null;
  const rank = (c: TaskCategory): number => (c === "contract" ? 0 : 1);
  return lines.sort((a, b) => rank(a.category) - rank(b.category) || b.hours - a.hours || cmp(a.task, b.task));
}

export interface WorkMonthlyPoint {
  month: YearMonth;
  status: MonthStatus;
  contractHours: number;
  outsideHours: number;
  /** 工数のある人数 */
  memberCount: number;
}

/** 期間の全月の推移（データの無い月は 0） */
export function workMonthlySeries(rows: readonly WorkRow[], period: Period, meta: { asOfMonth: YearMonth; lastFinalMonth: YearMonth }): WorkMonthlyPoint[] {
  const points = new Map<YearMonth, WorkMonthlyPoint & { members: Set<string> }>();
  for (const month of monthRange(period.from, period.to)) {
    points.set(month, { month, status: monthStatusFromMeta(month, meta), contractHours: 0, outsideHours: 0, memberCount: 0, members: new Set() });
  }
  for (const r of rows) {
    const p = points.get(r.month);
    if (!p) continue;
    if (r.category === "outside") p.outsideHours += r.hours;
    else p.contractHours += r.hours;
    if (r.hours > 0) p.members.add(r.memberId);
  }
  return [...points.values()].map(({ members, ...p }) => ({ ...p, memberCount: members.size }));
}

export interface WorkGroupRow {
  /** チームID・顧客キー・社員番号（未設定は UNASSIGNED_WORK_KEY） */
  key: string;
  label: string;
  totals: WorkTotals;
  /** この行に含めた明細（内訳の表示用） */
  rows: WorkRow[];
  /** 木表示（チーム） */
  depth: number;
  parentKey: string | null;
  hasChildren: boolean;
  /** メンバー軸: 基準月の所属チーム */
  teamId?: string | null;
}

/** 所属チーム・顧客が無い行を束ねるキー */
export const UNASSIGNED_WORK_KEY = "__unassigned__";

const memberIndexCache = new WeakMap<readonly MemberRecord[], EffectiveIndex<MemberRecord>>();
function memberIndexOf(members: readonly MemberRecord[]): EffectiveIndex<MemberRecord> {
  let index = memberIndexCache.get(members);
  if (!index) memberIndexCache.set(members, (index = createEffectiveIndex(members, (m) => m.memberId, (m) => m.effectiveFrom, effectiveDateOf)));
  return index;
}

/** 基準月（§18 と同じ: 期間の終了月、未来なら asOf 月）のメンバーの所属チーム。マスタに無ければ期間内の最後の行の所属 */
export function memberTeamsAt(model: Pick<Model, "members">, rows: readonly WorkRow[], baseMonth: YearMonth): Map<string, string | null> {
  const index = memberIndexOf(model.members);
  const out = new Map<string, string | null>();
  const last = new Map<string, WorkRow>();
  for (const r of rows) {
    const prev = last.get(r.memberId);
    if (!prev || r.month >= prev.month) last.set(r.memberId, r);
  }
  for (const [memberId, r] of last) {
    const rec = index.at(memberId, baseMonth);
    out.set(memberId, rec ? (rec.teamId ? rec.teamId : null) : r.teamId);
  }
  return out;
}

export interface AggregateWorkOptions {
  period: Period;
  axis: WorkAxis;
  /** チーム軸の組織（期間の終了月の木）。rootTeamIds は表示順 */
  tree?: Record<string, TeamNode>;
  rootTeamIds?: readonly string[];
  /** 「未設定」の表示名 */
  unassignedLabel: string;
  /** 案件の軸: 契約の表示名（「顧客 / 案件名」）。無ければ契約 ID */
  contractLabel?: (contractId: string) => string;
}

/**
 * 軸ごとの工数一覧。
 * - team: 基準月の所属チームで束ね、上位は配下の合計（木の順）。チームに属さない・木に無い人は末尾の「未設定」
 * - customer: 顧客キーごと（時間の多い順）
 * - contract: 案件（契約）ごと（時間の多い順）。運用保守以外は関連契約（§30.2）の行に数え、関連契約の無いものは末尾の「未設定」（§150）
 * - member: メンバーごと（時間の多い順）
 * 期間内に工数の無いグループは出さない（チーム軸の上位は配下にあれば出す）。
 */
export function aggregateWork(model: Pick<Model, "meta" | "members">, rows: readonly WorkRow[], options: AggregateWorkOptions): WorkGroupRow[] {
  const { period } = options;
  const inPeriod = rows.filter((r) => r.month >= period.from && r.month <= period.to);
  const elapsed = elapsedMonthCount(period, model.meta.asOfMonth);
  const make = (key: string, label: string, list: WorkRow[], extra: Partial<WorkGroupRow> = {}): WorkGroupRow => ({
    key,
    label,
    totals: workTotals(list, elapsed),
    rows: list,
    depth: 0,
    parentKey: null,
    hasChildren: false,
    ...extra,
  });
  const byTotal = (a: WorkGroupRow, b: WorkGroupRow): number => b.totals.totalHours - a.totals.totalHours || cmp(a.label, b.label);

  if (options.axis === "customer") {
    const groups = new Map<string, { label: string; list: WorkRow[] }>();
    for (const r of inPeriod) {
      let g = groups.get(r.customerKey);
      // 顧客名の無い作業（社内業務など）は空欄にせず「顧客名なし」の名前で出す
      if (!g) groups.set(r.customerKey, (g = { label: r.customerKey === NONE_CUSTOMER_KEY ? (options.unassignedLabel ?? NONE_CUSTOMER_LABEL) : r.customerName, list: [] }));
      g.list.push(r);
    }
    return [...groups.entries()].map(([key, g]) => make(key, g.label, g.list)).sort(byTotal);
  }

  if (options.axis === "contract") {
    const groups = new Map<string, WorkRow[]>();
    for (const r of inPeriod) {
      const key = r.contractId ?? UNASSIGNED_WORK_KEY;
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }
    const label = options.contractLabel ?? ((id: string) => id);
    const out = [...groups.entries()].filter(([k]) => k !== UNASSIGNED_WORK_KEY).map(([key, list]) => make(key, label(key), list)).sort(byTotal);
    const un = groups.get(UNASSIGNED_WORK_KEY);
    if (un) out.push(make(UNASSIGNED_WORK_KEY, options.unassignedLabel, un));
    return out;
  }

  const baseMonth = period.to < model.meta.asOfMonth ? period.to : model.meta.asOfMonth;
  const teams = memberTeamsAt(model, inPeriod, baseMonth);

  if (options.axis === "member") {
    const groups = new Map<string, WorkRow[]>();
    for (const r of inPeriod) {
      const list = groups.get(r.memberId);
      if (list) list.push(r);
      else groups.set(r.memberId, [r]);
    }
    const index = memberIndexOf(model.members);
    return [...groups.entries()]
      .map(([memberId, list]) => {
        const rec = index.at(memberId, baseMonth);
        const name = rec?.name ?? (list[list.length - 1] as WorkRow).memberName;
        return make(memberId, name, list, { teamId: teams.get(memberId) ?? null });
      })
      .sort(byTotal);
  }

  // team
  const tree = options.tree ?? {};
  const byTeam = new Map<string, WorkRow[]>();
  for (const r of inPeriod) {
    const t = teams.get(r.memberId) ?? null;
    const key = t !== null && Object.hasOwn(tree, t) ? t : UNASSIGNED_WORK_KEY;
    const list = byTeam.get(key);
    if (list) list.push(r);
    else byTeam.set(key, [r]);
  }
  const out: WorkGroupRow[] = [];
  const visit = (id: string, depth: number, parent: string | null): void => {
    const node = tree[id];
    if (!node) return;
    const list: WorkRow[] = [];
    for (const d of node.descendantIds) list.push(...(byTeam.get(d) ?? []));
    if (list.length === 0) return;
    const children = node.children.filter((c) => tree[c]?.descendantIds.some((d) => (byTeam.get(d)?.length ?? 0) > 0));
    out.push(make(id, node.name, list, { depth, parentKey: parent, hasChildren: children.length > 0 }));
    for (const c of node.children) visit(c, depth + 1, id);
  };
  const roots = options.rootTeamIds ?? Object.values(tree).filter((n) => n.parentTeamId === null).map((n) => n.teamId);
  for (const id of roots) visit(id, 0, null);
  const un = byTeam.get(UNASSIGNED_WORK_KEY);
  if (un && un.length > 0) out.push(make(UNASSIGNED_WORK_KEY, options.unassignedLabel, un));
  return out;
}

/** 契約外の作業時間を月・関連契約付きにする（buildModel 用） */
export function outsideInputs(mappings: ReadonlyArray<{ kind: string; worklog: Worklog; month?: YearMonth; contractId?: string }>): OutsideInput[] {
  const out: OutsideInput[] = [];
  for (const m of mappings) {
    // 顧客名なし（excluded）の契約外も残す（§50.2）
    if (m.kind === "ignored") continue;
    out.push({ worklog: m.worklog, month: m.month ?? monthOfDate(m.worklog.date), contractId: m.kind === "assigned" ? (m.contractId ?? null) : null });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 配布用の詰め方（data/work-hours.json）
// ---------------------------------------------------------------------------

/**
 * 辞書＋配列に詰めた WorkRow[]。r の各行 =
 * [月, 社員番号, メンバー名, チーム, 契約, 顧客キー, 顧客名, 作業種別, 区分(0=契約内/1=契約外), 未分類(0/1), 時間, 金額|null]
 * 文字列は dict の添字（null は -1）。
 */
export interface EncodedWorkRows {
  dict: string[];
  r: Array<[number, number, number, number, number, number, number, number, 0 | 1, 0 | 1, number, number | null]>;
  /** 運用保守の計画（§150）。各行 = [月, 社員番号, 契約, 計画の時間]（文字列は dict の添字） */
  p?: Array<[number, number, number, number]>;
}

export function encodeWorkRows(rows: readonly WorkRow[], plans: readonly WorkPlanRow[] = []): EncodedWorkRows {
  const dict: string[] = [];
  const index = new Map<string, number>();
  const id = (s: string | null): number => {
    if (s === null) return -1;
    let i = index.get(s);
    if (i === undefined) {
      i = dict.length;
      dict.push(s);
      index.set(s, i);
    }
    return i;
  };
  const r: EncodedWorkRows["r"] = rows.map((w) => [
    id(w.month),
    id(w.memberId),
    id(w.memberName),
    id(w.teamId),
    id(w.contractId),
    id(w.customerKey),
    id(w.customerName),
    id(w.task),
    w.category === "outside" ? 1 : 0,
    w.unclassified ? 1 : 0,
    w.hours,
    w.amount,
  ]);
  if (plans.length === 0) return { dict, r };
  const p: NonNullable<EncodedWorkRows["p"]> = plans.map((x) => [id(x.month), id(x.memberId), id(x.contractId), Math.round(x.hours * 100) / 100]);
  return { dict, r, p };
}

/** data/work-hours.json の運用保守の計画（§150。無ければ空） */
export function decodeWorkPlans(data: EncodedWorkRows): WorkPlanRow[] {
  const { dict } = data;
  return (data.p ?? []).map((t) => ({ month: dict[t[0]] ?? "", memberId: dict[t[1]] ?? "", contractId: dict[t[2]] ?? "", hours: t[3] }));
}

export function decodeWorkRows(data: EncodedWorkRows): WorkRow[] {
  const { dict } = data;
  const str = (i: number): string => dict[i] ?? "";
  const opt = (i: number): string | null => (i < 0 ? null : (dict[i] ?? null));
  return data.r.map((t) => ({
    month: str(t[0]),
    memberId: str(t[1]),
    memberName: str(t[2]),
    teamId: opt(t[3]),
    contractId: opt(t[4]),
    customerKey: str(t[5]),
    customerName: str(t[6]),
    task: str(t[7]),
    category: t[8] === 1 ? "outside" : "contract",
    unclassified: t[9] === 1,
    hours: t[10],
    amount: t[11],
  }));
}

// ---------------------------------------------------------------------------
// 作業時間の計画との比較・応援／ヘルプ（SPEC §150）
// ---------------------------------------------------------------------------

/** 運用保守の計画の 1 行（メンバー × 案件 × 月。リソース計画の時間） */
export interface WorkPlanRow {
  month: YearMonth;
  memberId: string;
  contractId: string;
  hours: number;
}

/** MemberMonth の運用保守の計画（運用保守以外の予定は除く）。計画 0 の行は出さない */
export function workPlanRows(memberMonths: ReadonlyArray<Pick<MemberMonth, "month" | "memberId" | "byContract">>): WorkPlanRow[] {
  const out: WorkPlanRow[] = [];
  for (const mm of memberMonths) {
    for (const c of mm.byContract) {
      if (typeof c.outsideType === "string" || !(c.plannedHours > 0)) continue;
      out.push({ month: mm.month, memberId: mm.memberId, contractId: c.contractId, hours: c.plannedHours });
    }
  }
  return out;
}

/** 基準月のメンバーの所属チーム（マスタに無い人は null。計画だけの人にも使う） */
function teamAtBase(model: Pick<Model, "members">, memberId: string, baseMonth: YearMonth): string | null {
  const rec = memberIndexOf(model.members).at(memberId, baseMonth);
  return rec?.teamId ? rec.teamId : null;
}

/** 基準月のメンバーの所属チーム（作業時間の行が無い・計画だけの人にも使う。§150） */
export function workTeamOf(model: Pick<Model, "members">, memberId: string, baseMonth: YearMonth): string | null {
  return teamAtBase(model, memberId, baseMonth);
}

/** メンバーのマスタに無い人（作業時間だけの人。§72 のヘルプ・データ確認の「マスタに無いメンバー」） */
export function isUnknownMember(model: Pick<Model, "members">, memberId: string): boolean {
  return !memberIndexOf(model.members).has(memberId);
}

/** 基準月に不在の人の不在になった月（§138 と同じ。不在でなければ null） */
export function memberLeftAt(model: Pick<Model, "members">, memberId: string, baseMonth: YearMonth): YearMonth | null {
  const rec = memberIndexOf(model.members).at(memberId, baseMonth);
  if (!isLeftRecord(rec)) return null;
  return leftMonthOf(model.members.filter((r) => r.memberId === memberId && r.effectiveFrom <= baseMonth));
}

/** 基準月の不在の種類（§155。不在でなければ null） */
export function memberLeaveKindAt(model: Pick<Model, "members">, memberId: string, baseMonth: YearMonth): LeaveKind | null {
  return leaveKindOf(memberIndexOf(model.members).at(memberId, baseMonth));
}

/** 計画を まとめ方のキーごとに分ける。チームは所属（基準月）の組織とその上位すべてに数える。keyOf が null の計画は数えない */
export function groupWorkPlans(plans: readonly WorkPlanRow[], keysOf: (p: WorkPlanRow) => string | readonly string[] | null): Map<string, WorkPlanRow[]> {
  const out = new Map<string, WorkPlanRow[]>();
  for (const p of plans) {
    const k = keysOf(p);
    if (k === null) continue;
    for (const key of typeof k === "string" ? [k] : k) {
      const list = out.get(key);
      if (list) list.push(p);
      else out.set(key, [p]);
    }
  }
  return out;
}

/** チームとその上位の組織の ID（木に無ければ空） */
export function teamAncestry(tree: Record<string, TeamNode>, teamId: string | null): string[] {
  const out: string[] = [];
  let id = teamId;
  while (id && tree[id] && !out.includes(id)) {
    out.push(id);
    id = tree[id]!.parentTeamId;
  }
  return out;
}

export interface WorkPlanMonth {
  month: YearMonth;
  plannedHours: number;
  /** 運用保守の実績の時間 */
  actualHours: number;
  /** 確定した月だけ判定（速報の月は null） */
  kind: PlanGapKind | null;
  judged: boolean;
}

export interface WorkPlanCompare {
  /** 確定した月の計画・運用保守の実績・差（実績 − 計画） */
  plannedHours: number;
  actualHours: number;
  diffHours: number;
  /** 確定した月の合計の判定（計画より多い・計画なし など。§64 と同じ基準） */
  kind: PlanGapKind | null;
  /** 期間の月ごと（実績のある月・計画のある月） */
  byMonth: Map<YearMonth, WorkPlanMonth>;
}

/**
 * 計画と運用保守の実績を比べる（§150）。判定・差は確定した月（judged）だけ（速報の月は実績が途中なので入れない。§64 と同じ）。
 * rows は運用保守以外を含んでよい（数えない）
 */
export function compareWorkPlan(plans: readonly WorkPlanRow[], rows: readonly WorkRow[], judged: Period | null, gap: PlanGapThresholds = { ratio: PLAN_GAP_RATIO, minHours: PLAN_GAP_MIN_HOURS }): WorkPlanCompare {
  const byMonth = new Map<YearMonth, WorkPlanMonth>();
  const at = (month: YearMonth): WorkPlanMonth => {
    let m = byMonth.get(month);
    if (!m) byMonth.set(month, (m = { month, plannedHours: 0, actualHours: 0, kind: null, judged: judged !== null && month >= judged.from && month <= judged.to }));
    return m;
  };
  for (const p of plans) at(p.month).plannedHours += p.hours;
  for (const r of rows) if (r.category !== "outside") at(r.month).actualHours += r.hours;
  let plannedHours = 0;
  let actualHours = 0;
  for (const m of byMonth.values()) {
    if (!m.judged) continue;
    m.kind = planGapKindOf(m.plannedHours, m.actualHours, gap.ratio, gap.minHours);
    plannedHours += m.plannedHours;
    actualHours += m.actualHours;
  }
  return { plannedHours, actualHours, diffHours: actualHours - plannedHours, kind: judged ? planGapKindOf(plannedHours, actualHours, gap.ratio, gap.minHours) : null, byMonth };
}


/**
 * チームで絞ったときの応援・ヘルプ（§134 と同じ考え方を作業時間から）。チームの案件（contractIds）に、チームの人（ownIds）以外で
 * 運用保守の実績か計画がある人。所属（基準月）が無い・マスタに無い人はヘルプ、担当組織（ownScope: 自分・配下・上位）の外の所属の人は応援。
 * 応援は今の所属のまま作業した人だけ（異動前の作業では付けない）。上位の組織（課長・部長）の人は応援にしない
 */
export function workGuests(
  model: Pick<Model, "members">,
  rows: readonly WorkRow[],
  plans: readonly WorkPlanRow[],
  scope: { ownIds: ReadonlySet<string>; contractIds: ReadonlySet<string>; ownScope: ReadonlySet<string>; baseMonth: YearMonth },
): Map<string, "support" | "help"> {
  const out = new Map<string, "support" | "help">();
  if (scope.contractIds.size === 0 || scope.ownScope.size === 0) return out;
  const consider = (memberId: string, teamThen: string | null) => {
    if (scope.ownIds.has(memberId) || out.get(memberId) === "help") return;
    const now = teamAtBase(model, memberId, scope.baseMonth);
    if (!now) out.set(memberId, "help");
    else if (!scope.ownScope.has(now) && teamThen === now) out.set(memberId, "support");
  };
  for (const r of rows) if (r.category !== "outside" && r.contractId !== null && scope.contractIds.has(r.contractId) && r.hours > 0) consider(r.memberId, r.teamId);
  // 計画もアサインした月の所属で判定する（異動前の計画で応援にしない。teamGuests と同じ）
  for (const p of plans) if (scope.contractIds.has(p.contractId)) consider(p.memberId, teamAtBase(model, p.memberId, p.month) ?? null);
  return out;
}
