/**
 * 履歴マスタの有効レコード検索（SPEC §5）、時間単価（§6）、チーム階層（§11）
 */
import type { Assignment, Dataset, LeaveKind, MemberRecord, OutsidePlan, Worklog, RateRecord, TeamNode, TeamRecord, Warning, YearMonth } from "./types.js";
import { T, fmt } from "../i18n/index.js";
import { addMonths, isBusinessDay, isValidISODate, isValidYearMonth, monthOfDate, monthRange, toHolidaySet, type HolidayLookup } from "./calendar.js";

// ---------------------------------------------------------------------------
// §5 有効レコード（汎用）
// ---------------------------------------------------------------------------

export interface EffectiveIndex<T> {
  /**
   * 月 m（YYYY-MM）か日 d（YYYY-MM-DD）に有効なレコード。無ければ null。
   * 月で引くとその月に効く最後の行（月の途中の日付の行も含む = 月末の時点）、日で引くとその日の時点（§186）
   */
  at(key: string, monthOrDate: YearMonth | string): T | null;
  /** キーが 1 件でも存在するか（effectiveFrom を問わない） */
  has(key: string): boolean;
  /** 全キー（最初に現れた順） */
  keys(): string[];
}

/**
 * 同じキーのレコードを effectiveFrom 昇順（同値は元の並び順を保つ）に並べ、
 * `effectiveFrom <= m` の最大のものを返す索引を作る。
 * 同じ effectiveFrom が複数あれば後の行（ファイル末尾側）を採用する。
 * effectiveDateOf（§186）を渡すと、同じ月の中は効く日の順に並べ、日付（YYYY-MM-DD）でも引ける（日付の無い行は月の 1 日）
 */
