/**
 * 単位を切り替えられるグラフの枠（SPEC §130）。
 * - monthlyFigure: 月次推移（全体・チーム・顧客・案件の詳細）。日・週・月・四半期・年度
 * - memberHoursFigure: メンバー詳細の計画と実績の時間。日・週・月・四半期・年度
 * 月は今までと同じグラフ。四半期・年度は月の値を足す。日・週は日ごとの実績（data/daily-history.json・data/member-days.json）を
 * 選んだときに初めて読む。日は終わりの DAY_UNIT_MONTHS か月だけ出す。
 */
import { html } from "htl";
import { h } from "./dom.js";
import { T } from "../i18n/index.js";
import { chartFigure } from "./chart-zoom.js";
import { hasExpense, memberHoursChart, memberHoursLegend, monthlyChart, monthlyLegend, seriesTable } from "./charts.js";
import { bucketLabel, bucketTick, bucketTipValue, chartLoadFailed, chartMessage, loadUnit, saveUnit, unitSwitch } from "./chart-units.js";
import { monthJa, periodJa } from "./format.js";
import { memberHoursBucketSpec, openBreakdown, budgetAggregateSpec, costAggregateSpec } from "./breakdown.js";
import { CHART_UNITS, isOutsideRow, bucketDays, bucketMemberHours, bucketMonths, contractDailyActuals, dayUnitRange } from "../core/index.js";

/** 単位ごとに描き直す入れ物。build(unit) は { figure } を返すか、Promise で返す（読み込み中は loading を出す） */
function switchable(kind, render) {
  const host = h("div", { class: "yn-unit-figure" });
  let unit = loadUnit(kind, CHART_UNITS);
  let token = 0;
  const show = () => {
    const my = ++token;
    const controls = unitSwitch({
      units: CHART_UNITS,
      value: unit,
      onChange: (u) => {
        unit = u;
        saveUnit(kind, u);
        show();
        host.querySelector(`.yn-chart-unit [data-unit="${u}"]`)?.focus();
      },
    });
    const out = render(unit, controls);
    if (out instanceof Promise) {
      host.replaceChildren(out.placeholder ?? chartFigure({ title: "", controls, draw: () => chartMessage(T.charts.loading) }));
      out.then((fig) => {
        if (my === token) host.replaceChildren(fig);
      });
    } else host.replaceChildren(out);
  };
  show();
  return host;
}

const tableDetails = (table) => html`<details class="yn-details"><summary><span class="yn-disc" aria-hidden="true"></span>${T.pages.showTable}</summary>${table}</details>`;

/**
 * 月次推移。series は analysis.seriesWithForecast（＋ withTargets）の出力、contractIds は対象の案件（null = すべて）。
 * history は lazyJson(FileAttachment("./data/daily-history.json"))
 */
/** 月の表の数字の計算根拠: 予算はその月の案件ごとの予算、実績・時間はその月の案件ごとの実績（§187） */
function monthBreakdown(model, contractIds, unit) {
  const one = (m) => ({ from: m, to: m });
  return {
    budget: (r) => budgetAggregateSpec({ model, contractIds, period: one(r.month), unit }),
    cost: (r) => costAggregateSpec({ model, contractIds, period: one(r.month), unit }),
    hours: (r) => costAggregateSpec({ model, contractIds, period: one(r.month), unit }),
  };
}

/**
 * 「工数と費用を分ける」（§211）: 単位の切り替えの横の小さなチェック。工数以外の費用（§198）のある対象だけ出す。
 * 入れると実績・見込みの棒が工数と費用の 2 段になり、表に工数・費用の列が出る（合計・予算との比べ方は変えない）
 */
function splitCheck(on, onChange) {
  const input = h("input", { type: "checkbox", "data-role": "cost-split" });
  input.checked = on;
  input.addEventListener("change", () => onChange(input.checked, input));
  return h("label", { class: "yn-chart-split" }, [input, T.charts.splitToggle]);
}

