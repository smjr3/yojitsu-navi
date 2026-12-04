/**
 * リソース計画（SPEC §23）の純粋ロジック — マスタ編集画面の「リソース計画」タブから使う
 *
 * リソース計画 = アサイン（assignments.csv）。組織を選び、その組織（配下を含む）のメンバーごとに
 * 月ごとの配分合計（人月）と、期間に掛かるアサイン行を返す。編集中（保存前）のデータで計算する。
 * 人月と時間の換算（§23.2。保存・表示は人月、時間は入力のときだけ）もここに置く。
 */
import { personComparator } from "./order.js";
import { addMonths, isValidYearMonth, monthRange } from "./calendar.js";
import { parseNumberCell } from "./csv.js";
import type { HolidayLookup } from "./calendar.js";
import { endDateOf, firstDayOf, lastDayOf, periodBounds, periodShareAt, startDateOf } from "./periodDates.js";
import { createEffectiveIndex, isLeftRecord, isWorkingAt, leaveKindOf, leftDateOf, memberMonthKey, monthPresenceAt, scopeShareAt, effectiveDateOf, effectiveStartDateOf, teamTreeAt, workedMonthKeys, type MonthPresence } from "./masters.js";
import type { LeaveKind, MemberRecord, OutsidePlan, TeamNode, TeamRecord, YearMonth } from "./types.js";

/** 画面で編集中のアサイン 1 行（rowId はマスタ編集の行 id） */
export interface PlanAssignment {
  rowId: string;
  memberId: string;
  contractId: string;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 開始日・終了日（§123。端の月は営業日で日割り） */
  startDate?: string;
  endDate?: string;
  /** 数値でなければ NaN（合計には 0 として数える） */
  allocation: number;
}

export interface PlanSources {
  teams: readonly TeamRecord[];
  members: readonly MemberRecord[];
  assignments: readonly PlanAssignment[];
  /** 契約 → 担当組織（応援の判定に使う） */
  contractTeams: ReadonlyMap<string, string | null>;
  /** 運用保守以外の予定（§50。不在した月の稼働判定にだけ使う） */
  outsidePlans?: readonly Pick<OutsidePlan, "memberId" | "startMonth" | "endMonth" | "personMonths">[];
  /** 作業時間のある「メンバー|月」（memberMonthKey。§35。不在した月の稼働判定に使う。編集中に不在の月を変えても判定できるよう全部） */
  worklogMonths?: readonly string[];
  /** 祝日（§119 の在籍・不在が切り替わる月の営業日を数える。HolidaySet なら国民の祝日の補完込み）。省略時は土日だけ除く */
  holidays?: HolidayLookup;
}

export interface PlanMemberRow {
  memberId: string;
  /** members に無ければ "" */
  name: string;
  /** 期間内で最後に有効な所属組織（無ければ null） */
  teamId: string | null;
  /** 期間内に選んだ組織（配下を含む）に所属していない＝他組織からの応援 */
  support: boolean;
  /** months と同じ順の配分合計（人月） */
  monthly: number[];
  /** 合計が稼働できる量（capacity。稼働しない月は 1.0）を超える月 */
  overMonths: YearMonth[];
  /** 期間に掛かるアサイン行（契約ID・開始月の順） */
  assignments: PlanAssignment[];
  /** 不在した月（§35。期間の最終月までに不在（退職・休職など）になっていれば その月、在籍中なら null） */
  leftFrom: YearMonth | null;
  /** 不在になった日（§119。leftFrom の月の不在の行の effective_date。無ければその月の 1 日 §185）。在籍中なら null */
  leftDate: string | null;
  /** 不在の種類（§155。期間の最終月までの最後の不在の行）。在籍中なら null */
  leftKind: LeaveKind | null;
  /** 不在した月より後に配分が残っている月（§35。アサインの終了し忘れ） */
  afterLeftMonths: YearMonth[];
  /** months と同じ順の稼働（その月の台帳の行があり、不在していない。月の途中から不在の月は稼働（§185）。復職後は在籍に戻る。§58 の人数 × 1.0） */
  activeMonths: boolean[];
  /**
   * months と同じ順の稼働できる量（人月。§119）。稼働する月は 1、在籍・不在が切り替わる日のある月は在籍の営業日の割合、稼働しない月は 0。
   * グラフの「人数 × 1.0」はこの合計、セルの 1.0 超はこの値（稼働しない月は 1.0）を超えたもの
   */
  capacity: number[];
  /**
   * months と同じ順の、選んだ組織の範囲にいた営業日の割合（§186）。月の途中で範囲に入った・出た月だけ 0〜1、ほかは 1。
   * グラフの「人数 × 1.0」は capacity × teamShare の合計（月の途中の異動は両方の組織に日割りで数える）
   */
  teamShare: number[];
  /** months と同じ順の在籍の営業日（切り替わる日のある月だけ。他は null） */
  presence: (MonthPresence | null)[];
  /** months と同じ順の「計画が入っているべき月」（§116。在籍（不在の行でない）で、その月に選んだ組織か配下に所属。応援の人・所属組織の無い人・入社前・不在は false） */
  planNeededMonths: boolean[];
}