export function createEffectiveIndex<T>(
  records: readonly T[],
  keyOf: (r: T) => string,
  effectiveFromOf: (r: T) => YearMonth,
  effectiveDateOf?: (r: T) => string | null | undefined,
): EffectiveIndex<T> {
  const dayOf = (r: T): string => {
    const d = effectiveDateOf?.(r);
    const m = effectiveFromOf(r);
    return d && d.length === 10 && d.startsWith(`${m}-`) ? d : `${m}-01`;
  };
  const groups = new Map<string, T[]>();
  for (const r of records) {
    const key = keyOf(r);
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  for (const list of groups.values()) {
    // Array.prototype.sort は安定なので、同じ effectiveFrom は元の順序を保つ
    // 日付で並べる（月の順と同じ。同じ月の中は効く日の順。同じ日は元の順）
    if (effectiveDateOf) list.sort((a, b) => (dayOf(a) < dayOf(b) ? -1 : dayOf(a) > dayOf(b) ? 1 : 0));
    else list.sort((a, b) => (effectiveFromOf(a) < effectiveFromOf(b) ? -1 : effectiveFromOf(a) > effectiveFromOf(b) ? 1 : 0));
  }
  return {
    at(key, monthOrDate) {
      const list = groups.get(key);
      if (!list) return null;
      return monthOrDate.length > 7 ? effectiveRecordAt(list, monthOrDate, dayOf) : effectiveRecordAt(list, monthOrDate, effectiveFromOf);
    },
    has(key) {
      return groups.has(key);
    },
    keys() {
      return [...groups.keys()];
    },
  };
}

/**
 * effectiveFrom 昇順に並んだ同一キーのレコードから、月 m に有効なものを二分探索で返す。
 * 「effectiveFrom <= m の最後の要素」= 同じ effectiveFrom なら後の行を採用。
 */
export function effectiveRecordAt<T>(
  sortedRecords: readonly T[],
  month: YearMonth,
  effectiveFromOf: (r: T) => YearMonth,
): T | null {
  let lo = 0;
  let hi = sortedRecords.length; // [lo, hi) の範囲に答えがある
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = sortedRecords[mid] as T;
    if (effectiveFromOf(r) <= month) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? null : (sortedRecords[lo - 1] as T);
}

// ---------------------------------------------------------------------------
// §6 時間単価
// ---------------------------------------------------------------------------

export interface RateResolution {
  hourlyRate: number;
  /** 使った単価レコードの出どころ。rateMissing の場合は null */
  rateSource: { key: string; effectiveFrom: YearMonth } | null;
  rateMissing: boolean;
  /** メンバーが members に（どの月にも）存在しない */
  memberUnknown: boolean;
}

export interface MasterIndex {
  members: EffectiveIndex<MemberRecord>;
  rates: EffectiveIndex<RateRecord>;
  teams: EffectiveIndex<TeamRecord>;
}

/** データセットから履歴マスタの索引をまとめて作る */
export function createMasterIndex(
  dataset: Pick<Dataset, "members" | "rates" | "teams">,
): MasterIndex {
  return {
    members: createEffectiveIndex(dataset.members, (m) => m.memberId, (m) => m.effectiveFrom, effectiveDateOf),
    rates: createEffectiveIndex(dataset.rates, (r) => r.key, (r) => r.effectiveFrom, effectiveDateOf),
    teams: createEffectiveIndex(dataset.teams, (t) => t.teamId, (t) => t.effectiveFrom),
  };
}

/** 不在の行か（SPEC §35。members.csv の status 列に退職・休職など何か書いてある） */
export function isLeftRecord(m: Pick<MemberRecord, "status"> | null | undefined): boolean {
  return m?.status === "left";
}

/** 不在の種類（§155）。不在の行でなければ null。種類の無い古いデータは離脱として扱う */
export function leaveKindOf(m: Pick<MemberRecord, "status" | "leave"> | null | undefined): LeaveKind | null {
  return isLeftRecord(m) ? (m!.leave ?? "permanent") : null;
}

/** 月 m に在籍しているか（その月の有効レコードがあり、不在の行でない） */
export function isActiveAt(index: MasterIndex, memberId: string, month: YearMonth): boolean {
  const rec = memberAt(index, memberId, month);
  return rec !== null && !isLeftRecord(rec);
}

/**
 * 月 m に稼働しているとみなすか（§35）。在籍していれば稼働。
 * 不在の行は不在になる日（effective_date。§119・§186）から稼働しない。日付の無い行は月の 1 日から（§185）。
 * その日が月の 2 日以降なら、その月は（前月に在籍していれば）稼働。計画・実績の有無は見ない（worked は互換のために残す引数で使わない）
 */
export function isWorkingAt(
  at: (memberId: string, monthOrDate: YearMonth | string) => MemberRecord | null | undefined,
  memberId: string,
  month: YearMonth,
  worked: (memberId: string, month: YearMonth) => boolean,
): boolean {
  const rec = at(memberId, month);
  if (!rec) return false;
  if (!isLeftRecord(rec)) return true;
  if (rec.effectiveFrom !== month) return false;
  // 月末に不在でも、月の中に在籍していた日があれば稼働（不在になる日 §119 より前・月の中で戻ってまた不在 §186）。
  // 日付の無い行・月の初日からなら計画・実績があっても稼働しない（§185）
  void worked;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  for (let d = 1; d <= end; d++) {
    const r = at(memberId, `${month}-${String(d).padStart(2, "0")}`);
    if (r && !isLeftRecord(r)) return true;
  }
  return false;
}

/** 行が効く日（§119・§186）。日付の無い行は適用開始月の 1 日（§185。画面の表示はいつも月日） */
export function effectiveStartDateOf(rec: { effectiveDate?: string; effectiveFrom: YearMonth }): string {
  return effectiveDateOf(rec) ?? `${rec.effectiveFrom}-01`;
}

/** 行が効く日（§119・§186。effective_date）。適用開始月の中の正しい日付だけ。それ以外（空・形式違い・別の月）は null（月の初めから） */
export function effectiveDateOf(rec: { effectiveDate?: string; effectiveFrom: YearMonth } | null | undefined): string | null {
  const d = rec?.effectiveDate;
  return d && isValidISODate(d) && monthOfDate(d) === rec!.effectiveFrom ? d : null;
}

/** 月の在籍日数（§119）。present = 在籍している営業日、total = 月の営業日（営業日が無い月は暦日で数える） */
export interface MonthPresence {
  present: number;
  total: number;
}

/** 月の最後の日（日にち） */
function monthEndDay(month: YearMonth): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** 月の営業日（営業日が無い月は暦日）の YYYY-MM-DD */
function monthPoolDays(month: YearMonth, holidays: HolidayLookup): string[] {
  const set = toHolidaySet(holidays);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const days = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const biz = days.filter((d) => isBusinessDay(d, set));
  return biz.length > 0 ? biz : days;
}

/**
 * 月 m に在籍している営業日（§119・§186）。月の中で効く行が変わる月だけ日ごとに在籍・不在を見て数え、
 * 月の全部なら null（0 日なら present 0 を返す。月初の土日だけ在籍した月も稼働 0）。祝日は HolidaySet（§49 の国民の祝日の補完込み）を渡す。
 * at は日付（YYYY-MM-DD）でも引ける関数（createEffectiveIndex の at）
 */
export function monthPresenceAt(
  at: (memberId: string, monthOrDate: YearMonth | string) => MemberRecord | null | undefined,
  memberId: string,
  month: YearMonth,
  holidays: HolidayLookup,
): MonthPresence | null {
  const rec = at(memberId, month);
  if (!rec) return null;
  // 1 日と月末に効く行が同じなら、その間に変わる行は無い（行は効く日の順）
  if ((at(memberId, `${month}-01`) ?? null) === rec) return null;
  const pool = monthPoolDays(month, holidays);
  const present = pool.filter((d) => {
    const r = at(memberId, d);
    return !!r && !isLeftRecord(r);
  }).length;
  return present === pool.length ? null : { present, total: pool.length };
}

/**
 * 月 m のうち、組織の範囲（inScope）に所属していた営業日の割合（§186。月の途中で異動した月の日割り）。
 * 月の中で所属が変わらない・範囲の外に一日もいない月は 1（今までどおり月で判定する）
 */
export function scopeShareAt(
  at: (memberId: string, monthOrDate: YearMonth | string) => MemberRecord | null | undefined,
  memberId: string,
  month: YearMonth,
  inScope: (teamId: string | null) => boolean,
  holidays: HolidayLookup,
): number {
  const first = at(memberId, `${month}-01`);
  const last = at(memberId, month);
  if (first === last) return 1;
  const pool = monthPoolDays(month, holidays);
  let inDays = 0;
  let presentDays = 0;
  for (const d of pool) {
    const r = at(memberId, d);
    if (!r || isLeftRecord(r)) continue;
    presentDays++;
    if (inScope(r.teamId || null)) inDays++;
  }
  // 在籍した日のうちの割合（不在の日割りは monthPresenceAt で掛けるので、ここでは二重に引かない）。
  // 範囲の外にいた日が無い月・一日も範囲にいない月（応援。役職だけ変わった行など）は 1。範囲にいたのが営業日でない日だけなら 0
  if (presentDays === inDays) return 1;
  if (inDays === 0) {
    const end = Number(monthEndDay(month));
    let ever = false;
    for (let d = 1; d <= end && !ever; d++) {
      const r = at(memberId, `${month}-${String(d).padStart(2, "0")}`);
      ever = !!r && !isLeftRecord(r) && inScope(r.teamId || null);
    }
    if (!ever) return 1;
  }
  return inDays / presentDays;
}

/**
 * 月 m に稼働できる量（人月。§58・§119）。稼働しない月（isWorkingAt）は 0、在籍・不在が切り替わる日のある月は在籍の営業日の割合、それ以外は 1
 */
export function workingShareAt(
  at: (memberId: string, monthOrDate: YearMonth | string) => MemberRecord | null | undefined,
  memberId: string,
  month: YearMonth,
  worked: (memberId: string, month: YearMonth) => boolean,
  holidays: HolidayLookup,
): number {
  if (!isWorkingAt(at, memberId, month, worked)) return 0;
  const p = monthPresenceAt(at, memberId, month, holidays);
  return p ? p.present / p.total : 1;
}

/** 「メンバー|月」のキー（§35 の不在した月の稼働判定で使う） */
export function memberMonthKey(memberId: string, month: YearMonth): string {
  return `${memberId}|${month}`;
}

/** 計画（アサイン・運用保守以外の予定）か作業時間がある「メンバー|月」（§35） */
export function workedMonthKeys(dataset: {
  assignments?: readonly Pick<Assignment, "memberId" | "startMonth" | "endMonth" | "allocation">[];
  outsidePlans?: readonly Pick<OutsidePlan, "memberId" | "startMonth" | "endMonth" | "personMonths">[];
  worklogs?: readonly Pick<Worklog, "memberId" | "date" | "hours">[];
}): Set<string> {
  const keys = new Set<string>();
  const plans = [
    ...(dataset.assignments ?? []).map((a) => ({ memberId: a.memberId, startMonth: a.startMonth, endMonth: a.endMonth, value: a.allocation })),
    ...(dataset.outsidePlans ?? []).map((o) => ({ memberId: o.memberId, startMonth: o.startMonth, endMonth: o.endMonth, value: o.personMonths })),
  ];
  for (const p of plans) {
    if (!(p.value > 0) || !isValidYearMonth(p.startMonth) || !isValidYearMonth(p.endMonth) || p.startMonth > p.endMonth) continue;
    for (const m of monthRange(p.startMonth, p.endMonth)) keys.add(memberMonthKey(p.memberId, m));
  }
  for (const w of dataset.worklogs ?? []) {
    if (isValidISODate(w.date) && Number.isFinite(w.hours) && w.hours > 0) keys.add(memberMonthKey(w.memberId, monthOfDate(w.date)));
  }
  return keys;
}

/** 不在した月（不在の行の effective_from）。不在していなければ null。復職（不在の後に在籍の行）があれば最後の不在以降に在籍の行が無いときだけ */
export function leftMonthOf(records: readonly (Pick<MemberRecord, "status" | "effectiveFrom"> & { effectiveDate?: string })[]): YearMonth | null {
  return leftRunStart(records)?.effectiveFrom ?? null;
}

/** 最後に続く不在の行のうち最初の行（行は効く日の順。同じ日はファイルの順。§186 で月の中で戻ってまた不在になった人は後の不在）。最後の行が不在でなければ undefined */
function leftRunStart<T extends Pick<MemberRecord, "status" | "effectiveFrom"> & { effectiveDate?: string }>(records: readonly T[]): T | undefined {
  const sorted = records.map((r, i) => ({ r, i, day: effectiveStartDateOf(r) }));
  sorted.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.i - b.i));
  let start: T | undefined;
  for (let k = sorted.length - 1; k >= 0 && isLeftRecord(sorted[k]!.r); k--) start = sorted[k]!.r;
  return start;
}

