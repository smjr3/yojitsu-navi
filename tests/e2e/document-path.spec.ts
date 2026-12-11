/**
 * 契約書の場所（SPEC §180）・原価試算表の場所（§193。契約書と同じ作り）
 * - contracts.csv の document_path（任意の列）を案件詳細に出し、ボタンでクリップボードへコピー。未登録なら何も出さない
 * - http(s) の URL だけはリンク。ファイルサーバーのパスは文字（円記号・空白・日本語をそのまま）
 * - 案件一覧の「列」で選べる（既定では出さない）。セルのコピーのボタンでは行（案件詳細）を開かない
 * - マスタ編集の案件で入力・修正でき、予算・集計は変わらないので確認は出ない
 */
import { readFileSync } from "node:fs";
import { test, expect, gotoPage, useDarkTheme } from "./helpers/app.js";
import { ROOT_DIR } from "./constants.js";
import { buildMastersPayload } from "../../src/data/_masters.js";
import { parseMasterDoc, rowRecord } from "../../src/core/masterEdit.js";
import { T } from "../../src/i18n/index.js";

const DOC = parseMasterDoc("contracts", buildMastersPayload(ROOT_DIR).files.contracts.text);
const recOf = (id: string) => rowRecord(DOC, DOC.rows.find((r) => rowRecord(DOC, r).contract_id === id)!);
const pathOf = (id: string) => recOf(id).document_path ?? "";
const estOf = (id: string) => recOf(id).cost_estimate_path ?? "";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

test("案件詳細: パスをそのまま出し、コピーでクリップボードに入る。未登録の案件には出ない", { tag: "@smoke" }, async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const path = pathOf("C001");
  expect(path).toMatch(/^\\\\fileserver\\.+ .+\.pdf$/);
  await gotoPage(page, "/contract?id=C001&unit=yen");
  const facts = page.locator(".yn-facts");
  const item = facts.locator("div", { has: page.locator("dt", { hasText: T.contract.documentPath }) });
  await expect(item.locator(".yn-doc-path-text")).toHaveText(path);
  // ファイルのパスはリンクにしない（ブラウザでは開けない）
  await expect(item.locator("a")).toHaveCount(0);
  const btn = item.getByRole("button", { name: /契約書の場所をコピー/ });
  await btn.click();
  await expect(btn).toHaveText(T.docPath.copied);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(path);
  await expect(btn).toHaveText(T.docPath.copy, { timeout: 4000 });

  expect(pathOf("C005")).toBe("");
  expect(estOf("C005")).toBe("");
  await gotoPage(page, "/contract?id=C005&unit=yen");
  await expect(page.locator(".yn-facts")).toBeVisible();
  await expect(page.locator(".yn-facts dt", { hasText: T.contract.documentPath })).toHaveCount(0);
  await expect(page.locator(".yn-facts dt", { hasText: T.contract.costEstimatePath })).toHaveCount(0);
  await expect(page.locator(".yn-doc-path")).toHaveCount(0);
});

test("案件詳細: 原価試算表の場所も契約書の下に出し、それぞれのコピーでそれぞれのパスが入る。片方だけの案件は片方だけ", { tag: "@smoke" }, async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const doc = pathOf("C001");
  const est = estOf("C001");
  expect(est).toMatch(/^\\\\fileserver\\.+ .+\.xlsx$/);
  await gotoPage(page, "/contract?id=C001&unit=yen");
  const facts = page.locator(".yn-facts");
  await expect(facts.locator("dt").filter({ hasText: /^(契約書|原価試算表)$/ })).toHaveText([T.contract.documentPath, T.contract.costEstimatePath]);
  const item = facts.locator("div", { has: page.locator("dt", { hasText: T.contract.costEstimatePath }) });
  await expect(item.locator(".yn-doc-path-text")).toHaveText(est);
  await expect(item.locator("a")).toHaveCount(0);
  const btn = item.getByRole("button", { name: /原価試算表の場所をコピー/ });
  await btn.click();
  await expect(btn).toHaveText(T.docPath.copied);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(est);
  // 契約書のボタンは変わらない
  await expect(facts.getByRole("button", { name: /契約書の場所をコピー/ })).toHaveText(T.docPath.copy);
  expect(doc).not.toBe(est);

  // 原価試算表だけの案件（フォルダ）
  expect(pathOf("C003")).toBe("");
  expect(estOf("C003")).not.toBe("");
  await gotoPage(page, "/contract?id=C003&unit=yen");
  await expect(page.locator(".yn-facts dt", { hasText: T.contract.documentPath })).toHaveCount(0);
  await expect(page.locator(".yn-facts .yn-doc-path-text")).toHaveText(estOf("C003"));
});

