/**
 * 画面向けの集計補助（計算コアの aggregate / forecastTotals を組み合わせる）
 *
 * 計算そのものはコアに任せ、ここでは「どの契約を・どの期間で」を決めるだけ。
 */
import { T } from "../i18n/index.js";
import {
  UNASSIGNED_TEAM_ID,
  UNASSIGNED_TEAM_LABEL,
  addMonths,
  aggregate,
  contractsForTeam,
  setForecastPeriod,
  forecastTotals,
  isLeftRecord,
  leaveKindOf,
  monthlySeries,
  teamTreeAt,
} from "../core/index.js";
import { memberRecordAt } from "../core/members.js";
import { periodDatesOf } from "../core/periodDates.js";
import { leaveLabel } from "./format.js";
import { profitView } from "./profit-view.js";


/** 木からチームを引く（URL の team=constructor などで Object.prototype のプロパティを拾わない） */
export const ownNode = (tree, id) => (tree && id != null && Object.hasOwn(tree, id) ? tree[id] : undefined);

/** 粗利率（コアの aggregate() と同じ規則: 予算 0 は null）。Totals が無い場面（月ごと・見込み）だけで使う */
export function grossMarginOf(budget, cost) {
  if (typeof budget !== "number" || typeof cost !== "number" || !Number.isFinite(budget) || !Number.isFinite(cost)) return null;
  return budget !== 0 ? (budget - cost) / budget : null;
}

/**
 * メンバー別をチームで絞るときの対象社員番号（上位チームは配下を含む。UNASSIGNED は所属が空か木に無い人）。
 * members は「期間全体」で集計した人の一覧にすること（経過月だけで作ると、未来月にだけアサインのある人が抜ける）。
 * team が空なら null（絞らない）。
 */
export function memberIdsInTeam(members, team, tree) {
  if (!team) return null;
  if (team === UNASSIGNED_TEAM_ID) return members.filter((m) => !m.teamId || !ownNode(tree, m.teamId)).map((m) => m.memberId);
  const ids = new Set(ownNode(tree, team)?.descendantIds ?? []);
  return members.filter((m) => m.teamId && ids.has(m.teamId)).map((m) => m.memberId);
}

/** 組織の基準月: 期間終了月、ただし未来の組織は使わない（min(period.to, asOfMonth)） */
export function treeMonthFor(model, period) {
  return period.to < model.meta.asOfMonth ? period.to : model.meta.asOfMonth;
}

/** 期間の終了月の組織（SPEC §11: チーム一覧は期間終了月の組織で表示） */
export function treeAt(model, month) {
  // 最上位の順は組織マスタの順（数字だけの ID でもオブジェクトの列挙の順にしない。§168）
  const { tree, rootTeamIds } = teamTreeAt({ teams: model.teams }, month);
  return { tree, rootTeamIds };
}

/**
 * 作業時間の行に出す氏名（SPEC §139）。メンバーマスタの氏名（その月に有効な行。無ければ最も早い行）を優先し、
 * マスタに無い人は作業時間の氏名、それも無ければ社員番号（データ確認のマスタ未登録者と同じ選び方）。
 * 取得元の氏名の列が社員番号を返していても、マスタにある人は氏名で出る。行が多いので社員番号×月で覚えておく
 * @returns {(w: {memberId: string, memberName?: string, date?: string}) => string}
 */
export function worklogMemberNamer(model) {
  const byId = new Map();
  for (const m of model?.members ?? []) {
    const list = byId.get(m.memberId);
    if (list) list.push(m);
    else byId.set(m.memberId, [m]);
  }
  const memo = new Map();
  return (w) => {
    const month = (w.date ?? "").slice(0, 7);
    const key = `${w.memberId}\u0000${month}`;
    let name = memo.get(key);
    if (name === undefined) {
      const recs = byId.get(w.memberId);
      name = recs ? memberNameAt({ members: recs }, w.memberId, month) : "";
      if (name === w.memberId) name = "";
      memo.set(key, name);
    }
    return name || (w.memberName ?? "").trim() || w.memberId || "";
  };
}

