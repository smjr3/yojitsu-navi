/**
 * 工数以外の費用（外注費・部材費など。SPEC §198）
 *
 * 予算枠（expense-budgets.csv）と実績（expenses.csv）は同じ形の行。
 *  - 終了日が空なら開始日の月に一括、あれば開始日〜終了日の営業日で月に按分する（予算 §118 と同じ割り方。端数は最後の月）
 *  - 実績は今日（asOf）までの分だけ。今日より先の分は着地見込みにだけ入る（作業時間の §178 と同じ考え）
 *  - 案件の期間の外の月に入る分は数えない（データ確認の確認要求で知らせる）
 * 実績は ContractMonth.costs の種類（expense:<種類>）に入り、合計 cost・残予算・超過見込みに効く。
 */
import { isValidISODate, monthOfDate, toHolidaySet, isBusinessDay, type HolidayLookup } from "./calendar.js";
import { compareText } from "./order.js";
import { endDateOf, firstDayOf, lastDayOf, startDateOf, type DatedPeriod } from "./periodDates.js";
import type { CostTypeDef, Expense, ExpenseLine, ISODate, YearMonth } from "./types.js";

/** 実績の種類 ID の頭（config.costTypes の labor などと区別する） */
export const EXPENSE_COST_PREFIX = "expense:";

/** 費用の種類（行の値）→ 実績の種類 ID */
export function expenseCostTypeId(type: string): string {
  return `${EXPENSE_COST_PREFIX}${type.trim()}`;
}

/** 実績の種類 ID が工数以外の費用か */
export function isExpenseCostType(id: string): boolean {
  return id.startsWith(EXPENSE_COST_PREFIX);
}

/** 行が計算に使えるか（形式の誤りはデータ確認のエラー。ここでは数えない） */
export function isUsableExpense(e: Expense): boolean {
  if (e.contractId.trim() === "" || e.type.trim() === "") return false;
  if (!isValidISODate(e.startDate.trim())) return false;
  const end = e.endDate.trim();
  if (end !== "" && (!isValidISODate(end) || end < e.startDate.trim())) return false;
  return Number.isFinite(e.amount) && Number.isInteger(e.amount);
}

/** 予算枠・実績に出てくる種類（名前の順）。config.costTypes の後ろに足す */
export function expenseTypesOf(rows: ReadonlyArray<readonly Expense[] | undefined>): string[] {
  const set = new Set<string>();
  for (const list of rows) for (const e of list ?? []) if (isUsableExpense(e)) set.add(e.type.trim());
  return [...set].sort(compareText);
}

/** config.costTypes に費用の種類を足したもの（作業時間などの既存の種類が先） */
export function withExpenseCostTypes(costTypes: readonly CostTypeDef[], types: readonly string[]): CostTypeDef[] {
  const out = [...costTypes];
  const ids = new Set(out.map((t) => t.id));
  for (const t of types) {
    const id = expenseCostTypeId(t);
    if (!ids.has(id)) out.push({ id, label: t });
  }
  return out;
}

/** 1 行を月に割ったもの */
export interface ExpenseSlice {
  month: YearMonth;
  /** この月に入る額 */
  amount: number;
  /** そのうち今日（asOf）までの分 */
  actual: number;
}

/**
 * 1 行を月に割る。終了日が空・開始日と同じなら開始日の月に一括（開始日が今日より先なら実績 0）。
 * 期間があれば営業日で按分（期間に営業日が無ければ暦日）。月の中の今日までの分も営業日の割合（切り捨て。月の最後の日が過ぎたら全額）
 */
export function splitExpense(e: Expense, asOf: ISODate, holidays: HolidayLookup): ExpenseSlice[] {
  if (!isUsableExpense(e)) return [];
  const start = e.startDate.trim();
  const end = e.endDate.trim() || start;
  if (end === start) return [{ month: monthOfDate(start), amount: e.amount, actual: start <= asOf ? e.amount : 0 }];
  const set = toHolidaySet(holidays);
  const all = daysBetween(start, end);
  const biz = all.filter((d) => isBusinessDay(d, set));
  const days = biz.length > 0 ? biz : all;
  const byMonth = new Map<YearMonth, { days: number; past: number }>();
  for (const d of days) {
    const m = monthOfDate(d);
    const acc = byMonth.get(m) ?? { days: 0, past: 0 };
    acc.days += 1;
    if (d <= asOf) acc.past += 1;
    byMonth.set(m, acc);
  }
  const months = [...byMonth.keys()].sort();
  const total = days.length;
  const base = months.map((m) => Math.trunc((e.amount * byMonth.get(m)!.days) / total));
  const remainder = e.amount - base.reduce((a, b) => a + b, 0);
  return months.map((month, i) => {
    const amount = i === months.length - 1 ? base[i]! + remainder : base[i]!;
    const { days: n, past } = byMonth.get(month)!;
    const actual = past >= n ? amount : Math.trunc((amount * past) / n);
    return { month, amount, actual };
  });
}

