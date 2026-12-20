/**
 * 利益を含めて見る（§199）。閲覧者ごとの切り替え（設定画面）。localStorage に置き、各画面は開いたときに読み、別のタブで切り替わったら読み直す（§206）。
 * 予算は工数の見積り（利益を含まない）。入れると、予算 ＋ 利益 の線（グラフ）を出し、予算 ＋ 利益 を超える見込みを「赤字見込み」（赤）、
 * 予算だけ超える見込みを「予実超過」（黄）と呼ぶ。切っていれば今までどおり。
 */
export const PROFIT_VIEW_KEY = "yn-profit-view";

/** 読んだ値（表の行ごとに呼ぶので localStorage を毎回読まない。切り替えは setProfitView で更新） */
let cached = null;

/** 利益込みで見るか（保存できない環境・ブラウザ以外では false） */
export function profitView() {
  if (cached !== null) return cached;
  try {
    cached = typeof localStorage !== "undefined" && localStorage.getItem(PROFIT_VIEW_KEY) === "1";
  } catch {
    cached = false;
  }
  return cached;
}

/** 切り替えを保存する（保存できない環境では何もしない） */
export function setProfitView(on) {
  cached = Boolean(on);
  try {
    if (on) localStorage.setItem(PROFIT_VIEW_KEY, "1");
    else localStorage.removeItem(PROFIT_VIEW_KEY);
  } catch {
    /* 保存できない環境 */
  }
}

// 設定画面で切り替えてから「戻る」で、ブラウザが残しておいた画面（bfcache）をそのまま出したときは、読み直して描き直す
// （画面のどこまでが利益込みで描かれているかを部分的に直せないため。値が変わったときだけ）
if (typeof addEventListener === "function" && typeof location !== "undefined") {
  addEventListener("pageshow", (e) => {
    if (!e.persisted || cached === null) return;
    const before = cached;
    cached = null;
    if (profitView() !== before) location.reload();
  });
  // 別のタブ・ウィンドウの設定画面で切り替えたら、開いたままのこの画面も読み直す（配色 §205 と同じ。§206）。
  // 入力の途中（ダイアログを開いている・入力欄にいる）は読み直さず、手が離れてから。この画面が利益込みかを読んでいなければ何もしない
  addEventListener("storage", (e) => {
    if (e.key !== PROFIT_VIEW_KEY || cached === null) return;
    const before = cached;
    cached = null;
    if (profitView() === before) return;
    // 設定画面はスイッチを合わせるだけ（読み直すと、登録する前のトークンなど入力の途中の値が消える）
    const box = typeof document !== "undefined" ? document.querySelector("[data-role=profit-view]") : null;
    if (box) {
      box.checked = cached;
      return;
    }
    // 読み直すまでは、描いてある画面と同じ値のままにする
    cached = before;
    reloadWhenIdle();
  });
}

let waiting = null;
/** 入力の途中でなければ読み直す。途中なら終わるのを待つ */
function reloadWhenIdle() {
  if (waiting !== null || typeof document === "undefined") return;
  const busy = () => document.querySelector("dialog[open]") !== null || document.activeElement?.matches?.("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]") === true;
  const attempt = () => {
    if (busy()) return;
    clearInterval(waiting);
    waiting = null;
    cached = null;
    location.reload();
  };
  waiting = setInterval(attempt, 1000);
  attempt();
}
