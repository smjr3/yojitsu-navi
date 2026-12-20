/**
 * 確認が必要な実績のベル（SPEC §157）
 * - デモの利用者（gitlab_username = demo-user）にだけ、ヘッダー右上（設定の左）にベルが出る。件数は本人＋チームの行の数
 * - 押すと本人の分（終了した案件など）とチームのメンバーの分。中身はデータ確認と同じ判定（model.unmapped）
 * - 今月の残りの吹き出しと同時には開かない。Escape で閉じる。トークンが無ければ出さない
 * - 390px・ダークで画面に収まり、横スクロールしない
 * - トークンの期限（§167）: 期限の 2 週間前から、ベルの先頭に「あと n 日」と設定画面への入口。設定画面のトークン欄にも期限
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, useDarkTheme } from "./helpers/app.js";
import { getModel } from "./helpers/core.js";
import { ROOT_DIR } from "./constants.js";
import { loadDataset } from "../../scripts/lib/load.js";
import { gitlabUsernameIndex } from "../../src/core/index.js";
import { T } from "../../src/i18n/index.js";
import { DEMO_TOKEN_DAYS } from "../../src/components/my-hours.js";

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

/** 設定画面をデモの接続先で開く（masters.json の masterEdit を差し替え） */
async function useDemoSettings(page: Page): Promise<void> {
  await page.route(/\/_file\/data\/masters\.[^/]*json/, async (route) => {
    try {
      const res = await route.fetch();
      const json = await res.json();
      const masterEdit = { mode: "demo", gitlab: { apiBaseUrl: "https://gitlab.demo.invalid/api/v4", projectId: "demo/yojitsu-navi", targetBranch: "main", commitMode: "mr" } };
      await route.fulfill({ response: res, body: JSON.stringify({ ...json, masterEdit }), headers: { ...res.headers(), "content-type": "application/json" } });
    } catch (e) {
      if (!/disposed|Target closed|has been closed/i.test(String((e as Error)?.message ?? e))) throw e;
    }
  });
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
  // 右端のアイコンの先頭（「⋯」の左）
  await expect(page.locator(".yn-icon-tools > :first-child")).toHaveClass(/yn-notice/);
  const pop = page.locator(".yn-notice-pop");
  await expect(pop).toBeHidden();
  await btn.click();
  await expect(pop).toBeVisible();
  const mine = pop.locator(".yn-notice-me");
  const ended = mine.locator(".yn-notice-item", { hasText: "防災情報システム運用" });
  // 何が問題かを言い切る・どの日のどの作業か
  await expect(ended.locator(".yn-notice-msg")).toHaveText(/^「防災情報システム運用」は\d+年\d+月で終了しています$/);
  await expect(ended.locator(".yn-notice-days > li")).toHaveCount(1);
  await expect(ended.locator(".yn-notice-date")).toHaveText(/^10月\d+日$/);
  await expect(ended.locator(".yn-notice-task")).toHaveText("監視・運用");
  await expect(ended.locator(".yn-notice-hours")).toHaveText("1.5h");
  // 件数 = 本人＋チームの行
  const rows = await pop.locator(".yn-notice-item").count();
  // デモのトークンは期限が近い（§167）ので、トークンの 1 件も数える
  await expect(btn).toHaveAttribute("aria-label", `${T.notices.button.replace("{n}", String(rows))}、${T.notices.tokenTitle}`);
  await expect(btn.locator(".yn-notice-badge")).toHaveText(String(rows + 1));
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
  await pop.locator(`.yn-notice-link[href="./data-check"]`).click();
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

test("メンバー別: 一覧の件数からメンバー詳細の節へ。ベルが無くても誰でも見られ、人ごとにコピーできる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await gotoPage(page, "/members");
  // ベルは出ていない（トークンなし）
  await expect(page.locator(".yn-notice-btn")).toHaveCount(0);
  await expect(page.locator("#yn-members-table th", { hasText: T.notices.colCount })).toBeVisible();
  const cell = page.locator(`#yn-members-table a.yn-notice-cell[href*="id=${demoMember}"]`);
  await expect(cell).toHaveText(/^\d+件$/);
  await cell.click();
  await expect(page).toHaveURL(new RegExp(`member\\?id=${demoMember}.*#yn-member-notices`));
  const sec = page.locator("#yn-member-notices");
  await expect(sec).toBeVisible();
  const panel = page.locator(".yn-notice-panel");
  const ended = panel.locator(".yn-notice-item", { hasText: "防災情報システム運用" });
  await expect(ended.locator(".yn-notice-task")).toHaveText("監視・運用");
  // §184: コピーは見出しの横ではなく枠の中、最後の行の下の右
  const copy = panel.locator(".yn-notice-actions .yn-notice-copy");
  await expect(copy).toHaveText(T.notices.copy);
  await expect(sec.locator(".yn-notice-copy")).toHaveCount(0);
  const pb = (await panel.boundingBox())!;
  const cb = (await copy.boundingBox())!;
  const lb = (await panel.locator(".yn-notice-item").last().boundingBox())!;
  expect(cb.y).toBeGreaterThanOrEqual(lb.y + lb.height - 1);
  expect(pb.x + pb.width - (cb.x + cb.width)).toBeLessThan(40);
  await copy.click();
  await expect(copy).toHaveText(T.notices.copied);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^.+さん、次の作業時間の確認をお願いします。\n/);
  expect(text).toMatch(/・「防災情報システム運用」は\d+年\d+月で終了しています（.+）\n　10月\d+日　監視・運用　1\.5h/);
});

