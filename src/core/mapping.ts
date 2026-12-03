/**
 * 作業時間と契約の紐付け（SPEC §4.2・§86）・作業名のキーワードによる振り分け（§62）・作業コードと行の期間（§92）・
 * 作業名から抜き出した案件名での紐付け（§97）
 */
import { isValidISODate, monthOfDate } from "./calendar.js";
import { contractCoversDate, periodDatesOf } from "./periodDates.js";
import { includesAnyKeyword, normalizeCode, normalizeKeyword, normalizeName } from "./normalize.js";
import type { ProjectMatcher } from "./projectFromTask.js";
import type { Contract, ISODate, MappingRule, UnmappedMemberMonth, UnmappedWorklogGroup, Warning, Worklog, YearMonth } from "./types.js";
import { addMemberHours, memberHoursList, type MemberHoursAcc } from "./worklogMembers.js";
import { T, fmt } from "../i18n/index.js";

export type UnmappedReason = UnmappedWorklogGroup["reason"];

/** 作業時間 1 行ごとの紐付け結果 */
export type WorklogMapping =
  | { kind: "assigned"; worklog: Worklog; month: YearMonth; contractId: string }
  | { kind: "unmapped"; worklog: Worklog; month: YearMonth; reason: UnmappedReason }
  | { kind: "excluded"; worklog: Worklog; month: YearMonth; reason: "NO_CUSTOMER" }
  | { kind: "ignored"; worklog: Worklog; reason: "INVALID_HOURS" | "INVALID_DATE" };

export interface MappingResult {
  /** 入力と同じ順序・同じ件数 */
  mappings: WorklogMapping[];
  /** 契約に紐付いた行のみ */
  assigned: Array<Extract<WorklogMapping, { kind: "assigned" }>>;
  /** 未紐付けを (顧客名, 案件名) の元の表記でまとめたもの */
  unmapped: UnmappedWorklogGroup[];
  warnings: Warning[];
  /** 顧客名なしで除外した時間の合計 */
  excludedHours: number;
  /** hours が 0 以下・数値でない、日付不正で無視した件数 */
  ignoredCount: number;
  /** 未紐付けを人・月に分けたもの（§157 確認が必要な実績の通知）。group は unmapped の添字 */
  unmappedByMember: UnmappedMemberMonth[];
}

interface RuleEntry {
  /** 存在する契約。存在しない・除外中の契約を指す行は null */
  contract: Contract | null;
  excluded: boolean;
  cond: KeywordCond;
  /** 行の期間（§92。省略 = 期限なし） */
  startMonth?: YearMonth;
  endMonth?: YearMonth;
}

interface RuleTarget {
  /** 探し方のキー（曖昧さの警告をまとめるため） */
  key: string;
  /** 作業コードの行か（§92。キーワードは使わない） */
  byCode: boolean;
  entries: RuleEntry[];
}

function ruleKey(customer: string, project: string): string {
  return `${customer}\u0000${project}`;
}

interface KeywordCond {
  include: readonly string[];
  exclude: readonly string[];
}

function condOf(rule: MappingRule): KeywordCond {
  return { include: rule.taskInclude ?? [], exclude: rule.taskExclude ?? [] };
}

function hasKeywords(c: KeywordCond): boolean {
  return c.include.length > 0 || c.exclude.length > 0;
}

/** 作業名（normalizeKeyword 済み）が条件に合うか。除くが含むより優先。含むが空なら除く以外すべて */
function passes(c: KeywordCond, task: string): boolean {
  if (includesAnyKeyword(task, c.exclude)) return false;
  return c.include.length === 0 || includesAnyKeyword(task, c.include);
}

/** 作業コードの行か（§92） */
export function isCodeRule(rule: Pick<MappingRule, "taskCode">): boolean {
  return normalizeCode(rule.taskCode) !== "";
}

/** 行の期間が月を含むか（§92。空は期限なし） */
export function ruleCoversMonth(rule: { startMonth?: YearMonth | undefined; endMonth?: YearMonth | undefined }, month: YearMonth): boolean {
  return (!rule.startMonth || rule.startMonth <= month) && (!rule.endMonth || month <= rule.endMonth);
}

