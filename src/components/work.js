/**
 * 作業種別と工数（SPEC §30）の画面部品
 *
 * - workTaskSpec:    作業種別ごとの内訳（根拠パネル）
 * - workTaskSection: 詳細画面の「作業種別の内訳」（表。契約内 → 契約外、月別の時間）
 * - workHoursChart:  月次推移（契約内・契約外の人月を積み上げ）
 * 工数の明細は data/work-hours.json（decodeWorkRows で WorkRow[] に戻したもの）を使う。
 */
import * as Plot from "@observablehq/plot";
import { html } from "htl";
import { scaledPx } from "./appearance.js";
import { T, fmt } from "../i18n/index.js";
import { personMonths, workByTask } from "../core/index.js";
import { EMPTY_VALUE, STATUS_LABELS, decimal, formatHours, formatPercent, maxFractionFormat, money, moneySigned, monthJa, monthShort } from "./format.js";
import { BUDGET_LINE_WIDTH, chartColors, chartLegend, hatchFill } from "./charts.js";
import { dataTable, PREVIEW_ROWS } from "./table.js";
import { largestFirst, textOrder, thenBy } from "./order.js";
import { sectionTitle, note } from "./layout.js";
import { workTaskDetailSpec } from "./worklog-explorer.js";

/** 人月の表示（小数 2 桁） */
export function pm(hours, config) {
  return fmt(T.numbers.personMonths, { value: decimal(personMonths(hours, config.standardHoursPerMonth), 2) });
}

/**
 * 作業時間の表し方（時間｜人月。SPEC §163）。既定は時間。選んだ方はこのブラウザ（localStorage）に覚える。
 * 表・グラフは見出し・軸に単位を 1 回だけ書き、セルは数字だけ（workNum）。KPI・吹き出しは単位つき（workText）
 */
export const WORK_UNITS = ["hours", "pm"];
const WORK_UNIT_KEY = "yojitsu-navi:work-unit";
export function loadWorkUnit() {
  try {
    const v = localStorage.getItem(WORK_UNIT_KEY);
    return WORK_UNITS.includes(v) ? v : "hours";
  } catch {
    return "hours";
  }
}
export function saveWorkUnit(unit) {
  try {
    if (unit === "hours") localStorage.removeItem(WORK_UNIT_KEY);
    else localStorage.setItem(WORK_UNIT_KEY, unit);
  } catch {
    // 保存できなくても切り替えは効く
  }
}
/** 並べ替え・Excel 出力の値（時間か人月の数） */
export function workValue(hours, config, unit) {
  return unit === "pm" ? personMonths(hours, config.standardHoursPerMonth) : hours;
}
/** 時間の数字（10h 以上は整数、未満は小数 1 桁まで） */
function hoursNum(hours) {
  return maxFractionFormat(Math.abs(hours) >= 10 ? 0 : 1).format(hours);
}
/** 表のセル（数字だけ。単位は列の見出し） */
export function workNum(hours, config, unit) {
  if (typeof hours !== "number" || !Number.isFinite(hours)) return EMPTY_VALUE;
  return unit === "pm" ? decimal(personMonths(hours, config.standardHoursPerMonth), 2) : hoursNum(hours);
}
/** 単位つき（KPI・吹き出し） */
export function workText(hours, config, unit) {
  if (typeof hours !== "number" || !Number.isFinite(hours)) return EMPTY_VALUE;
  return unit === "pm" ? pm(hours, config) : `${hoursNum(hours)}h`;
}
/** 差（+／−。0 に丸まるときは符号なし）。withUnit = 単位も付ける */
export function workSigned(hours, config, unit, withUnit = true) {
  const text = withUnit ? workText(Math.abs(hours), config, unit) : workNum(Math.abs(hours), config, unit);
  const zero = unit === "pm" ? Math.abs(personMonths(hours, config.standardHoursPerMonth)) < 0.005 : Math.abs(hours) < 0.05;
  return zero ? (withUnit ? workText(0, config, unit) : workNum(0, config, unit)) : hours > 0 ? `+${text}` : `−${text}`;
}
/** 列の見出し・軸の単位（「時間」「人月」） */
export function workUnitName(unit) {
  return unit === "pm" ? T.work.colPm : T.work.colHours;
}
/** 列の見出し（「運用保守（時間）」） */
export function workColLabel(label, unit) {
  return fmt(T.work.colWithUnit, { label, unit: workUnitName(unit) });
}

export function categoryLabel(category) {
  return category === "outside" ? T.work.outside : T.work.contract;
}

function taskLabel(line) {
  return line.task === "" ? T.work.emptyTask : line.task;
}

