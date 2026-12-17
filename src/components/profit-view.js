/**
 * 営業の利益を含めて見る（§199）。閲覧者ごとの切り替え（設定画面）。localStorage に置き、各画面は開いたときに読む。
 * 入れると、予算 − 利益 の線（グラフ）と、予算 − 利益 を超える見込みの「予実超過」（黄）を出し、
 * 予算そのものを超える見込みは「赤字見込み」（赤）と呼ぶ。切っていれば今までどおり。
 */
export const PROFIT_VIEW_KEY = "yn-profit-view";

/** 利益込みで見るか（保存できない環境・ブラウザ以外では false） */
export function profitView() {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(PROFIT_VIEW_KEY) === "1";
  } catch {
    return false;
  }
}

/** 切り替えを保存する（保存できない環境では何もしない） */
export function setProfitView(on) {
  try {
    if (on) localStorage.setItem(PROFIT_VIEW_KEY, "1");
    else localStorage.removeItem(PROFIT_VIEW_KEY);
  } catch {
    /* 保存できない環境 */
  }
}
