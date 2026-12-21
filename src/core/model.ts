/**
 * 計算コアの入口: Dataset → Model（SPEC 全体）
 *
 * 純粋関数。同じ Dataset と asOf からは常に同じ Model が得られる
 * （meta.generatedAt のみ options.generatedAt で固定できる）。
 */
import { withoutAbsentPlans } from "./absentPlans.js";
import { budgetSchedule, partitionContracts } from "./budget.js";
import { addMonths, businessDaysInMonth, isValidISODate, isValidYearMonth, monthOfDate, monthRange, fiscalYearMonths, fiscalYearOf } from "./calendar.js";
import { HolidaySet } from "./holidays.js";
import { computeMonthCost, createLaborProvider, indexWorklogs, type CostProvider } from "./cost.js";
import { expenseCostTypeId, expenseTypesOf, indexExpenses, withExpenseCostTypes } from "./expenses.js";
import { assignmentPlanOf, forecastAllMethodsForMonths, type ForecastContext } from "./forecast.js";
import { mapWorklogs, type WorklogMapping } from "./mapping.js";
import { customerKey } from "./customers.js";
import { createTaskNameExtractor } from "./taskFromName.js";
import { projectMatcherFor } from "./projectFromTask.js";
import { findTaskCodeIssues, taskCodeWarnings } from "./taskCodes.js";
import { createMasterIndex, memberAt, teamTreeAt, workedMonthKeys, type MasterIndex } from "./masters.js";
import { buildMemberMonths } from "./members.js";
import { futureWorkOf } from "./futureWork.js";
import { createMonthHours } from "./monthHours.js";
import { dataThroughOf, lastFinalMonth, monthStatus, type StatusContext } from "./status.js";
import { buildWorkRows, createTaskClassifier, isOutsideWorklog, keywordUnmatchedGroups, outsideInputs, planOutsideTypes, unclassifiedTaskWarnings } from "./workTypes.js";
import type { Contract, ContractMonth, ContractResult, Dataset, ISODate, Model, UnknownMemberWork, Warning, WorklogEntry, YearMonth } from "./types.js";
import { T, fmt } from "../i18n/index.js";

export interface BuildModelOptions {
  /** 計算基準日 */
  asOf: ISODate;
  /** 計算基準日を固定したか（meta.asOfFixed に入れる。§75） */
  asOfFixed?: boolean;
  /** meta.generatedAt に入れる値。省略時は現在時刻（決定的にしたい場合は指定する） */
  generatedAt?: string;
  /** 追加の原価プロバイダ（labor 以外）。labor は常に組み込まれる */
  extraProviders?: (masters: MasterIndex) => CostProvider[];
}

