/**
 * 表の基本の順（SPEC §168）を画面の行に当てはめる比べ方。dataTable の order に渡す。
 * 比べ方そのものは src/core/order.ts（人・案件・組織）。
 */
import { compareContracts, compareId, compareText, personComparator, teamComparator } from "../core/order.js";

export { compareContracts, compareId, compareText };

/** 比べ方をつなぐ（前が同じなら次で比べる） */
export function thenBy(...cmps) {
  const list = cmps.filter(Boolean);
  return (a, b) => {
    for (const c of list) {
      const d = c(a, b);
      if (d) return d;
    }
    return 0;
  };
}

const peopleCache = new WeakMap();
/** 人の基本の順（組織の木の順 → リーダー・社員・パートナー → 社員番号）。month の組織・マスタで決める */
export function peopleOrder(model, month, idOf = (r) => r.memberId) {
  let byMonth = peopleCache.get(model);
  if (!byMonth) peopleCache.set(model, (byMonth = new Map()));
  let cmp = byMonth.get(month);
  if (!cmp) byMonth.set(month, (cmp = personComparator(model, month)));
  return (a, b) => cmp(idOf(a), idOf(b));
}

/** 案件の基本の順（顧客名 → 案件名 → 開始月 → 案件ID）。行が顧客名などを持たないときは of で案件を返す */
export function contractOrder(of = (r) => r.contract ?? r) {
  return (a, b) => compareContracts(of(a), of(b));
}

/** 組織の木の順。rootTeamIds = 最上位の組織の順（treeAt の rootTeamIds） */
export function teamOrder(tree, idOf = (r) => r.teamId, rootTeamIds = undefined) {
  const cmp = teamComparator(tree, rootTeamIds);
  return (a, b) => cmp(idOf(a), idOf(b));
}

/** 文字（名前など）の順 */
export function textOrder(of) {
  return (a, b) => compareText(of(a), of(b));
}

/** 月・日付・ID の順（古い順。新しい順は desc: true） */
export function keyOrder(of, { desc = false } = {}) {
  return desc ? (a, b) => compareId(of(b), of(a)) : (a, b) => compareId(of(a), of(b));
}

/** 数の大きい順（無い値は後ろ） */
export function largestFirst(of) {
  return (a, b) => {
    const x = of(a);
    const y = of(b);
    const xn = typeof x !== "number" || !Number.isFinite(x);
    const yn = typeof y !== "number" || !Number.isFinite(y);
    if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1;
    return y - x;
  };
}

export { sortedBy } from "../core/order.js";