/** 月 m 時点のメンバーの氏名（その月に有効な行。無ければ最も早い行、members に無ければ ID）。組織のリーダー表示（§22）用 */
export function memberNameAt(model, memberId, month) {
  if (!memberId) return "";
  let best = null;
  let first = null;
  for (const m of model.members) {
    if (m.memberId !== memberId) continue;
    if (!first || m.effectiveFrom < first.effectiveFrom) first = m;
    if (m.effectiveFrom <= month && (!best || m.effectiveFrom >= best.effectiveFrom)) best = m;
  }
  return (best ?? first)?.name || memberId;
}

/** チーム名（未設定・不明も含む） */
export function teamName(model, teamId, tree = model.teamTree) {
  if (teamId === UNASSIGNED_TEAM_ID) return UNASSIGNED_TEAM_LABEL;
  if (teamId === "" || teamId === null || teamId === undefined) return T.common.all;
  const node = ownNode(tree, teamId) ?? ownNode(model.teamTree, teamId);
  if (node) return node.name;
  const rec = model.teams.find((t) => t.teamId === teamId);
  return rec ? rec.name : teamId;
}

/** 契約の主担当チーム名（期間終了月の組織。木に無ければ最新の名前、空は未設定） */
export function contractTeamName(model, contract, tree) {
  if (!contract.teamId) return UNASSIGNED_TEAM_LABEL;
  return teamName(model, contract.teamId, tree);
}

/**
 * 状態（期間・チーム）から集計範囲を作る。
 * contractIds は選択チーム（配下含む）の契約。全体のときは undefined（= 全契約）。
 */
export function scopeFor(model, state) {
  const period = { from: state.from, to: state.to };
  // 着地見込みは選択中の期間の終わりまで（§54）。契約ごとの forecasts を期間に合わせて計算し直す
  setForecastPeriod(model, period);
  const treeMonth = treeMonthFor(model, period);
  const { tree } = treeAt(model, treeMonth);
  let contractIds;
  let label = T.common.all;
  let teamMissing = false;
  if (state.team) {
    contractIds = contractsForTeam(model, state.team, tree).map((c) => c.contractId);
    label = teamName(model, state.team, tree);
    teamMissing = state.team !== UNASSIGNED_TEAM_ID && !ownNode(tree, state.team);
  }
  return { period, contractIds, teamId: state.team, teamLabel: label, tree, treeMonth, teamMissing };
}

/** 集計一式（KPI 行で使う） */
export function summarize(model, scope, method) {
  const totals = aggregate(model, { period: scope.period, contractIds: scope.contractIds });
  const series = monthlySeries(model, { period: scope.period, contractIds: scope.contractIds });
  const forecast = forecastTotals(model, scope.contractIds, method);
  return { totals, series, forecast };
}

/**
 * 残り月ごとの見込み原価（グラフ・月表用）。対象は選んだ期間（§54）。
 * 契約ごとの月割りの合計は必ずコアの remainingCost に一致させる:
 *   recent3/all   remainingCost を残り月で均等割り（端数は最終月）
 *   assignment    明細（assignmentLines）を月で合算（合計 = remainingCost）
 */
export function forecastMonthlyCost(model, contractIds, method, expenseByMonth = null) {
  const set = contractIds ? new Set(contractIds) : null;
  const byMonth = new Map();
  const add = (m, v) => byMonth.set(m, (byMonth.get(m) ?? 0) + v);
  for (const r of model.contracts) {
    if (set && !set.has(r.contract.contractId)) continue;
    const f = r.forecasts[method];
    if (!f) continue;
    const b = f.breakdown;
    const n = b.remainingMonths.length;
    if (n === 0) continue;
    if (method === "assignment") {
      for (const m of b.remainingMonths) {
        let v = 0;
        for (const line of b.assignmentLines) if (line.month === m) v += line.amount;
        add(m, v);
      }
    } else {
      // 作業時間の見積りは残り月に均等。工数以外の費用（§198）は登録済みの月に
      const labor = b.laborRemainingCost ?? b.remainingCost;
      const base = Math.floor(labor / n);
      b.remainingMonths.forEach((m, i) => add(m, i === n - 1 ? labor - base * (n - 1) : base));
    }
    for (const x of b.otherRemaining ?? []) {
      add(x.month, x.amount);
      // 見込みのうち工数以外の費用（§211。分けて見るときの費用の段）
      expenseByMonth?.set(x.month, (expenseByMonth.get(x.month) ?? 0) + x.amount);
    }
  }
  return byMonth;
}

