---
title: メンバー別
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
import { UNASSIGNED_TEAM_ID, planGapThresholds, aggregateMembers, normalizeName, ownTeamScope, searchHit, planGaps } from "./core/index.js";
import { mergeMemberAggregates, teamGuests } from "./core/members.js";
import { createStore } from "./components/state.js";
import { keepInputInside, onTextInput } from "./components/text-input.js";
import { scopeFor, teamName, memberIdsInTeam } from "./components/analysis.js";
import { contractOrder, peopleOrder, textOrder, thenBy } from "./components/order.js";
import { pageHeader, sectionTitle, loadJson, note, withToday, nothing } from "./components/layout.js";
import { mountFilterBar } from "./components/filters.js";
import { statTile, kpiRow, statusChip } from "./components/kpi.js";
import { withOrigin } from "./components/team-detail.js";
import { noticeBell } from "./components/notice-bell.js";
// KPI 4 枚（計画原価・実績原価・差額・稼働率）。1024px でも 4 枚が 1 行（狭いと 2×2）に並ぶようにクラスを足す
const memberKpiRow = (tiles) => {
  const row = kpiRow(tiles, { columns: 4 });
  row.classList.add("yn-kpi-4");
  return row;
};
import { dataTable, contractNameCell, PREVIEW_ROWS } from "./components/table.js";
import * as bd from "./components/breakdown.js";
import { EMPTY_VALUE, money, moneySigned, varianceNote, formatHours, formatPercent, dateJa, leaveLabel, monthJa, periodJa } from "./components/format.js";
```

```js
// model.json（全ページ共通）と member-months.json（メンバー別だけ）を並行して読む
const model = await loadJson(
  {
    json: async () => {
      const [m, d] = await Promise.all([readJson(FileAttachment("./data/model.json")).then(withToday), readJson(FileAttachment("./data/member-months.json"))]);
      return { ...m, memberMonths: d.memberMonths, notices: d.notices ?? null };
    },
  },
  { skeleton: "page-skeleton" },
);
const store = model ? createStore(model) : null;
// 確認が必要な実績の件数（§157。ヘッダーのベルと同じ数え方。誰が開いても全員分）
const noticeCounts = new Map();
if (model?.notices) {
  for (const id of Object.keys(model.notices.items ?? {})) {
    const n = noticeBell(document, model.notices, { id, month: model.meta.asOfMonth, months: model.notices.months, today: model.meta.asOf, only: true }, T.notices);
    if (n) noticeCounts.set(id, n.count);
  }
}
// メンバーごとの MemberMonth（根拠パネル用）
const monthsByMember = new Map();
for (const mm of model?.memberMonths ?? []) {
  if (!monthsByMember.has(mm.memberId)) monthsByMember.set(mm.memberId, []);
  monthsByMember.get(mm.memberId).push(mm);
}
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
// 検索欄の初期値（URL の q。ストアの外＝ページ固有）
const initialQuery = new URLSearchParams(location.search).get("q") ?? "";
// 終了した人も表示するか（一時不在の人はいつも出す。§155）（URL の f=left。既定は隠す。案件一覧の「期間外の案件も表示」と同じ扱い。§138）
const initialShowLeft = (new URLSearchParams(location.search).get("f") ?? "").split(",").includes("left");
```

```js
// 同じ条件の集計は使い回す（単位を変えたとき・前の条件に戻したときに集計し直さない。SPEC §107）
const aggregateMembersCached = (() => {
  const cache = new Map();
  return (model, scope) => {
    const key = JSON.stringify([scope.period.from, scope.period.to, scope.includeOutside ?? false, scope.memberIds ?? null, scope.contractIds ?? null]);
    let v = cache.get(key);
    if (!v) {
      v = aggregateMembers(model, scope);
      if (cache.size >= 16) cache.delete(cache.keys().next().value);
      cache.set(key, v);
    }
    return v;
  };
})();
```

```js
// 応援・ヘルプの判定（§134）も条件ごとに使い回す（単位・検索を変えたときに作業の月を走査し直さない）
const teamGuestsCached = (() => {
  const cache = new Map();
  return (period, team, contractIds, tree) => {
    const key = JSON.stringify([period.from, period.to, team, contractIds]);
    let v = cache.get(key);
    if (!v) {
      v = teamGuests(model, { period, contractIds, ownScope: ownTeamScope(tree, team) });
      if (cache.size >= 16) cache.delete(cache.keys().next().value);
      cache.set(key, v);
    }
    return v;
  };
})();
```

```js
const vm = (() => {
  if (!model || !state) return null;
  const scope = scopeFor(model, state);
  const fullPeriod = scope.period;
  // 比較は経過月（期間内で基準月以前）で行う。未来月は実績が無く、期間全体の計画と比べると見かけ上よく見えるため（SPEC §18.2）
  const allFuture = fullPeriod.from > model.meta.asOfMonth;
  const period = allFuture ? fullPeriod : { from: fullPeriod.from, to: fullPeriod.to < model.meta.asOfMonth ? fullPeriod.to : model.meta.asOfMonth };
  // 契約外を含むか（§50.4。フィルタバーの切替）。計画・実績の両方に効く
  const includeOutside = state.outside === "1";
  const all = aggregateMembersCached(model, { period, includeOutside });
  // 所属チーム（基準月 = 期間の終了月。未来は基準月）で絞る。上位チームは配下を含む。
  // 「未設定」は所属チームが空か、基準月の組織に無いメンバー
  // 対象の人は「期間全体」で決める（経過月だけで決めると、未来月にだけアサインのある人が期間全体の計画から抜ける）
  const allFull = period.to === fullPeriod.to ? all : aggregateMembersCached(model, { period: fullPeriod, includeOutside });
  const memberIds = memberIdsInTeam(allFull.members, state.team, scope.tree);
  // チームを選んだときは、チームの案件に入った他チームの人（応援）・所属チームの無い人（ヘルプ）も出す（§134）。
  // この人たちはチームの案件の分だけを数える（運用保守以外は含めない）。課長・部長など上位の組織の人は応援にしない
  const guests =
    state.team && state.team !== UNASSIGNED_TEAM_ID && !scope.teamMissing && scope.contractIds.length
      ? teamGuestsCached(fullPeriod, state.team, scope.contractIds, scope.tree)
      : [];
  const guestOrigin = new Map(guests.map((g) => [g.memberId, g.origin]));
  // 計画のある応援・ヘルプ（実績だけの人は表の上のボタンで出す。体制図の「実績だけの応援・ヘルプ」と同じ）
  const plannedGuestIds = guests.filter((g) => g.planned).map((g) => g.memberId);
  const spotIds = new Set(guests.filter((g) => !g.planned).map((g) => g.memberId));
  const guestIds = guests.map((g) => g.memberId);
  // 所属メンバー（ownIds）と応援・ヘルプ（gIds）を合わせた集計
  const teamAgg = (p, ownIds, gIds) => {
    const a = aggregateMembersCached(model, { period: p, memberIds: ownIds ?? undefined, includeOutside });
    return gIds.length ? mergeMemberAggregates(a, aggregateMembersCached(model, { period: p, memberIds: gIds, contractIds: scope.contractIds })) : a;
  };
  const aggOf = (ids) => teamAgg(period, ids.filter((id) => !guestOrigin.has(id)), ids.filter((id) => guestOrigin.has(id)));
  const agg = memberIds ? teamAgg(period, memberIds, guestIds) : all;
  // 期間全体の計画（未来月を含む）。KPI の補足に出す
  const fullAgg = period.to === fullPeriod.to ? agg : teamAgg(fullPeriod, memberIds, guestIds);
  // 所属（事業本部・部・課）は基準月のマスタの値（「列」で選べる列。§106.1）
  const orgOf = new Map();
  for (const r of model.members) if (r.effectiveFrom <= all.baseMonth && (orgOf.get(r.memberId)?.effectiveFrom ?? "") <= r.effectiveFrom) orgOf.set(r.memberId, r);
  const rows = agg.members.map((m) => ({
    ...m,
    key: m.memberId,
    origin: guestOrigin.get(m.memberId) ?? null,
    spot: spotIds.has(m.memberId),
    division: orgOf.get(m.memberId)?.division ?? "",
    department: orgOf.get(m.memberId)?.department ?? "",
    section: orgOf.get(m.memberId)?.section ?? "",
    contractCount: m.byContract.filter((c) => !c.outsideType).length,
    teamName: m.teamId ? teamName(model, m.teamId, scope.tree) : "",
    searchText: normalizeName(`${m.memberId} ${m.memberName} ${m.title ?? ""}`),
  }));
  // 実績の KPI の下の「うち応援 ○・ヘルプ ○」（チーム詳細と同じ。§72）
  const origin = { supportHours: 0, supportAmount: 0, helpHours: 0, helpAmount: 0 };
  for (const m of agg.members) {
    const o = guestOrigin.get(m.memberId);
    if (o === "support") (origin.supportHours += m.actualHours), (origin.supportAmount += m.actualCost);
    else if (o === "help") (origin.helpHours += m.actualHours), (origin.helpAmount += m.actualCost);
  }
  return { scope, period, fullPeriod, allFuture, fullAgg, agg, aggOf, rows, memberIds, plannedGuestIds, spotCount: rows.filter((r) => r.spot).length, origin, includeOutside, unit: state.unit, baseMonth: all.baseMonth, includesPreliminary: agg.members.some((m) => m.includesPreliminary) };
})();
```

```js
display(nothing());
if (model) {
  display(
    pageHeader({
      model,
      title: T.app.pages.members,
      lead: T.members.lead,
      breadcrumbs: [{ label: T.app.pages.index, href: store.href("./") }, { label: T.app.pages.members }],
      includesPreliminary: vm?.includesPreliminary ?? false,
    }),
  );
}
```

```js
if (store) mountFilterBar(store, model, { show: ["period", "team", "outside", "unit"] });
```

```js
display(nothing());
if (vm?.scope.teamMissing) {
  display(note(fmt(T.members.teamMissing, { team: vm.scope.teamLabel, month: monthJa(vm.baseMonth) }), "warn"));
}
```

```js
display(nothing());
if (vm) {
  const { agg, unit, period, fullPeriod, fullAgg } = vm;
  const t = agg.total;
  const subtitle = `${vm.scope.teamLabel} ・ ${periodJa(period)}`;
  // 期間全体の計画は KPI の補足に出す（経過月で比べる理由は見出しの「?」）
  if (vm.allFuture) display(note(fmt(T.members.futureOnly, { period: periodJa(fullPeriod) })));
  display(
    memberKpiRow([
        statTile({ label: fmt(T.members.plannedCostPeriod, { period: periodJa(period) }), value: money(t.plannedCost, unit), sub: fmt(T.members.plannedSub, { hours: formatHours(t.plannedHours), n: t.memberCount, whole: period.to !== fullPeriod.to ? fmt(T.members.wholePeriodSuffix, { value: money(fullAgg.total.plannedCost, unit) }) : "" }), breakdown: () => bd.memberTotalsSpec({ members: agg.members, total: t, measure: "plannedCost", unit, period }) }),
        statTile({ label: T.breakdown.actualCost, value: money(t.actualCost, unit), sub: withOrigin(fmt(T.members.actualSub, { hours: formatHours(t.actualHours), unplanned: formatHours(t.unplannedHours) }), vm.origin, unit), breakdown: () => bd.memberTotalsSpec({ members: agg.members, total: t, measure: "actualCost", unit, period }) }),
        statTile({ label: T.members.varianceTile, value: moneySigned(t.variance, unit), sub: t.plannedCost === 0 && t.actualCost === 0 ? "" : varianceNote(t.variance, unit), breakdown: () => bd.memberVarianceSpec({ plannedCost: t.plannedCost, actualCost: t.actualCost, unit, subtitle }) }),
        statTile({ label: T.members.utilizationTile, value: formatPercent(t.utilization), sub: t.utilization === null ? T.breakdown.utilZero : `${formatHours(t.actualHours)} ÷ ${formatHours(t.plannedHours)}`, breakdown: () => bd.memberUtilizationSpec({ plannedHours: t.plannedHours, actualHours: t.actualHours, utilization: t.utilization, unplannedHours: t.unplannedHours, subtitle }) }),
    ]),
  );
}
```


```js
// 実績だけの応援・ヘルプを表に出すか（ページ内で保持。期間・単位を変えても戻さない）
const spotView = { on: false };
```

```js
// 応援・ヘルプのチップ（§134）。所属の行（2 行目）の先頭に付ける（名前が長くても隠れないように）
const originChip = (r) =>
  r.origin === "support"
    ? html`<span class="yn-chip yn-chip-neutral" data-origin="support" title=${T.members.supportTitle}>${T.team.support}</span> `
    : r.origin === "help"
      ? html`<span class="yn-chip yn-chip-neutral yn-chip-help" data-origin="help" title=${r.memberUnknown ? T.team.helpUnknownTitle : T.members.helpTitle}>${T.team.help}</span> `
      : null;