/**
 * 画面から monthlyFigure に渡す「工数と費用を分ける」の値と切り替え（§211）。値は表示条件（state.split）に覚え、
 * 切り替えると画面のグラフと表が描き直る。描き直した後、チェックにフォーカスを戻す（キーボードで続けて操作できるように）
 */
export function splitProps(store, state) {
  return {
    split: state?.split === "1",
    onSplit: (on, from = null) => {
      store.set({ split: on ? "1" : "0" });
      // 画面が描き直されて、押したチェックが新しいものに置き換わるのを待つ
      let tries = 0;
      const refocus = () => {
        const box = document.querySelector("[data-role=cost-split]");
        if (box && box !== from) box.focus({ preventScroll: true });
        else if (++tries < 60 && !(from?.isConnected && document.activeElement !== from)) requestAnimationFrame(refocus);
      };
      requestAnimationFrame(refocus);
    },
  };
}

export function monthlyFigure({ model, series, unit, dark, history, contractIds = null, period, exportName, title = T.charts.monthlyTitle, table = true, monthSpec = null, split = false, onSplit = null }) {
  const startMonth = model.config.fiscalYearStartMonth;
  const asOfMonth = model.meta.asOfMonth;
  const byMonth = monthBreakdown(model, contractIds, unit);
  // 棒を押すとその期間の内訳（§201）: 実績のある期間は案件ごとの実績、まだ実績の無い期間は予算。
  // 1 案件の詳細は monthSpec（その月の人ごとの実績）。日・週は棒が細かいので押せない（月・四半期・年度だけ）
  const pickSpec = (d, u) => {
    if (u === "month" && monthSpec) {
      const spec = monthSpec(d.month, d);
      if (spec) return spec;
    }
    const months = u === "month" ? [d.month] : [...(d.months ?? [])].sort();
    const r = { month: months[0], period: { from: months[0], to: months[months.length - 1] } };
    const p = r.period;
    return d.cost > 0 ? costAggregateSpec({ model, contractIds, period: p, unit }) : u === "month" ? byMonth.budget(r) : budgetAggregateSpec({ model, contractIds, period: p, unit });
  };
  // 費用の無い対象では分けない（チェックも出さない）
  const canSplit = hasExpense(series);
  split = split && canSplit;
  const figure = (u, unitControls, data, sub) => {
    const controls = canSplit && onSplit ? h("div", { class: "yn-chart-controls" }, [unitControls, splitCheck(split, onSplit)]) : unitControls;
    const isMonth = u === "month";
    const onPick = u === "month" || u === "quarter" || u === "year" ? (d, opener) => openBreakdown(() => pickSpec(d, u), opener) : null;
    const opts = isMonth
      ? {}
      : { tick: (d, i) => bucketTick(d, i, startMonth), tipLabel: (d) => bucketTipValue(d, startMonth, d.isActual ? "" : T.charts.suffixForecast), tipName: T.charts.tipPeriod, minBar: 1, fitDots: true };
    return chartFigure({
      title,
      subtitle: sub,
      legend: monthlyLegend(dark, data, { split }),
      controls,
      draw: (width, height) => monthlyChart({ series: data, monthSeries: series, unit, dark, width, height, asOfMonth, title, onPick, split, ...opts }),
      // 月の表の数字は押すと案件ごとの内訳（§187）
      after: table ? tableDetails(seriesTable(data, { unit, split, exportName: isMonth ? exportName : `${exportName}_${u}`, ...(isMonth ? { breakdownOf: monthBreakdown(model, contractIds, unit) } : { label: (d) => bucketLabel(d, startMonth) }) })) : null,
    });
  };
  return switchable("monthly", (u, controls) => {
    if (u === "month") return figure(u, controls, series, periodJa(period));
    if (u === "quarter" || u === "year") return figure(u, controls, bucketMonths(series, u, startMonth), periodJa(period));
    const range = u === "day" ? dayUnitRange(period, asOfMonth) : period;
    const loading = chartFigure({ title, subtitle: periodJa(range), controls, draw: () => chartMessage(T.charts.loading) });
    const p = history().then((hist) => {
      if (!hist) return chartFigure({ title, subtitle: periodJa(range), controls, draw: () => chartLoadFailed(T.charts.loadFailed) });
      const actuals = contractDailyActuals(model, hist, contractIds ?? undefined, range);
      const data = bucketDays(series, actuals, { unit: u, range, asOf: model.meta.asOf, holidays: model.holidays });
      return figure(u, controls, data, periodJa(range));
    });
    p.placeholder = loading;
    return p;
  });
}