export interface PlanView {
  months: YearMonth[];
  rows: PlanMemberRow[];
  /** 月ごとの組織合計（人月） */
  totals: number[];
}

const EPS = 1e-9;

function overlaps(a: Pick<PlanAssignment, "startMonth" | "endMonth">, from: YearMonth, to: YearMonth): boolean {
  return isValidYearMonth(a.startMonth) && isValidYearMonth(a.endMonth) && a.startMonth <= to && a.endMonth >= from;
}

/**
 * 組織 teamId（null = すべて）のリソース計画
 * - 対象: 期間のいずれかの月に組織か配下に所属していた人 ＋ 組織か配下が担当する契約に期間内の計画がある他組織の人（応援）
 * - 組織の木は月ごとに当時のもの（§5）で判定する
 */
export function planView(src: PlanSources, teamId: string | null, months: readonly YearMonth[]): PlanView {
  const ms = months.filter(isValidYearMonth);
  if (ms.length === 0) return { months: [], rows: [], totals: [] };
  const from = ms[0] as YearMonth;
  const to = ms[ms.length - 1] as YearMonth;
  const memberIdx = createEffectiveIndex(src.members, (m) => m.memberId, (m) => m.effectiveFrom, effectiveDateOf);
  const at = (id: string, m: YearMonth | string) => memberIdx.at(id, m);
  const holidays: HolidayLookup = src.holidays ?? [];
  // 不在した月は計画（アサイン・運用保守以外）か実績があれば稼働とみなす（§35）
  const workedKeys = workedMonthKeys({ assignments: src.assignments, outsidePlans: src.outsidePlans ?? [] });
  for (const k of src.worklogMonths ?? []) workedKeys.add(k);
  const working = (id: string, m: YearMonth) => isWorkingAt(at, id, m, (i, mo) => workedKeys.has(memberMonthKey(i, mo)));
  const scopeAt = new Map<YearMonth, Set<string> | null>();
  for (const m of ms) {
    if (teamId === null) scopeAt.set(m, null);
    else {
      const node = teamTreeAt({ teams: src.teams as TeamRecord[] }, m).tree[teamId];
      scopeAt.set(m, new Set(node ? node.descendantIds : []));
    }
  }
  const inScope = (tid: string | null | undefined, m: YearMonth): boolean => {
    const s = scopeAt.get(m);
    if (s === null) return true;
    return !!tid && !!s && s.has(tid);
  };

  const ids: string[] = [];
  const seen = new Set<string>();
  const support = new Set<string>();
  const add = (id: string) => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  // 所属メンバー（members ファイルの初出順）。不在した月より後（不在した月も計画・実績が無ければ）は所属に数えない（§35）
  // 月の途中で異動した人（§186）は、月の初めの所属でも数える（その月は両方の組織に出す）
  const inTeamAt = (id: string, m: YearMonth) => {
    if (!working(id, m)) return false;
    const last = memberIdx.at(id, m);
    const first = memberIdx.at(id, `${m}-01`);
    if (inScope(last?.teamId, m)) return true;
    if (first === last) return false;
    // 月の初めの所属・月の中で 2 回以上異動した人の間の所属も見る。ただし在籍していた日だけ（不在のまま別の組織に戻った人の前の組織には出さない）
    const activeIn = (r: MemberRecord | null | undefined) => !!r && !isLeftRecord(r) && inScope(r.teamId, m);
    if (activeIn(first)) return true;
    const end = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
    for (let d = 2; d < end; d++) if (activeIn(memberIdx.at(id, `${m}-${String(d).padStart(2, "0")}`))) return true;
    return false;
  };
  for (const id of memberIdx.keys()) {
    if (ms.some((m) => inTeamAt(id, m))) add(id);
  }
  // 応援: 組織の契約に計画がある他組織の人（すべてのときは members に無い人も拾う）
  for (const a of src.assignments) {
    if (!overlaps(a, from, to) || seen.has(a.memberId)) continue;
    const ct = src.contractTeams.get(a.contractId) ?? null;
    const hit = ms.some((m) => a.startMonth <= m && m <= a.endMonth && inScope(ct, m));
    if (hit) {
      if (teamId !== null) support.add(a.memberId);
      add(a.memberId);
    }
  }

  const byMember = new Map<string, PlanAssignment[]>();
  for (const a of src.assignments) {
    if (!seen.has(a.memberId) || !overlaps(a, from, to)) continue;
    const list = byMember.get(a.memberId);
    if (list) list.push(a);
    else byMember.set(a.memberId, [a]);
  }

  // 並び（§168）: 所属の人 → 応援の人、その中は人の基本の順（組織の木の順 → リーダー・社員・パートナー → 社員番号）
  const personCmp = personComparator({ teams: src.teams as TeamRecord[], members: src.members as MemberRecord[] }, to);
  ids.sort((a, b) => Number(support.has(a)) - Number(support.has(b)) || personCmp(a, b));

  const totals = ms.map(() => 0);
  const rows: PlanMemberRow[] = ids.map((memberId) => {
    const list = (byMember.get(memberId) ?? []).slice().sort((x, y) => (x.contractId < y.contractId ? -1 : x.contractId > y.contractId ? 1 : x.startMonth < y.startMonth ? -1 : x.startMonth > y.startMonth ? 1 : 0));
    // 開始日・終了日のある端の月は営業日で日割り（§123）
    const monthly = ms.map((m) => list.reduce((s, a) => (a.startMonth <= m && m <= a.endMonth && Number.isFinite(a.allocation) ? s + a.allocation * periodShareAt(a, m, holidays) : s), 0));
    monthly.forEach((v, i) => (totals[i] = (totals[i] as number) + v));
    let last: MemberRecord | null = null;
    let leftFrom: YearMonth | null = null;
    let leftDate: string | null = null;
    let leftKind: LeaveKind | null = null;
    for (const m of ms) {
      const rec = memberIdx.at(memberId, m);
      if (rec && !isLeftRecord(rec)) last = rec;
      if (isLeftRecord(rec)) {
        if (leftFrom === null) {
          leftFrom = rec!.effectiveFrom;
          leftDate = effectiveStartDateOf(rec!);
        }
        leftKind = leaveKindOf(rec);
      } else if (rec) {
        leftFrom = leftDate = null; // 復職
        leftKind = null;
      }
    }
    // 不在の日は、表示の終わりまでの履歴で最後に続く不在の最初の日（§186。表示の期間で変わらない。メンバー一覧の leftDateOf と同じ）
    if (leftFrom !== null) {
      const upTo = (src.members as MemberRecord[]).filter((r) => r.memberId === memberId && r.effectiveFrom <= to);
      const d = leftDateOf(upTo);
      if (d) {
        leftDate = d;
        leftFrom = d.slice(0, 7);
      }
    }
    if (!last) last = memberIdx.at(memberId, to) ?? null;
    const activeMonths = ms.map((m) => working(memberId, m));
    const presence = ms.map((m, i) => (activeMonths[i] ? monthPresenceAt(at, memberId, m, holidays) : null));
    const capacity = ms.map((_, i) => (activeMonths[i] ? (presence[i] ? presence[i]!.present / presence[i]!.total : 1) : 0));
    const limit = (i: number) => (activeMonths[i] ? (capacity[i] as number) : 1);
    // 月の途中で組織の範囲に入った・出た月は、範囲にいた営業日の割合（§186。人数 × 1.0 の線を日割り）
    const teamShare = ms.map((m) => (teamId === null ? 1 : scopeShareAt(at, memberId, m, (tid) => inScope(tid, m), holidays)));
    return {
      memberId,
      name: last?.name ?? memberIdx.at(memberId, "9999-12")?.name ?? "",
      teamId: last?.teamId ?? null,
      support: support.has(memberId),
      monthly,
      overMonths: ms.filter((_, i) => (monthly[i] as number) > limit(i) + EPS),
      assignments: list,
      leftFrom,
      leftDate,
      leftKind,
      afterLeftMonths: ms.filter((m, i) => (monthly[i] as number) > EPS && isLeftRecord(memberIdx.at(memberId, m)) && !working(memberId, m)),
      activeMonths,
      capacity,
      teamShare,
      presence,
      planNeededMonths: ms.map((m, i) => {
        const rec = memberIdx.at(memberId, m);
        // 不在になる日を書いた月（§119）は、その日より前に在籍していれば対象
        const present = !!rec && (!isLeftRecord(rec) || (rec.effectiveFrom === m && !!effectiveDateOf(rec) && (capacity[i] as number) > EPS));
        // 所属組織の無い人（他部署のヘルプなど。§71）は計画を入れる対象でない。部長など上位の組織の直属は対象（依頼者 11/11）
        return present && !!rec!.teamId && inScope(rec!.teamId, m);
      }),
    };
  });
  return { months: ms, rows, totals };
}

