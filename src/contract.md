---
title: 案件詳細
---

<div id="page-skeleton" class="yn-skeleton" aria-busy="true" aria-label="読み込み中">
  <div class="yn-skel-line yn-skel-title"></div>
  <div class="yn-skel-line"></div>
  <div class="yn-skel-grid"><div></div><div></div><div></div><div></div></div>
  <div class="yn-skel-block"></div>
</div>

```js
import { readJson } from "./components/retry.js";
import { html } from "htl";
import { T, fmt } from "./i18n/index.js";
import { aggregate, contractEndForecasts, FORECAST_METHODS, setForecastPeriod } from "./core/index.js";
import { customerKey, targetForMonth, originTotals, ownTeamScope, summarizeExpenses, teamMemberCosts } from "./core/index.js";
import { customerHref } from "./components/customers.js";
import { createStore } from "./components/state.js";
import { seriesWithForecast, forecastMonthlyCost, expenseOfCosts, contractTeamName, treeAt, treeMonthFor, grossMarginOf, memberInfoColumns, worklogMemberNamer } from "./components/analysis.js";
import { keyOrder, peopleOrder, textOrder, thenBy } from "./components/order.js";
import { pageHeader, sectionNav, sectionTitle, emptyState, note, loadModel, nothing } from "./components/layout.js";
import { docPathView } from "./components/doc-path.js";
import { mountFilterBar } from "./components/filters.js";
import { statTile, kpiRow, statusChip, contractForecastStatus } from "./components/kpi.js";
import { profitView } from "./components/profit-view.js";
import { chartFigure } from "./components/chart-zoom.js";
import { dailyFor, dailySection, loadDaily } from "./components/daily.js";
import { withTargets, burnMeter } from "./components/charts.js";
import { monthlyFigure, splitProps } from "./components/series-figure.js";
import { lazyJson } from "./components/chart-units.js";
import { dataTable, PREVIEW_ROWS } from "./components/table.js";
import { worklogSection } from "./components/worklog-explorer.js";
import * as bd from "./components/breakdown.js";
import { targetSection } from "./components/targets.js";
import { memberCostSpec, originChips, originOrgText, originOrgCell, withOrigin } from "./components/team-detail.js";
import { EMPTY_VALUE, contractPeriodJa, money, formatPercent, formatHours, monthJa, monthSpanJa, periodJa, methodLabel, methodDescription, STATUS_LABELS, fiscalYearLabel, profitLabel, integer } from "./components/format.js";
```

```js
const model = await loadModel(FileAttachment("./data/model.json"), { skeleton: "page-skeleton" });
// 前後の空白は無視し、完全一致が無ければ大文字・小文字の違いだけの契約を探す（URL を手で打ったとき用）
const contractId = (new URLSearchParams(location.search).get("id") ?? "").trim();
const result = model
  ? model.contracts.find((r) => r.contract.contractId === contractId) ??
    model.contracts.find((r) => r.contract.contractId.toLowerCase() === contractId.toLowerCase()) ??
    null
  : null;
const store = model ? createStore(model) : null;
```

```js
const state = Generators.observe((notify) => {
  if (!store) {
    notify(null);
    return () => {};
  }
  notify(store.get());
  return store.subscribe(notify);
});
```

```js
const vm = (() => {
  if (!model || !state || !result) return null;
  const c = result.contract;
  // 期間は契約期間に収める
  const from = state.from > c.startMonth ? state.from : c.startMonth;
  const to = state.to < c.endMonth ? state.to : c.endMonth;
  const inRange = from <= to;
  const period = inRange ? { from, to } : { from: c.startMonth, to: c.endMonth };
  const scope = { period, contractIds: [c.contractId] };
  // 着地見込みは選択中の期間（契約期間に収めたもの）の終わりまで。あわせて案件終了時点の着地も出す（§54）
  setForecastPeriod(model, period);
  const endForecasts = contractEndForecasts(model, result);
  const isWhole = period.from === c.startMonth && period.to === c.endMonth;
  const totals = aggregate(model, scope);
  const series = seriesWithForecast(model, scope, state.method);
  const months = result.months.filter((m) => period.from <= m.month && m.month <= period.to);
  const { tree } = treeAt(model, treeMonthFor(model, period));
  // メンバー別の実績と応援・ヘルプ（§72）。担当組織 = 主担当チームと配下・上位
  const memberCosts = teamMemberCosts(model, [c.contractId], period, ownTeamScope(tree, c.teamId));
  return { contract: c, result, period, inRange, totals, series, months, endForecasts, isWhole, unit: state.unit, method: state.method, teamLabel: contractTeamName(model, c, tree), memberCosts, origin: originTotals(memberCosts) };
})();
```