/** 不在になった日（§119）。最後に続く不在の最初の行に effective_date があればその日、無ければその月の 1 日（§185）。不在していなければ null */
export function leftDateOf(records: readonly Pick<MemberRecord, "status" | "effectiveFrom" | "effectiveDate">[]): string | null {
  const start = leftRunStart(records);
  return start ? effectiveStartDateOf(start) : null;
}

/** 月 m に有効なメンバーレコード */
export function memberAt(index: MasterIndex, memberId: string, month: YearMonth | string): MemberRecord | null {
  return index.members.at(memberId, month);
}

/**
 * 月 m（その月に効く最後の行）か日 d（その日の時点。§186）のメンバーの時間単価（SPEC §6）
 * 1. key == memberId の単価（個人単価）
 * 2. 無ければ、その月のメンバーレコードの title で検索
 * 3. 無ければ 0・rateMissing
 * 4. メンバー未登録なら 1 のみ試す
 */
export function rateFor(index: MasterIndex, memberId: string, month: YearMonth | string): RateResolution {
  const personal = index.rates.at(memberId, month);
  const member = memberAt(index, memberId, month);
  const memberUnknown = !index.members.has(memberId);
  // hourlyRate が数値でない（NaN/Infinity: validateDataset では RATE_INVALID）レコードは「単価なし」として扱い、NaN を集計に漏らさない
  if (personal && !Number.isFinite(personal.hourlyRate)) {
    return { hourlyRate: 0, rateSource: null, rateMissing: true, memberUnknown };
  }
  if (personal) {
    return {
      hourlyRate: personal.hourlyRate,
      rateSource: { key: personal.key, effectiveFrom: personal.effectiveFrom },
      rateMissing: false,
      memberUnknown,
    };
  }
  if (member && member.title !== "") {
    const byTitle = index.rates.at(member.title, month);
    if (byTitle && Number.isFinite(byTitle.hourlyRate)) {
      return {
        hourlyRate: byTitle.hourlyRate,
        rateSource: { key: byTitle.key, effectiveFrom: byTitle.effectiveFrom },
        rateMissing: false,
        memberUnknown,
      };
    }
  }
  return { hourlyRate: 0, rateSource: null, rateMissing: true, memberUnknown };
}