test("案件詳細: 原価試算表の https の URL はリンク（別タブ）", async ({ page }) => {
  const url = estOf("C011");
  expect(url).toMatch(/^https:\/\/example\.com\//);
  await gotoPage(page, "/contract?id=C011&unit=yen");
  const item = page.locator(".yn-facts div", { has: page.locator("dt", { hasText: T.contract.costEstimatePath }) });
  await expect(item.locator("a.yn-doc-path-text")).toHaveAttribute("href", url);
  await expect(item.locator("a.yn-doc-path-text")).toHaveAttribute("target", "_blank");
});

test("案件詳細: https の URL はリンク（別タブ）。コピーもできる", async ({ page }) => {
  const url = pathOf("C011");
  expect(url).toMatch(/^https:\/\/example\.com\//);
  await gotoPage(page, "/contract?id=C011&unit=yen");
  const item = page.locator(".yn-facts div", { has: page.locator("dt", { hasText: T.contract.documentPath }) });
  const link = item.locator("a.yn-doc-path-text");
  await expect(link).toHaveAttribute("href", url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(item.locator(".yn-doc-copy")).toHaveCount(1);
});

test("案件一覧: 「列」で契約書を選べる。セルは 1 行に省略し、コピーのボタンでは案件詳細を開かない", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await gotoPage(page, "/contracts?view=table&unit=yen");
  const table = page.locator("table.yn-table").first();
  await expect(table.locator("thead th", { hasText: T.columns.documentPath })).toHaveCount(0);
  await page.locator(".yn-table-actions button", { hasText: "列" }).first().click();
  await page.locator(".yn-cols-pop label", { hasText: T.columns.documentPath }).click();
  await page.keyboard.press("Escape");
  await expect(table.locator("thead th", { hasText: T.columns.documentPath })).toHaveCount(1);
  const cell = table.locator("tbody .yn-doc-path.is-compact").first();
  await expect(cell).toBeVisible();
  const text = (await cell.locator(".yn-doc-path-text").textContent())!;
  const before = page.url();
  await cell.locator(".yn-doc-copy").click();
  await expect(cell.locator(".yn-doc-copy")).toHaveText(T.docPath.copied);
  expect(page.url()).toBe(before);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  // 1 行に収まり、横にはみ出さない
  const box = await cell.evaluate((el) => ({ h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width }));
  expect(box.h).toBeLessThan(40);
  expect(box.w).toBeLessThanOrEqual(300);
});

test("案件一覧: 「列」で原価試算表を選べる。既定では出さず、セルのコピーでは案件詳細を開かない", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await gotoPage(page, "/contracts?view=table&unit=yen");
  const table = page.locator("table.yn-table").first();
  await expect(table.locator("thead th", { hasText: T.columns.costEstimatePath })).toHaveCount(0);
  await page.locator(".yn-table-actions button", { hasText: "列" }).first().click();
  await page.locator(".yn-cols-pop label", { hasText: T.columns.costEstimatePath }).click();
  await page.keyboard.press("Escape");
  await expect(table.locator("thead th", { hasText: T.columns.costEstimatePath })).toHaveCount(1);
  // 契約書の列は選んでいないので出ない
  await expect(table.locator("thead th", { hasText: T.columns.documentPath })).toHaveCount(0);
  const btn = table.getByRole("button", { name: /原価試算表の場所をコピー/ }).first();
  await expect(btn).toBeVisible();
  const before = page.url();
  await btn.click();
  await expect(btn).toHaveText(T.docPath.copied);
  expect(page.url()).toBe(before);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(DOC.rows.map((r) => rowRecord(DOC, r).cost_estimate_path ?? "")).toContain(copied);
});

test("マスタ編集: 案件に原価試算表の場所を入れて保存できる。確認は出ず、契約書の場所・他の列は変わらない", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  const target = DOC.rows.find((r) => (rowRecord(DOC, r).cost_estimate_path ?? "") === "" && (rowRecord(DOC, r).document_path ?? "") !== "")!;
  const path = "\\\\fileserver\\estimates\\テスト 顧客\\原価試算表, 第2版.xlsx";
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await expect(d.locator("#yn-me-f-cost_estimate_path")).toBeEnabled();
  await expect(d.locator("#yn-me-f-document_path")).toHaveValue(rowRecord(DOC, target).document_path!);
  await d.locator("#yn-me-f-cost_estimate_path").fill(path);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toHaveCount(0);
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  await expect(row).toContainText("変更");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const back = parseMasterDoc("contracts", readFileSync((await dl.path())!, "utf-8"));
  const rec = rowRecord(back, back.rows.find((r) => rowRecord(back, r).contract_id === rowRecord(DOC, target).contract_id)!);
  expect(rec.cost_estimate_path).toBe(path);
  const orig = rowRecord(DOC, target);
  for (const k of ["start_date", "end_date", "total_amount", "team_id", "note", "document_path"]) expect(rec[k]).toBe(orig[k]);
});