/** Dataset から Model を組み立てる */
export function buildModel(input: Dataset, options: BuildModelOptions): Model {
  if (!isValidISODate(options.asOf)) throw new RangeError(`asOf が不正な日付です: ${options.asOf}`);
  const asOf = options.asOf;
  // 今日より後の日付の作業時間は数えない（§178）。元のデータは変えず、計算に使う行だけを選ぶ（警告も出さない）
  const dataset = withoutFutureWorklogs(input, asOf);
  const asOfMonth = monthOfDate(asOf);
  // 工数以外の費用（§198）の種類は、作業時間などの実績の種類の後ろに足す（表の「列」に種類ごとの実績の列が出る）
  const config = withExpenseTypes(dataset.config, expenseTypesOf([dataset.expenseBudgets, dataset.expenses]));
  // holidays.csv に行の無い年は国民の祝日で補う（§49）
  const holidays = new HolidaySet(dataset.holidays);
  const statusCtx: StatusContext = { asOf, config, holidays, dataThrough: dataThroughOf(dataset.worklogFetchedAt) };
  const masters = createMasterIndex(dataset);
  // 不在（一時不在・終了）の期間に掛かる計画は数えない（§207）。入力した行は変えず、集計に渡す行だけ在籍の日に切り分ける
  const countedAssignments = withoutAbsentPlans(dataset.assignments, masters);
  const countedOutsidePlans = withoutAbsentPlans(dataset.outsidePlans ?? [], masters);
  const warnings: Warning[] = [];

  // 契約の選別（§2）
  const partition = partitionContracts(dataset.contracts);
  warnings.push(...partition.warnings);
  const contracts = partition.valid;

  // 作業種別の分類（§30）: 契約外は契約の実績に入れない（関連契約だけ調べ、警告は出さない）。
  // 紐付けルールに作業名のキーワードがあれば、合致しない作業も運用保守以外にする（§62）
  // 作業名から抜き出した案件名での紐付け（§97）
  const projects = projectMatcherFor(dataset);
  const classifier = createTaskClassifier(dataset.taskTypes, dataset.mappings, projects, createTaskNameExtractor(dataset.config));
  // 作業種別の内訳の表記が元の作業名と違う作業時間に、その表記を添える（内訳から日ごとの作業時間をたどるため。§187）
  const withTaskLabels = (logs: WorklogEntry[]): WorklogEntry[] =>
    logs.map((w) => {
      const label = classifier.classifyWorklog(w).label;
      return label === w.task ? w : { ...w, taskLabel: label };
    });
  const inScopeLogs = classifier.enabled ? dataset.worklogs.filter((w) => !isOutsideWorklog(w, classifier)) : dataset.worklogs;
  const outsideLogs = classifier.enabled ? dataset.worklogs.filter((w) => isOutsideWorklog(w, classifier)) : [];
  const excludedContracts = new Map(partition.excluded.map((e) => [e.contract.contractId, e.reason]));

  // 紐付け（§4）
  const mapping = mapWorklogs(inScopeLogs, dataset.mappings, contracts, excludedContracts, projects);
  warnings.push(...mapping.warnings);
  warnings.push(...unclassifiedTaskWarnings(mapping.mappings.filter((m) => m.kind === "assigned" || m.kind === "unmapped").map((m) => m.worklog), classifier));
  const outsideMapping = outsideLogs.length > 0 ? mapWorklogs(outsideLogs, dataset.mappings, contracts, excludedContracts, projects).mappings : [];
  const worklogIndex = indexWorklogs(mapping.assigned);
  // 先の日付まで登録された作業時間（§192）: リソース計画に取り込む材料。紐付け・運用保守の判定は実績と同じ（元の行から今月以降だけ）
  const futureWork = futureWorkOf(input.worklogs, asOf, (logs) => mapWorklogs(classifier.enabled ? logs.filter((w) => !isOutsideWorklog(w, classifier)) : logs, dataset.mappings, contracts, excludedContracts, projects).assigned);
  // 作業コードの点検（§92）: 未登録・作業名の変更。見つけるだけで案件は決めない
  const taskCodeFindings = findTaskCodeIssues(dataset.worklogs, dataset.mappings, config.taskCodeCheck, projects);
  warnings.push(...taskCodeWarnings(taskCodeFindings));

  // 原価プロバイダ（§7）
  const providers: CostProvider[] = [createLaborProvider(masters, worklogIndex, "labor"), ...(options.extraProviders?.(masters) ?? [])];
  const costTypeIds = config.costTypes.map((t) => t.id);
  // 工数以外の費用（§198）: 案件 → 月。実績は今日までの分、先の分は着地見込みにだけ入る
  const expenseIndex = indexExpenses(dataset, asOf, holidays);

  // 月ごとの状態・営業日は契約横断で共有できるのでキャッシュ
  const statusCache = new Map<YearMonth, ContractMonth["status"]>();
  const businessDaysCache = new Map<YearMonth, number>();
  const statusOf = (m: YearMonth): ContractMonth["status"] => {
    let s = statusCache.get(m);
    if (s === undefined) {
      s = monthStatus(m, statusCtx);
      statusCache.set(m, s);
    }
    return s;
  };
  const businessDaysOf = (m: YearMonth): number => {
    let d = businessDaysCache.get(m);
    if (d === undefined) {
      d = businessDaysInMonth(m, holidays);
      businessDaysCache.set(m, d);
    }
    return d;
  };

  // 月の稼働時間（1.0 人月の時間 = 営業日数 × 1 日の時間。§114）。リソース計画の時間・計画額・計画方式の着地に使う
  const monthHours = createMonthHours(holidays, config.hoursPerBusinessDay);
  const forecastCtx: ForecastContext = { asOfMonth, config, masters, assignments: countedAssignments, monthHours, holidays };
  const forecastFiscalYear = fiscalYearOf(asOfMonth, config.fiscalYearStartMonth);
  const forecastBasis = { asOfMonth, fiscalYear: forecastFiscalYear, forecastRecentMonths: config.forecastRecentMonths };
  const fyMonthsForForecast = fiscalYearMonths(forecastFiscalYear, config.fiscalYearStartMonth);

  const results: ContractResult[] = contracts.map((contract) => {
    // 予算は契約期間の営業日で按分する（§118）
    const schedule = budgetSchedule(contract, businessDaysOf, holidays);
    // 利益（§199）は予算と同じ営業日按分で月に割る
    const profitByMonth = usableProfit(contract) ? new Map(budgetSchedule({ ...contract, totalAmount: contract.profitAmount! }, businessDaysOf, holidays).map((x) => [x.month, x.budget])) : null;
    const months: ContractMonth[] = schedule.map(({ month, budget, breakdown }) => {
      const mc = computeMonthCost(providers, costTypeIds, contract.contractId, month);
      const em = expenseIndex.get(contract.contractId)?.get(month);
      if (em) {
        for (const [type, v] of em.actualByType) {
          const id = expenseCostTypeId(type);
          mc.costs[id] = (mc.costs[id] ?? 0) + v;
        }
        mc.cost += em.actual;
      }
      return {
        contractId: contract.contractId,
        month,
        status: statusOf(month),
        budget,
        budgetBreakdown: breakdown,
        ...(profitByMonth ? { profit: profitByMonth.get(month) ?? 0 } : {}),
        costs: mc.costs,
        cost: mc.cost,
        grossProfit: budget - mc.cost,
        hours: mc.hours,
        costLines: mc.costLines,
        worklogs: withTaskLabels(mc.worklogs),
        businessDays: businessDaysOf(month),
        ...(em && (em.lines.length > 0 || em.budgets.size > 0)
          ? {
              ...(em.lines.length > 0 ? { otherCost: em.actual, otherScheduled: em.scheduled, expenseLines: em.lines } : {}),
              ...(em.budgets.size > 0 ? { expenseBudgets: Object.fromEntries(em.budgets) } : {}),
            }
          : {}),
      };
    });
    const assignmentPlan = assignmentPlanOf(forecastCtx, contract);
    const forecasts = forecastAllMethodsForMonths(forecastBasis, contract, months, assignmentPlan, fyMonthsForForecast);
    return { contract, months, forecasts, assignmentPlan };
  });

  warnings.push(...collectRateWarnings(results, masters));
  const outsideIn = outsideInputs(outsideMapping);

  // チーム階層（asOf 月）
  const team = teamTreeAt(dataset, asOfMonth);
  warnings.push(...team.warnings);

  // メタ情報
  const fiscalYear = fiscalYearOf(asOfMonth, config.fiscalYearStartMonth);
  // 選べる期間 = 契約の期間 ＋ 運用保守以外の予定・実績の月（契約の外の月の予定もメンバー別で見られるように。§50）
  const outsideMonths: YearMonth[] = outsideIn.map((o) => o.month);
  for (const o of dataset.outsidePlans ?? []) {
    if (isValidYearMonth(o.startMonth) && isValidYearMonth(o.endMonth) && o.startMonth <= o.endMonth) outsideMonths.push(o.startMonth, o.endMonth);
  }
  const spanStarts = [...contracts.map((c) => c.startMonth), ...outsideMonths];
  const spanEnds = [...contracts.map((c) => c.endMonth), ...outsideMonths];
  const minMonth = spanStarts.reduce<YearMonth>((min, m) => (m < min ? m : min), spanStarts[0] ?? asOfMonth);
  const maxMonth = spanEnds.reduce<YearMonth>((max, m) => (m > max ? m : max), spanEnds[0] ?? asOfMonth);
  const priorYearCutoff = addMonths(asOfMonth, -12);
  const hasPriorYearData = results.some((r) =>
    r.months.some((m) => m.status === "final" && m.month <= priorYearCutoff && (m.cost > 0 || m.budget > 0)),
  );

  const lastFinal = lastFinalMonth(statusCtx);
  if (holidays.filledYears.size > 0) {
    const years = [...holidays.filledYears].sort((a, b) => a - b);
    warnings.push({ code: "HOLIDAYS_AUTO", message: fmt(T.calcWarnings.holidaysAuto, { years: years.join("・") }), ref: { years: years.join(",") } });
  }

  return {
    meta: {
      asOf,
      ...(options.asOfFixed ? { asOfFixed: true } : {}),
      asOfMonth,
      lastFinalMonth: lastFinal,
      fiscalYear,
      fiscalYearMonths: fiscalYearMonths(fiscalYear, config.fiscalYearStartMonth),
      minMonth,
      maxMonth,
      worklogFetchedAt: dataset.worklogFetchedAt ?? null,
      hasPriorYearData,
      generatedAt: options.generatedAt ?? new Date().toISOString(),
    },
    config,
    contracts: results,
    teamTree: team.tree,
    rootTeamIds: team.rootTeamIds,
    members: dataset.members,
    // 作業時間のある「メンバー|月」（§35。リソース計画で、編集中の台帳の不在した月を稼働とみなすかの判定に使う）
    worklogMonths: [...workedMonthKeys({ worklogs: dataset.worklogs })].sort(),
    // 運用保守以外の実績がある「メンバー|月|種別」（§50.3。リソース計画で、その人に出す種別の行を決める）
    outsideWorkMonths: [...new Set(outsideIn.filter((o) => o.worklog.hours > 0).map((o) => `${o.worklog.memberId}|${o.month}|${classifier.classifyWorklog(o.worklog).group}`))].sort(),
    teams: dataset.teams,
    holidays: dataset.holidays,
    warnings,
    unmapped: mapping.unmapped,
    // 未紐付けを人・月に分けたもの（§157。data/my-month.json の通知用）
    unmappedByMember: mapping.unmappedByMember,
    keywordUnmatched: keywordUnmatchedGroups(outsideLogs, classifier),
    unregisteredTaskCodes: taskCodeFindings.unregistered,
    taskCodeChanges: taskCodeFindings.changes,
    futureWork,
    unknownMembers: unknownMemberWork(mapping.mappings, outsideMapping, masters, contracts),
    excludedHours: mapping.excludedHours,
    // メンバー別の計画と実績（§18.1）
    memberMonths: buildMemberMonths(results, countedAssignments, masters, monthHours, {
      plans: countedOutsidePlans,
      actuals: outsideIn.map((o) => ({ memberId: o.worklog.memberId, memberName: o.worklog.memberName, month: o.month, type: classifier.classifyWorklog(o.worklog).group, hours: o.worklog.hours, date: o.worklog.date })),
    }, holidays),
    // 運用保守以外の日ごとの時間（§130。data/member-days.json 用）
    outsideDays: outsideDaysOf(outsideIn),
    // 工数の明細（§30.2）
    workRows: buildWorkRows(results, outsideIn, classifier, masters),
    outsideTypes: planOutsideTypes(dataset.taskTypes, classifier.enabled),
    targets: dataset.targets ?? [],
  };
}