/**
 * 月 m の時間単価（計画・見込み用。§186）。月の途中で役職・単価が変わる月は、営業日（営業日の無い月は暦日）の数で重み付けした平均。
 * 変わらない月は rateFor(month) と同じ。出どころ・単価なしの印は月末の時点
 */
export function monthRateFor(index: MasterIndex, memberId: string, month: YearMonth, holidays: HolidayLookup = [], covers?: (date: string) => boolean): RateResolution {
  const end = rateFor(index, memberId, month);
  // 1 日と月末で、効いている行（メンバー・個人単価・役職単価）が同じなら、その間に変わる行は無い（行は効く日の順）。
  // 値だけで比べると「月の途中で上がって月末までに戻る」を見落とす
  const rowsAt = (when: string) => {
    const m = memberAt(index, memberId, when);
    return [m, index.rates.at(memberId, when), m && m.title !== "" ? index.rates.at(m.title, when) : undefined];
  };
  const a = rowsAt(`${month}-01`);
  const b = rowsAt(month);
  if (a.every((r, i) => r === b[i])) return end;
  const set = toHolidaySet(holidays);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const days = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const biz = days.filter((d) => isBusinessDay(d, set));
  const all = biz.length > 0 ? biz : days;
  // 計画の期間（covers。アサインの開始日・終了日）に入る日だけで重み付け。1 日も無ければ月全体
  const inside = covers ? all.filter(covers) : all;
  const pool = inside.length > 0 ? inside : all;
  // 単価の無い日（入社前など）は 0 円として平均に入れない。時間は丸 1 か月のままなので、入れると単価だけ薄まり計画額が過小になる
  const priced = pool.map((d) => rateFor(index, memberId, d)).filter((r) => !r.rateMissing);
  if (priced.length === 0) return end;
  const base = end.rateMissing ? priced[priced.length - 1]! : end;
  return { ...base, hourlyRate: priced.reduce((s, r) => s + r.hourlyRate, 0) / priced.length };
}