```js
display(nothing());
if (model && !result) {
  display(
    pageHeader({
      model,
      title: T.contract.pageTitle,
      breadcrumbs: [{ label: T.app.pages.index, href: store.href("./") }, { label: T.app.pages.contracts, href: store.href("./contracts") }, { label: contractId ? T.contract.notFoundCrumb : T.contract.noIdCrumb }],
    }),
  );
  display(
    emptyState({
      title: contractId ? fmt(T.contract.notFoundTitle, { id: contractId }) : T.contract.noIdTitle,
      text: contractId ? T.contract.notFoundText : T.contract.noIdText,
      actions: [{ label: T.contract.back, href: store.href("./contracts") }],
    }),
  );
}
```

```js
display(nothing());
if (vm) {
  const c = vm.contract;
  display(
    pageHeader({
      model,
      title: `${c.customerName} / ${c.projectName}`,
      breadcrumbs: [{ label: T.app.pages.index, href: store.href("./") }, { label: T.app.pages.contracts, href: store.href("./contracts") }, { label: c.projectName || c.customerName }],
      includesPreliminary: vm.totals.includesPreliminary,
      extra: html`<a class="yn-btn yn-btn-sm" href=${store.href("./contracts", { team: c.teamId ?? "" })}>${T.contract.sameTeam}</a> <a class="yn-btn yn-btn-sm" id="yn-contract-plan-link" href=${`./plan?contract=${encodeURIComponent(c.contractId)}`}>${T.contract.toPlan}</a>`,
    }),
  );
  display(html`<dl class="yn-facts" aria-label=${T.contract.factsLabel}>
    <div><dt>${model.config.labels?.customer ?? T.customers.colCustomer}</dt><dd><a href=${customerHref(store, customerKey(c.customerName))}>${c.customerName}</a></dd></div>
    <div><dt>${model.config.labels?.project ?? T.contracts.colProject}</dt><dd>${c.projectName}</dd></div>
    <div><dt>${fmt(T.contract.mainTeam, { team: model.config.labels?.team ?? T.columns.team })}</dt><dd>${c.teamId ? html`<a href=${store.href("./team", {}, { id: c.teamId })}>${vm.teamLabel}</a>` : html`<span class="yn-chip yn-chip-neutral">${T.numbers.unassignedTeam}</span>`}</dd></div>
    <div><dt>${T.columns.contractPeriod}</dt><dd>${fmt(T.contract.periodValue, { period: contractPeriodJa(c), n: result.months.length })}</dd></div>
    <div><dt>${T.breakdown.totalAmount}</dt><dd class="num">${money(c.totalAmount, vm.unit)}</dd></div>
    ${profitView() && c.profitAmount ? html`<div><dt>${T.settings.profitTitle}</dt><dd class="num">${money(c.profitAmount, vm.unit)}</dd></div>` : null}
    ${c.note ? html`<div><dt>${T.contract.note}</dt><dd>${c.note}</dd></div>` : null}
    ${c.documentPath ? html`<div class="yn-facts-wide"><dt>${T.contract.documentPath}</dt><dd>${docPathView(c.documentPath, c.projectName || c.customerName)}</dd></div>` : null}
    ${c.costEstimatePath ? html`<div class="yn-facts-wide"><dt>${T.contract.costEstimatePath}</dt><dd>${docPathView(c.costEstimatePath, c.projectName || c.customerName, { copyLabel: T.docPath.costCopyLabel })}</dd></div>` : null}
  </dl>`);
}
```