/** 作業種別ごとの内訳（根拠パネル）。rows は対象の WorkRow[] */
export function workTaskSpec({ title, subtitle = null, rows, config }) {
  const lines = workByTask(rows);
  const contractHours = lines.filter((l) => l.category === "contract").reduce((s, l) => s + l.hours, 0);
  const outsideHours = lines.filter((l) => l.category === "outside").reduce((s, l) => s + l.hours, 0);
  const table = (category) => {
    const ls = lines.filter((l) => l.category === category);
    if (ls.length === 0) return null;
    return {
      title: categoryLabel(category),
      table: {
        columns: [{ label: T.work.colTask }, { label: T.work.colHours, align: "num" }, { label: T.work.colPm, align: "num" }, { label: T.work.colShare, align: "num" }],
        rows: ls.map((l) => [html`${taskLabel(l)}${l.unclassified ? html` <span class="yn-chip yn-chip-neutral" title=${T.work.unclassifiedTitle}>${T.work.unclassified}</span>` : null}`, workNum(l.hours, config, "hours"), workNum(l.hours, config, "pm"), formatPercent(l.share)]),
      },
    };
  };
  return {
    title,
    subtitle,
    formula: fmt(T.work.pmFormula, { hours: config.standardHoursPerMonth }),
    rows: [
      { label: T.work.contract, value: `${formatHours(contractHours)}（${pm(contractHours, config)}）` },
      { label: T.work.outside, value: `${formatHours(outsideHours)}（${pm(outsideHours, config)}）`, note: T.work.outsideNote },
      { label: T.work.total, value: `${formatHours(contractHours + outsideHours)}（${pm(contractHours + outsideHours, config)}）`, emphasis: true },
    ],
    sections: [table("contract"), table("outside")].filter(Boolean),
  };
}

/** 表に出す月（期間の最後の 12 か月まで。多いと横に長くなりすぎるため） */
const MAX_MONTH_COLUMNS = 12;

/**
 * 詳細画面の「作業種別の内訳」。
 * rows = 期間で絞った WorkRow[]。months = 期間の全月。showAmount = 実績額の列（契約内のみ）を出す
 */
// 作業種別の表の基本の順（§168）: 運用保守 → 運用保守以外、その中は時間の多い順 → 作業名
const taskOrder = thenBy((a, b) => (a.category === "contract" ? 0 : 1) - (b.category === "contract" ? 0 : 1), largestFirst((r) => r.hours), textOrder((r) => r.task));

export function workTaskSection({ rows, months, unit, config, title = T.work.sectionTitle, hint, exportName, showAmount = true, emptyText = T.work.empty, detail = null }) {
  const lines = workByTask(rows);
  // 時間を押すと、その作業を誰が・いつしたか（§187。detail = { model, period }）
  const taskSpec = detail ? (month) => (r) => workTaskDetailSpec({ model: detail.model, rows, task: r.task, category: r.category, month, period: detail.period }) : () => undefined;
  const shownMonths = months.slice(-MAX_MONTH_COLUMNS);
  const contract = lines.filter((l) => l.category === "contract");
  const outside = lines.filter((l) => l.category === "outside");
  const sumOf = (ls, f) => ls.reduce((s, l) => s + (f(l) ?? 0), 0);
  const columns = [
    { key: "category", label: T.work.colCategory, type: "text", get: (r) => (r.category ? categoryLabel(r.category) : ""), hideOnPhone: true },
    {
      key: "task",
      label: T.work.colTask,
      type: "text",
      render: (r) => html`<span><span class="yn-task-name" title=${taskLabel(r)}>${taskLabel(r)}</span>${r.unclassified ? html` <span class="yn-chip yn-chip-neutral" title=${T.work.unclassifiedTitle}>${T.work.unclassified}</span>` : null}${r.category === "outside" ? html` <span class="yn-chip yn-chip-neutral only-phone">${T.work.outside}</span>` : null}</span>`,
      sortValue: (r) => r.task,
      exportValue: (r) => taskLabel(r),
    },
    // 時間は見出しに単位があるのでセルは数字だけ（§165。作業時間の表 §163 と同じ）
    { key: "hours", label: T.work.colHours, type: "hours", render: (r) => workNum(r.hours, config, "hours"), breakdown: taskSpec(null) },
    { key: "pm", label: T.work.colPm, type: "custom", align: "num", get: (r) => personMonths(r.hours, config.standardHoursPerMonth), render: (r) => decimal(personMonths(r.hours, config.standardHoursPerMonth), 2), breakdown: taskSpec(null), exportLabel: T.work.colPm },
    { key: "share", label: T.work.colShare, sublabel: T.work.colShareSub, type: "percent", hideOnPhone: true },
    ...(showAmount ? [{ key: "amount", label: T.work.colAmount, type: "money", render: (r, u) => (r.amount === null ? T.work.notCounted : money(r.amount, u)), breakdown: taskSpec(null), exportValue: (r) => (r.amount === null ? null : r.amount) }] : []),
    // 月の列も数字だけ。単位は最初の月の見出しの下に 1 回だけ（§165）
    ...shownMonths.map((m, i) => ({ key: `m:${m}`, label: monthShort(m, m === shownMonths[0]), sublabel: i === 0 ? fmt(T.work.unitSub, { unit: T.work.colHours }) : null, type: "hours", hideOnPhone: true, get: (r) => r.byMonth[m] ?? 0, render: (r) => (r.byMonth[m] ? workNum(r.byMonth[m], config, "hours") : EMPTY_VALUE), breakdown: taskSpec(m), exportLabel: fmt(T.work.monthHours, { month: m }) })),
  ];
  const all = [...contract, ...outside].map((l) => ({ ...l, key: `${l.category}:${l.task}` }));
  // 合計行は運用保守の作業だけ（列の絞り込み後の行で作り直す）
  const summary = (shown) => {
    const cs = shown.filter((l) => l.category === "contract");
    return {
      category: null,
      task: fmt(T.work.contractTotal, { n: cs.length }),
      unclassified: false,
      hours: sumOf(cs, (l) => l.hours),
      share: null,
      amount: sumOf(cs, (l) => l.amount),
      byMonth: Object.fromEntries(shownMonths.map((m) => [m, sumOf(cs, (l) => l.byMonth[m])])),
    };
  };
  const section = html`<section class="yn-work-section">
    ${sectionTitle(title, outside.length ? `${hint ?? ""} ${T.work.outsideTip}`.trim() : hint)}
    ${all.length === 0
      ? note(emptyText)
      : html`${dataTable({ columns, rows: all, unit, caption: title, exportName, order: taskOrder, sort: null, summary, maxHeight: 520, previewRows: PREVIEW_ROWS })}
          ${months.length > shownMonths.length ? note(fmt(T.work.monthsTrimmed, { n: shownMonths.length })) : null}`}
  </section>`;
  return section;
}