/**
 * メンバー詳細の計画と実績の時間。series は core の memberMonthlySeries の出力、months はそのメンバーの MemberMonth（運用保守以外の内訳に使う）。
 * days は lazyJson(FileAttachment("./data/member-days.json"))
 */
export function memberHoursFigure({ model, series, memberId, memberName = memberId, memberMonths, includeOutside, dark, days, period, contractHref = null, title = T.charts.memberHoursTitle }) {
  const startMonth = model.config.fiscalYearStartMonth;
  const asOf = model.meta.asOf;
  const asOfMonth = model.meta.asOfMonth;
  const figure = (u, controls, data, sub, file = null) => {
    const isMonth = u === "month";
    // 棒を押すとその期間の内訳（§130。日・週は作業時間の明細から案件 × 作業）
    const onPick = (d, opener) =>
      openBreakdown(
        () =>
          memberHoursBucketSpec({
            model,
            member: { memberId, memberName },
            bucket: isMonth ? { ...d, unit: "month", months: [d.month] } : d,
            label: isMonth ? monthJa(d.month) : bucketTipValue(d, startMonth),
            memberMonths,
            includeOutside,
            days: file?.members?.[memberId] ?? null,
            contractHref,
          }),
        opener,
      );
    const isNow = (d) => d.months.includes(asOfMonth) && (u === "day" ? d.from <= asOf : true);
    const isFuture = (d) => (u === "day" || u === "week" ? d.to > asOf : d.months[d.months.length - 1] >= asOfMonth);
    const opts = isMonth
      ? {}
      : { tick: (d, i) => bucketTick(d, i, startMonth), tipLabel: (d) => bucketTipValue(d, startMonth), tipName: T.charts.tipPeriod, minBar: 1, isNow, isFuture, unitName: T.charts.unitLabels[u] };
    return chartFigure({
      title,
      subtitle: sub,
      legend: memberHoursLegend(dark, data, asOfMonth, isMonth ? null : isNow),
      controls,
      draw: (width, height) => memberHoursChart({ series: data, dark, width, height, asOfMonth, title, onPick, ...opts }),
    });
  };
  return switchable("memberHours", (u, controls) => {
    if (u === "month") return figure(u, controls, series, periodJa(period));
    if (u === "quarter" || u === "year") return figure(u, controls, bucketMemberHours(series, u, { startMonth }), periodJa(period));
    const range = u === "day" ? dayUnitRange(period, asOfMonth) : period;
    const loading = chartFigure({ title, subtitle: periodJa(range), controls, draw: () => chartMessage(T.charts.loading) });
    const p = days().then((file) => {
      if (!file) return chartFigure({ title, subtitle: periodJa(range), controls, draw: () => chartLoadFailed(T.charts.loadFailed) });
      // 月ごとの運用保守以外の計画・実績（日に配るときに、運用保守と分けて配る）
      const parts = new Map();
      for (const mm of memberMonths) {
        if (mm.memberId !== memberId) continue;
        let plannedOutside = 0;
        let actualOutside = 0;
        for (const row of mm.byContract) {
          if (!isOutsideRow(row)) continue;
          plannedOutside += row.plannedHours;
          actualOutside += row.actualHours;
        }
        parts.set(mm.month, { plannedOutside, actualOutside });
      }
      const data = bucketMemberHours(series, u, { startMonth, range, days: file.members?.[memberId] ?? null, parts, includeOutside, holidays: model.holidays, asOf });
      return figure(u, controls, data, periodJa(range), file);
    });
    p.placeholder = loading;
    return p;
  });
}