```js
display(nothing());
// 節の目次（§201）。見出しを拾って固定する。セルの枠ごと貼り付くので単独のセルにする
if (vm) display(sectionNav());
```

```js
if (store && result) mountFilterBar(store, model, { show: ["period", "method", "unit"] });
```

```js
display(nothing());
if (vm && !vm.inRange) {
  display(note(fmt(T.contract.noOverlap, { from: monthJa(state.from), to: monthJa(state.to) }), "warn"));
}
```

```js
display(nothing());
if (vm) {
  const { contract: c, totals, unit, period } = vm;
  const f = result.forecasts[vm.method];
  const elapsedLabel = (months) =>
    months.length === 0 ? T.kpi.noElapsed : fmt(T.kpi.elapsed, { span: monthSpanJa(months), n: months.length, prelim: months[months.length - 1] > model.meta.lastFinalMonth ? T.kpi.elapsedPrelim : "" });
  const subtitle = `${c.customerName} / ${c.projectName} ・ ${periodJa(period)}`;
  const inTarget = f.breakdown.contractMonthsInTarget.length > 0;
  const fEnd = vm.endForecasts[vm.method];
  display(
    kpiRow([
      statTile({ label: fmt(T.contract.budgetPeriod, { period: periodJa(period) }), value: money(totals.budget, unit), sub: `${totals.contractCount ? period.from === c.startMonth && period.to === c.endMonth ? T.contract.wholePeriod : T.contract.sumInPeriod : ""}`, breakdown: () => bd.budgetAggregateSpec({ model, contractIds: [c.contractId], period, unit }) }),
      statTile({ label: T.columns.cost, value: money(totals.cost, unit), sub: withOrigin(fmt(T.contract.costSub, { hours: formatHours(totals.hours), pm: totals.personMonthsStandard.toFixed(2) }), vm.origin, unit), breakdown: () => bd.costAggregateSpec({ model, contractIds: [c.contractId], period, unit }) }),
      statTile({
        label: T.kpi.grossProfit,
        value: money(totals.grossProfit, unit),
        sub: html`${T.kpi.marginPrefix} ${bd.numberButton(formatPercent(totals.grossMargin), () => bd.marginSpec({ totals, unit, subtitle }), { className: "yn-num-inline", ariaLabel: T.kpi.marginAria })}`,
        status: totals.grossProfit < 0 ? { kind: "danger", text: T.kpi.deficit } : null,
        breakdown: () => bd.grossProfitSpec({ budget: totals.budget, cost: totals.cost, unit, subtitle }),
      }),
      statTile({
        label: T.kpi.burnRate,
        value: formatPercent(totals.burnRate),
        sub: html`${burnMeter(totals.burnRate, model.config.burnRateDangerThreshold)}<span>${fmt(T.kpi.burnSub, { elapsed: elapsedLabel(totals.burnRateBreakdown.elapsedMonths), threshold: formatPercent(model.config.burnRateDangerThreshold, 0) })}</span>`,
        status: totals.isOverBudget ? { kind: "danger", text: T.kpi.overBudget } : totals.burnRate === null ? { kind: "neutral", text: T.kpi.noElapsed } : { kind: "ok", text: T.kpi.withinRange },
        breakdown: () => bd.burnRateSpec({ totals, unit, threshold: model.config.burnRateDangerThreshold, asOfMonth: model.meta.asOfMonth, subtitle }),
      }),
      statTile({
        label: fmt(T.kpi.forecast, { method: methodLabel(f.method, model.config) }),
        value: inTarget ? money(f.forecastGrossProfit, unit) : "—",
        sub: inTarget ? fmt(T.kpi.forecastSub, { budget: money(f.targetBudget, unit), cost: money(f.forecastCost, unit) }) : T.contract.notInTarget,
        status: !inTarget ? { kind: "neutral", text: T.contract.outOfScope } : contractForecastStatus(f),
        breakdown: () => bd.forecastSpec({ forecast: f, contract: c, unit, config: model.config, model }),
        emphasis: true,
      }),
      // 期間が契約の全期間でなければ、契約の終了月までの着地も並べる（年度をまたぐ案件の収支を見るため）
      vm.isWhole
        ? null
        : statTile({
            label: fmt(T.kpi.forecastEnd, { method: methodLabel(fEnd.method, model.config) }),
            value: money(fEnd.forecastGrossProfit, unit),
            sub: fmt(T.kpi.forecastEndSub, { end: monthJa(c.endMonth), budget: money(fEnd.targetBudget, unit), cost: money(fEnd.forecastCost, unit) }),
            status: contractForecastStatus(fEnd),
            breakdown: () => bd.forecastSpec({ forecast: fEnd, contract: c, unit, config: model.config, model }),
          }),
    ].filter(Boolean), { columns: vm.isWhole ? 5 : 6 }),
  );
}
```

