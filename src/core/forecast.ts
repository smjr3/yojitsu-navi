/**
 * 着地見込み（SPEC §10・§54）— 契約ごと、全方式
 *
 * 対象の月（target）は既定で asOf の年度。画面では選択中の期間（§54）、案件詳細では契約の全期間（案件終了時点の着地）。
 * 見積りの材料（平均の基礎・リソース計画の明細）は対象の月に依らないので、Model に持たせて画面で対象を変えて計算し直す。
 */
import { fiscalYearMonths, fiscalYearOf, monthRange, type HolidayLookup } from "./calendar.js";
import { countedPlans } from "./absentPlans.js";
import { contractCoversDate, periodShareAt } from "./periodDates.js";
import { roundYen } from "./cost.js";
import { monthRateFor, type MasterIndex } from "./masters.js";
import type { MonthHours } from "./monthHours.js";
import type { Assignment, AssignmentForecastLine, AssignmentPlan, Config, Contract, ContractMonth, Forecast, ForecastBreakdown, ForecastMethod, YearMonth } from "./types.js";

export const FORECAST_METHODS: readonly ForecastMethod[] = ["assignment", "recent3", "recent12", "all"];

/** recent12 方式で平均する月数（固定。recent3 の月数は config の forecastRecentMonths） */
export const RECENT12_MONTHS = 12;

export interface ForecastContext {
  asOfMonth: YearMonth;
  config: Pick<Config, "fiscalYearStartMonth" | "forecastRecentMonths">;
  masters: MasterIndex;
  /** 月の稼働時間（1.0 人月の時間 = 営業日数 × 1 日の時間。§114） */
  monthHours: MonthHours;
  /** 全契約のアサイン（契約IDで絞って使う） */
  assignments: readonly Assignment[];
  /** 祝日（開始日・終了日のある端の月の日割り。§123）。省略時は土日だけ除く */
  holidays?: HolidayLookup;
}

/** 対象の月を変えて計算し直すのに要る設定（Model の meta・config から取れる） */
export interface ForecastBasis {
  asOfMonth: YearMonth;
  fiscalYear: number;
  forecastRecentMonths: number;
}

/**
 * リソース計画（assignment 方式）の明細を、asOf 月から契約の終了月まで前もって作る。
 * 月ごとに、該当アサインの allocation × 月の稼働時間（営業日数 × 1 日の時間。§114）× 当月単価（円に丸める）。
 */
export function assignmentPlanOf(ctx: ForecastContext, contract: Contract): AssignmentPlan {
  const assignments = ctx.assignments.filter((a) => a.contractId === contract.contractId);
  const lines: AssignmentForecastLine[] = [];
  const from = ctx.asOfMonth > contract.startMonth ? ctx.asOfMonth : contract.startMonth;
  if (assignments.length > 0 && from <= contract.endMonth) {
    // 不在の期間（§207）と契約期間の外の日（§208）は数えない。入力した行があるか（hasAssignments）は元の行で見る
    const counted = countedPlans(assignments, ctx.masters, contract);
    for (const month of monthRange(from, contract.endMonth)) {
      for (const a of counted) {
        if (!(a.startMonth <= month && month <= a.endMonth)) continue;
        if (!Number.isFinite(a.allocation)) continue;
        // 月の途中で単価が変わる月は、アサインの期間に入る営業日の単価で重み付け（§186）
        const rate = monthRateFor(ctx.masters, a.memberId, month, ctx.holidays ?? [], (d) => contractCoversDate(a, d));
        // 開始日・終了日のある端の月は営業日で日割り（§123）
        const allocation = a.allocation * periodShareAt(a, month, ctx.holidays ?? []);
        const hours = allocation * ctx.monthHours(month);
        lines.push({ month, memberId: a.memberId, allocation, hours, hourlyRate: rate.hourlyRate, amount: roundYen(hours * rate.hourlyRate) });
      }
    }
  }
  return { hasAssignments: assignments.length > 0, lines };
}

