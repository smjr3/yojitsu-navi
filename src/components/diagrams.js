// 読み物の画面（使い方・計算ルール）の図（Mermaid 記法。SPEC §170）。
// 本文（src/i18n/guide.txt・rules.txt）の ```mermaid は prose-page.js が <pre class="yn-mermaid"> にし、ここで図にする。
// 図の部品（@mermaid-js/tiny、約 3MB。src/vendor/mermaid-tiny.js.js がモジュールにして出す）は図のある画面を開いたときだけ読む（ほかの画面は読まない）。
// 色・文字はアプリのテーマに合わせる: 表示モード・テーマカラー・文字の大きさ（<html data-theme data-accent data-text-size>）を
// CSS の値から読み、変わったら描き直す。
import { FileAttachment } from "observablehq:stdlib";
import { T } from "../i18n/index.js";
import { mermaidConfig, themeOf } from "./diagram-theme.js";

let loading = null;
let seq = 0;

/** 図の部品を 1 回だけ読む（失敗したら次の呼び出しで読み直す） */
function loadMermaid() {
  loading ??= FileAttachment("../vendor/mermaid-tiny.js").url().then((url) => import(url)).then((m) => m.default).catch((e) => {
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

/** 1 回分の描画（テーマが変わったら呼び直す） */
async function drawAll(blocks) {
  const mermaid = await loadMermaid();
  mermaid.initialize(mermaidConfig(themeOf()));
  for (const el of blocks) {
    const src = el.dataset.src ?? el.textContent ?? "";
    el.dataset.src = src;
    try {
      const { svg } = await mermaid.render(`yn-mermaid-${++seq}`, src);
      el.innerHTML = svg;
      el.dataset.state = "done";
      fitWidth(el.querySelector("svg"));
    } catch (e) {
      el.textContent = src; // 描けないときは記法のまま出す（本文は図が無くても読める）
      el.dataset.state = "error";
      console.warn("[diagram]", e);
    }
  }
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
