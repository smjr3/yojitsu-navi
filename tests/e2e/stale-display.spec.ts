/**
 * 表示条件を変えたあとの画面が、同じ条件で読み込み直した画面と同じ（SPEC §206）
 * - 条件付きでしか出さない注意書き・節（「選択したチーム…は存在しません」「期間と重なりません」「組織にありません」など）が、
 *   条件が外れたあとも残らない
 * - 別のタブの設定画面で「利益を含めて見る」を切り替えると、開いたままの画面も切り替わる
 * - 表の中をスクロールしてすぐ行を押しても、戻ったときに位置が戻る
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, waitForPage } from "./helpers/app.js";
import { T } from "../../src/i18n/index.js";

/** 本文の行（空白をそろえる）。読み込み直した画面と比べる */
const mainLines = (page: Page) =>
  page.evaluate(() =>
    (document.querySelector("main") ?? document.body).innerText
      .replace(/[ \t]+/g, " ")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  );

const preset = (page: Page, id: string) => page.locator(`.yn-seg-btn[data-preset="${id}"]`).first();

/** 今の画面の本文が、読み込み直した画面と同じか */
async function expectSameAsReload(page: Page): Promise<void> {
  // 遅れて描く部品（グラフ・目次）が落ち着くのを待つ
  await expect.poll(async () => (await mainLines(page)).length, { timeout: 5000 }).toBeGreaterThan(3);
  await page.waitForTimeout(600);
  const before = await mainLines(page);
  await page.reload();
  await waitForPage(page);
  await expect.poll(() => mainLines(page), { timeout: 10_000 }).toEqual(before);
}

// 2024 年 5 月の時点ではまだ無いチーム（T111 は 2025 年 4 月から）を選んで、注意書きが出る期間から始める
const OLD = "from=2024-04&to=2024-05";

for (const path of ["/", "/contracts?view=table", "/customers", "/members", "/workload"]) {
  test(`${path}: 期間を変えてチームがある期間にすると「存在しません」の注意書きが消える`, async ({ page }) => {
    await gotoPage(page, `${path}${path.includes("?") ? "&" : "?"}team=T111&${OLD}`);
    const warn = page.locator("main .yn-note-warn", { hasText: "存在しません" });
    await expect(warn).toHaveCount(1);
    await preset(page, "fy").click();
    await expect(page).toHaveURL(/from=2026-04/);
    await expect(warn).toHaveCount(0);
    await expectSameAsReload(page);
  });
}

test("案件詳細: 期間が案件に掛かるようにすると「重なりません」の注意書きが消える", async ({ page }) => {
  await gotoPage(page, `/contract?id=C011&from=2024-04&to=2025-03`);
  const warn = page.locator("main .yn-note-warn");
  await expect(warn).toHaveCount(1);
  await preset(page, "fy").click();
  await expect(warn).toHaveCount(0);
  await expectSameAsReload(page);
});

test("チーム詳細: 組織に無い期間 → ある期間 → 無い期間と変えても、前の節・案内が残らない", async ({ page }) => {
  await gotoPage(page, `/team?id=T221&${OLD}`);
  const missing = page.locator("main", { hasText: T.team.notFoundCrumb }).locator(".yn-empty");
  await expect(missing).toHaveCount(1);
  await preset(page, "fy").click();
  await expect(page.locator(".yn-kpi").first()).toBeVisible();
  await expect(page.locator("main .yn-empty", { hasText: "組織" })).toHaveCount(0);
  // 見出しが二重に残っていない
  const titles = await page.locator("main h2.yn-section-title").allInnerTexts();
  expect(new Set(titles).size).toBe(titles.length);
  await expectSameAsReload(page);
  // 無い期間に戻すと、数字の節は消えて案内だけ
  await page.locator("#yn-filter-to").selectOption("2024-05");
  await expect(page.locator(".yn-kpi")).toHaveCount(0);
  await expectSameAsReload(page);
});

test("チーム詳細: 配下・組織の変遷のある期間から無い期間に変えると、その節が消える", async ({ page }) => {
  // S32 は今年度に配下のチームが増えた課
  await gotoPage(page, "/team?id=S32");
  await preset(page, "fy").click();
  await expect(page.locator(".yn-kpi").first()).toBeVisible();
  await preset(page, "prevFy").click();
  await expect(page).toHaveURL(/from=2025-04/);
  await expectSameAsReload(page);
  await preset(page, "thisMonth").click();
  await expectSameAsReload(page);
});

