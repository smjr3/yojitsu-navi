/**
 * 金額の既定は円、選んだ単位・期間が勝手に戻らない（SPEC §169）
 */
import { test, expect, gotoPage, waitForPage, tableByCaption, query } from "./helpers/app.js";

const KEY = "yojitsu-navi:state:v3";
const pressed = (page: import("@playwright/test").Page, attr: string) => page.locator(`[${attr}][aria-pressed="true"]`).first();

test("初めて開くと金額は円。一覧の表は見出しに単位、セルは数字だけ", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/teams?view=table");
  await expect(pressed(page, "data-unit")).toHaveAttribute("data-unit", "yen");
  const table = tableByCaption(page, "チーム一覧");
  await expect(table.locator("thead th").filter({ hasText: /^予算（円）/ })).toHaveCount(1);
  const budget = await table.locator("tbody tr").first().locator("td.num").filter({ hasText: /\d{1,3}(,\d{3})+/ }).first().innerText();
  expect(budget).not.toMatch(/円/);
  // 百万円にしても同じ形（見出しに単位）
  await page.locator('[data-unit="m"]').first().click();
  await expect(table.locator("thead th").filter({ hasText: /^予算（百万円）/ })).toHaveCount(1);
  await expect(table.locator("tbody td.num").filter({ hasText: "百万円" })).toHaveCount(0);
});

test("前の版で覚えた値は、単位だけ捨てて期間などは引き継ぐ", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("yojitsu-navi:state:v2", JSON.stringify({ unit: "m", from: "2026-10", to: "2026-10", method: "recent3" }));
      sessionStorage.setItem("seeded", "1");
    }
  });
  // 前の版が URL にも書いていた単位（unit=m）で開いても、単位は新しい既定（Codex 指摘）
  await gotoPage(page, "/contracts?view=table&unit=m");
  await expect(pressed(page, "data-unit")).toHaveAttribute("data-unit", "yen");
  await expect(pressed(page, "data-preset")).toHaveAttribute("data-preset", "thisMonth");
  await expect(page.locator("#yn-filter-method")).toHaveValue("recent3");
  expect(await page.evaluate(() => localStorage.getItem("yojitsu-navi:state:v2"))).toBeNull();
});

test("ブックマーク・共有リンクで開いても単位は最後に選んだ値、期間はリンクどおり", async ({ page }) => {
  await gotoPage(page, "/");
  await page.locator('[data-unit="k"]').first().click();
  await page.locator('[data-preset="fy"]').first().click();
  // 前に百万円・直近12か月で開いていたときの URL（ブックマーク）
  await page.goto("/contracts?view=table&from=2025-11&to=2026-10&team=&unit=m&method=assignment");
  await waitForPage(page);
  await expect(pressed(page, "data-unit")).toHaveAttribute("data-unit", "k");
  await expect(pressed(page, "data-preset")).toHaveAttribute("data-preset", "recent12");
  expect(query(page).get("unit")).toBe("k");
  expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "{}").unit).toBe("k");
});

test("画面の間のリンクは期間・単位を持たず、後から選び直しても古い値に戻らない", async ({ page }) => {
  await gotoPage(page, "/contracts?view=table");
  const link = page.locator('a[href*="contract?id="]').first();
  const href = (await link.getAttribute("href"))!;
  const q = new URLSearchParams(href.split("?")[1]);
  for (const k of ["from", "to", "unit", "method"]) expect(q.has(k), k).toBe(false);
  await page.locator('[data-unit="m"]').first().click();
  await page.locator('[data-preset="lastMonth"]').first().click();
  await link.click();
  await waitForPage(page);
  await expect(page).toHaveURL(/\/contract\?/);
  await expect(pressed(page, "data-unit")).toHaveAttribute("data-unit", "m");
  await expect(pressed(page, "data-preset")).toHaveAttribute("data-preset", "lastMonth");
});