```js
display(nothing());
// 目標（§63）。目標が無ければ何も出さない
if (vm) {
  const sec = targetSection({ model, kind: "project", id: vm.contract.contractId, name: `${vm.contract.customerName} / ${vm.contract.projectName}`, method: vm.method, unit: vm.unit });
  if (sec) display(sec);
}
```

```js
display(nothing());
if (vm) {
  const series = withTargets(vm.series, (m) => targetForMonth(model, "project", vm.contract.contractId, m));
  display(sectionTitle(T.charts.monthlyTitle, fmt(T.contract.monthlyHint, { period: periodJa(vm.period), asOfMonth: monthJa(model.meta.asOfMonth), method: methodLabel(vm.method, model.config), fyStart: model.config.fiscalYearStartMonth })));
  // 棒を押すと、その月の人ごとの実績（§201。下の「月ごとの予実」の実績の数字と同じ内訳）
  const monthSpec = (month, d) => {
    const cm = vm.months.find((m) => m.month === month);
    return cm && d.cost > 0 ? bd.costMonthSpec({ contract: vm.contract, cm, unit: vm.unit, model }) : null;
  };
  display(monthlyFigure({ model, series, unit: vm.unit, dark, history: dailyHistory, contractIds: [vm.contract.contractId], period: vm.period, exportName: `contract_${vm.contract.contractId}_monthly`, table: false, monthSpec, ...splitProps(store, state) }));
}
```

```js
// 今月の進捗（日別の速報。§61）。読めなければ出さない
const daily = await loadDaily(FileAttachment("./data/daily.json"));
// 日・週・四半期・年度の切り替え（§130）。日ごとの実績は日・週などを選んだときに初めて読む
const dailyHistory = lazyJson(FileAttachment("./data/daily-history.json"));
```

```js
display(nothing());
if (vm) {
  display(dailySection(dailyFor(model, daily, [vm.contract.contractId], vm.period, targetForMonth(model, "project", vm.contract.contractId, model.meta.asOfMonth)), { unit: vm.unit, dark, subtitle: `${vm.contract.customerName} / ${vm.contract.projectName}`, exportName: `contract_${vm.contract.contractId}_daily_${model.meta.asOfMonth}`, range: { model, period: vm.period, history: dailyHistory, contractIds: [vm.contract.contractId], targetOf: (m) => targetForMonth(model, "project", vm.contract.contractId, m) } }));
}
```