/**
 * 作業時間・リソース計画のグラフの色（§131・§150）。kind = "actual"（作業時間＝実績の側: 運用保守は橙、運用保守以外は茶）、
 * "plan"（リソース計画＝予定の側: 運用保守は青、運用保守以外は薄い青）。紫は目標の上限（§140）なので使わない
 */
export function workColors(dark, kind = "actual") {
  const c = chartColors(dark);
  return kind === "plan"
    ? { ...c, contract: c.budget, outside: dark ? "#8ab8ee" : "#93b9e6" }
    : { ...c, contract: c.cost, outside: dark ? "#b8936f" : "#8a6446", plan: c.budget };
}

/** 作業時間の凡例。plan = 計画の線を出すか、prelim = 速報（斜線）の棒があるか */
export function workHoursLegend(dark, { plan = false, prelim = false } = {}) {
  const c = workColors(dark);
  return chartLegend([
    ...(plan ? [{ label: T.work.legendPlan, color: c.plan, shape: "line" }] : []),
    { label: T.work.contract, color: c.contract },
    { label: T.work.outside, color: c.outside },
    ...(prelim ? [{ label: T.work.legendPrelim, color: c.contract, shape: "rect-hatched" }] : []),
  ]);
}

/**
 * 月次推移（運用保守・運用保守以外の人月を積み上げ、運用保守の計画を青の段の線で重ねる。§150）。
 * series は月（core の workMonthlySeries ＋ plannedHours）か、まとめた期間（core の bucketWork）。
 * 今日を含む期間（isNow）は速報なので斜線（§125）。onPick(d, plot) を渡すと棒を押したときに呼ぶ
 */