/**
 * 作業名のキーワードによる振り分け（§62.1）。
 * - hit: その (顧客, 案件) のルールにキーワードがあり、どれかの条件に合う → 運用保守
 * - miss: キーワードがあるが、どの条件にも合わない → 運用保守以外
 * - none: キーワードの無いルール（または顧客名なし・ルールなし）→ 作業種別の分類表で決める
 * ルールの探し方は mapWorklogs と同じ（(顧客, 案件) → 無ければ (顧客, "")）。
 * 作業コードの行（§92）がある作業は、人が案件に割り当てたものなので常に hit
 * 作業名から案件名を抜き出す設定（§97）があるとき: 名前の行のキーワードで決まらなければ、作業名に目印があれば hit。
 * 目印が無く、作業コードの行・名前の行のどちらも無い作業は unmarked（運用保守以外。キーワードに合致しない作業の一覧には出さない）
 */
export type KeywordMatch = "hit" | "miss" | "none" | "unmarked";

export interface KeywordRouter {
  /** キーワードのあるルール、または作業コードの行（§92）が 1 行以上ある */
  readonly enabled: boolean;
  /** 結果が作業コードや作業日の月で変わる（呼び出し側のキャッシュのキーに含める） */
  readonly dependsOnCode: boolean;
  readonly dependsOnMonth: boolean;
  match(w: Pick<Worklog, "customerName" | "projectName" | "task" | "taskCode"> & { date?: string }): KeywordMatch;
}

interface PeriodCond extends KeywordCond {
  startMonth?: YearMonth | undefined;
  endMonth?: YearMonth | undefined;
}

export function createKeywordRouter(rules: readonly MappingRule[], projects?: ProjectMatcher): KeywordRouter {
  const byTask = projects?.enabled === true ? projects : null;
  const index = new Map<string, PeriodCond[]>();
  const codes = new Set<string>();
  let hasPeriod = false;
  for (const rule of rules) {
    if (isCodeRule(rule)) {
      codes.add(normalizeCode(rule.taskCode));
      continue;
    }
    const key = ruleKey(normalizeName(rule.worklogCustomerName), normalizeName(rule.worklogProjectName));
    const cond: PeriodCond = { ...condOf(rule), startMonth: rule.startMonth, endMonth: rule.endMonth };
    if (rule.startMonth || rule.endMonth) hasPeriod = true;
    const list = index.get(key);
    if (list) list.push(cond);
    else index.set(key, [cond]);
  }
  const hasKeywordRules = [...index.values()].some((list) => list.some(hasKeywords));
  const enabled = hasKeywordRules || codes.size > 0 || byTask !== null;
  // 名前の行で決まらなかったとき（§97）: 目印があれば運用保守、名前の行も無ければ運用保守以外
  const fallback = (hasNameRule: boolean, task: string): KeywordMatch => {
    if (!byTask) return "none";
    if (byTask.extract(task) !== null) return "hit";
    return hasNameRule ? "none" : "unmarked";
  };
  return {
    enabled,
    dependsOnCode: codes.size > 0,
    dependsOnMonth: hasKeywordRules && hasPeriod,
    match(w) {
      if (!enabled) return "none";
      if (codes.size > 0 && codes.has(normalizeCode(w.taskCode))) return "hit";
      const customer = normalizeName(w.customerName);
      const all = customer === "" ? undefined : (index.get(ruleKey(customer, normalizeName(w.projectName))) ?? index.get(ruleKey(customer, "")));
      if (!hasKeywordRules || !all) return fallback(all !== undefined, w.task);
      // 作業日の月に掛かる行だけで決める（§92。期間の違う行でキーワードを変えられる）。掛かる行が無ければ全行（紐付けで「対応表の期間外」になる）
      const month = w.date !== undefined && isValidISODate(w.date) ? monthOfDate(w.date) : "";
      const inPeriod = hasPeriod && month !== "" ? all.filter((c) => ruleCoversMonth(c, month)) : all;
      const conds = inPeriod.length > 0 ? inPeriod : all;
      if (!conds.some(hasKeywords)) return fallback(true, w.task);
      const task = normalizeKeyword(w.task);
      return conds.some((c) => passes(c, task)) ? "hit" : "miss";
    },
  };
}

