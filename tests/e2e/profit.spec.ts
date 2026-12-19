/**
 * 利益を含めて見る（SPEC §199）
 * - 設定画面のスイッチ（このブラウザだけ。既定は切）。切のときは何も変わらない
 * - 予算は工数の見積り（利益を含まない）。入れると: グラフに利益の層と 予算 ＋ 利益 の線（凡例）、一覧に「予実超過」（黄。予算超え）・「赤字見込み」（赤。予算 ＋ 利益 超え）の札、案件詳細に利益と 予算 ＋ 利益
 */
import { test, expect, gotoPage } from "./helpers/app.js";
import { ROOT_DIR } from "./constants.js";
import { buildMastersPayload } from "../../src/data/_masters.js";
import { parseMasterDoc, rowRecord } from "../../src/core/masterEdit.js";
import { FORECAST_METHODS } from "../../src/core/forecast.js";
import { T } from "../../src/i18n/index.js";

const DOC = parseMasterDoc("contracts", buildMastersPayload(ROOT_DIR).files.contracts.text);
const profitOf = (id: string) => Number(rowRecord(DOC, DOC.rows.find((r) => rowRecord(DOC, r).contract_id === id)!).profit_amount || 0);
const KEY = "yn-profit-view";

test("既定は切: 設定のスイッチは外れていて、札・線・利益は出ない", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/settings");
  const sw = page.locator("[data-role=profit-view]");
  await expect(sw).not.toBeChecked();
  await gotoPage(page, "/");
  await expect(page.locator(".yn-legend li", { hasText: T.charts.legendProfitCap })).toHaveCount(0);
  await gotoPage(page, "/contracts?view=table");
  await expect(page.locator(".yn-chip", { hasText: T.table.chipProfitShort })).toHaveCount(0);
  await gotoPage(page, "/contract?id=C002&unit=yen");
  await expect(page.locator(".yn-facts dt", { hasText: T.settings.profitTitle })).toHaveCount(0);
});

test("設定で入れると全画面に効き、次に開いても入ったまま。外すと元に戻る", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/settings");
  const sw = page.locator("[data-role=profit-view]");
  await sw.check();
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe("1");

  // 全体: グラフの線と、KPI・一覧の札
  await gotoPage(page, "/");
  await expect(page.locator(".yn-legend li", { hasText: T.charts.legendProfitCap }).first()).toBeVisible();
  await expect(page.locator(".yn-legend li", { hasText: T.charts.legendProfitLayer }).first()).toBeVisible();
  await gotoPage(page, "/contracts?view=table");
  await expect(page.locator(".yn-chip-warn", { hasText: T.table.chipProfitShort }).first()).toBeVisible();
  await expect(page.locator(".yn-chip-danger", { hasText: T.table.chipLoss }).first()).toBeVisible();
  await expect(page.locator(".yn-chip", { hasText: new RegExp(`^.?${T.table.chipDeficit}$`) })).toHaveCount(0);
  // 絞り込み「予実超過」: 予実超過の案件だけ
  await page.locator("label[for=yn-f-short]").click();
  await expect(page).toHaveURL(/f=short/);
  const rows = page.locator(".yn-table tbody tr");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  await expect(rows.filter({ has: page.locator(".yn-chip-warn", { hasText: T.table.chipProfitShort }) })).toHaveCount(n);
  // 予実超過（黄）の案件の着地見込みの数字は赤にしない（赤は赤字見込みだけ。§200）
  const reds = await page.evaluate(() => {
    const ths = [...document.querySelectorAll(".yn-table thead tr:last-child th")];
    const i = ths.findIndex((th) => th.querySelector("[data-col=forecastGrossProfit]"));
    if (i < 0) return -1;
    return [...document.querySelectorAll(".yn-table tbody tr")].filter((tr) => tr.children[i]?.querySelector(".yn-danger-text")).length;
  });
  expect(reds).toBe(0);

  // 案件詳細: 利益と、比べ方のカードの 予算 ＋ 利益
  const profit = profitOf("C002");
  expect(profit).toBeGreaterThan(0);
  await gotoPage(page, "/contract?id=C002&unit=yen");
  const fact = page.locator(".yn-facts div", { has: page.locator("dt", { hasText: T.settings.profitTitle }) });
  await expect(fact.locator("dd")).toHaveText(new RegExp(profit.toLocaleString("en-US")));
  await expect(page.locator(".yn-forecast-card dt", { hasText: T.charts.legendProfitCap })).toHaveCount(FORECAST_METHODS.length);

  // 再読み込みしても入ったまま、外すと消える
  await gotoPage(page, "/settings");
  await expect(sw).toBeChecked();
  await sw.uncheck();
  await gotoPage(page, "/contracts?view=table");
  await expect(page.locator(".yn-chip", { hasText: T.table.chipProfitShort })).toHaveCount(0);
});
