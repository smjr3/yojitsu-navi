/**
 * 使い方（SPEC §47）
 * - 右端「その他」（⋯）のメニューから開ける。目次で各節へ移動でき、見出しが固定ヘッダーに隠れない
 * - リンクはすべてアプリの中の画面・節（README など外部の文書へ誘導しない）
 * - 広い画面では目次が本文の左に残り、本文・表・図は残りの幅いっぱい。計算ルールも同じ（SPEC §171）
 */
import { test, expect, gotoPage } from "./helpers/app.js";

test("⋯ のメニューから使い方を開き、目次で節へ移動できる", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/teams");
  await page.getByRole("button", { name: "その他" }).click();
  await page.locator("#yn-more-menu").getByRole("link", { name: "使い方" }).click();
  await expect(page).toHaveURL(/\/guide/);
  await expect(page.getByRole("heading", { level: 1, name: "使い方" })).toBeVisible();
  const toc = page.getByRole("navigation", { name: "目次" });
  const items = toc.getByRole("link");
  expect(await items.count()).toBeGreaterThanOrEqual(5);
  await toc.getByRole("link", { name: /リソース計画/ }).click();
  await expect(page).toHaveURL(/#7$/);
  const h = page.locator(".yn-prose h2#\\37");
  await expect(h).toBeInViewport();
  // 固定ヘッダー（上部タブ・表示条件）の下に見出しが出る
  const headerBottom = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll(".yn-topbar, .yn-filterbar-slot, #observablehq-header")].map((e) => (getComputedStyle(e).position === "sticky" || getComputedStyle(e).position === "fixed" ? e.getBoundingClientRect().bottom : 0))));
  const top = (await h.boundingBox())!.y;
  expect(top).toBeGreaterThanOrEqual(headerBottom - 1);
});

test("使い方のリンクはすべてアプリの中を指し、開ける", async ({ page }) => {
  await gotoPage(page, "/guide");
  const hrefs = await page.locator(".yn-prose a[href]").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThan(10);
  const origin = new URL(page.url()).origin;
  for (const h of hrefs) expect(new URL(h).origin, h).toBe(origin);
  const paths = [...new Set(hrefs.map((h) => new URL(h).pathname))].filter((p) => p !== "/guide");
  for (const p of paths) {
    const res = await page.request.get(p);
    expect(res.status(), p).toBe(200);
  }
  // 節へのリンクの行き先がある
  for (const h of hrefs.filter((x) => new URL(x).pathname === "/guide" && new URL(x).hash)) {
    await expect(page.locator(`[id="${decodeURIComponent(new URL(h).hash.slice(1))}"]`), h).toHaveCount(1);
  }
});

for (const width of [390, 320]) {
  test(`${width}px: 使い方が横にはみ出さない（ライト・ダーク）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const theme of ["light", "dark"]) {
      await page.addInitScript((t) => localStorage.setItem("yn-theme", t), theme);
      await gotoPage(page, "/guide");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), theme).toBe(0);
    }
  });
}

// 広い画面では目次を本文の左に固定し、本文・表・図は残りの幅いっぱいに使う（SPEC §171）。計算ルールも同じ
for (const path of ["/guide", "/rules"]) {
  test(`1280px: ${path} は目次が左に残り、本文・表・図が残りの幅いっぱい`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoPage(page, path);
    const toc = page.getByRole("navigation", { name: "目次" });
    const body = page.locator(".yn-prose-body");
    const main = (await page.locator("#observablehq-main").boundingBox())!;
    const t = (await toc.boundingBox())!;
    const b = (await body.boundingBox())!;
    expect(t.x + t.width).toBeLessThan(b.x);
    expect(b.x + b.width).toBeGreaterThan(main.x + main.width - 2);
    for (const sel of ["table", ".observablehq-pre-container:has(pre.yn-mermaid)"]) {
      const e = (await body.locator(sel).first().boundingBox())!;
      expect(e.x, sel).toBeGreaterThanOrEqual(b.x - 1);
      expect(e.x + e.width, sel).toBeLessThanOrEqual(b.x + b.width + 1);
      expect(e.width, sel).toBeGreaterThan(b.width - 2);
    }
    // 下へ送っても目次は見えたまま
    await page.locator(".yn-prose-body h2").last().scrollIntoViewIfNeeded();
    await expect(toc).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test("計算ルールも目次から節へ移動でき、本文の節へのリンクに行き先がある", async ({ page }) => {
  await gotoPage(page, "/rules");
  const toc = page.getByRole("navigation", { name: "目次" });
  expect(await toc.getByRole("link").count()).toBeGreaterThanOrEqual(5);
  const hrefs = await page.locator(".yn-prose-body a[href^='#']").evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const h of hrefs) await expect(page.locator(`[id="${h.slice(1)}"]`), h).toHaveCount(1);
});
