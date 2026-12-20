/**
 * ヘッダーの並び（SPEC §45・§52）
 * - 右上は業務の「リソース計画」だけ（大きめのボタン）。マスタ編集・使い方・データ確認・計算ルールは右端「その他」（⋯）のメニューに入れる（§47）
 * - メニューは押すと開き、もう一度押す・外を押す・Esc・フォーカスが外れると閉じる。開いている画面なら ⋯ が選択状態
 */
import { test, expect, gotoPage } from "./helpers/app.js";

test("右上はリソース計画だけ。マスタ編集・使い方・データ確認・計算ルール・設定は ⋯ のメニューから開ける", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/");
  await expect(page.locator(".yn-tools a.yn-tool")).toHaveText(["リソース計画"]);
  // よく使うので大きめ（文字 14px・高さ 32px 以上）
  const tool = page.locator(".yn-tools a.yn-tool");
  expect(await tool.evaluate((e) => getComputedStyle(e).fontSize)).toBe("14px");
  expect((await tool.boundingBox())!.height).toBeGreaterThanOrEqual(32);
  const btn = page.getByRole("button", { name: "その他" });
  const menu = page.locator("#yn-more-menu");
  await expect(menu).toBeHidden();
  await expect(btn).not.toHaveClass(/is-current/);
  await btn.click();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await expect(menu.locator("a:not(.yn-more-ext)")).toHaveText([/^マスタ編集/, "使い方", "データ確認", "計算ルール", "設定"]);
  // 環境の設定（§175）の「ほかのシステムへのリンク」は最後に並べ、別のタブで開く
  await expect(menu.locator("a.yn-more-ext")).toHaveText(["勤怠", "案件管理"]);
  await expect(menu.locator("a.yn-more-ext").first()).toHaveAttribute("href", "https://example.com/attendance");
  await expect(menu.locator("a.yn-more-ext").first()).toHaveAttribute("target", "_blank");
  await expect(menu.locator("a").first()).toBeFocused();
  await btn.click();
  await expect(menu).toBeHidden();
  await btn.click();
  // 外（ページの見出し）を押す。グラフの上は押すと内訳が開く（§201）ので避ける
  const h1 = (await page.locator("h1").boundingBox())!;
  await page.mouse.click(h1.x + 4, h1.y + h1.height / 2);
  await expect(menu).toBeHidden();
  await btn.click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(btn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  const items = await menu.locator("a").count();
  for (let i = 0; i < items; i++) await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await btn.click();
  await menu.getByRole("link", { name: "計算ルール" }).click();
  await expect(page).toHaveURL(/\/rules/);
  await expect(page.getByRole("button", { name: "その他" })).toHaveClass(/is-current/);
  await page.getByRole("button", { name: "その他" }).click();
  await expect(page.locator("#yn-more-menu a", { hasText: "計算ルール" })).toHaveAttribute("aria-current", "page");
  await page.locator("#yn-more-menu a", { hasText: "データ確認" }).click();
  await expect(page).toHaveURL(/\/data-check/);
  await expect(page.getByRole("heading", { level: 1, name: "データ確認" })).toBeVisible();
});

for (const width of [390, 320]) {
  test(`${width}px: ロゴの下に右上のリンクが 1 段で並び、メニューが画面内に収まる`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await gotoPage(page, "/plan");
    const tops = await page.locator(".yn-tools a.yn-tool, .yn-icon-tools > *").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(4);
    await page.getByRole("button", { name: "その他" }).click();
    const box = (await page.locator("#yn-more-menu").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}