```js
display(nothing());
if (vm) {
  const { contract: c, months, unit } = vm;
  display(sectionTitle(T.contract.monthlyTableTitle, fmt(T.contract.monthlyTableHint, { method: methodLabel(vm.method, model.config) })));
  const fcExpense = new Map();
  const fc = forecastMonthlyCost(model, [c.contractId], vm.method, fcExpense);
  const forecast = result.forecasts[vm.method];
  const rows = months.map((m) => {
    const isForecast = m.status === "future";
    const cost = isForecast ? (fc.get(m.month) ?? 0) : m.cost;
    const grossProfit = cost === null ? null : m.budget - cost;
    return {
      key: m.month,
      month: m.month,
      status: m.status,
      isForecast,
      budget: m.budget,
      cost,
      grossProfit,
      expense: isForecast ? (fcExpense.get(m.month) ?? 0) : (m.otherCost ?? 0),
      grossMargin: cost === null ? null : grossMarginOf(m.budget, cost),
      hours: m.hours,
      businessDays: m.businessDays,
      members: new Set(m.costLines.map((l) => l.memberId)).size, // 月の途中で単価・所属が変わった人は行が分かれる（§186）ので人で数える
      rateMissing: m.costLines.some((l) => l.rateMissing),
      cm: m,
    };
  });
  const fcCell = (r, text, chip = false) => (r.isForecast ? html`<span class="yn-cell-forecast" title=${fmt(T.contract.forecastTitle, { method: methodLabel(vm.method, model.config) })}>${text}${chip ? statusChip("neutral", T.contract.forecastChip) : null}</span>` : text);
  const columns = [
    { key: "month", label: T.charts.colMonth, type: "text", render: (r) => monthJa(r.month), sortValue: (r) => r.month, exportValue: (r) => r.month },
    { key: "status", label: T.columns.status, type: "status", get: (r) => ({ kind: r.status === "final" ? "ok" : r.status === "preliminary" ? "prelim" : "neutral", text: STATUS_LABELS[r.status], title: null }), sortValue: (r) => r.status },
    { key: "budget", label: T.columns.budget, type: "money", breakdown: (r) => bd.budgetMonthSpec({ contract: c, cm: r.cm, unit }) },
    { key: "cost", label: T.columns.cost, type: "money", render: (r, u) => fcCell(r, money(r.cost, u), true), breakdown: (r) => (r.isForecast ? bd.forecastSpec({ forecast, contract: c, unit, config: model.config, model, subtitle: fmt(T.contract.forecastMonthSubtitle, { month: monthJa(r.month), remaining: money(forecast.breakdown.remainingCost, unit), n: forecast.breakdown.remainingMonths.length }) }) : bd.costMonthSpec({ contract: c, cm: r.cm, unit, model })) },
    // 工数と費用を分ける（§211）: 実績（先の月は見込み）の内訳。工数以外の費用のある案件だけ
    ...(state?.split === "1" && rows.some((r) => r.expense !== 0)
      ? [
          { key: "costLabor", label: T.charts.costLabor, type: "money", hideOnPhone: true, get: (r) => r.cost - r.expense, render: (r, u) => fcCell(r, money(r.cost - r.expense, u)) },
          { key: "costExpense", label: T.charts.costExpense, type: "money", hideOnPhone: true, get: (r) => r.expense, render: (r, u) => fcCell(r, money(r.expense, u)) },
        ]
      : []),
    { key: "grossProfit", label: T.columns.grossProfit, type: "money", render: (r, u) => fcCell(r, money(r.grossProfit, u)), breakdown: (r) => bd.grossProfitSpec({ budget: r.budget, cost: r.cost, unit, subtitle: `${c.customerName} / ${c.projectName} ${monthJa(r.month)}${r.isForecast ? T.contract.forecastSuffix : ""}` }) },
    { key: "grossMargin", label: T.columns.grossMargin, type: "percent", render: (r) => fcCell(r, formatPercent(r.grossMargin)), breakdown: (r) => bd.marginSpec({ budget: r.budget, cost: r.cost, grossMargin: r.grossMargin, unit, subtitle: `${c.customerName} / ${c.projectName} ${monthJa(r.month)}${r.isForecast ? T.contract.forecastSuffix : ""}` }) },
    // 時間・作業者数も押すと、その月の人ごとの実績（§187）
    { key: "hours", label: T.columns.hours, type: "hours", hideNarrow: true, breakdown: (r) => bd.costMonthSpec({ contract: c, cm: r.cm, unit, model }) },
    { key: "members", label: T.contract.colMembers, type: "int", hideOnPhone: true, hideNarrow: true, render: (r) => (r.rateMissing ? html`${integer(r.members)} <span class="yn-muted" title=${T.contract.membersRateMissingTitle}>${T.contract.membersRateMissing}</span>` : integer(r.members)), breakdown: (r) => bd.costMonthSpec({ contract: c, cm: r.cm, unit, model }) },
    { key: "businessDays", label: T.contract.colBusinessDays, type: "int", hideOnPhone: true, hideNarrow: true },
  ];
  // 合計行は KPI と同じコアの Totals（期間の予算合計、原価・粗利は実績月のみ）。合計行の数値に根拠ボタンは付けない
  const t = vm.totals;
  display(
    dataTable({
      columns,
      rows,
      unit,
      caption: T.contract.monthlyTableTitle,
      exportName: `contract_${c.contractId}_monthly_${vm.period.from}_${vm.period.to}`,
      order: keyOrder((r) => r.month),
      sort: { key: "month", dir: "asc" },
      summary: { name: T.contract.totalActualOnly, budget: t.budget, cost: t.cost, expense: expenseOfCosts(t.costs), grossProfit: t.grossProfit, grossMargin: t.grossMargin, hours: t.hours, members: null, businessDays: null, status: null },
    }),
  );
}
```

