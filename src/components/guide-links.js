/**
 * 画面の「?」から使い方の該当する節へのリンク（SPEC §195）。
 *
 * 画面（パス）ごとに、見出しの名前 → 使い方の行き先（"ページ#節"）を書く。
 * - "" はその画面のページ見出しの「?」と、下に名前の無い見出しの行き先（その画面の説明の節）
 * - 見出しの名前は前方一致（「今月の進捗（12月・速報）」のように後ろに月などが付くもの）
 * - "*" はどの画面でも同じ行き先の見出し（検証・変更内容など）
 * 行き先が使い方の本文（src/i18n/guide/*.txt の {#…}）にあるかは tests/unit/guide-pages.test.ts、
 * すべての画面の「?」にリンクが付くかは tests/e2e/guide-links.spec.ts が確かめる。
 * 画面に見出しや「?」を足したら、ここと使い方の本文を同じ PR で足す（CONTRIBUTING.md）。
 */
export const GUIDE_LINKS = Object.freeze({
  "/": {
    "": "guide-screens#summary",
    月次推移: "guide-screens#summary-trend",
  },
  "/teams": {
    "": "guide-screens#teams",
    体制図: "guide-screens#org-chart",
    組織別の予実: "guide-screens#teams-table",
  },
  "/team": {
    "": "guide-screens#team",
    メンバーごとの今月の時間: "guide-screens#team-days",
  },
  "/customers": { "": "guide-screens#customers" },
  "/customer": { "": "guide-screens#customers" },
  "/contracts": {
    "": "guide-screens#contracts",
    案件ごとの予実: "guide-screens#contracts",
  },
  "/contract": {
    "": "guide-screens#contract",
    "着地見込み（方式の比較）": "guide-screens#contract-forecast",
    工数以外の費用: "guide-screens#contract-expenses",
  },
  "/members": {
    "": "guide-screens#members",
    計画とのずれ: "guide-screens#members-gap",
  },
  "/member": {
    "": "guide-screens#member",
    確認が必要な実績: "guide-screens#member-notices",
  },
  "/workload": { "": "guide-screens#workload" },
  "/plan": {
    "": "guide-plan#about",
    メンバーごとの計画: "guide-plan#layout",
    変更の影響: "guide-plan#impact",
    計画を追加: "guide-plan#add",
    先の作業時間を取り込む: "guide-plan#future",
    "CSV 編集": "guide-plan#csv",
    "@cell": "guide-plan#cell",
    "@change": "guide-plan#change",
    "@edit": "guide-plan#history",
    "@outside": "guide-plan#outside",
  },
  "/masters": {
    "": "guide-masters#about",
    メンバー: "guide-masters#members",
    単価: "guide-masters#rates",
    組織: "guide-masters#teams",
    案件: "guide-masters#contracts",
    顧客: "guide-masters#customers",
    目標: "guide-masters#targets",
    費用の予算: "guide-masters#expenses",
    費用の実績: "guide-masters#expenses",
    祝日: "guide-masters#holidays",
    作業時間の紐付け: "guide-data-check#link",
    環境の設定: "guide-masters#settings",
    "CSV 編集": "guide-masters#csv",
    在籍: "guide-masters#member-leave",
    "@dialog": "guide-masters#dialog",
  },
  "/settings": {
    "": "guide-settings#about",
    表示: "guide-settings#display",
    利益: "guide-settings#profit",
    "GitLab 接続": "guide-settings#token",
    トークン: "guide-settings#token",
    デモ: "guide-settings#token-check",
  },
  "/data-check": {
    "": "guide-data-check#about",
    未紐付けの作業時間: "guide-data-check#unmapped",
    契約期間外の実績: "guide-data-check#out-of-period",
    キーワードに合致しない作業: "guide-data-check#keyword",
    未登録の作業コード: "guide-data-check#task-code",
    作業名が変わった作業コード: "guide-data-check#task-code-changes",
    正式な案件IDの無い案件: "guide-data-check#unlinked",
    マスタに無い正式な案件: "guide-data-check#unregistered",
    "未設定・仮の値": "guide-data-check#unset",
    単価のないメンバー: "guide-data-check#rate-missing",
    メンバーマスタに無いメンバー: "guide-data-check#unknown-members",
    除外した作業時間: "guide-data-check#excluded",
    計算時の警告: "guide-data-check#warnings",
    データ検証の結果: "guide-data-check#warnings",
  },
  "/rules": { "": "guide-screens#rules" },
  "*": {
    検証: "guide-masters#validation",
    "変更内容（保存前の確認）": "guide-masters#diff",
    申請中の変更: "guide-approval#list",
    下書き: "guide-masters#draft",
    保存: "guide-approval#apply",
    作業種別の内訳: "guide-basics#breakdown",
    "作業時間（元データ）": "guide-basics#table",
    今月の進捗: "guide-screens#summary",
  },
});

