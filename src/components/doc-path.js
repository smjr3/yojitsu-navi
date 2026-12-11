/**
 * 契約書の場所（SPEC §180）・原価試算表の場所（§193）: contracts.csv の document_path・cost_estimate_path を表示して、ボタンでクリップボードへコピーする。
 * ファイルサーバーのパス（\\server\share\… など）は文字で出す（ブラウザからは開けない。コピーしてエクスプローラーに貼る）。
 * http(s) の URL だけは普通のリンクにする。表のセルでも使うので dom.js の h() で作る（§107）
 */
import { h } from "./dom.js";
import { T, fmt } from "../i18n/index.js";

/** http(s) の URL か（それ以外はファイルのパスとして文字で出す） */
export function isWebUrl(path) {
  return /^https?:\/\/[^\s]/i.test(path);
}

/** テキストをクリップボードへ。Clipboard API が使えない・拒まれたときは選択してコピー（https でない配信先でも動くように） */
export function copyToClipboard(text) {
  const fallback = () => {
    const ta = h("textarea", { readonly: true, "aria-hidden": "true", tabindex: "-1" });
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.opacity = "0";
    const active = document.activeElement;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    return ok;
  };
  const clip = globalThis.navigator?.clipboard;
  if (clip?.writeText) return clip.writeText(text).then(() => true, () => fallback());
  return Promise.resolve(fallback());
}

/** コピーのボタン。押すと「コピーしました」に 1.5 秒変わる */
export function copyButton(text, label) {
  const b = h("button", { type: "button", class: "yn-btn yn-btn-sm yn-doc-copy", "aria-label": label, title: label }, T.docPath.copy);
  let timer = 0;
  b.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    copyToClipboard(text).then((ok) => {
      b.textContent = ok ? T.docPath.copied : T.docPath.copyFailed;
      b.classList.toggle("is-done", ok);
      clearTimeout(timer);
      timer = setTimeout(() => {
        b.textContent = T.docPath.copy;
        b.classList.remove("is-done");
      }, 1500);
    });
  });
  return b;
}

/**
 * 契約書・原価試算表の場所の表示（パス＋コピーのボタン）。path が空なら null（何も出さない）
 * @param {string | undefined} path
 * @param {string} name 読み上げ用の案件名
 * @param {{ compact?: boolean, copyLabel?: string }} [opts] compact = 表のセル用（パスを 1 行で省略し、全体はツールチップ）。
 *   copyLabel = コピーのボタンの読み上げ（{name} 入り。既定は契約書）
 */
export function docPathView(path, name, opts = {}) {
  if (!path) return null;
  const text = isWebUrl(path)
    ? h("a", { class: "yn-doc-path-text", href: path, target: "_blank", rel: "noopener noreferrer", title: opts.compact ? path : null }, path)
    : h("span", { class: "yn-doc-path-text", title: opts.compact ? path : null }, path);
  return h("span", { class: opts.compact ? "yn-doc-path is-compact" : "yn-doc-path" }, text, copyButton(path, fmt(opts.copyLabel ?? T.docPath.copyLabel, { name })));
}
