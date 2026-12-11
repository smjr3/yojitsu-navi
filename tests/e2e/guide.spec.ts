/**
 * 使い方（SPEC §47・§195）
 * - 右端「その他」（⋯）のメニューから開ける。やりたいこと別の複数のページに分かれ、左の一覧でページ・節を移れる。見出しが固定ヘッダーに隠れない
 * - 下の「前のページ・次のページ」で順に読める。狭い画面ではページの一覧を畳み、押すと開く
 * - リンクはすべてアプリの中の画面・節（README など外部の文書へ誘導しない）
 * - 広い画面では一覧が本文の左に残り、本文・表・図は残りの幅いっぱい。計算ルールも同じ（SPEC §171）
 */
import { test, expect, gotoPage } from "./helpers/app.js";
import { T } from "../../src/i18n/index.js";

const PAGES = (T.guide.pages as Array<{ slug: string; title: string }>).map((p) => ({ path: `/${p.slug}`, title: p.title }));

test("⋯ のメニューから使い方を開き、ページの一覧でページ・節へ移動できる", { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoPage(page, "/teams");
  await page.getByRole("button", { name: "その他" }).click();
  await page.locator("#yn-more-menu").getByRole("link", { name: "使い方" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("heading", { level: 1, name: "使い方" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: T.guide.pagesLabel });
  // すべてのページが並び、開いているページに印
  for (const p of PAGES) await expect(nav.getByRole("link", { name: p.title, exact: true })).toBeVisible();
  await expect(nav.locator('a[aria-current="page"]')).toHaveText(PAGES[0]!.title);
  // ページへ
  await nav.getByRole("link", { name: "リソース計画を入れる", exact: true }).click();
  await expect(page).toHaveURL(/\/guide-plan$/);
  await expect(page.getByRole("heading", { level: 1, name: "リソース計画を入れる" })).toBeVisible();
  // パンくずで入口へ戻れる
  await expect(page.locator(".yn-crumbs").getByRole("link", { name: "使い方" })).toHaveAttribute("href", /guide$/);
  // 節へ（一覧の下に、開いているページの節が並ぶ）
  await nav.getByRole("link", { name: "先の作業時間を取り込む" }).click();
  await expect(page).toHaveURL(/#future$/);
  const h = page.locator(".yn-prose h2#future");
  await expect(h).toBeInViewport();
  // 固定ヘッダー（上部タブ）の下に見出しが出る
  const headerBottom = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll(".yn-topbar, .yn-filterbar-slot, #observablehq-header")].map((e) => (getComputedStyle(e).position === "sticky" || getComputedStyle(e).position === "fixed" ? e.getBoundingClientRect().bottom : 0))));
  expect((await h.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom - 1);
  // ⋯ の「使い方」は使い方のどのページでも選ばれた状態
  await page.getByRole("button", { name: "その他" }).click();
  await expect(page.locator("#yn-more-menu").getByRole("link", { name: "使い方" })).toHaveAttribute("aria-current", "page");
});

test("前のページ・次のページで最初から最後まで順に読める", async ({ page }) => {
  await gotoPage(page, PAGES[0]!.path);
  for (let i = 1; i < PAGES.length; i++) {
    const pager = page.locator(".yn-guide-pager");
    await pager.locator(".yn-guide-pager-next").click();
    await expect(page.getByRole("heading", { level: 1, name: PAGES[i]!.title })).toBeVisible();
    await expect(page.locator(".yn-guide-pager .yn-guide-pager-prev")).toContainText(i === 1 ? PAGES[0]!.title : PAGES[i - 1]!.title);
  }
  await expect(page.locator(".yn-guide-pager .yn-guide-pager-next")).toHaveCount(0);
});

test("使い方のリンクはすべてアプリの中を指し、開ける。節へのリンクの行き先がある", async ({ page }) => {
  const origin = new URL(page.url() === "about:blank" ? "http://localhost" : page.url()).origin;
  for (const p of PAGES) {
    await gotoPage(page, p.path);
    const hrefs = await page.locator(".yn-prose a[href]").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    expect(hrefs.length, p.path).toBeGreaterThan(5);
    const here = new URL(page.url()).origin;
    for (const h of hrefs) expect(new URL(h).origin, h).toBe(here);
    for (const h of hrefs) {
      const u = new URL(h);
      const res = await page.request.get(u.pathname);
      expect(res.status(), h).toBe(200);
      if (u.hash && (u.pathname === "/guide" || u.pathname.startsWith("/guide-"))) {
        expect(await res.text(), h).toContain(`id="${decodeURIComponent(u.hash.slice(1))}"`);
      }
    }
  }
  expect(origin).toBeTruthy();
});

for (const width of [390, 320]) {
  test(`${width}px: 使い方が横にはみ出さず、ページの一覧は畳んで押すと開く（ライト・ダーク）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const theme of ["light", "dark"]) {
      await page.addInitScript((t) => localStorage.setItem("yn-theme", t), theme);
      for (const p of ["/guide", "/guide-basics", "/guide-plan", "/guide-masters", "/guide-approval"]) {
        await gotoPage(page, p);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p} ${theme}`).toBe(0);
      }
      const box = page.locator(".yn-guide-nav-box");
      await expect(box).not.toHaveAttribute("open", "");
      await box.locator("summary").click();
      await expect(page.getByRole("navigation", { name: T.guide.pagesLabel }).getByRole("link", { name: "はじめに" })).toBeVisible();
    }
  });
}

test("狭い画面で畳んだページの一覧は、幅を広げると開いて左に出る（開閉の行が無い幅で閉じたままにしない）", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 800 });
  await gotoPage(page, "/guide-basics");
  const box = page.locator(".yn-guide-nav-box");
  await expect(box).not.toHaveAttribute("open", "");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(box).toHaveAttribute("open", "");
  await expect(page.getByRole("navigation", { name: T.guide.pagesLabel }).getByRole("link", { name: "はじめに" })).toBeVisible();
});

// 広い画面では一覧を本文の左に固定し、本文・表・図は残りの幅いっぱいに使う（SPEC §171）。計算ルールも同じ
for (const path of ["/guide", "/guide-masters", "/rules"]) {
  test(`1280px: ${path} は目次が左に残り、本文・表・図が残りの幅いっぱい`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoPage(page, path);
    const toc = page.locator(".yn-prose-toc");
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

test("画面の見取り図は番号と下の説明が対応し、読み上げでは図の名前だけ読む", async ({ page }) => {
  await gotoPage(page, "/guide-basics");
  const fig = page.locator("figure.yn-gshot").first();
  await expect(fig).toHaveAttribute("aria-label", /見取り図/);
  await expect(fig.locator(".yn-gshot-frame")).toHaveAttribute("aria-hidden", "true");
  const marks = await fig.locator(".yn-gmark").allInnerTexts();
  expect(marks.map(Number)).toEqual(marks.map((_, i) => i + 1));
  // 図のすぐ後の番号付きの説明が同じ数
  const items = await page.locator("figure.yn-gshot + ol").first().locator("> li").count();
  expect(items).toBe(marks.length);
});
