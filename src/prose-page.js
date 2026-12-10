// 読み物の画面（計算ルール・使い方）のページローダの共通部分。
// 本文は src/i18n/*.txt（Markdown）、見出しなどは src/i18n/ja.js から組み立てる。
// 本文の {名前} は PLACEHOLDERS にある名前だけを画面の値（${名前}）に置き換える（それ以外の波かっこはそのまま表示）。
// Framework はページローダの出力をキャッシュするので、ローカルで本文を直したら `npm run clean` してから preview/build する。
import { readFileSync } from "node:fs";

export const PLACEHOLDERS = [
  "contract", "customer", "project", "team", "member", "costTypes",
  "threshold", "fy", "fyStartMonth", "fyEndYear", "fyEndMonth", "fyFirstMonth", "fyLastMonth", "asOf", "asOfMonth", "asOfYm", "lastFinalMonth", "closingDay",
  "standardHours", "dayHours", "dayHours20", "dayHours18", "recentMonths", "methodDefault", "methodRecent3", "methodRecent12", "methodAll", "methodAssignment",
];

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * 図（```mermaid のブロック）を <pre class="yn-mermaid"> にする。画面で components/diagrams.js が描く
 * （Framework の組み込みの mermaid は CDN から読むため使わない。SPEC §170）。図でないものはそのまま返す
 */
export function diagramHtml(text) {
  return text.replace(/^```mermaid\r?\n([\s\S]*?)^```$/gm, (_, src) => `<pre class="yn-mermaid">${escapeHtml(src.trimEnd())}</pre>`);
}

/** 本文（Markdown）を読み、コメントを除いて差し込み口を ${名前} にする */
export function readProse(file) {
  return readFileSync(new URL(`./i18n/${file}`, import.meta.url), "utf-8")
    .replace(/^﻿/, "")
    .replace(/<!--[\s\S]*?-->\n?/g, "")
    .replace(/^```mermaid\r?\n[\s\S]*?^```$/gm, diagramHtml) // 図（SPEC §170）
    // インラインコード（`…`）の中は Markdown では ${} が効かないので、差し込み口を含むものは <code> に書き換える
    .replace(/`([^`\n]*\{\w+\}[^`\n]*)`/g, (whole, code) => ([...code.matchAll(/\{(\w+)\}/g)].some((m) => PLACEHOLDERS.includes(m[1])) ? `<code>${code}</code>` : whole))
    .replace(/\{(\w+)\}/g, (whole, name) => (PLACEHOLDERS.includes(name) ? `\${${name}}` : whole))
    .trim();
}

/**
 * 「## 番号. 名前」の見出しから目次を作る（行き先の id は numberHeadings が付ける）。
 * 名前の差し込み口は ${名前} のまま残す（Markdown の中で値に置き換わる）
 */
export function proseToc(body, label) {
  const items = [...body.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => `<li><a href="#${m[1]}">${m[1]}. ${escapeHtml(m[2]).replace(/\$\{(\w+)\}/g, "${$1}")}</a></li>`);
  return items.length ? `<nav class="yn-prose-toc" aria-label="${escapeHtml(label)}"><ol>${items.join("")}</ol></nav>` : "";
}

/**
 * 「## 番号. 名前」の見出しを id = 番号 の h2 にする（目次・本文のリンク #番号 の行き先）。
 * Framework に任せると、名前に英字が入ったとき id が「9-gitlab」のように変わってしまうため
 */
export function numberHeadings(body) {
  return body.replace(/^## (\d+)\. (.+)$/gm, (_, n, text) => `<h2 id="${n}" tabindex="-1">${n}. ${text}</h2>`);
}

/** ページ全体（front matter・設定値の読み込み・見出し・目次・本文）を組み立てる。目次は広い画面で本文の左に固定する（SPEC §171） */
export function prosePage({ title, leadKey, body, toc = "" }) {
  return `---
title: ${JSON.stringify(title)}
---

\`\`\`js
import { T, fmt } from "./i18n/index.js";
import { pageHeader, loadModel } from "./components/layout.js";
import { formatPercent, monthJa, methodLabel } from "./components/format.js";
import { renderDiagrams } from "./components/diagrams.js";
\`\`\`

\`\`\`js
// 見出しの基準日・年度と本文の設定値だけを使うので、小さい page-meta.json を読む（model.json は読まない。SPEC §190）
const model = await loadModel(FileAttachment("./data/page-meta.json"));
const config = model?.config ?? {};
const meta = model?.meta ?? {};
const fyStartMonth = config.fiscalYearStartMonth ?? 4;
const fyEndMonth = ((fyStartMonth + 10) % 12) + 1;
const fy = meta.fiscalYear ?? new Date().getFullYear();
const fyEndYear = fyStartMonth === 1 ? fy : fy + 1;
const threshold = formatPercent(config.burnRateDangerThreshold ?? 1, 0);
const closingDay = config.closingBusinessDay ?? 3;
const recentMonths = config.forecastRecentMonths ?? 3;
const standardHours = config.standardHoursPerMonth ?? 160;
const dayHours = config.hoursPerBusinessDay ?? 8;
// 1 人月の時間の例（営業日 20 日・18 日。1 日の時間が 7.75 などでも計算した値を出す。§183）
const dayHours20 = Math.round(dayHours * 20 * 100) / 100;
const dayHours18 = Math.round(dayHours * 18 * 100) / 100;
const labels = config.labels ?? T.rules.defaultLabels;
const { contract, customer, project, team, member } = labels;
const costTypes = (config.costTypes ?? []).map((t) => t.label).join("、") || T.rules.defaultCostType;
const asOf = meta.asOf ?? "—";
const asOfMonth = monthJa(meta.asOfMonth ?? "—");
const asOfYm = meta.asOfMonth ?? "—";
const fyFirstMonth = meta.fiscalYearMonths?.[0] ?? "—";
const fyLastMonth = meta.fiscalYearMonths?.at(-1) ?? "—";
const lastFinalMonth = monthJa(meta.lastFinalMonth ?? "—");
const methodDefault = methodLabel(config.forecastMethodDefault ?? "assignment", config);
const methodRecent3 = methodLabel("recent3", config);
const methodRecent12 = methodLabel("recent12", config);
const methodAll = methodLabel("all", config);
const methodAssignment = methodLabel("assignment", config);
\`\`\`

\`\`\`js
if (model) {
  display(
    pageHeader({
      model,
      title: ${JSON.stringify(title)},
      lead: ${leadKey},
      breadcrumbs: [{ label: ${JSON.stringify(title)} }], // 全体サマリーの配下ではない（§69）
    }),
  );
}
\`\`\`

<div class="yn-prose${toc ? " yn-prose--toc" : ""}">

${toc}

<div class="yn-prose-body">

${body}

</div>

</div>

\`\`\`js
// 本文の図を描く（図のある画面だけ部品を読む。SPEC §170）
renderDiagrams(document.querySelector(".yn-prose"));
\`\`\`
`;
}