export function workHoursChart({ series, config, dark = false, width = 640, height = 260, asOfMonth, tick = null, tipLabel = null, tipName = T.charts.tipMonth, isFuture = null, isNow = null, unitName = T.charts.unitLabels.month, onPick = null, unit = "hours" }) {
  const c = workColors(dark);
  const n = series.length;
  if (n === 0) return html`<div class="yn-chart-empty">${T.charts.noMonths}</div>`;
  const now = (p) => (isNow ? isNow(p) : p.month === asOfMonth) && p.contractHours + p.outsideHours > 0;
  const hatch = series.some(now) ? { contract: hatchFill(c.contract), outside: hatchFill(c.outside) } : null;
  const data = [];
  series.forEach((p, i) => {
    const h = hatch && now(p);
    data.push({ i, kind: "contract", pm: workValue(p.contractHours, config, unit), fill: h ? hatch.contract.fill : c.contract, stroke: h ? c.contract : "none", p });
    data.push({ i, kind: "outside", pm: workValue(p.outsideHours, config, unit), fill: h ? hatch.outside.fill : c.outside, stroke: h ? c.outside : "none", p });
  });
  const every = Math.max(n > 14 ? 2 : 1, Math.ceil(n / Math.max(1, Math.floor((width - 64) / 44))));
  const ticks = series.map((_, i) => i).filter((i) => i % every === 0);
  const firstFuture = series.findIndex((p) => (isFuture ? isFuture(p) : p.month > asOfMonth));
  const half = Math.min(0.35, Math.max(0.12, 12 / Math.max(1, (width - 80) / n)));
  const hasPlan = series.some((p) => p.plannedHours > 0);
  const planPm = (p) => workValue(p.plannedHours ?? 0, config, unit);
  // 吹き出し・押したときの値（plot.value）は { ...期間, i }
  const points = series.map((p, i) => ({ ...p, i }));
  const plot = Plot.plot({
    width,
    height,
    marginLeft: scaledPx(48),
    marginRight: scaledPx(16),
    marginTop: scaledPx(24),
    marginBottom: scaledPx(32),
    style: { background: "transparent", color: c.text, fontSize: `${scaledPx(12)}px`, fontFamily: "inherit", overflow: "visible" },
    x: { domain: [-0.5, n - 0.5], ticks, tickFormat: (i) => (series[i] ? (tick ? tick(series[i], i) : monthShort(series[i].month, i === 0)) : ""), tickSize: 0, label: null, line: false },
    // すべて 0 人月だと domain が [0,0] になり棒が全高で描かれるので、範囲を与える
    y: { grid: true, label: workUnitName(unit), labelAnchor: "top", labelArrow: "none", nice: true, zero: true, tickSize: 0, line: false, ...(data.every((d) => !(d.pm > 0)) && !hasPlan ? { domain: [0, 1] } : {}) },
    // 塗りは色をそのまま（速報の斜線は url(#…)）
    color: { type: "identity" },
    marks: [
      Plot.gridY({ stroke: c.grid, strokeOpacity: 1 }),
      Plot.ruleY([0], { stroke: c.axis }),
      firstFuture >= 0 ? Plot.rectX([{ x1: firstFuture - 0.5, x2: n - 0.5 }], { x1: "x1", x2: "x2", fill: c.muted, fillOpacity: 0.06 }) : null,
      Plot.rectY(data, Plot.stackY({ x1: (d) => d.i - half, x2: (d) => d.i + half, y: "pm", fill: (d) => d.fill, stroke: (d) => d.stroke, order: ["contract", "outside"], z: "kind" })),
      // 運用保守の計画（予定の側なので青。月ごとの段）
      hasPlan ? Plot.link(series.map((p, i) => ({ i, v: planPm(p) })).filter((d) => d.v > 0), { x1: (d) => d.i - 0.5, x2: (d) => d.i + 0.5, y1: "v", y2: "v", stroke: c.plan, strokeWidth: BUDGET_LINE_WIDTH }) : null,
      Plot.ruleX(points, Plot.pointerX({ x: "i", stroke: c.muted, strokeOpacity: 0.6 })),
      Plot.tip(
        points,
        Plot.pointerX({
          x: "i",
          y: (d) => Math.max(workValue(d.contractHours + d.outsideHours, config, unit), planPm(d)),
          preferredAnchor: "bottom",
          dy: scaledPx(-6),
          fill: c.surface,
          stroke: c.axis,
          fontSize: scaledPx(12),
          channels: {
            [tipName]: (d) => (tipLabel ? tipLabel(d) : fmt(T.charts.tipMonthValue, { month: monthJa(d.month), status: STATUS_LABELS[d.status], suffix: "" })),
            ...(hasPlan ? { [T.work.legendPlan]: (d) => workText(d.plannedHours ?? 0, config, unit) } : {}),
            [T.work.contract]: (d) => workText(d.contractHours, config, unit),
            [T.work.outside]: (d) => workText(d.outsideHours, config, unit),
            ...(series.some((p) => typeof p.memberCount === "number") ? { [T.work.colMembers]: (d) => (typeof d.memberCount === "number" ? fmt(T.work.peopleValue, { n: d.memberCount }) : EMPTY_VALUE) } : {}),
          },
          format: { x: false, y: false },
        }),
      ),
    ].filter(Boolean),
  });
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", fmt(T.work.chartAriaUnit, { unit: unitName, measure: workUnitName(unit) }));
  if (hatch) {
    hatch.contract.attach(plot);
    hatch.outside.attach(plot);
  }
  if (onPick) {
    // 棒を押す（タップ）と、その期間の内訳（計算根拠）を開く（メンバー詳細 §135 と同じ）
    plot.classList.add("yn-chart-pickable");
    plot.addEventListener("click", (ev) => {
      let i = plot.value?.i;
      // 計算根拠を閉じた直後など、吹き出しの値が消えたまま同じ棒を押したときは、押した位置から棒を決める
      if (i === undefined) {
        const svg = plot.tagName?.toLowerCase() === "svg" ? plot : plot.querySelector("svg");
        const sx = plot.scale?.("x");
        if (svg && sx?.invert) i = Math.round(sx.invert(ev.clientX - svg.getBoundingClientRect().left));
      }
      if (i !== undefined && series[i]) onPick(series[i], plot);
    });
  }
  return plot;
}