/** 組織の木を表示順（親 → 子）に平らにする（組織の選択肢用） */
export function flattenTeamTree(tree: Readonly<Record<string, TeamNode>>): TeamNode[] {
  const out: TeamNode[] = [];
  const visit = (id: string) => {
    const n = tree[id];
    if (!n) return;
    out.push(n);
    for (const c of n.children) visit(c);
  };
  for (const n of Object.values(tree)) if (n.parentTeamId === null) visit(n.teamId);
  return out;
}

/** 月 m に有効なメンバーの所属組織（無ければ null） */
export function memberTeamAt(members: readonly MemberRecord[], memberId: string, month: YearMonth): string | null {
  return createEffectiveIndex(members, (m) => m.memberId, (m) => m.effectiveFrom, effectiveDateOf).at(memberId, month)?.teamId ?? null;
}

// ---------------------------------------------------------------------------
// §23.2 人月と時間（保存・表示は人月。時間は入力のときだけ）
// ---------------------------------------------------------------------------

/** 小数 4 桁に四捨五入して、末尾の 0 を付けない文字列にする（CSV に書く値） */
export function formatAllocation(value: number): string {
  if (!Number.isFinite(value)) return "";
  const r = Math.round(value * 10000) / 10000;
  return String(Object.is(r, -0) ? 0 : r);
}

