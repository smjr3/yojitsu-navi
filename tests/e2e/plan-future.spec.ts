/**
 * 先の作業時間を取り込む（SPEC §192）: メンバーが先の日付まで登録した作業時間を、計画より多いところだけリソース計画に取り込む
 *
 * デモデータ: M005（第2課のリーダー）が今月の残りの営業日に勘定系周辺システム保守へ 8h ずつ登録（計画 0.3 より多い）
 */
import { test, expect, gotoPage, usePlanFiscalYear } from "./helpers/app.js";
import { AS_OF } from "./constants.js";

test.beforeEach(async ({ page }) => {
  await usePlanFiscalYear(page, AS_OF);
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

const button = (page: import("@playwright/test").Page) => page.locator('[data-fk="plan:future"]');
const dialog = (page: import("@playwright/test").Page) => page.locator("dialog.yn-me-dialog[open]");

test("登録が計画より多い人・案件・月を一覧で選んで取り込む（今月は過去の数字が変わるので確認してから）", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/plan?team=S12");
  await expect(button(page)).toHaveText("先の作業時間を取り込む（1）");
  await button(page).click();
  await expect(dialog(page).getByRole("heading", { name: "先の作業時間を取り込む" })).toBeVisible();
  const rows = dialog(page).locator("tbody tr");
  await expect(rows).toHaveCount(1);
  // 今月 = 今日までの実績 ＋ 先の日付の登録。人月 = 時間 ÷（営業日 × 8h）を小数 2 桁に切り上げ
  await expect(rows.first()).toContainText("伊藤 翔太");
  await expect(rows.first()).toContainText("勘定系周辺システム保守");
  await expect(rows.first()).toContainText("2026年10月");
  await expect(rows.first().locator("td.num")).toHaveText(["70.75", "0.30", "0.43"]);
  // 選ばなければ押せない
  const submit = dialog(page).getByRole("button", { name: "取り込む" });
  await dialog(page).getByRole("checkbox", { name: "すべて選ぶ" }).uncheck();
  await expect(submit).toBeDisabled();
  await dialog(page).getByRole("checkbox", { name: "すべて選ぶ" }).check();
  await expect(submit).toBeEnabled();
  // 今月の計画が変わるので確認を出し、もう一度押して確定
  await submit.click();
  await expect(dialog(page).locator(".yn-me-impact")).toBeVisible();
  await dialog(page).getByRole("button", { name: /過去 1 か月にも反映/ }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-fk="plan:cell:M005:all:2026-10"]')).toHaveText("0.43");
  // その月だけ（翌月は今の計画のまま）
  await expect(page.locator('[data-fk="plan:cell:M005:all:2026-11"]')).toHaveText("0.30");
  // 取り込んだら、取り込むものが無いのでボタンは消える。保存前の差分に出る
  await expect(button(page)).toHaveCount(0);
  await expect(page.locator(".yn-me-diff-slot")).not.toContainText("変更はありません");
});

test("取り込むものが無い組織ではボタンを出さない", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await expect(page.locator('[data-fk="add:plan"]')).toBeVisible();
  await expect(button(page)).toHaveCount(0);
});

test("キャンセルすると計画は変わらない", async ({ page }) => {
  await gotoPage(page, "/plan?team=S12");
  await button(page).click();
  await dialog(page).getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-fk="plan:cell:M005:all:2026-10"]')).toHaveText("0.30");
  await expect(button(page)).toHaveText("先の作業時間を取り込む（1）");
});

for (const width of [390, 768]) {
  test(`幅 ${width}px・ダークでも一覧がはみ出さない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: "dark" });
    await gotoPage(page, "/plan?team=S12");
    await button(page).click();
    const box = await dialog(page).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
    await expect(dialog(page).getByRole("button", { name: "取り込む" })).toBeInViewport();
  });
}
