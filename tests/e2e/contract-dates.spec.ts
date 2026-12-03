/**
 * 案件の契約期間を日付で持つ（SPEC §181。contracts.csv の start_date / end_date）
 * - 案件詳細の契約期間は日付まで。月の途中から始まる月の予算の計算根拠は「この月の営業日（契約期間内）」
 * - 案件一覧の期間の表示: 帯の端は日の位置、行の補足に日付
 * - マスタ編集: 開始日・終了日は日付の欄。月の途中の日に直すと予算が変わる確認が出て、保存する CSV は日付の列だけ変わる
 * - 390px・ダークで横スクロール無し
 */
import { readFileSync } from "node:fs";
import { test, expect, gotoPage, useDarkTheme, dialog, dialogRow, tableByCaption, headerIndex, col, cell } from "./helpers/app.js";
import { ROOT_DIR } from "./constants.js";
import { contractResult, getModel } from "./helpers/core.js";
import { buildMastersPayload } from "../../src/data/_masters.js";
import { parseMasterDoc, rowRecord, serializeMasterDoc, stampChangedRows, updateRow } from "../../src/core/masterEdit.js";

const model = getModel();
// C012: 7 月 16 日から翌年度 6 月 15 日まで（ダミーデータ。docs/DUMMY_DATA.md）
const C012 = contractResult("C012", model);
const START = C012.contract.startDate!;
const END = C012.contract.endDate!;
const ja = (d: string) => `${Number(d.slice(0, 4))}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

test("案件詳細: 契約期間は日付まで。月の途中から始まる月の予算は契約期間内の営業日で按分", async ({ page }) => {
  expect(START.slice(8, 10)).toBe("16");
  await gotoPage(page, "/contract?id=C012&unit=yen");
  await expect(page.locator("dl").filter({ hasText: "契約期間" }).first()).toContainText(`${ja(START)}〜${ja(END)}`);
  const first = C012.months[0]!;
  expect(first.month).toBe(START.slice(0, 7));
  expect(first.budgetBreakdown.partial).toBe(true);
  expect(first.budgetBreakdown.businessDays).toBeLessThan(first.businessDays);
  const table = tableByCaption(page, "月ごとの予実");
  const h = await headerIndex(table);
  await cell(table.locator(`tbody tr[data-key="${first.month}"]`), col(h, "予算")).locator("button").click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  expect(await dialogRow(page, "この月の営業日（契約期間内）")).toBe(`${first.budgetBreakdown.businessDays}日`);
  await expect(d).toContainText(`${START}〜${END}`);
  // 合計は契約総額のまま
  expect(C012.months.reduce((s, m) => s + m.budget, 0)).toBe(C012.contract.totalAmount);
});

test("案件一覧（期間）: 月の途中から始まる案件の帯は月の途中から。行の補足は日付", async ({ page }) => {
  await gotoPage(page, "/contracts");
  const row = page.locator('.yn-tl-row[data-contract="C012"]');
  await expect(row.locator(".yn-tl-sub")).toContainText(`${START.slice(2, 4)}/${START.slice(5, 7)}/16–${END.slice(2, 4)}/${END.slice(5, 7)}/15`);
  // 帯の左端は、同じ月の初めから始まる案件の帯より右
  const band = await row.locator(".yn-tl-band").boundingBox();
  const sameMonth = model.contracts.find((r) => r.contract.startMonth === C012.contract.startMonth && !r.contract.startDate && r.contract.contractId !== "C012");
  if (sameMonth) {
    const other = await page.locator(`.yn-tl-row[data-contract="${sameMonth.contract.contractId}"] .yn-tl-band`).boundingBox();
    expect(band!.x).toBeGreaterThan(other!.x + 5);
  }
});

test("マスタ編集: 開始日・終了日は日付の欄。月の途中の日に直すと予算が変わる確認、CSV は日付の列だけ変わる", async ({ page }) => {
  const doc = parseMasterDoc("contracts", buildMastersPayload(ROOT_DIR).files.contracts.text);
  const target = doc.rows.find((r) => rowRecord(doc, r).contract_id === "C011")!;
  const rec = rowRecord(doc, target);
  expect(rec.start_date).toMatch(/-01$/);
  const newStart = `${rec.start_date!.slice(0, 8)}16`;
  await gotoPage(page, "/masters?view=contracts");
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await expect(row).toContainText(rec.start_date!);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await expect(d.locator("#yn-me-f-start_date")).toHaveAttribute("type", "date");
  await expect(d.locator("#yn-me-f-start_month")).toHaveCount(0);
  await d.locator("#yn-me-f-start_date").fill(newStart);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toContainText("予算");
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  await expect(row).toContainText(newStart);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const text = readFileSync((await dl.path())!, "utf-8");
  const today = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()));
  expect(text).toBe(serializeMasterDoc(stampChangedRows(updateRow(doc, target.id, { start_date: newStart }), "", today)).text);
  expect(text.split("\n")[0]).toContain("start_date,end_date");
});

test("390px・ダーク: 案件詳細・マスタ編集の案件で横にはみ出さない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useDarkTheme(page);
  for (const path of ["/contract?id=C012", "/masters?view=contracts"]) {
    await gotoPage(page, path);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, path).toBeLessThanOrEqual(1);
  }
});
