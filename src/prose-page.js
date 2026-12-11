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

/** 見出し・節の行き先の書き方（使い方。SPEC §195）: 「## 名前 {#行き先}」。行き先は英小文字・数字・- だけ */
const GUIDE_HEADING = /^(#{2,3}) (.+?) \{#([a-z0-9-]+)\}$/gm;
/** 見出し以外に書いた {#行き先}（表のセルや箇条書きの中の節） */
const GUIDE_ANCHOR = / ?\{#([a-z0-9-]+)\}/g;

/** 使い方の本文の見出し（h2・h3）を集める。{ level, text, id } */
export function guideHeadings(body) {
  return [...body.matchAll(GUIDE_HEADING)].map((m) => ({ level: m[1].length, text: m[2], id: m[3] }));
}

/** 使い方の本文の行き先（見出しと本文中の {#…}）をすべて集める */
export function guideAnchors(body) {
  return [...body.matchAll(/\{#([a-z0-9-]+)\}/g)].map((m) => m[1]);
}

/** 「## 名前 {#行き先}」を id 付きの h2・h3 に、本文中の {#行き先} を空の目印にする */
export function guideBody(body) {
  return body
    .replace(GUIDE_HEADING, (_, hashes, text, id) => `<h${hashes.length} id="${id}" tabindex="-1">${text}</h${hashes.length}>`)
    .replace(GUIDE_ANCHOR, (_, id) => `<span id="${id}" class="yn-anchor"></span>`);
}

const tocText = (text) => escapeHtml(text.replace(/\*\*/g, "")).replace(/\$\{(\w+)\}/g, "${$1}");

/**
 * 使い方の左の目次: すべてのページの一覧と、開いているページの節（h2）。狭い画面では本文の上に畳んで出す（SPEC §195）
 * pages: ja.guide.pages、current: 開いているページの slug
 */
export function guideNav(pages, current, body, label) {
  const items = pages.map((p) => {
    const here = p.slug === current;
    const sections = here
      ? `<ol class="yn-guide-sections">${guideHeadings(body)
          .filter((h) => h.level === 2)
          .map((h) => `<li><a href="#${h.id}">${tocText(h.text)}</a></li>`)
          .join("")}</ol>`
      : "";
    return `<li${here ? ' class="is-current"' : ""}><a href="./${p.slug}"${here ? ' aria-current="page"' : ""}>${escapeHtml(p.title)}</a>${sections}</li>`;
  });
  return `<nav class="yn-prose-toc yn-guide-nav" aria-label="${escapeHtml(label)}"><details class="yn-guide-nav-box" open><summary>${escapeHtml(label)}</summary><ol class="yn-guide-pages">${items.join("")}</ol></details></nav>`;
}

/** 使い方のページの下の「前のページ・次のページ」 */
export function guidePager(pages, current, { prev, next }) {
  const i = pages.findIndex((p) => p.slug === current);
  const link = (p, cls, label) => (p ? `<a class="yn-guide-pager-${cls}" href="./${p.slug}"><small>${escapeHtml(label)}</small>${escapeHtml(p.title)}</a>` : "<span></span>");
  return `<nav class="yn-guide-pager" aria-label="${escapeHtml(`${prev}・${next}`)}">${link(pages[i - 1], "prev", prev)}${link(pages[i + 1], "next", next)}</nav>`;
}

/** ページ全体（front matter・設定値の読み込み・見出し・目次・本文）を組み立てる。目次は広い画面で本文の左に固定する（SPEC §171） */
export function prosePage({ title, leadKey, body, toc = "", breadcrumbs = null, footer = "" }) {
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
      breadcrumbs: ${breadcrumbs ? JSON.stringify(breadcrumbs) : `[{ label: ${JSON.stringify(title)} }]`}, // 全体サマリーの配下ではない（§69）
    }),
  );
}
\`\`\`

<div class="yn-prose${toc ? " yn-prose--toc" : ""}">

${toc}

<div class="yn-prose-body">

${body}

${footer}

</div>

</div>

\`\`\`js
// 本文の図を描く（図のある画面だけ部品を読む。SPEC §170）
renderDiagrams(document.querySelector(".yn-prose"));
// 使い方のページの一覧は、狭い画面では畳んでおく（広い画面では左に固定して開いたまま。SPEC §195）
{
  const box = document.querySelector(".yn-guide-nav-box");
  const wide = matchMedia("(min-width: 1024px)");
  if (box && !wide.matches) box.open = false;
  // 広い画面では開閉の行を出さないので、幅を広げたら開き直す（畳んだまま開けなくならないように）
  if (box) wide.addEventListener("change", (e) => (box.open = e.matches));
}
\`\`\`
`;
}

/**
 * 使い方の 1 ページ（ページローダ src/guide*.md.js が呼ぶ。SPEC §195）。
 * 本文は src/i18n/guide/<file>.txt、ページの並びと題名は src/i18n/ja.js の guide.pages
 */
export function guidePage(ja, slug) {
  const pages = ja.guide.pages;
  const page = pages.find((p) => p.slug === slug);
  if (!page) throw new Error(`使い方のページ ${slug} が ja.guide.pages にありません`);
  const body = readProse(`guide/${page.file}.txt`);
  const top = slug === pages[0].slug;
  const title = top ? ja.app.pages.guide : page.title;
  return prosePage({
    title,
    leadKey: "T.guide.lead",
    body: guideBody(body),
    toc: guideNav(pages, slug, body, ja.guide.pagesLabel),
    breadcrumbs: top ? null : [{ label: ja.app.pages.guide, href: `./${pages[0].slug}` }, { label: page.title }],
    footer: guidePager(pages, slug, ja.guide),
  });
}