test("ベルの中にはコピーのボタンを置かない", async ({ page }) => {
  await useDemoGitLab(page);
  await gotoPage(page, "/");
  await page.locator(".yn-notice-btn").click();
  await expect(page.locator(".yn-notice-pop")).toBeVisible();
  await expect(page.locator(".yn-notice-pop .yn-notice-copy")).toHaveCount(0);
});

test("トークンの期限（§167）: ベルの先頭に「あと n 日」、押すと設定画面。設定画面のトークン欄にも期限", async ({ page }) => {
  await useDemoGitLab(page);
  await useDemoSettings(page);
  await gotoPage(page, "/");
  await page.locator(".yn-notice-btn").click();
  const tok = page.locator(".yn-notice-pop > .yn-notice-token");
  await expect(tok.locator(".yn-notice-msg")).toHaveText(new RegExp(`^トークンの期限まであと${DEMO_TOKEN_DAYS}日（\\d+月\\d+日）$`));
  await tok.locator("a").click();
  await expect(page).toHaveURL(/settings/);
  const exp = page.locator('[data-role="token-expiry"]');
  await expect(exp).toHaveText(new RegExp(`^期限 \\d+年\\d+月\\d+日（あと${DEMO_TOKEN_DAYS}日）$`));
  await expect(exp).toHaveClass(/is-soon/);
  // 接続の確認（GitLab に聞き直す）でも同じ期限
  await page.locator('[data-role="check"]').click();
  await expect(page.locator('[data-role="check-result"]')).toBeVisible();
  await expect(exp).toHaveText(new RegExp(`（あと${DEMO_TOKEN_DAYS}日）$`));
});

test("トークンの期限が 2 週間より先ならベルに出さない", async ({ page }) => {
  await useDemoGitLab(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __YN_MY_HOURS_CONFIG__: Record<string, unknown> };
    w.__YN_MY_HOURS_CONFIG__ = { ...w.__YN_MY_HOURS_CONFIG__, demoTokenDays: 30 };
  });
  await gotoPage(page, "/");
  await page.locator(".yn-notice-btn").click();
  await expect(page.locator(".yn-notice-pop")).toBeVisible();
  await expect(page.locator(".yn-notice-token")).toHaveCount(0);
});

test("設定画面: 前に読んだ期限が過ぎていたら「切れています」を赤で（今日までと分ける）", async ({ page }) => {
  await useDemoSettings(page);
  await page.addInitScript(() => {
    // 右上のスクリプトは動かさず、前に読んだ期限（3 日前）だけが残っている状態
    (window as unknown as { __YN_MY_HOURS_CONFIG__: unknown }).__YN_MY_HOURS_CONFIG__ = { enabled: false };
    const past = new Date(Date.now() + 9 * 3600000 - 3 * 86400000).toISOString().slice(0, 10);
    try {
      sessionStorage.setItem("yojitsu-navi:gitlab-token", "demo");
      localStorage.setItem("yojitsu-navi:gitlab-me:v1", JSON.stringify({ u: "demo-user", t: "4:demo", at: Date.now(), e: past }));
    } catch {}
  });
  await gotoPage(page, "/settings");
  const exp = page.locator('[data-role="token-expiry"]');
  await expect(exp).toHaveText(/^期限 \d+年\d+月\d+日（切れています。作り直してください）$/);
  await expect(exp).toHaveClass(/is-expired/);
});
