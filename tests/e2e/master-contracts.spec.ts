/**
 * マスタ編集「案件」タブ（SPEC §80）
 * - contracts.csv の全行を、顧客・案件名・開始日・終了日・金額・担当チームで一覧（担当チームは名前、金額は円。契約期間は日付。§181）
 * - 変えられるのは期間・金額・担当チーム・メモ（顧客名・案件名は正式な案件の値。結び付け先は選び直せる §152）。追加・削除・CSV で編集は無い
 * - 期間の修正 → ダウンロードした CSV は期間だけ変わり変更日付き
 * - 金額の修正は、過去の月の予算が変わることを確認で知らせる
 * - 390px・ダークで横スクロールしない
 */
import { readFileSync } from "node:fs";
import { test, expect, gotoPage, useDarkTheme, pickComboValue } from "./helpers/app.js";
import { ROOT_DIR } from "./constants.js";
import { buildMastersPayload } from "../../src/data/_masters.js";
import { parseMasterDoc, rowRecord, serializeMasterDoc, stampChangedRows, updateRow } from "../../src/core/masterEdit.js";
import { compareContracts } from "../../src/core/order.js";

const PAYLOAD = buildMastersPayload(ROOT_DIR);
const CONTRACTS_TEXT = PAYLOAD.files.contracts.text;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

/** 表の先頭の案件（案件の基本の順: 顧客名 → 案件名 → 開始日 → 案件ID。§168） */
function firstContract(): Record<string, string> {
  const doc = parseMasterDoc("contracts", CONTRACTS_TEXT);
  const asContract = (r: Record<string, string>) => ({ customerName: r.customer_name, projectName: r.project_name, startMonth: r.start_date, contractId: r.contract_id });
  return doc.rows.map((r) => rowRecord(doc, r)).sort((a, b) => compareContracts(asContract(a), asContract(b)))[0]!;
}

test("一覧: 全案件を顧客・案件名・期間・金額・担当チームで出す", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  await expect(page.getByRole("tab", { name: /案件/ })).toHaveAttribute("aria-selected", "true");
  const doc = parseMasterDoc("contracts", CONTRACTS_TEXT);
  const rows = page.locator("table.yn-me-table tbody tr.yn-me-group");
  await expect(rows).toHaveCount(doc.rows.length);
  const head = page.locator("table.yn-me-table thead");
  for (const label of ["顧客", "案件名", "開始日", "終了日", "実行予算", "担当チーム"]) await expect(head).toContainText(label);
  const first = firstContract();
  const teams = parseMasterDoc("teams", PAYLOAD.files.teams.text);
  const teamName = teams.rows.map((r) => rowRecord(teams, r)).filter((t) => t.team_id === first.team_id).at(-1)!.name!;
  const row = rows.first();
  await expect(row).toContainText(first.customer_name!);
  await expect(row).toContainText(first.project_name!);
  await expect(row).toContainText(first.contract_id!);
  await expect(row).toContainText(`${Number(first.total_amount).toLocaleString("ja-JP")}円`);
  await expect(row).toContainText(teamName);
  // 金額の列で並べ替え（大きい順）
  await page.locator('[data-fk="sort:contracts:total_amount"]').click();
  const max = Math.max(...doc.rows.map((r) => Number(rowRecord(doc, r).total_amount)));
  await expect(rows.first()).toContainText(`${max.toLocaleString("ja-JP")}円`);
});

test("登録済みの案件の顧客名・案件名は直接変えられない（正式な案件の名前。結び付け先は選び直せる §152）。担当チーム・メモは変えられる。取り込み済みの行の削除・CSV で編集は無い（追加は §103 の「＋ 新しい案件」）", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  await expect(page.getByRole("button", { name: /新しい案件/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "CSV で編集" })).toHaveCount(0);
  const first = page.locator("table.yn-me-table tbody tr.yn-me-group").first();
  await expect(first.getByRole("button", { name: "削除" })).toHaveCount(0);
  await first.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  // 案件ID は値だけ見せる。顧客名・案件名は結び付けた正式な案件の値で、直接は変えられない（§152）
  await expect(d.locator("#yn-me-f-contract_id")).toHaveCount(0);
  const rec = firstContract();
  await expect(d.locator(".yn-me-fixed")).toContainText(rec.contract_id!);
  await expect(d).toContainText("他システムから取り込むため変更できません");
  await expect(d.locator("#yn-me-f-customer_name")).toBeDisabled();
  await expect(d.locator("#yn-me-f-customer_name")).toHaveValue(rec.customer_name!);
  await expect(d.locator("#yn-me-f-project_name")).toBeDisabled();
  await expect(d.locator("#yn-me-f-project_name")).toHaveValue(rec.project_name!);
  for (const name of ["start_date", "end_date", "total_amount", "team_id", "note"]) await expect(d.locator(`#yn-me-f-${name}`)).toBeEnabled();
  await expect(d.locator("#yn-me-f-note")).toHaveValue(rec.note!);
  // 担当チームを変えると、始まっている月のチーム別の集計が変わる確認 → 一覧に新しいチーム名
  const other = rec.team_id === "T121" ? "T111" : "T121";
  await pickComboValue(d.locator("#yn-me-f-team_id"), other);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toContainText("担当チーム");
  await d.locator('[data-role="submit"]').click();
  await expect(first).toContainText("変更");
  const teams = parseMasterDoc("teams", PAYLOAD.files.teams.text);
  await expect(first).toContainText(teams.rows.map((r) => rowRecord(teams, r)).filter((t) => t.team_id === other).at(-1)!.name!);
});