/**
 * 月次推移に見込み原価を重ねる（着地見込みは期間の終わりまでなので、期間内の基準月以降はすべて見込みの月）。
 *   isActual   基準月より前（実績）
 *   forecastCost  基準月以降の月: 見込み原価（見込みが無ければ 0）
 */
export function seriesWithForecast(model, scope, method, { withProfit = profitView() } = {}) {
  const series = monthlySeries(model, { period: scope.period, contractIds: scope.contractIds });
  const expenseBudget = monthlyExpenseBudget(model, scope.contractIds);
  const fcExpense = new Map();
  const fc = forecastMonthlyCost(model, scope.contractIds, method, fcExpense);
  // 利益（§199。設定で入れた人だけ）: 利益のある月は「予算 ＋ 利益」の線（profitCap）
  const profit = withProfit ? monthlyProfit(model, scope.contractIds) : null;
  return series.map((p) => {
    const isActual = p.month < model.meta.asOfMonth;
    const forecastCost = isActual ? null : (fc.get(p.month) ?? 0);
    const pr = profit?.get(p.month) ?? 0;
    return {
      ...p,
      isActual,
      forecastCost,
      forecastGrossProfit: forecastCost === null ? null : p.budget - forecastCost,
      // 工数以外の費用（§198）の分。月次推移（§211）の棒の段・表の列に使う
      expenseCost: expenseOfCosts(p.costs),
      forecastExpense: forecastCost === null ? null : (fcExpense.get(p.month) ?? 0),
      // 費用の予算枠（§198）の月の合計。「工数」「費用」だけを見るとき（§211）の予算に使う
      expenseBudget: expenseBudget.get(p.month) ?? 0,
      ...(pr > 0 ? { profit: pr, profitCap: p.budget + pr } : {}),
    };
  });
}

/** 実績の種類ごとの額（costs）のうち、工数以外の費用（expense:<種類>。§198）の合計 */
export function expenseOfCosts(costs) {
  let v = 0;
  if (costs) for (const k in costs) if (k.startsWith("expense:")) v += costs[k];
  return v;
}

/** 対象の案件の月ごとの費用の予算枠（§198）の合計 */
export function monthlyExpenseBudget(model, contractIds) {
  const set = contractIds ? new Set(contractIds) : null;
  const out = new Map();
  for (const r of model.contracts) {
    if (set && !set.has(r.contract.contractId)) continue;
    for (const cm of r.months) {
      if (!cm.expenseBudgets) continue;
      let v = 0;
      for (const k in cm.expenseBudgets) v += cm.expenseBudgets[k];
      if (v !== 0) out.set(cm.month, (out.get(cm.month) ?? 0) + v);
    }
  }
  return out;
}

/**
 * 月次推移を「工数」だけ・「費用」だけにする（§211）。part = "labor" | "expense"。
 * 費用: 実績・見込み = 工数以外の費用、予算 = 費用の予算枠。工数: 実績・見込み = 合計 − 費用、予算 = 予算 − 費用の予算枠。
 * 目標の上限（§63）・利益（§199）は合計に対するものなので外す。時間は工数にだけ付く
 */