// ---------------------------------------------------------------------------
// §11 チーム階層
// ---------------------------------------------------------------------------

export interface TeamTreeResult {
  tree: Record<string, TeamNode>;
  /** 最上位チームID（teams ファイルでの初出順） */
  rootTeamIds: string[];
  warnings: Warning[];
}

/**
 * 月 m に有効な teams レコードで木を作る。
 * - 親が存在しない → UNKNOWN_TEAM 警告、最上位扱い
 * - 循環参照 → 循環に含まれるチームのうち ID が最小のものを最上位にして切る（UNKNOWN_TEAM 警告）
 * - 表示順は teams ファイルでの初出順
 */
export function teamTreeAt(dataset: Pick<Dataset, "teams">, month: YearMonth): TeamTreeResult {
  const index = createEffectiveIndex(dataset.teams, (t) => t.teamId, (t) => t.effectiveFrom);
  const warnings: Warning[] = [];
  const active = new Map<string, TeamRecord>();
  for (const teamId of index.keys()) {
    const rec = index.at(teamId, month);
    if (rec) active.set(teamId, rec);
  }

  // 親リンク（存在しない親は切る）
  const parentOf = new Map<string, string | null>();
  for (const [teamId, rec] of active) {
    let parent = rec.parentTeamId;
    if (parent !== null && parent !== "" && !active.has(parent)) {
      warnings.push({
        code: "UNKNOWN_TEAM",
        message: fmt(T.calcWarnings.teamParentMissing, { name: rec.name, teamId, parentTeamId: parent, month }),
        ref: { teamId, parentTeamId: parent, month },
      });
      parent = null;
    }
    if (parent === "") parent = null;
    parentOf.set(teamId, parent);
  }

  // 循環検出: 各ノードから親をたどり、戻ってきたら循環。最小IDの親リンクを切る
  const resolved = new Set<string>();
  for (const start of [...parentOf.keys()].sort()) {
    if (resolved.has(start)) continue;
    const path: string[] = [];
    const onPath = new Set<string>();
    let cur: string | null = start;
    while (cur !== null && !resolved.has(cur)) {
      if (onPath.has(cur)) {
        const cycle = path.slice(path.indexOf(cur));
        const cut = [...cycle].sort()[0] as string;
        const cutRec = active.get(cut) as TeamRecord;
        warnings.push({
          code: "UNKNOWN_TEAM",
          message: fmt(T.calcWarnings.teamCycle, { cycle: cycle.join(" → "), current: cur, cutId: cut, cutName: cutRec.name }),
          ref: { teamId: cut, cycle: cycle.join(">"), month },
        });
        parentOf.set(cut, null);
        break;
      }
      onPath.add(cur);
      path.push(cur);
      cur = parentOf.get(cur) ?? null;
    }
    for (const id of path) resolved.add(id);
  }

  // ノード作成（ファイル初出順）
  const order = index.keys().filter((id) => active.has(id));
  const tree: Record<string, TeamNode> = {};
  for (const teamId of order) {
    const rec = active.get(teamId) as TeamRecord;
    tree[teamId] = { teamId, name: rec.name, parentTeamId: parentOf.get(teamId) ?? null, level: rec.level ?? "", leaderMemberId: rec.leaderMemberId ?? null, depth: 0, children: [], descendantIds: [] };
  }
  const rootTeamIds: string[] = [];
  for (const teamId of order) {
    const node = tree[teamId] as TeamNode;
    if (node.parentTeamId === null) rootTeamIds.push(teamId);
    else (tree[node.parentTeamId] as TeamNode).children.push(teamId);
  }
  // 深さと子孫（親から順に）
  const visit = (teamId: string, depth: number): string[] => {
    const node = tree[teamId] as TeamNode;
    node.depth = depth;
    const ids = [teamId];
    for (const child of node.children) ids.push(...visit(child, depth + 1));
    node.descendantIds = ids;
    return ids;
  };
  for (const root of rootTeamIds) visit(root, 0);
  return { tree, rootTeamIds, warnings };
}