test("別のタブの設定画面で「利益を含めて見る」を入れると、開いたままの案件一覧も切り替わる", async ({ page, context }) => {
  await gotoPage(page, "/contracts?view=table");
  await expect(page.locator(".yn-chip", { hasText: T.table.chipProfitShort })).toHaveCount(0);
  const other = await context.newPage();
  await gotoPage(other, "/settings");
  await other.locator("[data-role=profit-view]").check();
  // 読み込み直さなくても、利益込みの札になる
  await expect(page.locator(".yn-chip-warn", { hasText: T.table.chipProfitShort }).first()).toBeVisible();
  // 入力の途中（検索欄にいる）は読み直さず、欄を出てから切り替わる
  await page.locator("#yn-f-text").fill("システム");
  await other.locator("[data-role=profit-view]").uncheck();
  await page.waitForTimeout(1500);
  await expect(page.locator(".yn-chip-warn", { hasText: T.table.chipProfitShort }).first()).toBeVisible();
  await page.locator("h1").first().click();
  await expect(page.locator(".yn-chip", { hasText: T.table.chipProfitShort })).toHaveCount(0);
  // 入れていた検索語は残る（URL に書いてある）
  await expect(page.locator("#yn-f-text")).toHaveValue("システム");
  await other.close();
});

test("別のタブで「利益を含めて見る」を切り替えても、設定画面は読み直さずスイッチだけ合わせる（登録前のトークンを消さない）", async ({ page, context }) => {
  await gotoPage(page, "/settings");
  // 読み直すと消える印（登録する前のトークンなど、入力の途中の値の代わり）
  await page.evaluate(() => ((window as unknown as { ynMark?: number }).ynMark = 1));
  const other = await context.newPage();
  await gotoPage(other, "/settings");
  await other.locator("[data-role=profit-view]").check();
  await expect(page.locator("[data-role=profit-view]")).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { ynMark?: number }).ynMark)).toBe(1);
  await other.locator("[data-role=profit-view]").uncheck();
  await expect(page.locator("[data-role=profit-view]")).not.toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { ynMark?: number }).ynMark)).toBe(1);
  // このタブで切り替えた値は、次に開いた画面に効く（読んだ値が古いまま残っていない）
  await page.locator("[data-role=profit-view]").check();
  expect(await page.evaluate(() => localStorage.getItem("yn-profit-view"))).toBe("1");
  await other.close();
});

test("メンバー別: 表の中をスクロールしてすぐ行を押しても、戻ると同じ位置", async ({ page }) => {
  await gotoPage(page, "/members");
  const wrap = page.locator(".yn-data-table-wrap").first();
  await expect(wrap.locator("tbody tr").nth(30)).toBeAttached();
  const link = wrap.locator("tbody tr a[href*='member?id=']").nth(30);
  // スクロールの直後（位置を覚える待ちの間）に押す
  const top = await wrap.evaluate((w, a) => {
    w.scrollTop = 700;
    (a as HTMLElement).click();
    return w.scrollTop;
  }, await link.elementHandle());
  expect(top).toBeGreaterThan(300);
  await expect(page).toHaveURL(/member\?id=/);
  await waitForPage(page);
  await page.goBack();
  await waitForPage(page);
  await expect.poll(() => page.locator(".yn-data-table-wrap").first().evaluate((w) => Math.round(w.scrollTop))).toBe(Math.round(top));
});

test("メンバー別: 表を描き直しても、位置を覚える登録が増え続けない（離れるときに外れた表を覚えない）", async ({ page }) => {
  await gotoPage(page, "/members");
  const wrap = () => page.locator(".yn-data-table-wrap").first();
  await wrap().evaluate((w) => (w.scrollTop = 400));
  // 待ちの間に表を描き直す（期間を変える）。外れた表の位置で、新しい表の位置を上書きしない
  await page.locator('.yn-seg-btn[data-preset="prevFy"]').first().click();
  await expect(page).toHaveURL(/from=2025-04/);
  await wrap().evaluate((w) => (w.scrollTop = 250));
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() => Object.entries(sessionStorage).filter(([k]) => k.startsWith("yn-tscroll:") && k.includes("from=2025-04")).map(([, v]) => v));
  expect(saved).toEqual(["0,250"]);
});