/** 契約の期間（日付）。DatedPeriod に契約ID を付けたもの */
export interface ExpenseContractPeriod extends DatedPeriod {
  contractId: string;
}

/**
 * 期間の行（終了日あり）が案件の更新（契約の切り替わり）をまたぐとき、契約ごとの行に分ける（§198）。
 * 金額は、各契約に入る日（営業日。無ければ暦日）の数で按分（円未満切り捨て・端数は最後の行）。どの契約にも入らない日は数えない。
 * 一括の行・1 つの契約に収まる行・どの契約にも掛からない行は null（呼び出し側が 1 つの契約を選ぶ）。
 */
export function splitExpenseByContracts<E extends { startDate: string; endDate: string; amount: number }>(e: E, contracts: readonly ExpenseContractPeriod[], holidays: HolidayLookup): Array<E & { contractId: string }> | null {
  const start = String(e.startDate ?? "").trim();
  const end = String(e.endDate ?? "").trim();
  if (!isValidISODate(start) || !isValidISODate(end) || end <= start || !Number.isInteger(e.amount)) return null;
  const set = toHolidaySet(holidays);
  const segs: Array<{ contractId: string; from: ISODate; to: ISODate; days: number }> = [];
  for (const c of [...contracts].sort((a, b) => (a.startMonth < b.startMonth ? -1 : a.startMonth > b.startMonth ? 1 : 0))) {
    const cFrom = startDateOf(c) ?? firstDayOf(c.startMonth);
    const cTo = endDateOf(c) ?? lastDayOf(c.endMonth);
    const from = start > cFrom ? start : cFrom;
    const to = end < cTo ? end : cTo;
    if (from > to) continue;
    const all = daysBetween(from, to);
    const biz = all.filter((d) => isBusinessDay(d, set)).length;
    segs.push({ contractId: c.contractId, from, to, days: biz > 0 ? biz : all.length });
  }
  if (segs.length < 2) return null;
  const total = segs.reduce((a, x) => a + x.days, 0);
  const base = segs.map((x) => Math.trunc((e.amount * x.days) / total));
  const remainder = e.amount - base.reduce((a, b) => a + b, 0);
  return segs.map((x, i) => ({ ...e, contractId: x.contractId, startDate: x.from, endDate: x.to === x.from ? "" : x.to, amount: i === segs.length - 1 ? base[i]! + remainder : base[i]! }));
}