export function seriesPart(series, part) {
  return series.map((d) => {
    const { targetCap: _t, targetRate: _r, profit: _p, profitCap: _c, ...rest } = d;
    const exp = d.expenseCost ?? 0;
    const fexp = d.forecastCost === null ? null : (d.forecastExpense ?? 0);
    const eb = d.expenseBudget ?? 0;
    const labor = part === "labor";
    const budget = labor ? d.budget - eb : eb;
    const cost = labor ? d.cost - exp : exp;
    const forecastCost = d.forecastCost === null ? null : labor ? d.forecastCost - fexp : fexp;
    return { ...rest, budget, cost, forecastCost, grossProfit: budget - cost, forecastGrossProfit: forecastCost === null ? null : budget - forecastCost, hours: labor ? d.hours : 0, expenseCost: 0, forecastExpense: forecastCost === null ? null : 0, expenseBudget: 0 };
  });
}

/** 対象の案件の月ごとの利益（§199） */
export function monthlyProfit(model, contractIds) {
  const set = contractIds ? new Set(contractIds) : null;
  const out = new Map();
  for (const r of model.contracts) {
    if (set && !set.has(r.contract.contractId)) continue;
    for (const cm of r.months) if (cm.profit) out.set(cm.month, (out.get(cm.month) ?? 0) + cm.profit);
  }
  return out;
}

/**
 * 前年同期（経過月 = 期間開始〜基準月 の累計を、12 か月前の同じ月と比べる）。比較できなければ null。
 * 前年のデータが途中からしか無いときは、データのある月に両方を詰めて partial: true を返す。
 */
export function priorYearComparison(model, scope) {
  if (!model.meta.hasPriorYearData) return null;
  const asOf = model.meta.asOfMonth;
  const elapsedTo = scope.period.to < asOf ? scope.period.to : asOf;
  if (scope.period.from > elapsedTo) return null;
  const current = { from: scope.period.from, to: elapsedTo };
  const prior = { from: addMonths(current.from, -12), to: addMonths(current.to, -12) };
  let partial = false;
  if (prior.from < model.meta.minMonth) {
    prior.from = model.meta.minMonth;
    current.from = addMonths(model.meta.minMonth, 12);
    partial = true;
    if (prior.from > prior.to) return null;
  }
  const now = aggregate(model, { period: current, contractIds: scope.contractIds });
  const before = aggregate(model, { period: prior, contractIds: scope.contractIds });
  if (before.budget === 0 && before.cost === 0) return null;
  return { current, prior, now, before, partial };
}

/** 契約1件の期間集計 ＋ 着地（契約一覧の行） */
export function contractRow(model, r, period, method, tree) {
  const totals = aggregate(model, { period, contractIds: [r.contract.contractId] });
  const f = r.forecasts[method];
  return {
    contractId: r.contract.contractId,
    contract: r.contract,
    customerName: r.contract.customerName,
    projectName: r.contract.projectName,
    teamId: r.contract.teamId,
    teamName: contractTeamName(model, r.contract, tree),
    startMonth: r.contract.startMonth,
    endMonth: r.contract.endMonth,
    // 契約の開始日・終了日（§181。月の途中のときだけ）
    ...periodDatesOf(r.contract),
    totalAmount: r.contract.totalAmount,
    inPeriod: totals.contractCount > 0,
    totals,
    forecast: f,
    budget: totals.budget,
    cost: totals.cost,
    grossProfit: totals.grossProfit,
    grossMargin: totals.grossMargin,
    burnRate: totals.burnRate,
    isOverBudget: totals.isOverBudget,
    includesPreliminary: totals.includesPreliminary,
    forecastGrossProfit: f.targetBudget === 0 && f.breakdown.contractMonthsInTarget.length === 0 ? null : f.forecastGrossProfit,
    isDeficit: f.isDeficit,
    // 利益（§199）: 予算 ＋ 利益 を超える見込み（赤字見込み）と、予算だけ超える見込み（予実超過。利益の無い案件は予算を超えれば予実超過）。出すかは設定（rowStatus）
    isLoss: Boolean(f.isLoss),
    isProfitShort: f.isProfitShort ?? f.isDeficit,
    hours: totals.hours,
  };
}