/**
 * 入力値（人月 or 時間）を CSV に書く人月の文字列にする。
 * 人月で入れた値はそのまま（入力どおり）。時間は人月に直して小数 4 桁。数値でなければ元の文字列のまま（検証でエラーにする）
 */
export function allocationFromInput(text: string, unit: "personMonth" | "hours", hoursPerMonth: number): string {
  const t = text.normalize("NFKC").trim();
  if (t === "") return "";
  // CSV の読み込み（parseNumberCell）と同じ規則で数値にする。0x10・1e-5 などを画面だけ数値扱いしない
  const n = parseNumberCell(t);
  if (!Number.isFinite(n)) return t;
  if (unit === "personMonth") return t;
  if (!(hoursPerMonth > 0)) return t;
  return formatAllocation(n / hoursPerMonth);
}

/** 人月 → 時間（入力欄の換算表示用。小数 1 桁） */
export function hoursFromAllocation(allocation: number, hoursPerMonth: number): number {
  return Math.round(allocation * hoursPerMonth * 10) / 10;
}

// ---------------------------------------------------------------------------
// §31.3 案件を選んで契約へ割り当てる / §31.4 セルでの月ごとの修正
// ---------------------------------------------------------------------------

/** 案件のキー（顧客名 × 案件名）。画面の候補と保存時の割り当てで同じものを使う */
export function projectKey(customerName: string, projectName: string): string {
  return `${customerName.trim()}\u0001${projectName.trim()}`;
}

