/**
 * リソース計画のワンクリック調整（SPEC §173）: セルに載せると「編集」「合計1.0に」、押すとその作業を増減して合計を上限に合わせる
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, usePlanFiscalYear } from "./helpers/app.js";
import { AS_OF } from "./constants.js";

test.beforeEach(async ({ page }) => {
  await usePlanFiscalYear(page, AS_OF);
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
    sessionStorage.removeItem("yojitsu-navi:plan-cell-scope");
  });
});

const cell = (page: Page, member: string, month: string, target = "all") => page.locator(`[data-fk="plan:cell:${member}:${target}:${month}"]`);
const pop = (page: Page) => page.locator("dialog.yn-plan-pop[open]");
const acts = (page: Page) => page.locator(".yn-plan-acts");

/** 表の上に目標の警告が出て行が画面の下端に近いので、先に画面の中ほどへ（載せた後のスクロールでボタンは閉じる） */
async function hover(page: Page, loc: ReturnType<typeof cell>) {
  await loc.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await loc.hover();
}

test("人の行（作業が 1 つの月）: 載せると「編集」「合計1.0に」、押すと不足分を足す", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  const c = cell(page, "M011", "2026-12");
  await hover(page, c);
  await expect(acts(page)).toBeVisible();
  await expect(acts(page).getByRole("button", { name: /編集/ })).toBeVisible();
  const fit = acts(page).getByRole("button", { name: /合計を 1\.0 人月に合わせる/ });
  await expect(fit).toHaveText("合計1.0に");
  await expect(fit).toBeEnabled();
  // 吹き出しとボタンは重ならない
  const [tb, ab] = [await page.locator("#yn-plan-tip").boundingBox(), await acts(page).boundingBox()];
  expect(tb!.y >= ab!.y + ab!.height - 0.5 || ab!.y >= tb!.y + tb!.height - 0.5).toBe(true);
  await fit.click();
  await expect(pop(page)).toHaveCount(0);
  await expect(c).toHaveText("1.00");
  await expect(c.locator("xpath=..")).not.toHaveClass(/is-under/);
  // その月だけ（隣の月は変えない）。保存前の差分に出る
  await expect(cell(page, "M011", "2027-01")).toHaveText("0.90");
  await expect(page.locator(".yn-me-diff-slot")).not.toContainText("変更はありません");
  // もう一度載せると、ちょうどなので押せない
  await page.mouse.move(0, 0);
  await hover(page, c);
  await expect(acts(page).getByRole("button", { name: /合計を/ })).toBeDisabled();
  // 離れると消える
  await page.mouse.move(0, 0);
  await expect(acts(page)).toBeHidden();
});

test("「編集」は今までどおり編集欄を開く", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await hover(page, cell(page, "M011", "2026-12"));
  await acts(page).getByRole("button", { name: /編集/ }).click();
  await expect(pop(page)).toBeVisible();
  await expect(pop(page).locator("#yn-plan-pop-0")).toHaveValue("0.9");
  await expect(acts(page)).toBeHidden();
});

test("人の行で作業が 2 つの月はボタンを出さない。作業の行で超過分を引く", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await hover(page, cell(page, "M010", "2026-12"));
  await expect(page.locator("#yn-plan-tip")).toBeVisible();
  await expect(acts(page)).toBeHidden();
  await page.locator('[data-fk="plan:toggle:M010"]').click();
  const sub = page.locator('tr.yn-me-plan-sub.is-project[data-member="M010"] .yn-plan-cell-btn[data-fk$=":2026-12"]');
  await hover(page, sub);
  await acts(page).getByRole("button", { name: /合計を 1\.0 人月に合わせる/ }).click();
  await expect(sub).toHaveText("0.80");
  await expect(cell(page, "M010", "2026-12")).toHaveText("1.00");
  await expect(cell(page, "M010", "2026-12").locator("xpath=..")).not.toHaveClass(/is-over/);
  await expect(cell(page, "M010", "2026-11")).toHaveText("1.10");
});