/** 利益（§199）として計算に使える値か（整数で 0 より大きい。不正な値は検証で知らせ、計算では利益なし） */
export function usableProfit(contract: Contract): boolean {
  const p = contract.profitAmount;
  return typeof p === "number" && Number.isInteger(p) && p > 0;
}

/** config の実績の種類に工数以外の費用の種類を足す（無ければ元の config のまま） */
function withExpenseTypes<C extends { costTypes: Dataset["config"]["costTypes"] }>(config: C, types: readonly string[]): C {
  return types.length === 0 ? config : { ...config, costTypes: withExpenseCostTypes(config.costTypes, types) };
}

/** 運用保守以外の作業を 社員番号 → 日付 → 時間 にまとめる（§130） */
function outsideDaysOf(inputs: ReadonlyArray<{ worklog: { memberId: string; date: string; hours: number } }>): Record<string, Record<ISODate, number>> {
  const out: Record<string, Record<ISODate, number>> = {};
  for (const { worklog: w } of inputs) {
    if (!(w.hours > 0)) continue;
    const byDate = (out[w.memberId] ??= {});
    byDate[w.date] = (byDate[w.date] ?? 0) + w.hours;
  }
  return out;
}

/**
 * メンバーマスタに無い社員番号の作業をまとめる（§100）。案件の実績（0 円）・運用保守以外・未紐付けのすべてを見る。
 * 除外（顧客名なし）・不正な行は数えない。時間の多い順
 */
