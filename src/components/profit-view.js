/**
 * 利益を含めて見る（§199）。閲覧者ごとの切り替え（設定画面）。localStorage に置き、各画面は開いたときに読む。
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
}