export interface ContractPeriod {
  contractId: string;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 契約の開始日・終了日（§181。月の途中から・途中までのときだけ） */
  startDate?: string;
  endDate?: string;
}

export interface MonthSegment {
  contractId: string;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 月の途中で始まる・終わる区間の開始日・終了日（§181。契約が月の途中で切り替わる所と、dates で渡した端。月の初め・終わりなら付けない） */
  startDate?: string;
  endDate?: string;
}

/** 翌日・前日（YYYY-MM-DD） */
function shiftDay(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * 期間 [from, to] の各月を、案件の契約（contracts）へ割り当てて、同じ契約が続く月をまとめる（§31.3）
 * - 月 m を含む契約（複数なら開始月が最も遅いもの）
 * - どれにも入らない月は、m より前に終わった最後の契約、無ければ m より後に始まる最初の契約
 * 契約に開始日・終了日（§181）があるときは日で割り当て、月の途中で契約が切り替わる所で区間を分ける（区間に日付を付ける）。
 * dates（期間の開始日・終了日。§123）もそのときだけ区間の端に付ける（日付の無い契約だけなら付けない。呼び出し側が付ける）。
 * 契約が 0 件・月が不正・from > to なら []
 */
export function contractSegments(contracts: readonly ContractPeriod[], from: YearMonth, to: YearMonth, dates?: { startDate?: string; endDate?: string }): MonthSegment[] {
  const list = contracts.filter((c) => isValidYearMonth(c.startMonth) && isValidYearMonth(c.endMonth) && c.startMonth <= c.endMonth);
  if (list.length === 0 || !isValidYearMonth(from) || !isValidYearMonth(to) || from > to) return [];
  if (list.some((c) => startDateOf(c) || endDateOf(c))) return contractDaySegments(list, from, to, dates);
  const byStart = list.slice().sort((a, b) => (a.startMonth < b.startMonth ? -1 : a.startMonth > b.startMonth ? 1 : a.contractId < b.contractId ? -1 : 1));
  const pick = (m: YearMonth): string => {
    let hit: ContractPeriod | null = null;
    for (const c of byStart) if (c.startMonth <= m && m <= c.endMonth) hit = c;
    if (hit) return hit.contractId;
    let before: ContractPeriod | null = null;
    for (const c of byStart) if (c.endMonth < m && (!before || c.endMonth >= before.endMonth)) before = c;
    if (before) return before.contractId;
    return (byStart.find((c) => c.startMonth > m) ?? (byStart[0] as ContractPeriod)).contractId;
  };
  const out: MonthSegment[] = [];
  for (const m of monthRange(from, to)) {
    const id = pick(m);
    const last = out[out.length - 1];
    if (last && last.contractId === id) last.endMonth = m;
    else out.push({ contractId: id, startMonth: m, endMonth: m });
  }
  return out;
}

/** contractSegments の日の版（開始日・終了日のある契約があるとき。§181）。決め方は月の版と同じで、月の代わりに日で比べる */
function contractDaySegments(list: readonly ContractPeriod[], from: YearMonth, to: YearMonth, dates?: { startDate?: string; endDate?: string }): MonthSegment[] {
  const sd = (dates?.startDate ?? "").trim();
  const ed = (dates?.endDate ?? "").trim();
  const rangeFrom = startDateOf({ startMonth: from, startDate: sd }) ?? firstDayOf(from);
  const rangeTo = endDateOf({ endMonth: to, endDate: ed }) ?? lastDayOf(to);
  if (rangeFrom > rangeTo) return [];
  const spans = list
    .map((c) => ({ id: c.contractId, ...periodBounds(c) }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.id < b.id ? -1 : 1));
  // 区切りの日（契約の最初の日・最後の日の翌日）
  const cuts = new Set<string>([rangeFrom]);
  for (const c of spans) {
    if (c.from > rangeFrom && c.from <= rangeTo) cuts.add(c.from);
    const next = shiftDay(c.to, 1);
    if (next > rangeFrom && next <= rangeTo) cuts.add(next);
  }
  const starts = [...cuts].sort();
  const pick = (d: string): string => {
    let hit: (typeof spans)[number] | null = null;
    for (const c of spans) if (c.from <= d && d <= c.to) hit = c;
    if (hit) return hit.id;
    let before: (typeof spans)[number] | null = null;
    for (const c of spans) if (c.to < d && (!before || c.to >= before.to)) before = c;
    if (before) return before.id;
    return (spans.find((c) => c.from > d) ?? (spans[0] as (typeof spans)[number])).id;
  };
  const pieces: Array<{ id: string; from: string; to: string }> = [];
  starts.forEach((d, i) => {
    const end = i + 1 < starts.length ? shiftDay(starts[i + 1] as string, -1) : rangeTo;
    const id = pick(d);
    const last = pieces[pieces.length - 1];
    if (last && last.id === id) last.to = end;
    else pieces.push({ id, from: d, to: end });
  });
  return pieces.map((p) => {
    const startMonth = p.from.slice(0, 7);
    const endMonth = p.to.slice(0, 7);
    return {
      contractId: p.id,
      startMonth,
      endMonth,
      ...(p.from !== firstDayOf(startMonth) ? { startDate: p.from } : {}),
      ...(p.to !== lastDayOf(endMonth) ? { endDate: p.to } : {}),
    };
  });
}

/**
 * 案件の契約のどれかが期間 [from, to] と 1 か月でも重なるか（§31.6。アサインの案件の候補で「契約期間外」を示す）
 * 月が不正・from > to なら false
 */
export function contractsCover(contracts: readonly ContractPeriod[], from: YearMonth, to: YearMonth): boolean {
  if (!isValidYearMonth(from) || !isValidYearMonth(to) || from > to) return false;
  return contracts.some((c) => isValidYearMonth(c.startMonth) && isValidYearMonth(c.endMonth) && c.startMonth <= c.endMonth && c.startMonth <= to && from <= c.endMonth);
}

export interface AllocationPiece {
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 開始日・終了日（§123。CSV の値。空・省略 = 月の初めから・終わりまで） */
  startDate?: string;
  endDate?: string;
  /** CSV に書く人月の文字列 */
  allocation: string;
}

/** 人月の文字列が 0 か空（その月は計画から外す） */
function isZeroAllocation(text: string): boolean {
  const t = text.trim();
  if (t === "") return true;
  const n = parseNumberCell(t);
  return Number.isFinite(n) && Math.abs(n) < EPS;
}

/**
 * 計画 1 行（[startMonth, endMonth]・配分 allocation）の月 month を value に変える（§31.4）
 * scope "month" = その月だけ、"after" = その月から行の終わりまで。
 * 返すのは書き直した後の行（期間の順）。0 か空の部分は返さない。month が行の外なら元の行のまま
 */
export function editMonthAllocation(row: AllocationPiece, month: YearMonth, value: string, scope: "month" | "after"): AllocationPiece[] {
  if (!isValidYearMonth(month) || month < row.startMonth || month > row.endMonth) return [row];
  const pieces: AllocationPiece[] = [];
  if (row.startMonth < month) pieces.push({ startMonth: row.startMonth, endMonth: addMonths(month, -1), allocation: row.allocation });
  const until = scope === "month" ? month : row.endMonth;
  pieces.push({ startMonth: month, endMonth: until, allocation: value.trim() });
  if (until < row.endMonth) pieces.push({ startMonth: addMonths(until, 1), endMonth: row.endMonth, allocation: row.allocation });
  // 開始日・終了日（§123）は、元の行の端の月を引き継いだ部分に残す
  return pieces.filter((p) => !isZeroAllocation(p.allocation)).map((p) => withEdgeDates(p, row));
}

/** 元の行 row の開始日・終了日を、同じ端の月を持つ部分 p に付ける（§123。月が変わった端の日付は消す） */
function withEdgeDates(p: AllocationPiece, row: AllocationPiece): AllocationPiece {
  const sd = p.startMonth === row.startMonth ? (row.startDate ?? "").trim() : "";
  const ed = p.endMonth === row.endMonth ? (row.endDate ?? "").trim() : "";
  return { startMonth: p.startMonth, endMonth: p.endMonth, allocation: p.allocation, ...(sd ? { startDate: sd } : {}), ...(ed ? { endDate: ed } : {}) };
}

/** 配分の文字列が同じ値か（"0.5" と "0.50" は同じ） */
function sameAllocation(a: string, b: string): boolean {
  const x = parseNumberCell(a.trim());
  const y = parseNumberCell(b.trim());
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) < EPS : a.trim() === b.trim();
}

