/**
 * マスタ編集の台帳: 名前を押すだけで変更の履歴を開閉する（SPEC §161）
 * - メンバー・単価・組織の先頭の名前はボタン（開閉の印つき）。「変更の履歴」の列のボタンと同じ開閉
 * - キーボード（Enter）でも開閉でき、押したボタンにフォーカスが戻る
 * - 一覧型（案件など）は履歴が無いので名前はボタンにしない
 */
import { test, expect, gotoPage } from "./helpers/app.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

test("メンバー: 名前を押すと履歴が開き、もう一度押すと閉じる。履歴の列のボタンと状態がそろう", async ({ page }) => {
  await gotoPage(page, "/masters");
  const row = page.locator("table.yn-me-ledger tbody tr.yn-me-group").first();
  const key = await row.getAttribute("data-group");
  const lead = row.locator("th .yn-me-lead-toggle");
  const hist = page.locator(`tr.yn-me-hist[data-parent="${key}"]`);
  await expect(lead).toHaveAttribute("aria-expanded", "false");
  await expect(lead.locator(".yn-disc")).toHaveCount(1);
  await expect(hist).toHaveCount(0);

  await lead.click();
  await expect(page.locator(`tr.yn-me-group[data-group="${key}"] th .yn-me-lead-toggle`)).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`tr.yn-me-group[data-group="${key}"] .yn-me-hist-toggle`)).toHaveAttribute("aria-expanded", "true");
  await expect(hist.first()).toBeVisible();
  await expect(page.locator(`tr.yn-me-group[data-group="${key}"] th .yn-me-lead-toggle`)).toBeFocused();

  // 履歴の列のボタンで閉じても同じ状態
  await page.locator(`tr.yn-me-group[data-group="${key}"] .yn-me-hist-toggle`).click();
  await expect(hist).toHaveCount(0);
  await expect(page.locator(`tr.yn-me-group[data-group="${key}"] th .yn-me-lead-toggle`)).toHaveAttribute("aria-expanded", "false");

  // キーボード
  await page.locator(`tr.yn-me-group[data-group="${key}"] th .yn-me-lead-toggle`).focus();
  await page.keyboard.press("Enter");
  await expect(hist.first()).toBeVisible();
});

test("単価・組織も名前で開閉でき、案件（一覧型）は名前をボタンにしない", async ({ page }) => {
  await gotoPage(page, "/masters");
  for (const tab of ["単価", "組織"]) {
    await page.getByRole("tab", { name: new RegExp(tab) }).click();
    const row = page.locator("table.yn-me-ledger tbody tr.yn-me-group").first();
    const key = await row.getAttribute("data-group");
    await row.locator("th .yn-me-lead-toggle").click();
    await expect(page.locator(`tr.yn-me-hist[data-parent="${key}"]`).first()).toBeVisible();
  }
  await page.getByRole("tab", { name: /案件/ }).click();
  await expect(page.locator("table.yn-me-ledger tbody tr").first()).toBeVisible();
  await expect(page.locator("table.yn-me-ledger .yn-me-lead-toggle")).toHaveCount(0);
});