test("引ききれないときはその作業をその月の計画から外す（編集欄の中のボタン）", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await cell(page, "M010", "2026-12").click();
  const p = pop(page);
  await p.locator("#yn-plan-pop-0").fill("1.5");
  // 運用保守以外（0.2）の横の「合計1.0に」→ 0
  const outFit = p.locator(".yn-plan-pop-outside .yn-plan-pop-fit:not([disabled])").first();
  await outFit.click();
  await expect(p.locator(".yn-plan-pop-outside input:not([disabled])").first()).toHaveValue("0");
  await p.getByRole("button", { name: "反映" }).click();
  await expect(p).toHaveCount(0);
  await expect(cell(page, "M010", "2026-12")).toHaveText("1.50");
  await page.locator('[data-fk="plan:toggle:M010"]').click();
  await expect(cell(page, "M010", "2026-12", "o:提案")).toHaveText("—");
});

test("編集欄: 「合計1.0に」と = キーで欄を合わせる。ちょうどなら押せない", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await cell(page, "M011", "2026-12").click();
  const p = pop(page);
  const input = p.locator("#yn-plan-pop-0");
  const fit = p.getByRole("button", { name: /を増減して合計を 1\.0 人月に合わせる/ }).first();
  await expect(fit).toBeEnabled();
  await input.press("=");
  await expect(input).toHaveValue("1");
  await expect(input).toBeFocused();
  await expect(fit).toBeDisabled();
  await input.fill("1.4");
  await expect(fit).toBeEnabled();
  await fit.click();
  await expect(input).toHaveValue("1");
  // 作業を選んでいない「作業を追加」の欄は押せない
  await expect(p.locator(".yn-plan-pop-new .yn-plan-pop-fit")).toBeDisabled();
});

test("キーボード: セルで = を押すとそのまま合わせる（今のセルに留まる）", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  const c = cell(page, "M011", "2027-01");
  await c.focus();
  await page.keyboard.press("=");
  await expect(pop(page)).toHaveCount(0);
  await expect(c).toHaveText("1.00");
  await expect(c).toBeFocused();
  // 日本語配列（Shift ＋ =）でも同じ
  const c2 = cell(page, "M012", "2027-01");
  await c2.focus();
  await c2.dispatchEvent("keydown", { key: "=", code: "Minus", shiftKey: true, bubbles: true, cancelable: true });
  await expect(pop(page)).toHaveCount(0);
  await expect(c2).toHaveText("1.00");
  // 作業が 2 つの月は合わせる作業が決まらないので、編集欄を開く
  await cell(page, "M010", "2026-12").focus();
  await page.keyboard.press("=");
  await expect(pop(page)).toBeVisible();
});

test("過去の月は確認してから反映（もう一度押す）", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  const c = cell(page, "M011", "2026-10");
  await hover(page, c);
  await acts(page).getByRole("button", { name: /合計を/ }).click();
  const p = pop(page);
  await expect(p).toBeVisible();
  await expect(p.locator("#yn-plan-pop-0")).toHaveValue("1");
  const submit = p.getByRole("button", { name: /過去 1 か月にも反映/ });
  await expect(submit).toBeFocused();
  await submit.click();
  await expect(p).toHaveCount(0);
  await expect(c).toHaveText("1.00");
});

test.describe("指で触れたとき", () => {
  test.use({ hasTouch: true });
  test("ボタンは出さず、今までどおり編集欄を開く", async ({ page }) => {
    await gotoPage(page, "/plan?team=T111");
    const c = cell(page, "M011", "2026-12");
    await c.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await c.tap();
    await expect(pop(page)).toBeVisible();
    await expect(acts(page)).toBeHidden();
    await expect(pop(page).getByRole("button", { name: /合計を 1\.0 人月に合わせる/ }).first()).toBeEnabled();
  });
});