/**
 * 対象の月（targetMonths）を指定した着地見込み。Model だけで計算できる（画面で期間を変えたときに使う）。
 * months は契約の全月、plan は assignmentPlanOf の結果。対象のうち契約期間内の月だけを数える。
 */
export function forecastForMonths(
  basis: ForecastBasis,
  contract: Contract,
  months: readonly ContractMonth[],
  plan: AssignmentPlan,
  method: ForecastMethod,
  targetMonths: readonly YearMonth[],
): Forecast {
  const byMonth = new Map<YearMonth, ContractMonth>();
  for (const cm of months) byMonth.set(cm.month, cm);

  const contractMonthsInTarget = targetMonths.filter((m) => contract.startMonth <= m && m <= contract.endMonth);
  const actualMonths = contractMonthsInTarget.filter((m) => m < basis.asOfMonth);
  const remainingMonths = contractMonthsInTarget.filter((m) => m >= basis.asOfMonth);
  const targetBudget = sum(contractMonthsInTarget.map((m) => byMonth.get(m)?.budget ?? 0));
  const actualCost = sum(actualMonths.map((m) => byMonth.get(m)?.cost ?? 0));

  const breakdown: ForecastBreakdown = {
    method,
    fiscalYear: basis.fiscalYear,
    targetMonths: [...targetMonths],
    contractMonthsInTarget,
    actualMonths,
    remainingMonths,
    actualCost,
    averageBasisMonths: [],
    averageMonthlyCost: 0,
    assignmentLines: [],
    remainingCost: 0,
    noActuals: false,
    noAssignments: false,
  };

  if (contractMonthsInTarget.length > 0) {
    if (method === "assignment") {
      applyAssignmentMethod(plan, remainingMonths, breakdown);
    } else {
      applyAverageMethod(basis, months, remainingMonths, method, breakdown);
    }
  }

  // 工数以外の費用（§198）は平均で伸ばさず、残り月に登録済みの額（今日より先の分も含む）をそのまま足す
  const otherRemaining = remainingMonths.map((m) => ({ month: m, amount: byMonth.get(m)?.otherScheduled ?? 0 })).filter((x) => x.amount !== 0);
  if (otherRemaining.length > 0 || months.some((cm) => cm.otherCost !== undefined || cm.otherScheduled !== undefined)) {
    breakdown.laborRemainingCost = breakdown.remainingCost;
    breakdown.otherRemaining = otherRemaining;
    breakdown.remainingCost += sum(otherRemaining.map((x) => x.amount));
  }
  const forecastCost = actualCost + breakdown.remainingCost;
  const forecastGrossProfit = targetBudget - forecastCost;
  const isDeficit = forecastGrossProfit < 0;
  // 利益（§199）: 予算（工数の見積り）に利益を乗せた「予算 ＋ 利益」を超えて着地すれば赤字見込み、予算だけ超えるなら予実超過
  const hasProfit = months.some((cm) => cm.profit !== undefined);
  const targetProfit = hasProfit ? sum(contractMonthsInTarget.map((m) => byMonth.get(m)?.profit ?? 0)) : 0;
  return {
    contractId: contract.contractId,
    fiscalYear: basis.fiscalYear,
    method,
    targetBudget,
    forecastCost,
    forecastGrossProfit,
    isDeficit,
    ...(hasProfit ? { targetProfit, isLoss: forecastGrossProfit + targetProfit < 0, isProfitShort: isDeficit && forecastGrossProfit + targetProfit >= 0 } : {}),
    breakdown,
  };
}