interface RuleIndex {
  byName: Map<string, RuleTarget>;
  byCode: Map<string, RuleTarget>;
}

/** 名前のキー・作業コード → ルールの行。存在しない契約IDには MAPPING_UNKNOWN_CONTRACT 警告 */
function buildRuleIndex(
  rules: readonly MappingRule[],
  contractsById: ReadonlyMap<string, Contract>,
  warnings: Warning[],
  excludedContracts: ReadonlyMap<string, string>,
): RuleIndex {
  const byName = new Map<string, RuleTarget>();
  const byCode = new Map<string, RuleTarget>();
  rules.forEach((rule, i) => {
    const code = normalizeCode(rule.taskCode);
    const map = code !== "" ? byCode : byName;
    const key = code !== "" ? code : ruleKey(normalizeName(rule.worklogCustomerName), normalizeName(rule.worklogProjectName));
    let target = map.get(key);
    if (!target) {
      target = { key: code !== "" ? `code\u0000${key}` : `name\u0000${key}`, byCode: code !== "", entries: [] };
      map.set(key, target);
    }
    const contract = contractsById.get(rule.contractId) ?? null;
    const excludedReason = excludedContracts.get(rule.contractId);
    const entry: RuleEntry = { contract, excluded: !contract && excludedReason !== undefined, cond: condOf(rule) };
    if (rule.startMonth) entry.startMonth = rule.startMonth;
    if (rule.endMonth) entry.endMonth = rule.endMonth;
    target.entries.push(entry);
    const where = code !== "" ? { customer: rule.worklogCustomerName, project: fmt(T.calcWarnings.taskCodeLabel, { code: rule.taskCode ?? "" }) } : { customer: rule.worklogCustomerName, project: rule.worklogProjectName };
    if (!contract && excludedReason !== undefined) {
      warnings.push({
        code: "MAPPING_EXCLUDED_CONTRACT",
        message: fmt(T.calcWarnings.mappingExcludedContract, { row: i + 2, customer: where.customer, project: where.project, contractId: rule.contractId, reason: excludedReason }),
        ref: { row: i + 2, customerName: rule.worklogCustomerName, projectName: rule.worklogProjectName, contractId: rule.contractId },
      });
    } else if (!contract) {
      warnings.push({
        code: "MAPPING_UNKNOWN_CONTRACT",
        message: fmt(T.calcWarnings.mappingUnknownContract, { row: i + 2, customer: where.customer, project: where.project, contractId: rule.contractId }),
        ref: { row: i + 2, customerName: rule.worklogCustomerName, projectName: rule.worklogProjectName, contractId: rule.contractId },
      });
    }
  });
  return { byName, byCode };
}

/** 契約ID昇順の比較 */
function byContractId(a: Contract, b: Contract): number {
  return a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0;
}

/**
 * 行の候補から契約を選ぶ（§86.1 の 5.）。期間（§92）に合う行だけを見る。
 * キーワードのある行があれば合った行、無い・どれにも合わないときは全行（合わない作業は運用保守以外として関連契約を探すときだけここに来る。§62.1）。
 * 合った行の契約がすべて存在しない・除外中なら契約は空で、その理由を返す（別の契約に回さない）
 */
function candidatesFor(target: RuleTarget, month: YearMonth, taskName: string): { contracts: Contract[]; reason?: UnmappedReason } {
  const inPeriod = target.entries.filter((e) => ruleCoversMonth(e, month));
  if (inPeriod.length === 0) return { contracts: [], reason: "RULE_OUT_OF_PERIOD" };
  let selected = inPeriod;
  if (!target.byCode && inPeriod.some((e) => hasKeywords(e.cond))) {
    const task = normalizeKeyword(taskName);
    const hits = inPeriod.filter((e) => passes(e.cond, task));
    if (hits.length > 0) selected = hits;
  }
  const seen = new Set<string>();
  const contracts: Contract[] = [];
  for (const e of selected) {
    if (e.contract && !seen.has(e.contract.contractId)) {
      seen.add(e.contract.contractId);
      contracts.push(e.contract);
    }
  }
  contracts.sort(byContractId);
  if (contracts.length > 0) return { contracts };
  return { contracts, reason: selected.some((e) => e.excluded) ? "EXCLUDED_CONTRACT" : "UNKNOWN_CONTRACT" };
}

