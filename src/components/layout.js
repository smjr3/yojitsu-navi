/**
 * ページ共通の枠: ヘッダ（基準日・取得日時・速報バッジ・パンくず）、空状態、エラー状態、読み込み中
 */
import { html } from "htl";
import { dateIso, dateTimeJst, fiscalYearLabel } from "./format.js";
import { isWorklogStale, rebaseModel, viewerAsOf } from "../core/index.js";
import { T, fmt } from "../i18n/index.js";
import { setMemberTipModel } from "./member-tip.js";
import { guideHref } from "./guide-links.js";
import { readJson } from "./retry.js";
import { causeText, reloadButton } from "./load-failure.js";

/** 速報バッジ（期間に速報月を含むとき） */
export function preliminaryBadge(includes) {
  return includes
    ? html`<span class="yn-badge yn-badge-prelim" role="status" title=${T.layout.prelimBadgeTitle}><span class="yn-icon-prelim" aria-hidden="true">◔</span> ${T.layout.prelimBadge}</span>`
    : html`<span class="yn-badge yn-badge-final" title=${T.layout.finalBadgeTitle}><span aria-hidden="true">●</span> ${T.layout.finalBadge}</span>`;
}

/**
 * 上部の固定ヘッダーの高さを CSS 変数 --yn-sticky-h に入れる（§164）。
 * 表の枠（マスタ編集・リソース計画・案件の期間）を「画面の高さ − 固定ヘッダー」まで広げるのに使う。
 * スマホ幅ではヘッダーが固定されない（position: static）ので 0。高さが変わったときだけ書き換える
 */
let stickyHeaderTracked = false;
function trackStickyHeader() {
  if (stickyHeaderTracked || typeof document === "undefined") return;
  const el = document.getElementById("observablehq-header");
  if (!el) return;
  stickyHeaderTracked = true;
  let last = "";
  const update = () => {
    const h = getComputedStyle(el).position === "sticky" ? Math.ceil(el.getBoundingClientRect().height) : 0;
    const v = `${h}px`;
    if (v === last) return;
    last = v;
    document.documentElement.style.setProperty("--yn-sticky-h", v);
  };
  update();
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(update).observe(el);
  // 固定する／しないの切り替わり（幅 640px）では高さが同じこともあるので、幅の変化でも測り直す
  window.addEventListener("resize", update, { passive: true });
}

/**
 * ページヘッダ
 *   pageHeader({ model, title, lead, breadcrumbs: [{label, href}], includesPreliminary, extra })
 */
export function pageHeader({ model, title, lead, breadcrumbs = [], includesPreliminary = false, extra = null }) {
  const meta = model?.meta;
  trackStickyHeader();
  // 氏名の吹き出し（§148）は全ページ共通。model.json だけで作る
  if (model?.members && model?.contracts) setMemberTipModel(model);
  // 1 段だけのパンくずは上部タブと重複するので出さない
  const crumbs = breadcrumbs.length > 1
    ? html`<nav class="yn-crumbs" aria-label=${T.layout.breadcrumbsLabel}><ol>${breadcrumbs.map(
        (c, i) =>
          html`<li>${c.href && i < breadcrumbs.length - 1 ? html`<a href=${c.href}>${c.label}</a>` : html`<span aria-current="page">${c.label}</span>`}</li>`,
      )}</ol></nav>`
    : null;
  return html`<header class="yn-page-header">
    ${crumbs}
    <div class="yn-page-title-row">
      <div class="yn-title-with-tip"><h1 class="yn-page-title">${title}</h1>${lead ? infoTip(lead, { label: tipLabel(T.layout.aboutPage, title), guide: guideHref(null), title: typeof title === "string" ? title : null }) : null}</div>
      ${extra}
    </div>
    ${meta
      ? html`<dl class="yn-meta" aria-label=${T.layout.metaLabel}>
          <div><dt>${T.layout.asOf}</dt><dd><time datetime=${meta.asOf}>${dateIso(meta.asOf)}</time></dd></div>
          <div><dt>${T.layout.fiscalYear}</dt><dd>${fmt(T.layout.fiscalYearValue, { fy: fiscalYearLabel(meta.fiscalYear), from: meta.fiscalYearMonths[0], to: meta.fiscalYearMonths[meta.fiscalYearMonths.length - 1] })}</dd></div>
          <div><dt>${T.layout.lastFinal}</dt><dd>${fmt(T.layout.lastFinalValue, { month: meta.lastFinalMonth })}</dd></div>
          <div class=${isWorklogStale(meta) ? "is-stale" : null} title=${isWorklogStale(meta) ? T.layout.fetchedStale : null}><dt>${T.layout.fetchedAt}</dt><dd>${meta.worklogFetchedAt ? html`<time datetime=${meta.worklogFetchedAt}>${dateTimeJst(meta.worklogFetchedAt)}</time>` : T.layout.notFetched}</dd></div>
          <div class="yn-meta-badge"><dt class="visually-hidden">${T.layout.prelimHidden}</dt><dd>${preliminaryBadge(includesPreliminary)}</dd></div>
        </dl>`
      : null}
  </header>`;
}