/** チーム（配下含む）の行 */
export function teamRow(model, teamId, name, depth, period, method, tree, extra = {}) {
  const contracts = contractsForTeam(model, teamId, tree);
  const ids = contracts.map((c) => c.contractId);
  const totals = aggregate(model, { period, contractIds: ids });
  const f = forecastTotals(model, ids, method);
  return {
    teamId,
    name,
    depth,
    contractIds: ids,
    contractCount: totals.contractCount,
    totals,
    forecast: f,
    budget: totals.budget,
    cost: totals.cost,
    grossProfit: totals.grossProfit,
    grossMargin: totals.grossMargin,
    burnRate: totals.burnRate,
    isOverBudget: totals.isOverBudget,
    includesPreliminary: totals.includesPreliminary,
    forecastGrossProfit: f.forecastGrossProfit,
    deficitCount: f.deficitContractIds.length,
    isDeficit: f.deficitContractIds.length > 0,
    lossCount: f.lossContractIds.length,
    profitShortCount: f.profitShortContractIds.length,
    targetProfit: f.targetProfit,
    hours: totals.hours,
    ...extra,
  };
}

/** 組織木を DFS で平らにする（チーム一覧の行順） */
export function flattenTree(tree, rootTeamIds) {
  const out = [];
  const visit = (id, depth, parent) => {
    const node = tree[id];
    if (!node) return;
    out.push({ node, depth, parent, hasChildren: node.children.length > 0 });
    for (const child of node.children) visit(child, depth + 1, id);
  };
  for (const id of rootTeamIds) visit(id, 0, null);
  return out;
}

export { UNASSIGNED_TEAM_ID, UNASSIGNED_TEAM_LABEL };

/**
 * メンバーの表に足す列（§124）: 社員番号（Excel だけ）・役職・区分・事業本部・部・課・在籍。月 month に有効なメンバーマスタの行から引く。
 * 行は memberId を持つこと。既定ではどれも「列」で選べる列（optional）。shown に入れた key は最初から出す
 */
export function memberInfoColumns(model, month, { shown = [], idOf = (r) => r.memberId, team = false } = {}) {
  const cache = new Map();
  const rec = (r) => {
    const id = idOf(r);
    if (!cache.has(id)) cache.set(id, id ? memberRecordAt(model, id, month) : null);
    return cache.get(id);
  };
  const opt = (key) => !shown.includes(key);
  const text = (v) => (v ? v : null);
  return [
    { key: "memberId", label: T.members.colMemberId, type: "text", exportOnly: true, get: (r) => idOf(r) ?? "" },
    ...(team ? [{ key: "teamName", label: T.members.colTeam, type: "text", optional: opt("teamName"), get: (r) => { const m = rec(r); return m ? (m.teamId ? teamName(model, m.teamId) : T.members.noTeam) : null; } }] : []),
    { key: "title", label: T.members.colTitle, type: "text", optional: opt("title"), get: (r) => text(rec(r)?.title) },
    { key: "kindLabel", label: T.members.colKind, type: "text", optional: opt("kindLabel"), get: (r) => { const m = rec(r); return m ? (m.kind === "partner" ? T.members.kindPartner : T.members.kindEmployee) : T.members.chipUnknown; } },
    { key: "division", label: T.members.colDivision, type: "text", optional: opt("division"), get: (r) => text(rec(r)?.division) },
    { key: "department", label: T.members.colDepartment, type: "text", optional: opt("department"), get: (r) => text(rec(r)?.department) },
    { key: "section", label: T.members.colSection, type: "text", optional: opt("section"), get: (r) => text(rec(r)?.section) },
    { key: "presence", label: T.members.colPresence, type: "text", optional: opt("presence"), get: (r) => { const m = rec(r); return m ? (isLeftRecord(m) ? leaveLabel(leaveKindOf(m)) : T.members.presenceActive) : null; } },
  ];
}