/** 月次推移の表（グラフと同じ値）。label(r) を渡すと期間の名前（日・週・四半期・年度。§150） */
export function workSeriesTable({ series, config, exportName, label = null, colLabel = T.charts.colMonth, unit = "hours" }) {
  const hasPlan = series.some((p) => p.plannedHours > 0);
  const col = (key, name, hoursOf) => ({ key, label: workColLabel(name, unit), type: "custom", align: "num", get: (r) => workValue(hoursOf(r), config, unit), render: (r) => workNum(hoursOf(r), config, unit) });
  const columns = [
    { key: "label", label: colLabel, type: "text", sortValue: (r) => r.order, exportValue: (r) => r.label },
    ...(hasPlan ? [col("plan", T.work.legendPlan, (r) => r.plannedHours ?? 0)] : []),
    col("contract", T.work.contract, (r) => r.contractHours),
    col("outside", T.work.outside, (r) => r.outsideHours),
    col("total", T.work.total, (r) => r.contractHours + r.outsideHours),
    ...(series.some((p) => typeof p.memberCount === "number") ? [{ key: "memberCount", label: T.work.colMembers, type: "int" }] : []),
  ];
  const rows = series.map((p, i) => ({ ...p, key: p.key ?? p.month, order: i, label: label ? label(p) : monthJa(p.month) }));
  return dataTable({ columns, rows, unit: "yen", caption: T.work.seriesCaption, exportName, order: (a, b) => a.order - b.order, sort: { key: "label", dir: "asc" }, previewRows: series.length > 31 ? PREVIEW_ROWS : null });
}

/**
 * 工数の分布（グループごとに契約内・契約外の人月を横に積み上げ）。groups は core の aggregateWork() の行。
 * チーム軸は末端の組織だけ（上位は配下の合計なので並べると二重になる）。行が多いときは上位 maxRows 件。
 */
/**
 * height を渡すと（拡大表示）、行の高さをその枠に合わせて広げる（28〜40px）。行が多くて収まらないときは 28px で縦に伸び、
 * 縦にスクロールしても目盛りを読めるように人月の軸を上に置く
 */
