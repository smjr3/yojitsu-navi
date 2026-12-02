/**
 * 確認が必要な実績のベル（SPEC §157）
 * - デモの利用者（gitlab_username = demo-user）にだけ、ヘッダー右上（設定の左）にベルが出る。件数は本人＋チームの行の数
 * - 押すと本人の分（終了した案件など）とチームのメンバーの分。中身はデータ確認と同じ判定（model.unmapped）
 * - 今月の残りの吹き出しと同時には開かない。Escape で閉じる。トークンが無ければ出さない
 * - 390px・ダークで画面に収まり、横スクロールしない
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, useDarkTheme } from "./helpers/app.js";
import { getModel } from "./helpers/core.js";
import { ROOT_DIR } from "./constants.js";
import { loadDataset } from "../../scripts/lib/load.js";
import { gitlabUsernameIndex } from "../../src/core/index.js";
import { T } from "../../src/i18n/index.js";

const model = getModel();
const dataset = loadDataset(ROOT_DIR).dataset;
const demoMember = gitlabUsernameIndex(dataset.members, model.meta.asOfMonth).get("demo-user")!;

async function useDemoGitLab(page: Page, token: string | null = "demo"): Promise<void> {
  await page.addInitScript((token) => {
    (window as unknown as { __YN_MY_HOURS_CONFIG__: unknown }).__YN_MY_HOURS_CONFIG__ = { enabled: true, demo: true, api: "" };
    try {
      if (token) sessionStorage.setItem("yojitsu-navi:gitlab-token", token);
      else sessionStorage.removeItem("yojitsu-navi:gitlab-token");
    } catch {}
  }, token);
}

test("ダミーデータ: デモの利用者に、終了した案件への実績がある", () => {
  const ended = model.unmapped.find((g) => g.reason === "OUT_OF_PERIOD" && g.members.some((m) => m.memberId === demoMember) && (g.contracts ?? []).every((c) => c.endMonth < model.meta.asOfMonth));
  expect(ended).toBeTruthy();
});

test("ベル: 件数、本人の「終了した案件」とチームのメンバー。データ確認へ移れる", { tag: "@smoke" }, async ({ page }) => {
  await useDemoGitLab(page);
  await gotoPage(page, "/");
  const btn = page.locator(".yn-notice-btn");
  await expect(btn).toBeVisible();
  // 設定（歯車）の左
  await expect(page.locator(".yn-icon-tools > :first-child")).toHaveClass(/yn-notice/);
  const pop = page.locator(".yn-notice-pop");
  await expect(pop).toBeHidden();
  await btn.click();
  await expect(pop).toBeVisible();
  const mine = pop.locator(".yn-notice-me");
  await expect(mine.locator(".yn-notice-item", { hasText: "防災情報システム運用" }).locator(".yn-notice-kind")).toHaveText(T.notices.kindEnded);
  await expect(mine.locator(".yn-notice-item", { hasText: "防災情報システム運用" }).locator(".yn-notice-when")).toHaveText("10月 1.5h");
  // 件数 = 本人＋チームの行
  const rows = await pop.locator(".yn-notice-item").count();
  await expect(btn).toHaveAttribute("aria-label", T.notices.button.replace("{n}", String(rows)));
  await expect(btn.locator(".yn-notice-badge")).toHaveText(String(rows));
  // チームのメンバーは畳んである。開くと行が出る
  const person = pop.locator(".yn-notice-person").first();
  await expect(person.locator(".yn-notice-item").first()).toBeHidden();
  await person.locator("summary").click();
  await expect(person.locator(".yn-notice-item").first()).toBeVisible();
  // 今月の残りを開くとベルは閉じる
  await page.locator(".yn-my-hours-btn").click();
  await expect(pop).toBeHidden();
  await expect(page.locator(".yn-my-hours-pop")).toBeVisible();
  await btn.click();
  await expect(page.locator(".yn-my-hours-pop")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(pop).toBeHidden();
  await expect(btn).toBeFocused();
  await btn.click();
  await pop.locator(".yn-notice-link").click();
  await expect(page).toHaveURL(/data-check/);
});

test("トークンが無ければベルを出さない", async ({ page }) => {
  await useDemoGitLab(page, null);
  await gotoPage(page, "/");
  await expect(page.locator(".yn-notice-btn")).toHaveCount(0);
});

for (const width of [390, 768]) {
  test(`${width}px・ダーク: ベルの吹き出しが画面に収まり、横スクロールしない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await useDarkTheme(page);
    await useDemoGitLab(page);
    await gotoPage(page, "/");
    await page.locator(".yn-notice-btn").click();
    const box = (await page.locator(".yn-notice-pop").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const { sw, cw } = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, cw: document.scrollingElement!.clientWidth }));
    expect(sw).toBeLessThanOrEqual(cw + 1);
  });
}
