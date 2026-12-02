/**
 * 表の枠を画面の高さいっぱいに使う（SPEC §163）
 * - マスタ編集・リソース計画の表の枠と案件の期間の枠は、上部の固定ヘッダーの下から画面の下端の少し上（24px）まで
 * - スマホ幅はヘッダーを固定しないので、画面の高さから 56px（表の下に指で画面を送れる余白）
 * - 行が少ない表は広げない（最大の高さだけ決める）
 */
import { test, expect, gotoPage } from "./helpers/app.js";
import type { Page } from "@playwright/test";

async function sizes(page: Page, selector: string) {
  const wrap = page.locator(selector).first();
  await expect(wrap).toBeVisible();
  return wrap.evaluate((el) => {
    const header = document.getElementById("observablehq-header");
    const sticky = header && getComputedStyle(header).position === "sticky" ? header.getBoundingClientRect().height : 0;
    return { h: el.getBoundingClientRect().height, scrollH: el.scrollHeight, vh: window.innerHeight, sticky };
  });
}

for (const [path, selector] of [
  ["/masters", ".yn-me-table-wrap"],
  ["/masters?view=holidays", ".yn-me-table-wrap"],
  ["/plan", ".yn-me-table-wrap"],
  ["/contracts?view=timeline", ".yn-tl"],
] as const) {
  test(`${path} の表は固定ヘッダーの下から画面の下端近くまで使う（1280）`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoPage(page, path);
    await expect.poll(async () => {
      const s = await sizes(page, selector);
      return Math.abs(s.h - (s.vh - s.sticky - 24));
    }).toBeLessThanOrEqual(2);
    const s = await sizes(page, selector);
    expect(s.sticky).toBeGreaterThan(0);
    expect(s.scrollH).toBeGreaterThan(s.h);
  });
}

test("スマホ幅はヘッダーを固定しないので、画面の高さから余白 56px を除いた高さまで", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoPage(page, "/masters");
  const s = await sizes(page, ".yn-me-table-wrap");
  expect(s.sticky).toBe(0);
  expect(Math.abs(s.h - (s.vh - 56))).toBeLessThanOrEqual(2);
});

test("行の少ない表は広げない", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoPage(page, "/masters");
  await page.getByPlaceholder("この表を検索").fill("佐藤 健一");
  await expect.poll(() => page.locator("table.yn-me-table tbody tr.yn-me-group").count()).toBeLessThanOrEqual(3);
  const s = await sizes(page, ".yn-me-table-wrap");
  expect(s.h).toBeLessThan(s.vh - s.sticky - 24 - 2);
  expect(s.scrollH).toBeLessThanOrEqual(s.h + 1);
});