/**
 * 隣り合い（前の行の終わりの翌月 = 次の行の開始月）、配分が同じ行を 1 行にまとめる（§31.4）
 * rows は同じメンバー・契約の行。返り値は keep（残す行 id → 新しい終了月）と drop（消す行 id）。
 * 残すのは各まとまりの最初の行（期間順）。preferIds にある行（元からある行）があればそちらを残す
 */
export function mergeAdjacent<T extends AllocationPiece & { id: string }>(rows: readonly T[], preferIds: ReadonlySet<string> = new Set()): { keep: Map<string, { startMonth: YearMonth; endMonth: YearMonth; startDate?: string; endDate?: string }>; drop: string[] } {
  const sorted = rows.filter((r) => isValidYearMonth(r.startMonth) && isValidYearMonth(r.endMonth) && r.startMonth <= r.endMonth).slice().sort((a, b) => (a.startMonth < b.startMonth ? -1 : a.startMonth > b.startMonth ? 1 : 0));
  const groups: T[][] = [];
  for (const r of sorted) {
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    // 月の途中で終わる・始まる行（§123）とはまとめない（まとめると日割りの月が丸 1 か月になる）
    if (g && prev && addMonths(prev.endMonth, 1) === r.startMonth && sameAllocation(prev.allocation, r.allocation) && !(prev.endDate ?? "").trim() && !(r.startDate ?? "").trim()) g.push(r);
    else groups.push([r]);
  }
  const keep = new Map<string, { startMonth: YearMonth; endMonth: YearMonth; startDate?: string; endDate?: string }>();
  const drop: string[] = [];
  for (const g of groups) {
    if (g.length < 2) continue;
    const keeper = g.find((r) => preferIds.has(r.id)) ?? (g[0] as T);
    const first = g[0] as T;
    const lastRow = g[g.length - 1] as T;
    const sd = (first.startDate ?? "").trim();
    const ed = (lastRow.endDate ?? "").trim();
    keep.set(keeper.id, { startMonth: first.startMonth, endMonth: lastRow.endMonth, ...(sd ? { startDate: sd } : {}), ...(ed ? { endDate: ed } : {}) });
    for (const r of g) if (r !== keeper) drop.push(r.id);
  }
  return { keep, drop };
}

