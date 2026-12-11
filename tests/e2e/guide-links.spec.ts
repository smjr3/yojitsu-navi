/**
 * 画面の「?」から使い方の該当する節へ飛べる（SPEC §195）
 * - すべての画面（詳細画面・マスタ編集の各タブ・入力の画面を含む）の「?」の吹き出しに「使い方で詳しく」があり、行き先の節が使い方にある
 * - マウスで「?」から吹き出しの中のリンクへ動かしても閉じず、押すと使い方の節が開く
 * 行き先の一覧は src/components/guide-links.js。画面に見出しや「?」を足したら、使い方の本文と行き先を同じ PR で足す
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, dialog } from "./helpers/app.js";
import { T } from "../../src/i18n/index.js";

/** 見えている「?」の行き先（リンクが無い「?」は "NONE"） */
async function tipTargets(page: Page, scope = "body"): Promise<Array<{ label: string; href: string }>> {
  return page.locator(scope).locator(".yn-tip").evaluateAll((els) =>
    els
      .filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => ({ label: e.querySelector(".yn-tip-btn")?.getAttribute("aria-label") ?? "", href: e.querySelector(".yn-tip-guide")?.getAttribute("href") ?? "NONE" })),
  );
}

const seen = new Map<string, boolean>();
/** 行き先（./guide-plan#cell）の節が使い方のページにあるか。同じページは 1 回だけ読む */
async function targetExists(page: Page, href: string): Promise<boolean> {
  if (seen.has(href)) return seen.get(href)!;
  const [path, id] = href.replace(/^\.\//, "/").split("#");
  const res = await page.request.get(path!);
  const ok = res.status() === 200 && (await res.text()).includes(`id="${id}"`);
  seen.set(href, ok);
  return ok;
}

async function expectAllLinked(page: Page, where: string, scope = "body") {
  const tips = await tipTargets(page, scope);
  expect(tips.length, `${where} に「?」がある`).toBeGreaterThan(0);
  for (const t of tips) {
    expect(t.href, `${where} の「${t.label}」に使い方へのリンク`).toMatch(/^\.\/guide(-[a-z-]+)?#[a-z0-9-]+$/);
    expect(await targetExists(page, t.href), `${where} の「${t.label}」の行き先 ${t.href}`).toBe(true);
  }
}

const PAGES = ["/", "/teams", "/teams?view=table", "/customers", "/customer?key=%E9%9D%92%E8%91%89%E7%89%A9%E6%B5%81", "/contracts", "/contracts?view=table", "/contract?id=C008", "/members", "/member?id=M011", "/team?id=S21", "/workload", "/plan", "/settings", "/data-check", "/rules"];

for (const path of PAGES) {
  test(`${path} の「?」はすべて使い方の節へのリンクを持つ`, async ({ page }) => {
    await gotoPage(page, path);
    await expectAllLinked(page, path);
  });
}

test("マスタ編集のすべてのタブと、新しく足す・変更・修正の入力の画面の「?」が使い方へのリンクを持つ", async ({ page }) => {
  test.setTimeout(180_000);
  await gotoPage(page, "/masters");
  const tabs = await page.getByRole("tab").allInnerTexts();
  expect(tabs.length).toBeGreaterThanOrEqual(8);
  for (const name of tabs) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expectAllLinked(page, `マスタ編集「${name}」`, "main");
    // 新しく足す画面（環境の設定は欄に直接入れるので無い。案件はタブにボタンがある）
    const add = page.locator("#yn-me-panel").getByRole("button", { name: /^＋ 新しい/ });
    if ((await add.count()) > 0) {
      await add.first().click();
      // 案件は、まず正式な案件から選ぶ画面（§196）。そこも確かめてから、入力の画面へ進む
      const manual = dialog(page).getByRole("button", { name: T.masters.officialPickManual });
      if ((await manual.count()) > 0) {
        await expectAllLinked(page, `マスタ編集「${name}」の正式な案件から選ぶ画面`, "dialog[open]");
        await manual.click();
        await expect(dialog(page).locator("form.yn-me-rowform")).toBeVisible();
      }
      await expectAllLinked(page, `マスタ編集「${name}」の新しく足す画面`, "dialog[open]");
      // 欄にフォーカスがあると Esc は候補の一覧を閉じるだけなので、× で閉じる（何も入れていないので確かめずに閉じる）
      await dialog(page).getByRole("button", { name: T.breakdown.close }).first().click();
      await expect(dialog(page)).toBeHidden();
    }
    // 変更を足す画面（履歴を持つ台帳だけ）
    const next = page.locator("#yn-me-panel").getByRole("button", { name: "＋ 変更" });
    if ((await next.count()) > 0) {
      await next.first().click();
      await expectAllLinked(page, `マスタ編集「${name}」の変更を足す画面`, "dialog[open]");
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
    }
  }
});

test("リソース計画の計画を追加・セルの修正の「?」が使い方へのリンクを持つ", async ({ page }) => {
  await gotoPage(page, "/plan");
  await page.getByRole("button", { name: "＋ 計画を追加" }).click();
  await expectAllLinked(page, "計画を追加", "dialog[open]");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.locator("button.yn-plan-cell-btn:not(.is-readonly)").first().click();
  await expect(page.locator("#yn-plan-pop-title")).toBeVisible();
  await expectAllLinked(page, "セルの修正", ".yn-plan-pop-form");
});

test("マウスで「?」から吹き出しの中のリンクへ動かしても閉じず、押すと使い方の節が開く", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoPage(page, "/plan");
  const tip = page.locator(".yn-page-header .yn-tip");
  await tip.locator(".yn-tip-btn").hover();
  const link = tip.locator(".yn-tip-guide");
  await expect(link).toBeVisible();
  await expect(link).toHaveText(/使い方で詳しく/);
  await link.hover();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/guide-plan#about$/);
  await expect(page.locator("h2#about")).toBeInViewport();
});

test("390px: 「?」を押すと吹き出しのリンクが押せる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await gotoPage(page, "/members");
  const tip = page.locator(".yn-page-header .yn-tip");
  await tip.locator(".yn-tip-btn").click();
  await tip.locator(".yn-tip-guide").click();
  await expect(page).toHaveURL(/\/guide-screens#members$/);
});