```

```js
// 検索フォームは model だけに依存し 1 回だけ描く（期間・単位を変えても作り直さない）
const searchForm = (() => {
  if (!model) return null;
  const form = html`<form class="yn-chip-filters" role="search" aria-label=${T.members.searchLabel}></form>`;
  form.addEventListener("submit", (ev) => ev.preventDefault());
  const input = html`<input type="search" class="yn-input" id="yn-m-text" placeholder=${T.members.searchPlaceholder} value=${initialQuery} aria-label=${T.members.searchAria}>`;
  // 打ち終わってから反映（1 文字ごと・日本語の変換中には表を作り直さない。§105）
  keepInputInside(input);
  onTextInput(input, () => {
    form.value = { text: input.value, showLeft: form.value.showLeft };
    // URL の q に書き戻す（詳細から「戻る」で復元するため）
    const url = new URL(location.href);
    if (input.value) url.searchParams.set("q", input.value);
    else url.searchParams.delete("q");
    history.replaceState(history.state, "", url);
    form.dispatchEvent(new CustomEvent("input", { bubbles: true }));
  });
  // 不在の人（基準月に不在）は既定で隠し、チェックしたときだけ表に出す（§138。KPI・合計の母集団は従来どおり）
  const left = html`<input type="checkbox" id="yn-m-left" checked=${initialShowLeft}>`;
  keepInputInside(left);
  left.addEventListener("change", () => {
    const url = new URL(location.href);
    if (left.checked) url.searchParams.set("f", "left");
    else url.searchParams.delete("f");
    history.replaceState(history.state, "", url);
    form.value = { text: input.value, showLeft: left.checked };
    form.dispatchEvent(new CustomEvent("input", { bubbles: true }));
  });
  form.append(
    html`<label class="yn-filter-label" for="yn-m-text">${T.members.searchHead}</label>`,
    input,
    html`<label class="yn-toggle-chip" for="yn-m-left" title=${T.members.chipShowLeftTitle}>${left}<span>${T.members.chipShowLeft}</span></label>`,
  );
  form.value = { text: initialQuery, showLeft: initialShowLeft };
  return form;
})();
```

```js
display(nothing());
if (searchForm) display(searchForm);
```

```js
const listFilter = searchForm ? Generators.input(searchForm) : { text: "", showLeft: false };
```

```js
display(nothing());
if (vm) {
  const { unit, period } = vm;
  const q = normalizeName(listFilter?.text ?? "");
  const searched = q ? vm.rows.filter((r) => searchHit(`${r.searchText} ${normalizeName(r.teamName)}`, q)) : vm.rows;
  // 終了した人は「終了した人も表示」を入れたときだけ（§138）。一時不在の人はいつも出す（§155）
  const gone = (r) => r.leftFrom && r.leftKind !== "temporary";
  const leftN = listFilter?.showLeft ? 0 : searched.filter(gone).length;
  const matched = leftN ? searched.filter((r) => !gone(r)) : searched;
  // 実績だけの応援・ヘルプ（チームの案件に計画が無い人）は、ボタンを押したときだけ出す（§134。体制図と同じ畳み方）
  const spotN = matched.filter((r) => r.spot).length;
  const spotBtn = spotN
    ? html`<button type="button" class="yn-btn yn-btn-sm" id="yn-m-spot" aria-pressed=${spotView.on ? "true" : "false"}>${fmt(T.members.spotToggle, { n: spotN })}</button>`
    : null;
  display(
    sectionTitle(
      T.members.sectionTitle,
      fmt(T.members.sectionHint, { period: periodJa(period), elapsed: period.to !== vm.fullPeriod.to ? T.members.elapsedSuffix : "", month: monthJa(vm.baseMonth) }),
      null,
      leftN ? fmt(T.members.hiddenLeft, { n: leftN }) : null,
      spotBtn,
    ),
  );
  const monthsOf = (r) => (monthsByMember.get(r.memberId) ?? []).filter((mm) => period.from <= mm.month && mm.month <= period.to);
  // 応援・ヘルプの人はチームの案件の分だけ（§134）
  const within = (r) => (r.origin ? { contractIds: vm.scope.contractIds, includeOutside: false } : { includeOutside: vm.includeOutside });
  const sub = (r) => r.memberName;
  const contractHref = (id) => store.href("./contract", {}, { id });
  const chips = (r) => {
    const list = [];
    if (r.leftFrom) list.push({ kind: "neutral", text: leaveLabel(r.leftKind), title: fmt(T.members.chipLeftTitle, { month: dateJa(r.leftDate ?? `${r.leftFrom}-01`), label: leaveLabel(r.leftKind) }) });
    if (r.memberUnknown) list.push({ kind: "neutral", text: T.members.chipUnknown, title: T.members.chipUnknownTitle });
    if (r.rateMissing) list.push({ kind: "neutral", text: T.breakdown.rateMissing, title: T.members.chipRateMissingTitle });
    if (r.unplannedHours > 0) list.push({ kind: "neutral", text: fmt(T.members.chipUnplanned, { hours: formatHours(r.unplannedHours) }), title: T.members.chipUnplannedTitle });
    // 速報はページ見出しのバッジで示す（ほぼ全員に付いてしまい行ごとのチップは情報にならない）
    return list;
  };
  const columns = [
    {
      key: "memberName",
      label: T.breakdown.colMember,
      sublabel: T.members.colMemberSub,
      type: "text",
      // 2 行目に ID・所属チーム・役職（列を分けると 1280/1024px に収まらないため。Excel には別列で出す）
      render: (r) => html`<span class="yn-cell-2line"><span class="yn-cell-main">${r.memberName}</span><span class="yn-cell-sub">${originChip(r)}${r.teamName || T.members.noTeam}${r.title ? ` ・ ${r.title}` : ""}</span></span>`,
      sortValue: (r) => r.memberName,
      exportValue: (r) => r.memberName,
      memberTip: (r) => r.memberId,
    },
    { key: "memberId", label: T.members.colMemberId, type: "text", exportOnly: true },
    // 「列」で選べる列（§106.1）。所属チーム・役職・区分は従来どおり Excel には常に出す
    { key: "teamName", label: T.members.colTeam, type: "text", optional: true, exportAlways: true, get: (r) => r.teamName || T.members.noTeam },
    { key: "title", label: T.members.colTitle, type: "text", optional: true, exportAlways: true },
    { key: "kindLabel", label: T.members.colKind, type: "text", optional: true, exportAlways: true, get: (r) => (r.memberUnknown ? T.members.chipUnknown : r.kind === "partner" ? T.members.kindPartner : T.members.kindEmployee) },
    { key: "division", label: T.members.colDivision, type: "text", optional: true },
    { key: "department", label: T.members.colDepartment, type: "text", optional: true },
    { key: "section", label: T.members.colSection, type: "text", optional: true },
    { key: "presence", label: T.members.colPresence, type: "text", optional: true, get: (r) => (r.leftFrom ? leaveLabel(r.leftKind) : T.members.presenceActive) },
    { key: "contractCount", label: T.columns.contractCount, type: "int", optional: true },
    { key: "unplannedHours", label: T.members.colUnplannedHours, type: "hours", optional: true },
    { key: "unplannedCost", label: T.members.colUnplannedCost, type: "money", optional: true },
    { key: "plannedHours", label: T.breakdown.plannedHours, type: "hours", hideOnPhone: true, breakdown: (r) => bd.memberPlanSpec({ model, member: r, months: monthsOf(r), ...within(r), unit, measure: "hours", subtitle: periodJa(period), contractHref }) },
    { key: "actualHours", label: T.breakdown.actualHours, type: "hours", hideOnPhone: true, breakdown: (r) => bd.memberActualSpec({ model, member: r, months: monthsOf(r), ...within(r), unit, measure: "hours", subtitle: periodJa(period), contractHref }) },
    { key: "utilization", label: T.breakdown.utilization, type: "percent", breakdown: (r) => bd.memberUtilizationSpec({ plannedHours: r.plannedHours, actualHours: r.actualHours, utilization: r.utilization, unplannedHours: r.unplannedHours, subtitle: sub(r) }) },
    { key: "plannedCost", label: T.breakdown.plannedCost, type: "money", breakdown: (r) => bd.memberPlanSpec({ model, member: r, months: monthsOf(r), ...within(r), unit, subtitle: periodJa(period), contractHref }) },
    { key: "actualCost", label: T.breakdown.actualCost, type: "money", breakdown: (r) => bd.memberActualSpec({ model, member: r, months: monthsOf(r), ...within(r), unit, subtitle: periodJa(period), contractHref }) },
    { key: "variance", label: T.breakdown.variance, sublabel: T.members.varianceSub, type: "money", exportLabel: T.members.varianceExport, render: (r, u) => moneySigned(r.variance, u), breakdown: (r) => bd.memberVarianceSpec({ plannedCost: r.plannedCost, actualCost: r.actualCost, unit, subtitle: sub(r) }) },
    // 確認が必要な実績（§157）。押すとメンバー詳細のその節へ。1024px では表が収まらないので隠す（メンバー詳細には出る）
    {
      key: "noticeCount",
      label: T.notices.colCount,
      type: "int",
      hideMid: true,
      get: (r) => noticeCounts.get(r.memberId) ?? 0,
      render: (r) => {
        const n = noticeCounts.get(r.memberId) ?? 0;
        return n > 0 ? html`<a class="yn-notice-cell" href=${store.href("./member", {}, { id: r.memberId }) + "#yn-member-notices"}>${fmt(T.notices.count, { n })}</a>` : "";
      },
    },
    { key: "status", label: T.columns.status, type: "status", get: chips, hideNarrow: true, sortable: false },
  ];
  // 合計行は表示中のメンバーを母集団にコアで集計し直す（検索・列の絞り込み・実績だけの人の表示に合わせる）
  const totalsFor = (shownRows) => (shownRows.length === vm.rows.length ? vm.agg : vm.aggOf(shownRows.map((r) => r.memberId)));
  const holder = html`<div id="yn-members-table"></div>`;
  const draw = () => {
    const rows = spotView.on ? matched : matched.filter((r) => !r.spot);
    holder.replaceChildren(dataTable({
      columns,
      rows,
      unit,
      caption: T.members.caption,
      order: peopleOrder(model, vm.baseMonth),
      exportName: `members_${period.from}_${period.to}`,
      sort: { key: "actualCost", dir: "desc" },
      rowHref: (r) => store.href("./member", {}, { id: r.memberId }),
      emptyText: q ? T.members.emptySearch : T.members.emptyTitle,
      summary: (shownRows) => {
        const agg = totalsFor(shownRows);
        const st = agg.total;
        return { memberName: null, name: fmt(T.members.totalRow, { n: shownRows.length }), plannedHours: st.plannedHours, actualHours: st.actualHours, utilization: st.utilization, plannedCost: st.plannedCost, actualCost: st.actualCost, variance: st.variance, unplannedHours: st.unplannedHours, unplannedCost: st.unplannedCost, teamName: null, title: null, status: null, agg };
      },
      summaryBreakdown: (col, { agg }) => (["plannedHours", "actualHours", "utilization", "plannedCost", "actualCost", "variance"].includes(col.key) ? () => bd.memberTotalsSpec({ members: agg.members, total: agg.total, measure: col.key, unit, period }) : null),
    }));
  };
  draw();
  spotBtn?.addEventListener("click", () => {
    spotView.on = !spotView.on;
    spotBtn.setAttribute("aria-pressed", spotView.on ? "true" : "false");
    draw();
  });
  display(holder);
  if (vm.rows.length === 0) display(note(T.members.emptyText));
}
```

```js
display(nothing());
// 計画とのずれ（§64）: メンバーごとの計画と実績の表の下に置く（§68）。確定した月だけで、メンバー × 案件の計画時間と実績時間を比べる。検索欄には連動しない
if (vm) {
  const gapAt = planGapThresholds(model.config);
  const gaps = planGaps(model, { ...gapAt, period: vm.fullPeriod, memberIds: vm.memberIds ?? undefined, includeOutside: vm.includeOutside, guests: { memberIds: vm.plannedGuestIds, contractIds: vm.scope.contractIds } });
  const jp = gaps.judgedPeriod;
  const status = !jp ? T.members.gapNoConfirmed : gaps.rows.length ? fmt(T.members.gapStatus, { period: periodJa(jp), n: gaps.rows.length }) : fmt(T.members.gapNone, { period: periodJa(jp) });
  const toPlan = html`<a class="yn-btn yn-btn-sm" id="yn-gap-plan-link" href=${state.team ? `./plan?team=${encodeURIComponent(state.team)}` : "./plan"}>${T.members.gapToPlan}</a>`;
  display(html`<div id="yn-plan-gaps">${sectionTitle(T.members.gapTitle, fmt(T.members.gapHint, { ratio: formatPercent(gapAt.ratio), hours: formatHours(gapAt.minHours) }), gaps.rows.length ? toPlan : null, status)}</div>`);
  if (gaps.rows.length) {
    const guestOrigin = new Map(vm.rows.filter((r) => r.origin).map((r) => [r.memberId, r.origin]));
    const byId = new Map(model.contracts.map((r) => [r.contract.contractId, r.contract]));
    const kindText = { unplanned: T.members.gapUnplanned, noActual: T.members.gapNoActual, over: T.members.gapOver, under: T.members.gapUnder };
    const rows = gaps.rows.map((g) => {
      const k = byId.get(g.contractId);
      const outside = typeof g.outsideType === "string";
      return {
        ...g,
        key: `${g.memberId}\u0000${g.contractId}`,
        origin: guestOrigin.get(g.memberId) ?? null,
        outside,
        outsideLabel: outside ? bd.outsideRowLabel(g.outsideType) : "",
        memberTeamName: g.teamId ? teamName(model, g.teamId, vm.scope.tree) : T.members.noTeam,
        customerName: k?.customerName ?? "",
        projectName: k?.projectName ?? "",
        teamName: k?.teamId ? teamName(model, k.teamId, vm.scope.tree) : T.numbers.unassignedTeam,
        startMonth: k?.startMonth ?? "",
        endMonth: k?.endMonth ?? "",
        kindLabel: kindText[g.kind],
      };
    });
    const signedHours = (h) => (h > 0 ? `+${formatHours(h)}` : h < 0 ? `−${formatHours(-h)}` : formatHours(0));
    const columns = [
      {
        key: "memberName",
        label: T.breakdown.colMember,
        type: "text",
        render: (r) => html`<span class="yn-cell-2line"><span class="yn-cell-main">${r.memberName}</span><span class="yn-cell-sub">${originChip(r)}${r.memberTeamName}</span></span>`,
        memberTip: (r) => r.memberId,
      },
      { key: "memberId", label: T.members.colMemberId, type: "text", exportOnly: true },
      { key: "contractId", label: T.columns.contract, type: "text", render: (r) => (r.outside ? html`<span class="yn-cell-main">${r.outsideLabel}</span>` : contractNameCell(r)), sortValue: (r) => (r.outside ? r.outsideLabel : `${r.customerName} / ${r.projectName}`), exportValue: (r) => (r.outside ? r.outsideLabel : `${r.customerName} / ${r.projectName}`) },
      { key: "kind", label: T.members.gapColKind, type: "status", get: (r) => [{ kind: "neutral", text: r.kindLabel }], sortValue: (r) => r.kindLabel, exportValue: (r) => r.kindLabel },
      { key: "plannedHours", label: T.breakdown.plannedHours, type: "hours", hideOnPhone: true },
      { key: "actualHours", label: T.breakdown.actualHours, type: "hours", hideOnPhone: true },
      { key: "diffHours", label: T.members.gapColDiff, sublabel: T.members.gapColDiffSub, type: "hours", render: (r) => signedHours(r.diffHours), sortValue: (r) => Math.abs(r.diffHours) },
    ];
    display(
      dataTable({
        columns,
        rows,
        unit: vm.unit,
        caption: T.members.gapCaption,
        order: thenBy(peopleOrder(model, vm.baseMonth), contractOrder((r) => r), textOrder((r) => r.outsideLabel)),
        exportName: `plan_gaps_${jp.from}_${jp.to}`,
        sort: { key: "diffHours", dir: "desc" },
        rowHref: (r) => store.href("./member", {}, { id: r.memberId }),
        maxHeight: 420,
        previewRows: PREVIEW_ROWS,
      }),
    );
  }
}
```
