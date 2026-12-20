// 読み込めなかったときの案内（SPEC §203）: 原因をふだんの言葉で添え、「再読み込み」のボタンを出す。
//  - stale   … 開いたままのあいだにデータが公開し直された（古い画面が指すファイルはもう無い）
//  - offline … ネットワークにつながっていない（ブラウザがそう知らせているときだけ）
//  - unknown … どちらでもない（今までどおりの案内）
import { h } from "./dom.js";
import { T } from "../i18n/index.js";

/** このページのビルドの印（<meta name="yn-build" data-built-at>）。無ければ "" */
function builtAtOf(text) {
  return /<meta name="yn-build"[^>]*\sdata-built-at="([^"]*)"/.exec(text)?.[1] ?? "";
}

let causePromise = null;
/**
 * 読み込めなかった原因を調べる（1 ページで 1 回だけ問い合わせる）
 * @returns {Promise<"stale" | "offline" | "unknown">}
 */
export function loadFailureCause() {
  return (causePromise ??= (async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
    const mine = document.querySelector('meta[name="yn-build"]')?.getAttribute("data-built-at") ?? "";
    try {
      const url = new URL(location.href);
      url.hash = "";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return "unknown";
      const now = builtAtOf(await res.text());
      return mine !== "" && now !== "" && now !== mine ? "stale" : "unknown";
    } catch {
      // 読み直しも通らない。回線が切れているとは限らない（配信側のログインが切れて別のサイトへ送られた、など）ので決めつけない
      return typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "unknown";
    }
  })());
}

/** テスト用: 調べた結果を忘れる */
export function resetLoadFailureCause() {
  causePromise = null;
}

/** 「再読み込み」のボタン */
export function reloadButton() {
  const b = h("button", { type: "button", class: "yn-btn yn-btn-sm yn-reload" }, T.layout.reload);
  b.addEventListener("click", () => location.reload());
  return b;
}

/**
 * 原因の文を入れる要素。調べ終わるまでは fallback、分かったら置き換える。
 * onCause（任意）は原因が分かったときに呼ぶ
 * @param {string} fallback
 * @param {(cause: "stale" | "offline" | "unknown") => void} [onCause]
 */
export function causeText(fallback, onCause) {
  const el = h("span", { class: "yn-load-cause" }, fallback);
  loadFailureCause().then((cause) => {
    el.dataset.cause = cause;
    if (cause === "stale") el.textContent = T.layout.causeStale;
    else if (cause === "offline") el.textContent = T.layout.causeOffline;
    onCause?.(cause);
  });
  return el;
}

/**
 * 画面の中の一部（明細・グラフ）が読めなかったときの 1 行: 何が読めなかったか ＋ 原因 ＋ 再読み込み
 * @param {string} text 何が読めなかったか
 * @param {{ tag?: string, class?: string }} [options]
 */
export function loadFailedNote(text, { tag = "p", class: cls = "yn-note yn-note-danger" } = {}) {
  return h(tag, { class: `${cls} yn-load-failed`, role: "alert" }, h("span", null, text), " ", causeText(""), " ", reloadButton());
}