// ---- 表示する月の範囲（§71） ----

/** リソース計画で表示する月の範囲（両端含む） */
export interface PlanRange {
  from: YearMonth;
  to: YearMonth;
}

/** 範囲の既定: 今月から 12 か月（計画は先の月に入れることが多いため未来寄り） */
export const PLAN_RANGE_DEFAULT_MONTHS = 12;
/** 範囲の最大の月数（表が横に長くなりすぎないように） */
export const PLAN_RANGE_MAX_MONTHS = 24;

function rangeLength(r: PlanRange): number {
  return monthRange(r.from, r.to).length;
}

/** 既定の範囲（基準月から 12 か月） */
export function defaultPlanRange(asOfMonth: YearMonth): PlanRange {
  return { from: asOfMonth, to: addMonths(asOfMonth, PLAN_RANGE_DEFAULT_MONTHS - 1) };
}

/** 開始月を変える。終了月はそのまま（開始より前なら同じ月数を保って後ろへ、最大の月数を超えたら縮める） */
export function setPlanRangeFrom(r: PlanRange, from: YearMonth): PlanRange {
  if (!isValidYearMonth(from)) return r;
  let to = r.to;
  if (to < from) to = addMonths(from, rangeLength(r) - 1);
  if (monthRange(from, to).length > PLAN_RANGE_MAX_MONTHS) to = addMonths(from, PLAN_RANGE_MAX_MONTHS - 1);
  return { from, to };
}