test("マスタ編集: 案件に契約書の場所を入れて保存できる。確認は出ず、CSV にはパスがそのまま入る", async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  const target = DOC.rows.find((r) => (rowRecord(DOC, r).document_path ?? "") === "")!;
  const path = "\\\\fileserver\\contracts\\テスト 顧客\\契約書, 覚書.pdf";
  const row = page.locator(`table.yn-me-table tbody tr[data-key="${target.id}"]`);
  await row.getByRole("button", { name: "修正" }).click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  await expect(d.locator("#yn-me-f-document_path")).toBeEnabled();
  await d.locator("#yn-me-f-document_path").fill(path);
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-impact")).toHaveCount(0);
  await d.locator('[data-role="submit"]').click();
  await expect(d).toHaveCount(0);
  await expect(row).toContainText("変更");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /contracts\.csv をダウンロード/ }).click()]);
  const back = parseMasterDoc("contracts", readFileSync((await dl.path())!, "utf-8"));
  const rec = rowRecord(back, back.rows.find((r) => rowRecord(back, r).contract_id === rowRecord(DOC, target).contract_id)!);
  expect(rec.document_path).toBe(path);
  // 他の列は変わらない
  const orig = rowRecord(DOC, target);
  for (const k of ["start_date", "end_date", "total_amount", "team_id", "note"]) expect(rec[k]).toBe(orig[k]);
});

for (const [w, dark] of [
  [390, true],
  [768, false],
  [1024, true],
  [1280, false],
] as const) {
  test(`案件詳細の契約書の場所: ${w}px${dark ? "・ダーク" : ""}ではみ出さない`, async ({ page }) => {
    if (dark) await useDarkTheme(page);
    await page.setViewportSize({ width: w, height: 900 });
    await gotoPage(page, "/contract?id=C001&unit=yen");
    await expect(page.locator(".yn-facts .yn-doc-path")).toHaveCount(2);
    const { sw, cw } = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, cw: document.scrollingElement!.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw + 1);
  });
}