test("期間の修正: 予算の月割りが変わるので過去の月にかかれば確認。ダウンロードした CSV は期間だけ変わり変更日付き", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  const doc = parseMasterDoc("contracts", CONTRACTS_TEXT);
  // 計算基準月をまたぐ案件の終了日を 1 年延ばす（月割りが変わるので、始まっている月の予算も変わる）
  const target = doc.rows.find((r) => (rowRecord(doc, r).start_date ?? "") < "2026-10" && (rowRecord(doc, r).end_date ?? "") > "2027-01-31")!;
  const rec = rowRecord(doc, target);
  const newEnd = `${Number(rec.end_date!.slice(0, 4)) + 1}${rec.end_date!.slice(4)}`;
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await d.locator("#yn-me-f-end_date").fill(newEnd);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toContainText("予算");
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  await expect(row).toContainText(newEnd);
  await expect(row).toContainText("変更");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const text = readFileSync((await dl.path())!, "utf-8");
  const today = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()));
  expect(text).toBe(serializeMasterDoc(stampChangedRows(updateRow(doc, target.id, { end_date: newEnd }), "", today)).text);
});

test("メモの修正（§152）: 登録済みの案件のメモを後から直せる。予算・集計は変わらないので確認は出ず、CSV はメモだけ変わる。長いメモ・カンマ・引用符もそのまま", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  const doc = parseMasterDoc("contracts", CONTRACTS_TEXT);
  const target = doc.rows[0]!;
  const note = `更新時に金額見直し、"要確認" ${"とても長いメモ".repeat(20)}`;
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await d.locator("#yn-me-f-note").fill(note);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toHaveCount(0);
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  await expect(row).toContainText("変更");
  await expect(row).toContainText("とても長いメモ");
  // 長いメモでも画面は横にはみ出さない
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const text = readFileSync((await dl.path())!, "utf-8");
  const today = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()));
  expect(text).toBe(serializeMasterDoc(stampChangedRows(updateRow(doc, target.id, { note }), "", today)).text);
  // 元に戻すと変更なし
  await row.getByRole("button", { name: "元に戻す" }).click();
  await expect(row).not.toContainText("変更");
});

test("改行入りのメモ（§152・Codex 指摘）: メモは複数行の欄で、金額だけ直しても改行は消えない。ダウンロードした CSV は金額だけ変わる", async ({ page }) => {
  const note = "1行目\n2行目";
  const text = CONTRACTS_TEXT.replace(/^(C001,.*?,48000000,[^,]*,)FY2025/m, `$1"${note}"`);
  expect(text).not.toBe(CONTRACTS_TEXT);
  await page.route(/\/_file\/data\/masters\.[^/]*json/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, body: JSON.stringify({ ...json, files: { ...json.files, contracts: { ...json.files.contracts, text } } }), headers: { ...res.headers(), "content-type": "application/json" } });
  });
  await gotoPage(page, "/masters?view=contracts");
  const doc = parseMasterDoc("contracts", text);
  const target = doc.rows.find((r) => rowRecord(doc, r).contract_id === "C001")!;
  expect(rowRecord(doc, target).note).toBe(note);
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await expect(d.locator("textarea#yn-me-f-note")).toHaveValue(note);
  await d.locator("#yn-me-f-total_amount").fill("50000000");
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-change-list")).not.toContainText("メモ");
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const out = readFileSync((await dl.path())!, "utf-8");
  const today = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()));
  expect(out).toBe(serializeMasterDoc(stampChangedRows(updateRow(doc, target.id, { total_amount: "50000000" }), "", today)).text);
});

test("金額の修正は過去の月の予算が変わることを知らせる。「48,000,000円」のような書き方も数値として並べる", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  const rows = page.locator("table.yn-me-table tbody tr.yn-me-group");
  const first = rows.first();
  await first.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await d.locator("#yn-me-f-total_amount").fill("1");
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toContainText("予算");
  await d.locator('[data-role="submit"]').click();
  await expect(first).toContainText("1円");
  await expect(first).toContainText("変更");
  // CSV の読み込みと同じく、カンマ区切り・全角・「円」付きの金額も円で表示し、数値として並べる（Codex 指摘）
  await first.getByRole("button", { name: "修正" }).click();
  await d.locator("#yn-me-f-total_amount").fill("９,９９９,９９９,９９９円");
  await d.locator('[data-role="submit"]').click();
  await d.locator('[data-role="submit"]').click();
  await expect(first).toContainText("9,999,999,999円");
  await page.locator('[data-fk="sort:contracts:total_amount"]').click();
  await expect(rows.first()).toContainText("9,999,999,999円");
  // 終了日を開始日より前にすると検証エラー
  await rows.first().getByRole("button", { name: "修正" }).click();
  await d.locator("#yn-me-f-end_date").fill("2000-01-31");
  await d.locator('[data-role="submit"]').click();
  await d.locator('[data-role="submit"]').click();
  await expect(page.locator(".yn-me-check")).toContainText("エラー");
});

test("390px・ダーク / 768px: 案件タブで画面が横にはみ出さない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useDarkTheme(page);
  await gotoPage(page, "/masters?view=contracts");
  await expect(page.locator("table.yn-me-table tbody tr.yn-me-group").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 768, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