/** 全方式の着地見込み（対象の月を指定） */
export function forecastAllMethodsForMonths(
  basis: ForecastBasis,
  contract: Contract,
  months: readonly ContractMonth[],
  plan: AssignmentPlan,
  targetMonths: readonly YearMonth[],
): Record<ForecastMethod, Forecast> {
  return {
    assignment: forecastForMonths(basis, contract, months, plan, "assignment", targetMonths),
    recent3: forecastForMonths(basis, contract, months, plan, "recent3", targetMonths),
    recent12: forecastForMonths(basis, contract, months, plan, "recent12", targetMonths),
    all: forecastForMonths(basis, contract, months, plan, "all", targetMonths),
  };
}

/** 契約の着地見込みを 1 方式ぶん計算する（対象 = asOf の年度）。months は契約の全月（期間外の月は含まない） */
export function forecastContract(ctx: ForecastContext, contract: Contract, months: readonly ContractMonth[], method: ForecastMethod): Forecast {
  const fiscalYear = fiscalYearOf(ctx.asOfMonth, ctx.config.fiscalYearStartMonth);
  const basis: ForecastBasis = { asOfMonth: ctx.asOfMonth, fiscalYear, forecastRecentMonths: ctx.config.forecastRecentMonths };
  return forecastForMonths(basis, contract, months, assignmentPlanOf(ctx, contract), method, fiscalYearMonths(fiscalYear, ctx.config.fiscalYearStartMonth));
}

/**
 * recent3 / recent12 / all: 契約期間内で asOf 月より前の月（年度をまたいでよい）の原価平均 × 残り月数。
 * recent3 は直近 forecastRecentMonths か月、recent12 は直近 12 か月、all は契約開始からの全月。
 * 月数に満たなければある分で平均、基礎月 0 → 平均 0・noActuals。
 */
function applyAverageMethod(
  basis: ForecastBasis,
  months: readonly ContractMonth[],
  remainingMonths: readonly YearMonth[],
  method: "recent3" | "recent12" | "all",
  breakdown: ForecastBreakdown,
): void {
  const past = months.filter((cm) => cm.month < basis.asOfMonth).sort((a, b) => (a.month < b.month ? -1 : 1));
  const n = method === "recent3" ? basis.forecastRecentMonths : method === "recent12" ? RECENT12_MONTHS : past.length;
  const used = past.slice(Math.max(0, past.length - n));
  breakdown.averageBasisMonths = used.map((cm) => cm.month);
  if (used.length === 0) {
    breakdown.noActuals = true;
    breakdown.averageMonthlyCost = 0;
    breakdown.remainingCost = 0;
    return;
  }
  // 平均は作業時間の実績だけ（工数以外の費用は月の増減が大きく、登録済みの額を別に足す。§198）
  breakdown.averageMonthlyCost = sum(used.map((cm) => cm.cost - (cm.otherCost ?? 0))) / used.length;
  breakdown.remainingCost = roundYen(breakdown.averageMonthlyCost * remainingMonths.length);
}

/** assignment: 残り月のリソース計画の明細（前もって作ったもの）を合計 */
function applyAssignmentMethod(plan: AssignmentPlan, remainingMonths: readonly YearMonth[], breakdown: ForecastBreakdown): void {
  if (!plan.hasAssignments) {
    breakdown.noAssignments = true;
    breakdown.remainingCost = 0;
    return;
  }
  const remaining = new Set(remainingMonths);
  breakdown.assignmentLines = plan.lines.filter((l) => remaining.has(l.month)).map((l) => ({ ...l }));
  breakdown.remainingCost = sum(breakdown.assignmentLines.map((l) => l.amount));
}

/** 全方式の着地見込み（対象 = asOf の年度） */
export function forecastAllMethods(ctx: ForecastContext, contract: Contract, months: readonly ContractMonth[]): Record<ForecastMethod, Forecast> {
  return {
    assignment: forecastContract(ctx, contract, months, "assignment"),
    recent3: forecastContract(ctx, contract, months, "recent3"),
    recent12: forecastContract(ctx, contract, months, "recent12"),
    all: forecastContract(ctx, contract, months, "all"),
  };
}

function sum(values: readonly number[]): number {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
