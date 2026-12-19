/**
 * KPI タイル（値・ラベル・比較・状態）。値はボタンで、クリックすると計算根拠を開く
 */
import { html } from "htl";
import { h } from "./dom.js";
import { numberButton } from "./breakdown.js";
import { T, fmt } from "../i18n/index.js";
import { profitView } from "./profit-view.js";

/**
 * statTile({
 *   label, value (表示文字列), unitHint, sub (補足), compare: {text, direction: "up"|"down"|"flat"|null, good: bool|null},
 *   status: {kind: "danger"|"ok"|"neutral", text}, breakdown: spec, id
 * })
 */
export function statTile({ label, value, sub = null, compare = null, status = null, breakdown = null, id = null, emphasis = false, wrap = false }) {
  const valueNode = breakdown
    ? numberButton(value, breakdown, { className: "yn-kpi-value", ariaLabel: fmt(T.layout.kpiBreakdownAria, { label, value }) })
    : html`<span class="yn-kpi-value">${value}</span>`;
  const statusNode = status
    ? status.href
      ? html`<a class=${`yn-chip yn-chip-${status.kind} yn-chip-link`} href=${status.href} title=${status.title ?? null}><span class="yn-chip-icon" aria-hidden="true">${chipIcon(status.kind)}</span>${status.text}</a>`
      : html`<span class=${`yn-chip yn-chip-${status.kind}`} title=${status.title ?? null}><span class="yn-chip-icon" aria-hidden="true">${chipIcon(status.kind)}</span>${status.text}</span>`
    : null;
  const compareNode = compare
    ? html`<span title=${compare.title ?? null} class=${`yn-kpi-compare${compare.good === true ? " is-good" : compare.good === false ? " is-bad" : ""}`}>
        ${compare.direction ? html`<span class="yn-kpi-arrow" aria-hidden="true">${compare.direction === "up" ? "▲" : compare.direction === "down" ? "▼" : "―"}</span>` : null}
        ${compare.text}</span>`
    : null;
  // 円表示や巨大な金額で桁が多いと、タイル幅（最小 230px 前後）からはみ出すので文字を小さくする
  const len = String(value ?? "").length;
  const sizeCls = len > 16 ? " yn-kpi-xlong" : len > 12 ? " yn-kpi-long" : "";
  return html`<article class=${`yn-kpi${sizeCls}${emphasis ? " yn-kpi-emphasis" : ""}${status?.kind === "danger" ? " is-danger" : ""}${wrap ? " yn-kpi-wrap" : ""}`} id=${id} aria-label=${label}>
    <div class="yn-kpi-label">${label}</div>
    <div class="yn-kpi-value-row">${valueNode}${statusNode}</div>
    ${sub ? html`<div class="yn-kpi-sub">${sub}</div>` : null}
    ${compareNode ? html`<div class="yn-kpi-compare-row">${compareNode}</div>` : null}
  </article>`;
}

export function chipIcon(kind) {
  switch (kind) {
    case "danger":
      return "▲";
    case "ok":
      return "●";
    case "prelim":
      return "◔";
    default:
      return "○";
  }
}

/** 状態チップ（表のセルやヘッダで共通に使う） */
export function statusChip(kind, text, title = null) {
  // 表の行ごとに作るので html`` でなく直接作る（§107）
  return h("span", { class: `yn-chip yn-chip-${kind}`, title }, h("span", { class: `yn-chip-icon${kind === "prelim" ? " yn-icon-prelim" : ""}`, "aria-hidden": "true" }, chipIcon(kind)), text);
}

/**
 * 1 案件の着地見込みの札（案件詳細の KPI・着地の比べ方のカード）。
 * 利益を含めて見る（§199）人には、予算 ＋ 利益 を超えるのを「赤字見込み」（赤）、予算だけ超えるのを「予実超過」（黄）で出す
 */
export function contractForecastStatus(f) {
  if (profitView()) {
    if (f.isLoss) return { kind: "danger", text: T.table.chipLoss, title: T.table.chipLossTitle };
    if (f.isProfitShort ?? f.isDeficit) return { kind: "warn", text: T.table.chipProfitShort, title: T.table.chipProfitShortTitle };
    return { kind: "ok", text: T.breakdown.surplusForecast };
  }
  return f.isDeficit ? { kind: "danger", text: T.breakdown.deficitForecast } : { kind: "ok", text: T.breakdown.surplusForecast };
}

/**
 * 着地見込みの差（まとめた単位）の状態。合計がマイナスのときだけ赤（§67）。
 * 合計がプラスでも、個々に超過見込みの案件があれば件数を灰色で出す。
 */
export function forecastStatus(forecast, href = null) {
  // 件数があれば、押すとその案件の一覧へ（§201）。href が関数なら、件数に合う案件一覧の絞り込み（f の値）を渡して作る。
  // 合う絞り込みが無いとき（予実超過と赤字見込みが両方あるとき）は押せない
  const s = forecastStatusOf(forecast);
  const link = typeof href === "function" ? (s.filter ? href(s.filter) : null) : href;
  return link && s.count > 0 ? { kind: s.kind, text: s.text, href: link } : { kind: s.kind, text: s.text };
}
function forecastStatusOf(forecast) {
  const n = forecast.deficitContractIds.length;
  // 利益を含めて見る（§199。設定で入れた人だけ）: 合計が 予算 ＋ 利益 を超えれば赤字見込み（赤）。
  // そうでなければ、予実超過（予算だけ超える）の案件があれば黄で件数（赤字見込みの案件もあれば両方）、赤字見込みの案件だけなら灰色で件数
  // filter: 案件一覧でこの件数と同じ案件だけを出す絞り込み（利益を含めて見るとき deficit＝赤字見込み、short＝予実超過）
  if (profitView()) {
    const loss = forecast.lossContractIds?.length ?? 0;
    const short = forecast.profitShortContractIds?.length ?? 0;
    if (loss > 0 && (forecast.forecastGrossProfit ?? 0) + (forecast.targetProfit ?? 0) < 0) return { kind: "danger", text: fmt(T.kpi.lossCount, { n: loss }), count: loss, filter: "deficit" };
    if (short > 0) return { kind: "warn", text: loss > 0 ? fmt(T.kpi.profitShortAndLoss, { short, n: loss }) : fmt(T.kpi.profitShortCount, { n: short }), count: short + loss, filter: loss > 0 ? null : "short" };
    if (loss > 0) return { kind: "neutral", text: fmt(T.kpi.lossWithin, { n: loss }), count: loss, filter: "deficit" };
    return { kind: "ok", text: T.kpi.noLoss, count: 0, filter: null };
  }
  if ((forecast.forecastGrossProfit ?? 0) < 0) return { kind: "danger", text: fmt(T.kpi.deficitCount, { n }), count: n, filter: "deficit" };
  if (n > 0) return { kind: "neutral", text: fmt(T.kpi.deficitWithin, { n }), count: n, filter: "deficit" };
  return { kind: "ok", text: T.kpi.noDeficit, count: 0, filter: null };
}

/** KPI の行 */
export function kpiRow(tiles, { columns = 5 } = {}) {
  return html`<section class="yn-kpi-grid" style=${`--yn-kpi-cols:${columns}`} aria-label=${T.layout.kpiRowLabel}>${tiles}</section>`;
}