export function workGroupChart({ groups, config, dark = false, width = 640, height, maxRows = 20, ariaLabel, unit = "hours" }) {
  const c = workColors(dark);
  // 多いときは合計の多い上位 maxRows 件を選び、並びは元の順（チームは組織の木の順）のまま
  const total = (g) => g.totals.contractHours + g.totals.outsideHours;
  const keep = groups.length > maxRows ? new Set(groups.map((g, i) => [total(g), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, maxRows).map(([, i]) => i)) : null;
  const shown = keep ? groups.filter((_, i) => keep.has(i)) : groups;
  if (shown.length === 0) return html`<div class="yn-chart-empty">${T.work.empty}</div>`;
  const data = [];
  for (const g of shown) {
    data.push({ label: g.label, kind: "contract", pm: workValue(g.totals.contractHours, config, unit), g });
    data.push({ label: g.label, kind: "outside", pm: workValue(g.totals.outsideHours, config, unit), g });
  }
  const longest = Math.max(...shown.map((g) => [...g.label].length));
  // 1 文字の幅（文字の大きさ §111 に合わせる）
  const cw = scaledPx(12);
  const marginLeft = Math.min(Math.max(scaledPx(64), longest * cw + 8), Math.round(width * 0.4));
  const plot = Plot.plot({
    width,
    // 上下の余白は文字の大きさ（§111）で増えるので、行の高さとは別に足す
    height: shown.length * (height ? Math.min(40, Math.max(28, Math.floor((height - scaledPx(48)) / shown.length))) : 28) + scaledPx(48),
    marginLeft,
    marginRight: scaledPx(24),
    marginTop: scaledPx(height ? 32 : 24),
    marginBottom: scaledPx(height ? 8 : 24),
    style: { background: "transparent", color: c.text, fontSize: `${scaledPx(12)}px`, fontFamily: "inherit", overflow: "visible" },
    y: { domain: shown.map((g) => g.label), label: null, tickSize: 0, tickFormat: (s) => ([...s].length > Math.floor((marginLeft - 8) / cw) ? `${[...s].slice(0, Math.floor((marginLeft - 8) / cw) - 1).join("")}…` : s) },
    x: { axis: height ? "top" : "bottom", grid: true, label: workUnitName(unit), labelAnchor: "right", labelArrow: "none", nice: true, zero: true, tickSize: 0, line: false, ...(data.every((d) => !(d.pm > 0)) ? { domain: [0, 1] } : {}) },
    color: { domain: ["contract", "outside"], range: [c.contract, c.outside] },
    marks: [
      Plot.gridX({ stroke: c.grid, strokeOpacity: 1 }),
      Plot.ruleX([0], { stroke: c.axis }),
      Plot.barX(data, Plot.stackX({ y: "label", x: "pm", fill: "kind", order: ["contract", "outside"], insetTop: 4, insetBottom: 4 })),
      Plot.tip(
        shown,
        Plot.pointerY({
          y: "label",
          x: (g) => workValue(g.totals.totalHours, config, unit),
          preferredAnchor: "left",
          dx: scaledPx(6),
          fill: c.surface,
          stroke: c.axis,
          fontSize: scaledPx(12),
          channels: {
            [T.work.contract]: (g) => workText(g.totals.contractHours, config, unit),
            [T.work.outside]: (g) => workText(g.totals.outsideHours, config, unit),
            [T.work.colOutsideShare]: (g) => formatPercent(g.totals.outsideShare),
            [T.work.colMembers]: (g) => fmt(T.work.peopleValue, { n: g.totals.memberCount }),
          },
          format: { x: false, y: false },
        }),
      ),
    ],
  });
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", ariaLabel ?? fmt(T.work.distAria, { measure: workUnitName(unit) }));
  return plot;
}

/**
 * リソース計画の月別の合計（SPEC §58）: 運用保守・運用保守以外の人月を積み上げ、人数 × 1.0 人月の破線と、
 * 1.0 人月を超える人がいる月の人数（「!n人」）を重ねる。data は [{ month, main, outside, capacity, over }]（人月）。
 */
export function planLoadChart({ data, dark = false, width = 640, height = 200 }) {
  const c = workColors(dark, "plan");
  const warn = dark ? "#fab219" : "#7a4a00";
  const n = data.length;
  if (n === 0) return html`<div class="yn-chart-empty">${T.charts.noMonths}</div>`;
  const rows = data.flatMap((d, i) => [
    { i, kind: "contract", pm: d.main },
    { i, kind: "outside", pm: d.outside },
  ]);
  const every = Math.max(n > 14 ? 2 : 1, Math.ceil(n / Math.max(1, Math.floor((width - 64) / 44))));
  const ticks = data.map((_, i) => i).filter((i) => i % every === 0);
  const half = Math.min(0.35, Math.max(0.12, 12 / Math.max(1, (width - 80) / n)));
  const pts = data.map((d, i) => ({ ...d, i, total: d.main + d.outside }));
  const top = Math.max(1, ...pts.map((d) => Math.max(d.total, d.capacity)));
  const fix = (v) => (Math.round(v * 100) / 100).toFixed(2);
  // 狭い画面（1 か月の幅が 40px 未満）は「!n」だけにして隣の月と重ねない
  const slot = (width - 52) / n;
  const plot = Plot.plot({
    width,
    height,
    marginLeft: scaledPx(40),
    marginRight: scaledPx(12),
    marginTop: scaledPx(26),
    marginBottom: scaledPx(28),
    style: { background: "transparent", color: c.text, fontSize: `${scaledPx(12)}px`, fontFamily: "inherit", overflow: "visible" },
    x: { domain: [-0.5, n - 0.5], ticks, tickFormat: (i) => (data[i] ? monthShort(data[i].month, i === 0) : ""), tickSize: 0, label: null, line: false },
    y: { grid: true, label: T.work.pmAxis, labelAnchor: "top", labelArrow: "none", domain: [0, top * 1.12], nice: true, tickSize: 0, line: false },
    color: { domain: ["contract", "outside"], range: [c.contract, c.outside] },
    marks: [
      Plot.gridY({ stroke: c.grid, strokeOpacity: 1 }),
      Plot.ruleY([0], { stroke: c.axis }),
      Plot.rectY(rows, Plot.stackY({ x1: (d) => d.i - half, x2: (d) => d.i + half, y: "pm", fill: "kind", order: ["contract", "outside"] })),
      // 人数 × 1.0 人月（不在した月より後は数えない）。月ごとの段で描く
      Plot.link(pts, { x1: (d) => d.i - 0.5, x2: (d) => d.i + 0.5, y1: "capacity", y2: "capacity", stroke: c.muted, strokeWidth: 1.5, strokeDasharray: "5 4" }),
      Plot.text(pts.filter((d) => d.over > 0), { x: "i", y: (d) => Math.max(d.total, d.capacity), dy: scaledPx(-9), text: (d) => fmt(slot < 72 ? T.plan.chartOverShort : T.plan.chartOver, { n: d.over }), fill: warn, fontWeight: 700, fontSize: scaledPx(11) }),
      Plot.ruleX(pts, Plot.pointerX({ x: "i", stroke: c.muted, strokeOpacity: 0.6 })),
      Plot.tip(
        pts,
        Plot.pointerX({
          x: "i",
          y: "total",
          preferredAnchor: "bottom",
          dy: scaledPx(-6),
          fill: c.surface,
          stroke: c.axis,
          fontSize: scaledPx(12),
          channels: {
            [T.charts.tipMonth]: (d) => monthJa(d.month),
            [T.work.contract]: (d) => fix(d.main),
            [T.work.outside]: (d) => fix(d.outside),
            [T.work.total]: (d) => fix(d.total),
            [T.plan.chartCapacity]: (d) => fix(d.capacity),
            [T.plan.chartOverTip]: (d) => fmt(T.work.peopleValue, { n: d.over }),
          },
          format: { x: false, y: false },
        }),
      ),
    ],
  });
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", T.plan.chartAria);
  return plot;
}

export function planLoadLegend(dark) {
  const c = workColors(dark, "plan");
  return chartLegend([
    { label: T.work.contract, color: c.contract },
    { label: T.work.outside, color: c.outside },
    { label: T.plan.chartCapacity, color: c.muted, shape: "line-dashed" },
  ]);
}

/**
 * 顧客の色（dataviz の分類色を固定の順で）。青＝予算・橙＝実績・赤＝超過・紫＝目標の上限はアプリ全体で意味が決まっているので使わない（§131・§140）。
 * 6 社目以降は「その他」にまとめて灰色
 */
const CUSTOMER_COLORS = {
  light: ["#1baf7a", "#eda100", "#e87ba4", "#008300", "#8c6239"],
  dark: ["#199e70", "#c98500", "#d55181", "#0ca30c", "#b58b5f"],
};
const MAX_CUSTOMER_SERIES = CUSTOMER_COLORS.light.length;

/**
 * 金額のグラフの系列（§122）: 計画の額の多い順に 7 社まで、残りは「その他」。data は core の planBudgetChart()
 */
function amountSeries(data, dark) {
  const colors = dark ? CUSTOMER_COLORS.dark : CUSTOMER_COLORS.light;
  const head = data.customers.slice(0, MAX_CUSTOMER_SERIES).map((cu, k) => ({ name: cu.name || T.plan.chartAmountNoCustomer, color: colors[k], value: (m) => m.byCustomer[k] ?? 0 }));
  if (data.customers.length > MAX_CUSTOMER_SERIES) {
    const c = chartColors(dark);
    head.push({ name: T.plan.chartAmountOthers, color: c.muted, value: (m) => m.byCustomer.slice(MAX_CUSTOMER_SERIES).reduce((a, b) => a + b, 0) });
  }
  return head;
}

/**
 * リソース計画の月別の計画の額（§122）: 顧客ごとの積み上げ棒、予算の線（実線）、目標の上限（紫の破線。§140）。
 * 上限を超える月は棒の上に「上限超」（狭い画面は「超」）
 */
export function planAmountChart({ data, dark = false, width = 640, height = 200, unit = "m" }) {
  const c = chartColors(dark);
  const n = data.months.length;
  if (n === 0) return html`<div class="yn-chart-empty">${T.charts.noMonths}</div>`;
  const series = amountSeries(data, dark);
  const rows = data.months.flatMap((m, i) => series.map((s, k) => ({ i, k, v: s.value(m) })).filter((r) => r.v > 0));
  const pts = data.months.map((m, i) => ({ ...m, i, over: m.cap !== null && m.plan > m.cap + 0.5 }));
  const every = Math.max(n > 14 ? 2 : 1, Math.ceil(n / Math.max(1, Math.floor((width - 76) / 44))));
  const ticks = pts.map((d) => d.i).filter((i) => i % every === 0);
  const peak = Math.max(0, ...pts.map((d) => Math.max(d.plan, d.budget, d.cap ?? 0)));
  const axisUnit = peak >= 5e10 ? { label: T.charts.axisHundredMillionYen, div: 1e8 } : peak >= 5e6 ? { label: T.format.units.m, div: 1e6 } : peak >= 5e4 ? { label: T.charts.axisTenThousandYen, div: 1e4 } : { label: T.format.units.yen, div: 1 };
  const axisFormat = (v) => maxFractionFormat(1).format(v / axisUnit.div);
  const marginLeft = scaledPx(Math.max(44, 12 + 7.5 * axisFormat(peak).length));
  const half = Math.min(0.35, Math.max(0.12, 12 / Math.max(1, (width - 80) / n)));
  const slot = (width - 60) / n;
  const caps = pts.filter((d) => d.cap !== null);
  const budgets = pts.filter((d) => d.budget > 0);
  const tipRows = Object.fromEntries(series.map((s) => [s.name, (d) => (s.value(d) > 0 ? money(s.value(d), unit) : null)]));
  const plot = Plot.plot({
    width,
    height,
    marginLeft,
    marginRight: scaledPx(12),
    marginTop: scaledPx(26),
    marginBottom: scaledPx(28),
    style: { background: "transparent", color: c.text, fontSize: `${scaledPx(12)}px`, fontFamily: "inherit", overflow: "visible" },
    x: { domain: [-0.5, n - 0.5], ticks, tickFormat: (i) => (pts[i] ? monthShort(pts[i].month, i === 0) : ""), tickSize: 0, label: null, line: false },
    y: { grid: true, label: axisUnit.label, labelAnchor: "top", labelArrow: "none", tickFormat: axisFormat, domain: [0, Math.max(axisUnit.div, peak * 1.12)], nice: true, tickSize: 0, line: false },
    marks: [
      Plot.gridY({ stroke: c.grid, strokeOpacity: 1 }),
      Plot.ruleY([0], { stroke: c.axis }),
      Plot.rectY(rows, Plot.stackY({ x1: (d) => d.i - half, x2: (d) => d.i + half, y: "v", z: "k", fill: (d) => series[d.k].color, order: (d) => d.k, stroke: c.surface, strokeWidth: 1 })),
      // 予算（月ごとの段）と目標の上限（予算 ×（1 − 目標の残予算率）の合計。§63.3 と同じ紫の破線。§140）
      Plot.link(budgets, { x1: (d) => d.i - 0.5, x2: (d) => d.i + 0.5, y1: "budget", y2: "budget", stroke: c.budget, strokeWidth: BUDGET_LINE_WIDTH }),
      Plot.link(caps, { x1: (d) => d.i - 0.5, x2: (d) => d.i + 0.5, y1: "cap", y2: "cap", stroke: c.target, strokeWidth: 2, strokeDasharray: "5 3" }),
      Plot.text(pts.filter((d) => d.over), { x: "i", y: (d) => Math.max(d.plan, d.budget, d.cap ?? 0), dy: scaledPx(-9), text: () => (slot < 72 ? T.plan.chartAmountOverShort : T.plan.chartAmountOver), fill: c.danger, fontWeight: 700, fontSize: scaledPx(11) }),
      Plot.ruleX(pts, Plot.pointerX({ x: "i", stroke: c.muted, strokeOpacity: 0.6 })),
      Plot.tip(
        pts,
        Plot.pointerX({
          x: "i",
          y: (d) => Math.max(d.plan, d.budget, d.cap ?? 0),
          preferredAnchor: "bottom",
          dy: scaledPx(-6),
          fill: c.surface,
          stroke: c.axis,
          fontSize: scaledPx(12),
          channels: {
            [T.charts.tipMonth]: (d) => monthJa(d.month),
            ...tipRows,
            [T.plan.chartAmountPlan]: (d) => money(d.plan, unit),
            [T.charts.tipBudget]: (d) => money(d.budget, unit),
            [T.charts.tipTarget]: (d) => (d.cap === null ? null : money(d.cap, unit)),
            [T.plan.chartAmountRoom]: (d) => (d.cap === null ? null : moneySigned(d.cap - d.plan, unit)),
          },
          format: { x: false, y: false },
        }),
      ),
    ],
  });
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", T.plan.chartAmountAria);
  return plot;
}

export function planAmountLegend(data, dark) {
  const c = chartColors(dark);
  return chartLegend([
    // 予算を先頭に（他のグラフと同じ並び。§131）
    { label: T.charts.tipBudget, color: c.budget, shape: "line" },
    ...amountSeries(data, dark).map((s) => ({ label: s.name, color: s.color })),
    ...(data.months.some((m) => m.cap !== null) ? [{ label: T.charts.legendTarget, color: c.target, shape: "line-dashed" }] : []),
  ]);
}