export function unknownMemberWork(mappings: readonly WorklogMapping[], outsideMappings: readonly WorklogMapping[], masters: MasterIndex, contracts: readonly Contract[]): UnknownMemberWork[] {
  const contractById = new Map(contracts.map((c) => [c.contractId, c]));
  const acc = new Map<string, UnknownMemberWork & { byCustomer: Map<string, { name: string; hours: number }> }>();
  // 運用保守以外の「紐付き」は関連契約にすぎず案件の実績に入らないので、うち運用保守には数えない
  const all = [...mappings.map((m) => ({ m, outside: false })), ...outsideMappings.map((m) => ({ m, outside: true }))];
  for (const { m, outside } of all) {
    if (m.kind === "ignored" || m.kind === "excluded") continue;
    const w = m.worklog;
    const id = (w.memberId ?? "").trim();
    if (masters.members.has(id)) continue;
    let u = acc.get(id);
    if (!u) {
      u = { memberId: id, memberName: (w.memberName ?? "").trim(), hours: 0, contractHours: 0, count: 0, firstDate: w.date as ISODate, lastDate: w.date as ISODate, customers: [], byCustomer: new Map() };
      acc.set(id, u);
    }
    u.hours += w.hours;
    u.count += 1;
    if (w.date < u.firstDate) u.firstDate = w.date as ISODate;
    if (w.date > u.lastDate) u.lastDate = w.date as ISODate;
    const contract = m.kind === "assigned" ? contractById.get(m.contractId) : undefined;
    if (contract && !outside) u.contractHours += w.hours;
    const name = contract ? contract.customerName : w.customerName.trim();
    const key = customerKey(name);
    const c = u.byCustomer.get(key);
    if (c) c.hours += w.hours;
    else u.byCustomer.set(key, { name, hours: w.hours });
  }
  return [...acc.values()]
    .map(({ byCustomer, ...u }) => ({ ...u, customers: [...byCustomer.values()].sort((a, b) => b.hours - a.hours || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) }))
    .sort((a, b) => b.hours - a.hours || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
}

/**
 * 単価なし（RATE_MISSING: 社員番号・月ごとに 1 件、時間合算）と
 * 未知メンバー（UNKNOWN_MEMBER: 社員番号ごとに 1 件）の警告を原価行から集める。
 * 未知メンバーには RATE_MISSING を重ねて出さない。
 */
function collectRateWarnings(results: readonly ContractResult[], masters: MasterIndex): Warning[] {
  const missing = new Map<string, { memberId: string; memberName: string; month: YearMonth; hours: number }>();
  const unknown = new Map<string, { memberName: string; hours: number; count: number }>();
  for (const r of results) {
    for (const cm of r.months) {
      for (const line of cm.costLines) {
        if (!masters.members.has(line.memberId)) {
          const u = unknown.get(line.memberId);
          if (u) {
            u.hours += line.hours;
            u.count += 1;
          } else unknown.set(line.memberId, { memberName: line.memberName, hours: line.hours, count: 1 });
          continue;
        }
        if (!line.rateMissing) continue;
        const key = `${line.memberId}\u0000${cm.month}`;
        const acc = missing.get(key);
        if (acc) acc.hours += line.hours;
        else missing.set(key, { memberId: line.memberId, memberName: line.memberName, month: cm.month, hours: line.hours });
      }
    }
  }
  const warnings: Warning[] = [];
  for (const [memberId, u] of unknown) {
    warnings.push({
      code: "UNKNOWN_MEMBER",
      message: fmt(T.calcWarnings.unknownMember, { memberId, memberName: u.memberName, hours: u.hours }),
      ref: { memberId },
      hours: u.hours,
      count: u.count,
    });
  }
  for (const m of [...missing.values()].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.memberId < b.memberId ? -1 : 1))) {
    warnings.push({
      code: "RATE_MISSING",
      // メンバーの effective_from より前の作業は役職が決まらず単価が引けない。原因が分かる文言にする
      message: fmt(memberAt(masters, m.memberId, m.month) === null ? T.calcWarnings.rateMissingBeforeMember : T.calcWarnings.rateMissing, { month: m.month, memberId: m.memberId, memberName: m.memberName, hours: m.hours }),
      ref: { memberId: m.memberId, month: m.month },
      hours: m.hours,
    });
  }
  return warnings;
}

/**
 * 今日（asOf）より後の日付の作業時間を除いた Dataset（§178）。別のシステムの都合で先の日付まで登録された分を、
 * その日が来るまで実績・速報・時間に入れない。該当が無ければ元の Dataset をそのまま返す（作り直さない）
 */
export function withoutFutureWorklogs<D extends Pick<Dataset, "worklogs">>(dataset: D, asOf: ISODate): D {
  const logs = dataset.worklogs;
  let i = 0;
  while (i < logs.length && !(logs[i]!.date > asOf)) i++;
  if (i === logs.length) return dataset;
  const kept = logs.slice(0, i);
  for (; i < logs.length; i++) if (!(logs[i]!.date > asOf)) kept.push(logs[i]!);
  return { ...dataset, worklogs: kept };
}