/** 今の画面のパス（"/plan" など。試用版の "plan.html" やサブフォルダに置いた場合も最後の名前で見る） */
export function currentGuidePath(pathname = typeof location === "undefined" ? "/" : location.pathname) {
  // 末尾が "/" ならトップ（全体サマリー）。サブフォルダに置いた場合（"/yojitsu-navi/"）も同じ
  if (pathname === "" || pathname.endsWith("/")) return "/";
  const last = pathname.split("/").pop()?.replace(/\.html$/, "") ?? "";
  return last === "" || last === "index" ? "/" : `/${last}`;
}

/**
 * 見出しの名前から使い方の行き先（"./guide-plan#cell"）を返す。使い方の画面の中では返さない（null）。
 * title が null ならページ見出しの行き先。"@名前" は見出しの無い吹き出し（ダイアログなど）の行き先。
 * "#ページ#節" は行き先をそのまま指定（マスタ編集のダイアログなど、ファイルごとに決まるもの）
 */
export function guideHref(title = null, pathname) {
  const path = currentGuidePath(pathname);
  if (path === "/guide" || path.startsWith("/guide-")) return null;
  if (typeof title === "string" && title.startsWith("#")) return `./${title.slice(1)}`;
  const page = GUIDE_LINKS[path] ?? {};
  const pick = () => {
    if (title === null || title === "") return page[""];
    if (page[title]) return page[title];
    for (const map of [page, GUIDE_LINKS["*"]]) {
      if (map[title]) return map[title];
      const key = Object.keys(map).find((k) => k !== "" && !k.startsWith("@") && title.startsWith(k));
      if (key) return map[key];
    }
    return page[""];
  };
  const to = pick();
  return to ? `./${to}` : null;
}

/**
 * 行の追加・修正のダイアログの「?」から開く使い方の節（SPEC §195）。ファイルと、新しく足す・変更を足す・修正するかで決める
 */
export const DIALOG_GUIDE = {
  members: { add: "guide-masters#member-add", next: "guide-masters#member-change", edit: "guide-masters#member-fix" },
  rates: { add: "guide-masters#rate-add", next: "guide-masters#rate-change", edit: "guide-masters#rate-change" },
  teams: { add: "guide-masters#team-add", next: "guide-masters#team-change", edit: "guide-masters#team-change" },
  contracts: { add: "guide-masters#contract-add", edit: "guide-masters#contract-edit" },
  customerTeams: { add: "guide-masters#customers" },
  targets: { add: "guide-masters#targets" },
  expenseBudgets: { add: "guide-masters#expense-add", edit: "guide-masters#expense-edit" },
  expenses: { add: "guide-masters#expense-add", edit: "guide-masters#expense-edit" },
  holidays: { add: "guide-masters#holidays" },
  mapping: { add: "guide-data-check#link" },
  settings: { add: "guide-masters#settings" },
  assignments: { add: "guide-plan#add", next: "guide-plan#change", edit: "guide-plan#history" },
  outside: { add: "guide-plan#outside", next: "guide-plan#change", edit: "guide-plan#history" },
};
export function dialogGuideKey(fileId, mode, template = null) {
  const m = DIALOG_GUIDE[fileId] ?? {};
  const kind = mode === "add" ? (template ? "next" : "add") : "edit";
  const to = m[kind] ?? m.add;
  return to ? `#${to}` : "@dialog";
}