let tipSeq = 0;
const tipLabel = (template, title) => (typeof title === "string" ? fmt(template, { title }) : T.layout.infoLabel);

/**
 * 説明の「?」アイコン。カーソルを合わせる・フォーカスする・押すと吹き出しで説明を出す（Esc で閉じる）。
 * 画面を簡潔に保つため、操作案内や補足は本文に出さずここに入れる。
 * guide（"./guide-plan#cell" など。components/guide-links.js の guideHref）を渡すと、最後に「使い方で詳しく」のリンクを付ける（SPEC §195）
 */
export function infoTip(content, { label = T.layout.infoLabel, guide = null, title = null } = {}) {
  const id = `yn-tip-${++tipSeq}`;
  const more = guide ? html`<a class="yn-tip-guide" href=${guide} aria-label=${title ? fmt(T.guide.moreAria, { title }) : null}>${T.guide.more} ›</a>` : null;
  const pop = html`<span class="yn-tip-pop" role="tooltip" id=${id}>${content}${more}</span>`;
  const btn = html`<button type="button" class="yn-tip-btn" aria-label=${label} aria-describedby=${id} aria-expanded="false">?</button>`;
  const root = html`<span class="yn-tip">${btn}${pop}</span>`;
  let pinned = false;
  // 開いた後に呼ぶ（高さを測るため）。下に入らなければ上に出し、どちらにも入らなければ画面内に収める
  const place = () => {
    const r = btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const w = Math.min(360, vw - 32);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(16, Math.min(r.left, vw - w - 16))}px`;
    const h = pop.offsetHeight;
    const below = r.bottom + 6;
    const above = r.top - 6 - h;
    const top = below + h <= vh - 8 ? below : above >= 8 ? above : Math.max(8, vh - 8 - h);
    pop.style.top = `${top}px`;
  };
  // 吹き出しは position: fixed なので、開いている間にスクロールしたら閉じる
  const onScroll = (e) => e.target !== pop && hide(); // 長い説明を吹き出しの中でスクロールしたときは閉じない
  // マウスを「?」から吹き出しの中のリンクへ動かす間（すき間を通る）に閉じないよう、少し待ってから閉じる
  let hideTimer = 0;
  const show = () => {
    clearTimeout(hideTimer);
    if (root.classList.contains("is-open")) return;
    root.classList.add("is-open");
    place();
    // 吹き出しが近くの別の「?」やボタンに重なっても押せるように、読むだけの吹き出しはクリックを素通りさせる。
    // 中でスクロールする長い説明やリンクを含むときだけ受け止める
    const interactive = pop.scrollHeight > pop.clientHeight + 1 || pop.querySelector("a, button, input, select, textarea") !== null;
    pop.style.pointerEvents = interactive ? "auto" : "none";
    btn.setAttribute("aria-expanded", "true");
    addEventListener("scroll", onScroll, { passive: true, capture: true });
  };
  const hide = () => {
    pinned = false;
    root.classList.remove("is-open");
    btn.setAttribute("aria-expanded", "false");
    removeEventListener("scroll", onScroll, { capture: true });
  };
  btn.addEventListener("click", () => (pinned && root.classList.contains("is-open") ? hide() : ((pinned = true), show())));
  root.addEventListener("mouseenter", show);
  root.addEventListener("mouseleave", () => {
    if (pinned) return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, more ? 250 : 0);
  });
  btn.addEventListener("focus", show);
  // フォーカスが吹き出しの中のリンクへ移ったときは閉じない（Tab で「使い方で詳しく」へ進める）
  btn.addEventListener("blur", (e) => (e.relatedTarget && pop.contains(e.relatedTarget) ? null : hide()));
  more?.addEventListener("blur", (e) => (e.relatedTarget === btn ? null : hide()));
  btn.addEventListener("keydown", (e) => e.key === "Escape" && hide());
  return root;
}

/**
 * セクション見出し。説明（hint）は「?」に入れ、status（非表示件数など今の状態）は見出しの下に出す。
 * actions（リンク・ボタン）は右、switcher（表示の切り替え: 表／体制図・まとめ方など）は見出しのすぐ下の左（SPEC §144）
 */
export function sectionTitle(title, hint, actions = null, status = null, switcher = null) {
  return html`<div class="yn-section-head">
    <div><div class="yn-title-with-tip"><h2 class="yn-section-title">${title}</h2>${hint ? infoTip(hint, { label: tipLabel(T.layout.aboutSection, title), guide: guideHref(typeof title === "string" ? title : ""), title: typeof title === "string" ? title : null }) : null}</div>${status ? html`<p class="yn-section-hint">${status}</p>` : null}</div>
    ${actions ? html`<div class="yn-section-actions">${actions}</div>` : null}
    ${switcher ? html`<div class="yn-section-switch">${switcher}</div>` : null}
  </div>`;
}

/** 空状態 */
export function emptyState({ title, text, icon = "○", actions = [] }) {
  return html`<div class="yn-state yn-empty" role="status">
    <div class="yn-state-icon" aria-hidden="true">${icon}</div>
    <p class="yn-state-title">${title}</p>
    ${text ? html`<p class="yn-state-text">${text}</p>` : null}
    ${actions.length ? html`<p class="yn-state-actions">${actions.map((a) => html`<a class="yn-btn" href=${a.href}>${a.label}</a>`)}</p>` : null}
  </div>`;
}

/** エラー状態 */
export function errorState({ title = T.layout.loadErrorTitle, error, actions = [] }) {
  const detail = error ? (error.message ?? String(error)) : null;
  const detailEl = detail ? html`<p class="yn-state-text"><code>${detail}</code></p>` : null;
  return html`<div class="yn-state yn-error" role="alert">
    <div class="yn-state-icon" aria-hidden="true">!</div>
    <p class="yn-state-title">${title}</p>
    ${detailEl}
    <p class="yn-state-text">${causeText(T.layout.loadErrorHelp, (cause) => {
      // 原因が分かったときは、英語まじりの内部のメッセージは出さない
      if (cause !== "unknown") detailEl?.remove();
    })}</p>
    <p class="yn-state-actions">${reloadButton()}${actions.map((a) => html`<a class="yn-btn" href=${a.href}>${a.label}</a>`)}</p>
  </div>`;
}

/**
 * データファイルを読む。失敗したら null を返し、代わりにエラー状態を描く。
 *   const model = await loadJson(FileAttachment("./data/model.json"), {skeleton: "page-skeleton"})
 */
export async function loadJson(file, { skeleton } = {}) {
  const placeholder = skeleton ? document.getElementById(skeleton) : null;
  try {
    const data = await readJson(file);
    placeholder?.remove();
    return data;
  } catch (error) {
    if (placeholder) {
      placeholder.replaceChildren(errorState({ error }));
      placeholder.removeAttribute("aria-busy");
    }
    return null;
  }
}

/**
 * 計算基準日を開いている人の今日（日本時間）に置き換える（SPEC §75）。
 * 作業時間の取り込みが止まった日も「今日」は進む。YOJITSU_AS_OF で固定したビルドはそのまま
 */
export function withToday(model) {
  return model?.meta?.asOf ? rebaseModel(model, viewerAsOf(model.meta)) : model;
}

/** model.json を読んで、計算基準日を今日にする（loadJson と同じく失敗したら null） */
export function loadModel(file, options) {
  return loadJson({ json: async () => withToday(await file.json()) }, options);
}

/**
 * 何も出さない。ページのセルで、条件によって出すものが無いときに前の表示を消す（SPEC §206）。
 * セルの表示は、数え直しのときに display を呼んで初めて消える。条件付きの display だけのセルは、
 * 条件が外れると前の注意書き・表が残るので、条件の前に display(nothing()) を呼ぶ
 */
export function nothing() {
  return document.createDocumentFragment();
}

/** ノート（注記） */
export function note(text, kind = "info") {
  return html`<p class=${`yn-note yn-note-${kind}`}>${text}</p>`;
}

/** 今の目次の後片付け（sectionNav）。目次は 1 画面に 1 つ */
let releaseSectionNav = null;

/**
 * 詳細画面の節の目次（SPEC §201）。ページの見出し（h2.yn-section-title）を拾って 1 行のリンクにし、
 * スクロールしても固定ヘッダーの下に残す。セルは後から描かれるので main の変化を見て作り直す。
 * 見出しが 2 つ未満なら出さない
 */
export function sectionNav() {
  const nav = document.createElement("nav");
  nav.className = "yn-section-nav";
  nav.setAttribute("aria-label", T.layout.sectionNavLabel);
  nav.hidden = true;
  const list = document.createElement("ul");
  nav.append(list);
  let last = "";
  let built = false;
  let mo = null;
  let queued = false;
  let current = null;
  const slug = (i) => `yn-sec-${i + 1}`;
  const build = () => {
    queued = false;
    const main = nav.closest("main") ?? document.getElementById("observablehq-main");
    if (!main) return;
    if (!nav.isConnected) {
      // 描き直し（期間を変えたなど）で外れた目次は、本文を見るのをやめる
      if (built) mo?.disconnect();
      return;
    }
    built = true;
    const heads = [...main.querySelectorAll("h2.yn-section-title")].filter((h) => !h.closest("dialog, details:not([open]), .yn-section-nav") && h.textContent.trim() && h.offsetParent !== null);
    const items = heads.map((h, i) => {
      const box = h.closest(".yn-section-head") ?? h;
      if (!box.id || box.id.startsWith("yn-sec-")) box.id = slug(i);
      return { id: box.id, text: h.textContent.trim() };
    });
    const key = items.map((x) => `${x.id}\u0001${x.text}`).join("\u0002");
    if (key === last) return;
    last = key;
    list.replaceChildren(
      ...items.map((x) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = `#${x.id}`;
        a.textContent = x.text;
        if (x.id === current) a.setAttribute("aria-current", "location");
        li.append(a);
        return li;
      }),
    );
    nav.hidden = items.length < 2;
    watchCurrent(items.map((x) => document.getElementById(x.id)).filter(Boolean));
  };
  // 見ている節: 画面の上から 4 割の線より上に来た最後の見出し（無ければ先頭）。スクロールのたびに 1 フレームに 1 回だけ数える
  let heads = [];
  let ticking = false;
  const markCurrent = () => {
    ticking = false;
    // 描き直しで外れた目次は見るのをやめる
    if (!nav.isConnected && built) return removeEventListener("scroll", onScroll);
    if (heads.length === 0) return;
    const line = innerHeight * 0.4;
    let top = heads[0].id;
    for (const el of heads) if (el.getBoundingClientRect().top <= line) top = el.id;
    if (top === current) return;
    current = top;
    for (const a of list.querySelectorAll("a")) {
      if (a.getAttribute("href") === `#${top}`) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
    const on = list.querySelector("a[aria-current]");
    if (on && list.scrollWidth > list.clientWidth + 1) list.scrollLeft = Math.max(0, on.offsetLeft - 16);
  };
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(markCurrent);
  };
  const watchCurrent = (els) => {
    heads = els;
    current = null;
    onScroll();
  };
  // 目次は 1 画面に 1 つ。描き直しで新しい目次を作ったら、前の目次はスクロール・本文を見るのをやめる
  // （スクロールするまで前の目次が残り、前の画面の部品ごと抱えたままになるのを防ぐ。§209）
  releaseSectionNav?.();
  let stopped = false;
  releaseSectionNav = () => {
    stopped = true;
    removeEventListener("scroll", onScroll);
    mo?.disconnect();
    heads = [];
  };
  addEventListener("scroll", onScroll, { passive: true });
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(build);
  };
  requestAnimationFrame(() => {
    if (stopped) return;
    const main = nav.closest("main") ?? document.getElementById("observablehq-main");
    if (!main) return;
    mo = new MutationObserver(schedule);
    mo.observe(main, { childList: true, subtree: true });
    build();
  });
  return nav;
}