/** 作業名の案件名（§97）が一致した契約ID → 候補。一致なし = 未登録の案件、すべて除外中・存在しない = その理由 */
function projectCandidates(ids: readonly string[] | null, contractsById: ReadonlyMap<string, Contract>, excludedContracts: ReadonlyMap<string, string>): { contracts: Contract[]; reason?: UnmappedReason } {
  if (!ids) return { contracts: [], reason: "UNREGISTERED_PROJECT" };
  const contracts = ids.map((id) => contractsById.get(id)).filter((c): c is Contract => c !== undefined).sort(byContractId);
  if (contracts.length > 0) return { contracts };
  return { contracts, reason: ids.some((id) => excludedContracts.has(id)) ? "EXCLUDED_CONTRACT" : "UNKNOWN_CONTRACT" };
}

interface AmbiguousAcc {
  customerName: string;
  projectName: string;
  contractIds: Set<string>;
  chosen: string;
  hours: number;
  count: number;
}

/**
 * 作業時間を契約に紐付ける。
 * @param contracts 計算対象の（妥当な）契約。重複・不正契約は呼び出し側で除いておく
 */
export function mapWorklogs(
  worklogs: readonly Worklog[],
  rules: readonly MappingRule[],
  contracts: readonly Contract[],
  /** 不備で除外した契約ID → 理由。指すルールを「存在しない契約」と区別するため */
  excludedContracts: ReadonlyMap<string, string> = new Map(),
  /** 作業名から抜き出した案件名での紐付け（§97）。省略 = 使わない */
  projects?: ProjectMatcher,
): MappingResult {
  const byTask = projects?.enabled === true ? projects : null;
  const warnings: Warning[] = [];
  const contractsById = new Map<string, Contract>();
  for (const c of contracts) contractsById.set(c.contractId, c);
  const ruleIndex = buildRuleIndex(rules, contractsById, warnings, excludedContracts);
  const hasCodeRules = ruleIndex.byCode.size > 0;

  const mappings: WorklogMapping[] = [];
  const assigned: MappingResult["assigned"] = [];
  const unmappedGroups = new Map<string, UnmappedWorklogGroup>();
  const unmappedMembers = new Map<UnmappedWorklogGroup, MemberHoursAcc>();
  /** 通知（§157）用: まとまり → 「社員番号|月」 → 時間・件数・最後の日 */
  const unmappedPersonMonths = new Map<UnmappedWorklogGroup, Map<string, { memberId: string; month: YearMonth; hours: number; count: number; lastDate: ISODate; names?: { customerName: string; projectName: string }; days: Map<string, { date: ISODate; task: string; hours: number }> }>>();
  const ambiguous = new Map<string, AmbiguousAcc>();
  // 同じ (ルール, 月, 作業名) の候補は同じなので覚えておく（10 万行規模で行ごとに探さない）
  const candidateCache = new Map<string, { contracts: Contract[]; reason?: UnmappedReason }>();
  let excludedHours = 0;
  let excludedCount = 0;
  let ignoredCount = 0;

  /** 未紐付けのまとめ方: 作業コード（§92）・作業名から抜き出した案件名（§97）・無ければ作業時間の (顧客名, 案件名) */
  type GroupBy = { code: string } | { taskProject: string } | null;
  /** 契約期間外（OUT_OF_PERIOD）の確認用: まとまり → 月ごとの時間 */
  const unmappedMonths = new Map<UnmappedWorklogGroup, Map<YearMonth, number>>();
  const addPersonMonth = (g: UnmappedWorklogGroup, w: Worklog): void => {
    let byKey = unmappedPersonMonths.get(g);
    if (!byKey) unmappedPersonMonths.set(g, (byKey = new Map()));
    const month = monthOfDate(w.date);
    // 作業コードでまとめたまとまりは人ごとに書いた顧客名・案件名が違うことがある。その人が書いた名前で分ける（ほかのまとめ方は名前が同じ）
    const byCode = g.taskCode !== undefined;
    const k = byCode ? `${w.memberId}\u0000${month}\u0000${w.customerName}\u0000${w.projectName}` : `${w.memberId}\u0000${month}`;
    let acc = byKey.get(k);
    if (acc) {
      acc.hours += w.hours;
      acc.count += 1;
      if (w.date > acc.lastDate) acc.lastDate = w.date as ISODate;
    } else {
      acc = { memberId: w.memberId, month, hours: w.hours, count: 1, lastDate: w.date as ISODate, ...(byCode ? { names: { customerName: w.customerName, projectName: w.projectName } } : {}), days: new Map() };
      byKey.set(k, acc);
    }
    // 日・作業名ごと（通知でどの日のどの作業かを出す）
    const task = (w.task ?? "").trim();
    const dk = `${w.date}\u0000${task}`;
    const d = acc.days.get(dk);
    if (d) d.hours += w.hours;
    else acc.days.set(dk, { date: w.date as ISODate, task, hours: w.hours });
  };
  const addUnmapped = (w: Worklog, reason: UnmappedReason, by: GroupBy, periodOf?: readonly Contract[]): void => {
    const key =
      by && "code" in by
        ? `\u0001${by.code}\u0000${reason}`
        : by
          ? `\u0002${w.customerName}\u0000${normalizeName(by.taskProject)}\u0000${reason}`
          : `${w.customerName}\u0000${w.projectName}\u0000${reason}`;
    const g = unmappedGroups.get(key);
    if (g) {
      g.hours += w.hours;
      g.count += 1;
      if (w.date < g.firstDate) g.firstDate = w.date;
      if (w.date > g.lastDate) g.lastDate = w.date;
      addMemberHours(unmappedMembers.get(g) as MemberHoursAcc, w);
      addPersonMonth(g, w);
      const ms = unmappedMonths.get(g);
      if (ms) ms.set(monthOfDate(w.date), (ms.get(monthOfDate(w.date)) ?? 0) + w.hours);
      // 作業ごとに候補の契約が違うこともある（キーワード・期間つきの行）。全部を並べる
      if (periodOf && g.contracts) {
        for (const c of periodOf) {
          if (!g.contracts.some((x) => x.contractId === c.contractId)) g.contracts.push({ contractId: c.contractId, projectName: c.projectName, startMonth: c.startMonth, endMonth: c.endMonth, ...periodDatesOf(c) });
        }
      }
    } else {
      const group: UnmappedWorklogGroup = {
        customerName: w.customerName,
        projectName: by && "taskProject" in by ? by.taskProject : w.projectName,
        hours: w.hours,
        count: 1,
        firstDate: w.date as ISODate,
        lastDate: w.date as ISODate,
        reason,
        members: [],
      };
      const acc: MemberHoursAcc = new Map();
      addMemberHours(acc, w);
      unmappedMembers.set(group, acc);
      if (by && "code" in by) group.taskCode = (w.taskCode ?? "").trim();
      addPersonMonth(group, w);
      if (by && "taskProject" in by) group.fromTask = true;
      // 契約期間外（§103）: 名前が合った案件の契約期間と、月ごとの時間を持たせる（期間を延ばすのか、作業時間の誤りかを人が決める）
      if (periodOf) {
        group.contracts = periodOf.map((c) => ({ contractId: c.contractId, projectName: c.projectName, startMonth: c.startMonth, endMonth: c.endMonth, ...periodDatesOf(c) }));
        unmappedMonths.set(group, new Map([[monthOfDate(w.date), w.hours]]));
      }
      unmappedGroups.set(key, group);
    }
  };

  for (const w of worklogs) {
    if (typeof w.hours !== "number" || !Number.isFinite(w.hours) || w.hours <= 0) {
      mappings.push({ kind: "ignored", worklog: w, reason: "INVALID_HOURS" });
      ignoredCount++;
      continue;
    }
    if (!isValidISODate(w.date)) {
      mappings.push({ kind: "ignored", worklog: w, reason: "INVALID_DATE" });
      ignoredCount++;
      continue;
    }
    const month = monthOfDate(w.date);
    // 作業コードの行（§92）があれば、顧客名・案件名より先にそれで探す
    const code = hasCodeRules ? normalizeCode(w.taskCode) : "";
    const codeTarget = code !== "" ? ruleIndex.byCode.get(code) : undefined;
    const customer = normalizeName(w.customerName);
    const project = normalizeName(w.projectName);
    // (顧客, 案件) の完全一致 → 無ければ (顧客, "")
    const target = codeTarget ?? (customer === "" ? undefined : (ruleIndex.byName.get(ruleKey(customer, project)) ?? ruleIndex.byName.get(ruleKey(customer, ""))));
    let groupBy: GroupBy = codeTarget ? { code } : null;
    let candidates: { contracts: Contract[]; reason?: UnmappedReason } | undefined;
    if (target) {
      const cacheKey = `${target.key}\u0000${month}\u0000${target.byCode ? "" : w.task}`;
      candidates = candidateCache.get(cacheKey);
      if (!candidates) {
        candidates = candidatesFor(target, month, w.task);
        candidateCache.set(cacheKey, candidates);
      }
    } else {
      // mapping.csv に行が無い: 作業名から抜き出した案件名（§97）で contracts.csv の案件名と完全一致する契約を探す
      const taskProject = byTask ? byTask.extract(w.task) : null;
      if (taskProject === null) {
        if (customer === "") {
          mappings.push({ kind: "excluded", worklog: w, month, reason: "NO_CUSTOMER" });
          excludedHours += w.hours;
          excludedCount++;
        } else {
          mappings.push({ kind: "unmapped", worklog: w, month, reason: "NO_RULE" });
          addUnmapped(w, "NO_RULE", null);
        }
        continue;
      }
      groupBy = { taskProject };
      const cacheKey = `\u0002${normalizeName(taskProject)}`;
      candidates = candidateCache.get(cacheKey);
      if (!candidates) {
        candidates = projectCandidates((byTask as ProjectMatcher).contractIdsFor(taskProject), contractsById, excludedContracts);
        candidateCache.set(cacheKey, candidates);
      }
    }
    if (candidates.reason) {
      mappings.push({ kind: "unmapped", worklog: w, month, reason: candidates.reason });
      addUnmapped(w, candidates.reason, groupBy);
      continue;
    }
    // 契約の開始日・終了日（§181）のある端の月は日付で比べる（開始日より前・終了日より後は契約期間外）
    const inPeriod = candidates.contracts.filter((c) => c.startMonth <= month && month <= c.endMonth && (!c.startDate && !c.endDate ? true : contractCoversDate(c, w.date)));
    if (inPeriod.length === 0) {
      mappings.push({ kind: "unmapped", worklog: w, month, reason: "OUT_OF_PERIOD" });
      addUnmapped(w, "OUT_OF_PERIOD", groupBy, candidates.contracts);
      continue;
    }
    const chosen = inPeriod[0] as Contract; // 契約ID昇順の先頭
    if (inPeriod.length > 1) {
      // 名前の行は従来どおり (顧客, 案件) ごと、作業コードの行はコードごと、作業名の案件名は案件名ごとにまとめる
      const key =
        groupBy && "code" in groupBy
          ? `code\u0000${groupBy.code}\u0000${chosen.contractId}`
          : groupBy
            ? `task\u0000${normalizeName(groupBy.taskProject)}\u0000${chosen.contractId}`
            : `${customer}\u0000${project}\u0000${chosen.contractId}`;
      const acc = ambiguous.get(key);
      if (acc) {
        acc.hours += w.hours;
        acc.count += 1;
        for (const c of inPeriod) acc.contractIds.add(c.contractId);
      } else {
        ambiguous.set(key, {
          customerName: w.customerName,
          projectName: groupBy && "code" in groupBy ? fmt(T.calcWarnings.taskCodeLabel, { code: (w.taskCode ?? "").trim() }) : groupBy ? groupBy.taskProject : w.projectName,
          contractIds: new Set(inPeriod.map((c) => c.contractId)),
          chosen: chosen.contractId,
          hours: w.hours,
          count: 1,
        });
      }
    }
    const m: Extract<WorklogMapping, { kind: "assigned" }> = { kind: "assigned", worklog: w, month, contractId: chosen.contractId };
    mappings.push(m);
    assigned.push(m);
  }

  if (excludedCount > 0) {
    warnings.push({
      code: "EXCLUDED_NO_CUSTOMER",
      message: fmt(T.calcWarnings.excludedNoCustomer, { count: excludedCount, hours: excludedHours }),
      hours: excludedHours,
      count: excludedCount,
    });
  }
  for (const acc of ambiguous.values()) {
    const ids = [...acc.contractIds].sort();
    warnings.push({
      code: "MAPPING_AMBIGUOUS",
      message: fmt(T.calcWarnings.mappingAmbiguous, { customer: acc.customerName, project: acc.projectName, count: acc.count, hours: acc.hours, candidates: ids.join(", "), chosen: acc.chosen }),
      ref: { customerName: acc.customerName, projectName: acc.projectName, contractId: acc.chosen, candidates: ids.join(",") },
      hours: acc.hours,
      count: acc.count,
    });
  }
  const unmapped = [...unmappedGroups.values()];
  for (const g of unmapped) g.members = memberHoursList(unmappedMembers.get(g) as MemberHoursAcc);
  for (const [g, ms] of unmappedMonths) g.months = [...ms].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([month, hours]) => ({ month, hours }));
  for (const g of unmapped) {
    const project = g.taskCode !== undefined ? fmt(T.calcWarnings.taskCodeLabel, { code: g.taskCode }) : g.projectName;
    warnings.push({
      code: "UNMAPPED_WORKLOG",
      message: fmt(T.calcWarnings.unmappedWorklog, { customer: g.customerName, project, count: g.count, hours: g.hours, firstDate: g.firstDate, lastDate: g.lastDate, reason: unmappedReasonLabel(g.reason) }),
      ref: { customerName: g.customerName, projectName: g.projectName, reason: g.reason, ...(g.taskCode !== undefined ? { taskCode: g.taskCode } : {}) },
      hours: g.hours,
      count: g.count,
    });
  }

  const unmappedByMember: UnmappedMemberMonth[] = [];
  unmapped.forEach((g, group) => {
    for (const a of unmappedPersonMonths.get(g)?.values() ?? []) unmappedByMember.push({ group, memberId: a.memberId, month: a.month, hours: Math.round(a.hours * 100) / 100, count: a.count, lastDate: a.lastDate, ...(a.names ?? {}), days: [...a.days.values()].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.task < y.task ? -1 : x.task > y.task ? 1 : 0)).map((d) => ({ ...d, hours: Math.round(d.hours * 100) / 100 })) });
  });

  return { mappings, assigned, unmapped, warnings, excludedHours, ignoredCount, unmappedByMember };
}

/** 未紐付け理由の表示名 */
export function unmappedReasonLabel(reason: UnmappedReason): string {
  switch (reason) {
    case "NO_RULE":
      return T.calcWarnings.reasonNoRule;
    case "RULE_OUT_OF_PERIOD":
      return T.calcWarnings.reasonRuleOutOfPeriod;
    case "OUT_OF_PERIOD":
      return T.calcWarnings.reasonOutOfPeriod;
    case "UNKNOWN_CONTRACT":
      return T.calcWarnings.reasonUnknownContract;
    case "EXCLUDED_CONTRACT":
      return T.calcWarnings.reasonExcludedContract;
    case "UNREGISTERED_PROJECT":
      return T.calcWarnings.reasonUnregisteredProject;
  }
}
