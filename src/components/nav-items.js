/**
 * 上部ナビゲーション（左サイドバーは使わない。observablehq.config.js の header が使う）。
 * NAV = 画面の切り替えタブ、TOOLS = 右上の業務リンク、MORE = 右端「その他」（⋯）のメニューに入れる控えめなリンク。
 * match はタブを選択状態にするパス（詳細画面など）。設定（/settings）は「⋯」の中（§202）。
 * 新しい画面はここに足す（docs/EXTENDING.md。どこからも行けない画面は tests/unit/extension-registry.test.ts が見つける）。
 * href は "/" 始まりで書けば Framework がページごとの相対パスに書き換える。
 *
 * @param {typeof import("../i18n/ja.js").default} T 文言（src/i18n/ja.js）
 */
export function navItems(T) {
  const NAV = [
    { name: T.app.nav.index, path: "/", match: ["/", "/index"] },
    { name: T.app.nav.teams, path: "/teams", match: ["/teams", "/team"] },
    { name: T.app.nav.customers, path: "/customers", match: ["/customers", "/customer"] },
    { name: T.app.nav.contracts, path: "/contracts", match: ["/contracts", "/contract"] },
    { name: T.app.nav.members, path: "/members", match: ["/members", "/member"] },
    { name: T.app.nav.workload, path: "/workload", match: ["/workload"] },
  ];
  const TOOLS = [{ name: T.app.nav.plan, path: "/plan" }];
  // マスタ編集・使い方・データ確認・計算ルールは目立つ場所に置かない（§45・§47・§52）。マージ待ちの件数は「⋯」にも出す
  const MORE = [
    { name: T.app.nav.masters, path: "/masters", badge: true },
    // 使い方は複数のページ（ja.guide.pages。SPEC §195）。どのページも ⋯ の「使い方」から入る
    { name: T.app.nav.guide, path: "/guide", match: T.guide.pages.map((p) => `/${p.slug}`) },
    { name: T.app.nav.dataCheck, path: "/data-check" },
    { name: T.app.nav.rules, path: "/rules" },
    // 設定もここ（ヘッダーの真ん中の検索欄に幅を譲る。§202）
    { name: T.app.settings, path: "/settings" },
  ];
  return { NAV, TOOLS, MORE };
}

/** header が NAV・TOOLS・MORE とは別に出す画面（今は無い。設定は §202 から MORE） */
export const HEADER_PAGES = Object.freeze([]);