```js
display(nothing());
if (vm) {
  const { contract: c, months, unit } = vm;
  const teamName = (id) => model.teamTree[id]?.name ?? model.teams.find((t) => t.teamId === id)?.name ?? id;
  const rows = vm.memberCosts.map((r) => ({ ...r, key: r.memberId, teams: originOrgText(r, teamName), rateText: r.rates.map((x) => money(x, "yen")).join(" / "), months: r.monthCount }));
  display(sectionTitle(T.team.membersTitle, fmt(T.contract.membersHint, { period: periodJa(vm.period) })));
  const columns = [
    { key: "memberName", label: T.breakdown.colMember, type: "text", memberTip: (r) => r.memberId, render: (r) => html`${r.memberName}${r.rateMissing ? html` ${statusChip("neutral", T.breakdown.rateMissing, T.team.rateMissingTitle)}` : ""}${originChips(r, T.contract.supportTitle)}`, sortValue: (r) => r.memberName },
    { key: "teams", label: T.team.colTeamAtTime, type: "text", hideOnPhone: true, render: (r) => originOrgCell(r, teamName) },
    // 役職・区分・所属組織（「列」で選べる。§124）
    ...memberInfoColumns(model, treeMonthFor(model, vm.period)),
    // 時間・実績は押すと月ごとの実績行（チーム詳細・顧客詳細と同じ。§187）
    { key: "hours", label: T.columns.hours, type: "hours", breakdown: (r) => memberCostSpec({ model, contractIds: [c.contractId], period: vm.period, unit, member: r, subtitle: `${periodJa(vm.period)} ・ ${c.customerName} / ${c.projectName}` }) },
    { key: "rateText", label: T.breakdown.colRate, type: "text", align: "num", sortValue: (r) => Math.max(...r.rates), hideOnPhone: true, exportLabel: T.contract.rateExportLabel, exportValue: (r) => (r.rates.length === 1 ? r.rates[0] : r.rates.join(" / ")) },
    { key: "amount", label: T.columns.cost, type: "moneyYen", breakdown: (r) => memberCostSpec({ model, contractIds: [c.contractId], period: vm.period, unit, member: r, subtitle: `${periodJa(vm.period)} ・ ${c.customerName} / ${c.projectName}` }) },
    { key: "share", label: T.team.colShare, type: "percent" },
    { key: "months", label: T.team.colWorkMonths, type: "int", hideOnPhone: true },
  ];
  if (rows.length === 0) display(emptyState({ title: T.team.noWorkTitle, text: T.contract.noWorkText, icon: "○" }));
  else display(dataTable({ columns, rows, unit, caption: T.team.membersTitle, exportName: `contract_${c.contractId}_members_${vm.period.from}_${vm.period.to}`, order: peopleOrder(model, treeMonthFor(model, vm.period)), sort: { key: "amount", dir: "desc" }, rowHref: (r) => store.href("./member", {}, { id: r.memberId }) }));
}
```

