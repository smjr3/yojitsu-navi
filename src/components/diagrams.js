// 読み物の画面（使い方・計算ルール）の図（Mermaid 記法。SPEC §170）。
// 本文（src/i18n/guide/*.txt・rules.txt）の ```mermaid は prose-page.js が <pre class="yn-mermaid"> にし、ここで図にする。
// 図の部品（@mermaid-js/tiny、約 3MB。src/vendor/mermaid-tiny.js.js がモジュールにして出す）は図のある画面を開いたときだけ読む（ほかの画面は読まない）。
// 色・文字はアプリのテーマに合わせる: 表示モード・テーマカラー・文字の大きさ（<html data-theme data-accent data-text-size>）を
// CSS の値から読み、変わったら描き直す。
// 描いた図はブラウザ（localStorage）に画面ごとに覚え、次に開いたとき同じ記法・同じ設定・同じ図の部品なら
// 描き直さずに使う（図の部品も読まない）。覚えるのは今の表示モード・テーマカラー・文字の大きさの分だけ（SPEC §191）。
import { FileAttachment } from "observablehq:stdlib";
import { T } from "../i18n/index.js";
import { mermaidConfig, themeOf } from "./diagram-theme.js";

let loading = null;
let mermaidUrl = null;

/** 覚えた図の置き場（画面ごと。形式を変えたら版を上げる） */
const CACHE_VERSION = 1;
const cacheKey = () => `yn-diagrams:${location.pathname}`;

/** 図の部品の URL（ファイル名にハッシュが付くので、部品が変われば覚えた図を使わない） */
function mermaidUrlOf() {
  mermaidUrl ??= FileAttachment("../vendor/mermaid-tiny.js").url();
  return mermaidUrl;
}

/** 文字列の短い指紋（FNV-1a 32bit を 2 回。覚えた図の見分けと SVG の id に使う） */
function fingerprint(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) + i;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function readCache() {
  try {
    const v = JSON.parse(localStorage.getItem(cacheKey()) ?? "null");
    return v?.v === CACHE_VERSION && v.svgs && typeof v.svgs === "object" ? v.svgs : {};
  } catch {
    return {};
  }
}

/** 今描いた分だけ覚える（古い設定の分は消す）。入りきらないときは覚えない */
function writeCache(svgs) {
  try {
    if (Object.keys(svgs).length) localStorage.setItem(cacheKey(), JSON.stringify({ v: CACHE_VERSION, svgs }));
    else localStorage.removeItem(cacheKey());
  } catch {
    try {
      localStorage.removeItem(cacheKey());
    } catch {
      // 使えないブラウザでは覚えない
    }
  }
}

/** 図の部品を 1 回だけ読む（失敗したら次の呼び出しで読み直す） */
function loadMermaid() {
  loading ??= mermaidUrlOf().then((url) => import(url)).then((m) => m.default).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** 狭い画面で文字が読めないほど縮めない（元の 75% までは縮め、それより狭ければ横にスクロール） */
function fitWidth(svg) {
  const w = svg?.viewBox?.baseVal?.width;
  if (!w) return;
  svg.style.maxWidth = `${w}px`;
  svg.style.minWidth = `${Math.round(w * 0.75)}px`;
}

/**
 * 本文の差し込み（\${contract} など。設定・データを読んでから入る）が埋まるまで待つ。
 * 埋まる前に記法を読むと、図の文字が欠けたまま残る。10 秒たっても埋まらなければそのまま描く
 */
function whenFilled(blocks) {
  const pending = () => blocks.some((el) => !el.dataset.src && el.querySelector("observablehq-loading"));
  if (!pending()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      obs.disconnect();
      clearTimeout(timer);
      resolve();
    };
    const obs = new MutationObserver(() => {
      if (!pending()) done();
    });
    for (const el of blocks) obs.observe(el, { childList: true, subtree: true });
    const timer = setTimeout(done, 10_000);
  });
}

/** 描いた SVG を枠に入れる */
function place(el, svg) {
  el.innerHTML = svg;
  el.dataset.state = "done";
  const out = el.querySelector("svg");
  out?.setAttribute("aria-hidden", "true"); // 名前は枠（role=img）に付ける。中の SVG は読み上げない
  fitWidth(out);
}

/** 1 回分の描画（テーマが変わったら呼び直す） */
async function drawAll(blocks) {
  const cached = readCache();
  // 覚えた図が無い画面（初めて開いた・消えた）は、本文が埋まるのを待つ間に図の部品を読み始める
  if (!Object.keys(cached).length) loadMermaid().catch(() => {});
  const [url] = await Promise.all([mermaidUrlOf(), whenFilled(blocks)]);
  const config = mermaidConfig(themeOf());
  const base = `${CACHE_VERSION}\n${url}\n${JSON.stringify(config)}\n`;
  const svgs = {};
  let mermaid = null;
  for (const [i, el] of blocks.entries()) {
    const src = el.dataset.src ?? el.textContent ?? "";
    el.dataset.src = src;
    // 同じ記法の図が 2 つあっても別のものとして覚える（i を含める）。id は設定ごとに変わるので、描き直しで画面の図と重ならない
    const key = fingerprint(`${base}${i}\n${src}`);
    if (typeof cached[key] === "string") {
      place(el, cached[key]);
      svgs[key] = cached[key];
      continue;
    }
    try {
      if (!mermaid) {
        mermaid = await loadMermaid();
        await document.fonts?.ready; // 文字の幅を測るので、文字の形を読み終えてから描く
        mermaid.initialize(config);
      }
      const { svg } = await mermaid.render(`yn-mermaid-${key}`, src);
      place(el, svg);
      svgs[key] = svg;
    } catch (e) {
      el.textContent = src; // 描けないときは記法のまま出す（本文は図が無くても読める）
      el.dataset.state = "error";
      console.warn("[diagram]", e);
    }
  }
  // 全部覚えた図のままなら書き直さない
  const same = Object.keys(svgs).length === Object.keys(cached).length && Object.keys(svgs).every((k) => k in cached);
  if (!same) writeCache(svgs);
}

/**
 * root の中の <pre class="yn-mermaid"> を図にする。図が無ければ部品を読まない。
 * 表示モード・テーマカラー・文字の大きさが変わったら描き直す
 */
export function renderDiagrams(root) {
  const blocks = [...(root?.querySelectorAll?.(".yn-mermaid") ?? [])];
  if (!blocks.length) return;
  for (const el of blocks) {
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", T.guide.diagramLabel);
  }
  let running = Promise.resolve();
  const redraw = () => (running = running.then(() => drawAll(blocks)).catch((e) => console.warn("[diagram]", e)));
  redraw();
  const obs = new MutationObserver(redraw);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent", "data-text-size"] });
}