function daysBetween(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`).getTime();
  while (d.getTime() <= last) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** 案件 × 月の費用（buildModel が ContractMonth に入れる材料） */
export interface ExpenseMonth {
  /** 種類 → 実績（今日まで） */
  actualByType: Map<string, number>;
  /** 実績の合計（今日まで） */
  actual: number;
  /** 登録済みの合計（今日より先も含む） */
  scheduled: number;
  lines: ExpenseLine[];
  /** 種類 → 予算枠 */
  budgets: Map<string, number>;
}

/** 案件ID → 月 → 費用。案件の期間に関係なく、行の日付の月に置く（期間外は使う側が捨てる） */
export function indexExpenses(input: { expenses?: readonly Expense[]; expenseBudgets?: readonly Expense[] }, asOf: ISODate, holidays: HolidayLookup): Map<string, Map<YearMonth, ExpenseMonth>> {
  const index = new Map<string, Map<YearMonth, ExpenseMonth>>();
  const cell = (contractId: string, month: YearMonth): ExpenseMonth => {
    let byMonth = index.get(contractId);
    if (!byMonth) index.set(contractId, (byMonth = new Map()));
    let em = byMonth.get(month);
    if (!em) byMonth.set(month, (em = { actualByType: new Map(), actual: 0, scheduled: 0, lines: [], budgets: new Map() }));
    return em;
  };
  for (const e of input.expenses ?? []) {
    const type = e.type.trim();
    for (const s of splitExpense(e, asOf, holidays)) {
      const em = cell(e.contractId.trim(), s.month);
      em.actualByType.set(type, (em.actualByType.get(type) ?? 0) + s.actual);
      em.actual += s.actual;
      em.scheduled += s.amount;
      em.lines.push({ type, startDate: e.startDate.trim(), endDate: e.endDate.trim(), vendor: e.vendor.trim(), note: e.note, total: e.amount, amount: s.amount, actual: s.actual });
    }
  }
  for (const e of input.expenseBudgets ?? []) {
    const type = e.type.trim();
    // 予算枠は今日より先の分も枠（実績・先の分を分けない）
    for (const s of splitExpense(e, asOf, holidays)) {
      const em = cell(e.contractId.trim(), s.month);
      em.budgets.set(type, (em.budgets.get(type) ?? 0) + s.amount);
    }
  }
  return index;
}

/** 費用の種類ごとの予実（案件詳細の表。§198） */
export interface ExpenseTypeSummary {
  type: string;
  /** 予算枠（期間の月の合計） */
  budget: number;
  /** 実績（今日まで） */
  actual: number;
  /** 着地見込み = 登録済みの額（今日より先の分も含む） */
  forecast: number;
  /** 予算枠が無い（予算に積んでいない突発の費用） */
  unplanned: boolean;
  /** 消化率 = 実績 ÷ 予算枠（枠 0 のとき null） */
  burnRate: number | null;
  /** 着地見込みが予算枠を超える（予算枠のある種類だけ） */
  overBudget: boolean;
}

/**
 * 期間の月（months）の費用を種類ごとにまとめる。並びは予算枠のある種類（名前の順）→ 予定外（名前の順）
 */
export function summarizeExpenses(months: ReadonlyArray<{ month: YearMonth; expenseLines?: readonly ExpenseLine[]; expenseBudgets?: Record<string, number> }>, period?: { from: YearMonth; to: YearMonth }): ExpenseTypeSummary[] {
  const acc = new Map<string, { budget: number; actual: number; forecast: number }>();
  const get = (t: string) => {
    let a = acc.get(t);
    if (!a) acc.set(t, (a = { budget: 0, actual: 0, forecast: 0 }));
    return a;
  };
  for (const cm of months) {
    if (period && (cm.month < period.from || cm.month > period.to)) continue;
    for (const l of cm.expenseLines ?? []) {
      const a = get(l.type);
      a.actual += l.actual;
      a.forecast += l.amount;
    }
    for (const [t, v] of Object.entries(cm.expenseBudgets ?? {})) get(t).budget += v;
  }
  return [...acc.entries()]
    .map(([type, a]) => ({
      type,
      ...a,
      unplanned: a.budget === 0,
      burnRate: a.budget !== 0 ? a.actual / a.budget : null,
      overBudget: a.budget !== 0 && a.forecast > a.budget,
    }))
    .sort((x, y) => Number(x.unplanned) - Number(y.unplanned) || compareText(x.type, y.type));
}

/**
 * 計算基準日を置き換えた月（§75 の rebaseModel）: 工数以外の費用の「今日までの分」を新しい asOf で数え直す。
 * 行の金額・日付は月の行（expenseLines）に残っているので、その日にビルドした Model と同じ値になる。費用の無い月はそのまま返す
 */
export function rebaseExpenseMonth<M extends { month: YearMonth; costs: Record<string, number>; cost: number; budget: number; grossProfit: number; otherCost?: number; expenseLines?: ExpenseLine[] }>(cm: M, asOf: ISODate, holidays: HolidayLookup): M {
  const lines = cm.expenseLines;
  if (!lines || lines.length === 0) return cm;
  let changed = false;
  const next = lines.map((l) => {
    const slice = splitExpense({ contractId: "-", type: l.type, startDate: l.startDate, endDate: l.endDate, amount: l.total, vendor: "", note: "" }, asOf, holidays).find((s) => s.month === cm.month);
    const actual = slice ? slice.actual : l.actual;
    if (actual !== l.actual) changed = true;
    return actual === l.actual ? l : { ...l, actual };
  });
  if (!changed) return cm;
  const costs = { ...cm.costs };
  for (const l of lines) costs[expenseCostTypeId(l.type)] = (costs[expenseCostTypeId(l.type)] ?? 0) - l.actual;
  for (const l of next) costs[expenseCostTypeId(l.type)] = (costs[expenseCostTypeId(l.type)] ?? 0) + l.actual;
  const otherCost = next.reduce((a, l) => a + l.actual, 0);
  const cost = cm.cost - (cm.otherCost ?? 0) + otherCost;
  return { ...cm, costs, cost, grossProfit: cm.budget - cost, otherCost, expenseLines: next };
}