```js
// 工数の明細（SPEC §30）。この表だけが使うので、他の表示を待たせずに後から読む
import { decodeWorkRows, filterWorkRows, monthRange } from "./core/index.js";
import { workTaskSection } from "./components/work.js";
const workRows = readJson(FileAttachment("./data/work-hours.json")).then((d) => decodeWorkRows(d)).catch(() => null);
```

```js
display(nothing());
if (vm && workRows) {
  const c = vm.contract;
  display(
    workTaskSection({
      rows: filterWorkRows(workRows, { period: vm.period, contractIds: [c.contractId] }),
      months: monthRange(vm.period.from, vm.period.to).filter((m) => m <= model.meta.asOfMonth),
      unit: vm.unit,
      config: model.config,
      hint: fmt(T.work.sectionHintContract, { period: periodJa(vm.period) }),
      exportName: `contract_${c.contractId}_tasks_${vm.period.from}_${vm.period.to}`,
      detail: { model, period: vm.period },
    }),
  );
}
```

```js
display(nothing());
// 工数以外の費用（外注費・部材費など。§198）。登録の無い案件には出さない
if (vm) {
  const { contract: c, unit, period } = vm;
  const rows = summarizeExpenses(result.months, period).map((r) => ({ ...r, key: r.type, remaining: r.unplanned ? null : r.budget - r.forecast }));
  if (rows.length > 0) {
    const spec = (r) => bd.expenseTypeSpec({ contract: c, months: result.months, type: r.type, unit, period });
    display(sectionTitle(T.expenses.sectionTitle, fmt(T.expenses.sectionHint, { period: periodJa(period) })));
    const columns = [
      { key: "type", label: T.expenses.colType, type: "text" },
      { key: "budget", label: T.expenses.colBudget, type: "money", render: (r, u) => (r.unplanned ? EMPTY_VALUE : money(r.budget, u)), breakdown: spec },
      { key: "actual", label: T.expenses.colActualSum, type: "money", breakdown: spec },
      { key: "burnRate", label: T.expenses.colBurn, type: "percent", hideOnPhone: true },
      { key: "forecast", label: T.expenses.colForecast, type: "money", breakdown: spec },
      { key: "remaining", label: T.expenses.colRemaining, type: "money", hideOnPhone: true },
      { key: "state", label: T.expenses.colState, type: "status", get: (r) => (r.unplanned ? { kind: "neutral", text: T.expenses.unplanned, title: T.expenses.unplannedTitle } : r.overBudget ? { kind: "danger", text: T.expenses.over, title: null } : { kind: "ok", text: T.expenses.within, title: null }), sortValue: (r) => (r.overBudget ? 0 : r.unplanned ? 1 : 2) },
    ];
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    display(
      dataTable({
        columns,
        rows,
        unit,
        caption: T.expenses.sectionTitle,
        exportName: `contract_${c.contractId}_expenses_${period.from}_${period.to}`,
        order: textOrder((r) => r.type),
        sort: { key: "actual", dir: "desc" },
        summary: { name: T.expenses.total, budget: sum("budget"), actual: sum("actual"), forecast: sum("forecast"), burnRate: null, remaining: null, state: null },
      }),
    );
    display(html`<p class="yn-table-actions"><a class="yn-btn yn-btn-sm" href=${store.href("./masters", {}, { view: "expenses" })}>${T.expenses.register}</a></p>`);
  }
}
```