/** 終了月を変える。開始月はそのまま（終了より後なら同じ月数を保って前へ、最大の月数を超えたら縮める） */
export function setPlanRangeTo(r: PlanRange, to: YearMonth): PlanRange {
  if (!isValidYearMonth(to)) return r;
  let from = r.from;
  if (from > to) from = addMonths(to, -(rangeLength(r) - 1));
  if (monthRange(from, to).length > PLAN_RANGE_MAX_MONTHS) from = addMonths(to, -(PLAN_RANGE_MAX_MONTHS - 1));
  return { from, to };
}

/** 範囲を n か月ずらす（月数はそのまま） */
export function shiftPlanRange(r: PlanRange, n: number): PlanRange {
  return { from: addMonths(r.from, n), to: addMonths(r.to, n) };
}

/** 月 m が入るように範囲をずらす（入っていればそのまま。月数はそのまま） */
export function planRangeIncluding(r: PlanRange, m: YearMonth): PlanRange {
  if (!isValidYearMonth(m) || (r.from <= m && m <= r.to)) return r;
  const len = rangeLength(r);
  return m < r.from ? { from: m, to: addMonths(m, len - 1) } : { from: addMonths(m, -(len - 1)), to: m };
}

/**
 * ブラウザに覚える形「開始の基準月からのずれ:月数」（例 "0:12"）。基準月が進むと範囲も一緒に進む
 */
export function serializePlanRange(r: PlanRange, asOfMonth: YearMonth): string {
  const offset = r.from >= asOfMonth ? monthRange(asOfMonth, r.from).length - 1 : -(monthRange(r.from, asOfMonth).length - 1);
  return `${offset}:${rangeLength(r)}`;
}

/** serializePlanRange の逆。読めなければ既定の範囲 */
export function parsePlanRange(text: string | null | undefined, asOfMonth: YearMonth): PlanRange {
  const m = /^(-?\d{1,3}):(\d{1,2})$/.exec(String(text ?? ""));
  if (!m) return defaultPlanRange(asOfMonth);
  const offset = Number(m[1]);
  const len = Number(m[2]);
  if (len < 1 || len > PLAN_RANGE_MAX_MONTHS || Math.abs(offset) > 120) return defaultPlanRange(asOfMonth);
  const from = addMonths(asOfMonth, offset);
  return { from, to: addMonths(from, len - 1) };
}

/** 開始月・終了月の選択肢: データの最初の月（2 年前より前なら 2 年前）〜 3 年先。表示中の範囲は必ず含める */
export function planRangeOptions(asOfMonth: YearMonth, minMonth: YearMonth | null | undefined, r: PlanRange): YearMonth[] {
  const twoYearsAgo = addMonths(asOfMonth, -24);
  let first = minMonth && isValidYearMonth(minMonth) && minMonth > twoYearsAgo ? minMonth : twoYearsAgo;
  if (first > asOfMonth) first = asOfMonth;
  let last = addMonths(asOfMonth, 36);
  if (r.from < first) first = r.from;
  if (r.to > last) last = r.to;
  return monthRange(first, last);
}

/**
 * ワンクリック調整（§173）: 1 つの作業の人月を増減して、その人のその月の合計を上限（limit。§119）にちょうど合わせる。
 * value = その作業の今の人月（行の値。日割り前）、share = その月に掛かる割合（開始日・終了日のある端の月は 1 未満。§123）、
 * total = その月の合計（日割り後）。超過が作業の人月より大きければ 0（その月の計画から外す）。
 * 返すのは新しい人月（小数 10 桁で丸める。浮動小数の誤差で 1.0 に届かないのを防ぐ）。変わらない・増減できないときは null
 */
export function fitAllocation(value: number, share: number, total: number, limit: number): number | null {
  if (![value, share, total, limit].every(Number.isFinite) || share <= EPS) return null;
  const diff = limit - total;
  if (Math.abs(diff) < EPS) return null;
  const raw = value + diff / share;
  const next = raw < 1e-6 ? 0 : Math.round(raw * 1e10) / 1e10;
  return Math.abs(next - value) < EPS ? null : next;
}