```js
display(nothing());
if (vm) {
  const { contract: c, unit } = vm;
  // 方式の説明はカードに出さず、見出しの「?」にまとめる
  display(
    sectionTitle(
      T.contract.forecastCompareTitle,
      html`${fmt(T.contract.forecastCompareHint, { period: periodJa(vm.period), method: methodLabel(vm.method, model.config) })}${FORECAST_METHODS.map((m) => html`<span class="yn-me-help"><strong>${methodLabel(m, model.config)}</strong> ${methodDescription(m, model.config.forecastRecentMonths)}</span>`)}`,
    ),
  );
  const showProfit = profitView();
  const cards = FORECAST_METHODS.map((m) => {
    const f = result.forecasts[m];
    const b = f.breakdown;
    const inTarget = b.contractMonthsInTarget.length > 0;
    const fEnd = vm.endForecasts[m];
    const selected = m === vm.method;
    const warn = m === "assignment" ? (b.noAssignments ? T.contract.noAssignments : null) : b.noActuals ? T.contract.noActuals : null;
    const btn = html`<button type="button" class="yn-btn yn-btn-sm" aria-pressed=${selected ? "true" : "false"}>${selected ? T.contract.selected : T.contract.useMethod}</button>`;
    btn.addEventListener("click", () => store.set({ method: m }));
    return html`<article class=${`yn-card yn-forecast-card${selected ? " is-selected" : ""}${(showProfit ? f.isLoss : f.isDeficit) && inTarget ? " is-danger" : ""}`} aria-current=${selected ? "true" : null}>
      <h3 class="yn-forecast-title">${methodLabel(m, model.config)}</h3>
      <div class="yn-forecast-value">${inTarget ? bd.numberButton(money(f.forecastGrossProfit, unit), () => bd.forecastSpec({ forecast: f, contract: c, unit, config: model.config, model }), { className: "yn-kpi-value", ariaLabel: fmt(T.contract.forecastAria, { method: methodLabel(m, model.config) }) }) : html`<span class="yn-kpi-value">—</span>`}
        ${inTarget ? ((st) => statusChip(st.kind, st.text, st.title ?? null))(contractForecastStatus(f)) : statusChip("neutral", T.contract.notInTargetChip)}</div>
      <dl class="yn-forecast-facts">
        <div><dt>${T.breakdown.targetBudget}</dt><dd class="num">${money(f.targetBudget, unit)}</dd></div>
        <div><dt>${fmt(T.contract.actualCostMonths, { n: b.actualMonths.length })}</dt><dd class="num">${money(b.actualCost, unit)}</dd></div>
        <div><dt>${fmt(T.contract.remainingCostMonths, { n: b.remainingMonths.length })}</dt><dd class="num">${money(b.remainingCost, unit)}</dd></div>
        <div><dt>${T.breakdown.forecastCost}</dt><dd class="num">${money(f.forecastCost, unit)}</dd></div>
        ${showProfit && f.targetProfit > 0 ? html`<div><dt>${T.charts.legendProfitCap}</dt><dd class="num">${money(f.targetBudget + f.targetProfit, unit)}</dd></div>` : null}
        ${vm.isWhole
          ? null
          : html`<div class="yn-forecast-end"><dt>${fmt(T.contract.endForecastFact, { end: monthJa(c.endMonth) })}</dt><dd class="num">${bd.numberButton(money(fEnd.forecastGrossProfit, unit), () => bd.forecastSpec({ forecast: fEnd, contract: c, unit, config: model.config, model }), { className: (showProfit ? fEnd.isLoss : fEnd.isDeficit) ? "yn-num-inline yn-danger-text" : "yn-num-inline", ariaLabel: fmt(T.contract.endForecastAria, { method: methodLabel(m, model.config) }) })}</dd></div>`}
      </dl>
      ${warn ? html`<p class="yn-note yn-note-warn">${warn}</p>` : null}
      ${btn}
    </article>`;
  });
  display(html`<div class="yn-forecast-grid">${cards}</div>`);
}
```

```js
// 作業時間（元データ）。メンバー詳細・チーム詳細と同じ部品（§187）
const worklogSectionEl = vm ? worklogSection({ model, contractIds: [vm.contract.contractId], period: vm.period, unit: vm.unit, exportName: `contract_${vm.contract.contractId}_worklogs` }) : null;
```

```js
display(nothing());
if (worklogSectionEl) display(worklogSectionEl);
```
