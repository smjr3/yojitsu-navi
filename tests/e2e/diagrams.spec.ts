/**
 * 使い方・計算ルールの図（Mermaid。SPEC §170）
 * - 本文の図がすべて描ける（記法の誤りが無い）。図の部品は図のある画面だけで読む
 * - テーマ（表示モード・テーマカラー・文字の大きさ）に合わせて描き、切り替えると描き直す
 * - 2 回目に開くと覚えた図をそのまま使い、図の部品を読まない（同じ図。テーマを変えれば描き直す。§191）
 * - 390px でページが横にはみ出さない
 * - README・docs の図も、同じ部品で記法が正しいかを確かめる（GitHub・GitLab で描けないまま残さない）
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, gotoPage } from "./helpers/app.js";

const ROOT = join(import.meta.dirname, "..", "..");
const TINY = /\/_file\/vendor\/mermaid-tiny\.[0-9a-f]+\.js$/;

async function waitDiagrams(page: Page, min = 1): Promise<number> {
  const blocks = page.locator(".yn-prose pre.yn-mermaid");
  await expect(blocks.first()).toBeAttached();
  const n = await blocks.count();
  expect(n).toBeGreaterThanOrEqual(min);
  await expect(page.locator('.yn-prose pre.yn-mermaid:not([data-state="done"])')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator(".yn-prose pre.yn-mermaid > svg")).toHaveCount(n);
  return n;
}

/** 図の最初の箱の塗り */
const firstNodeFill = (page: Page) => page.locator(".yn-prose pre.yn-mermaid svg .node rect, .yn-prose pre.yn-mermaid svg .node polygon").first().evaluate((e) => getComputedStyle(e).fill);

// 使い方は図が要る所だけに図がある（§195）。図のあるページはすべて描けるか確かめる
for (const path of ["/guide", "/guide-basics", "/guide-masters", "/guide-approval", "/guide-data-check", "/guide-faq", "/rules"]) {
  test(`${path} の図がすべて描け、図の部品を 1 回だけ読む`, path === "/guide" || path === "/rules" ? { tag: "@smoke" } : {}, async ({ page }) => {
    const loads: string[] = [];
    page.on("request", (r) => {
      if (TINY.test(new URL(r.url()).pathname)) loads.push(r.url());
    });
    await gotoPage(page, path);
    await waitDiagrams(page, path === "/rules" ? 5 : 1);
    expect(loads).toHaveLength(1);
    // 読み上げ用の名前が付き、記法の文字は残らない
    await expect(page.locator(".yn-prose pre.yn-mermaid").first()).toHaveAttribute("role", "img");
    await expect(page.locator(".yn-prose pre.yn-mermaid").first()).not.toContainText("-->");
  });
}

test("設定・データが図の部品より遅く届いても、図に設定の言葉が入る", async ({ page }) => {
  // 図の部品は先に読み終え、model.json だけ遅らせる（差し込みが埋まる前に図にしない）
  await page.route(/\/_file\/data\/model\.[0-9a-f]+\.json$/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await gotoPage(page, "/rules");
  await waitDiagrams(page);
  const labels = await page.locator(".yn-prose pre.yn-mermaid svg").first().evaluate((svg) => [...svg.querySelectorAll(".nodeLabel, text")].map((e) => e.textContent ?? ""));
  const total = labels.find((t) => t.endsWith("の実行予算"));
  expect(total).toBeDefined();
  expect(total!.length).toBeGreaterThan("の実行予算".length);
});

test("2 回目に開くと覚えた図をそのまま使い、図の部品を読まない。テーマを変えると描き直す（§191）", async ({ page }) => {
  const loads: string[] = [];
  page.on("request", (r) => {
    if (TINY.test(new URL(r.url()).pathname)) loads.push(r.url());
  });
  const svgs = () => page.locator(".yn-prose pre.yn-mermaid").evaluateAll((els) => els.map((e) => e.innerHTML));
  await page.emulateMedia({ colorScheme: "light" });
  await gotoPage(page, "/guide");
  await waitDiagrams(page);
  const first = await svgs();
  expect(loads).toHaveLength(1);
  await gotoPage(page, "/guide");
  await waitDiagrams(page);
  expect(await svgs()).toEqual(first);
  expect(loads).toHaveLength(1);
  // 覚えるのは画面ごと（計算ルールはまだ覚えていないので描く）
  await gotoPage(page, "/rules");
  await waitDiagrams(page);
  expect(loads).toHaveLength(2);
  // テーマを変えると覚えた図ではなく描き直す
  const light = await firstNodeFill(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => firstNodeFill(page)).not.toBe(light);
});

test("ほかの画面は図の部品を読まない", async ({ page }) => {
  const loads: string[] = [];
  page.on("request", (r) => {
    if (/mermaid/.test(r.url())) loads.push(r.url());
  });
  for (const p of ["/", "/contracts", "/plan", "/masters", "/data-check", "/settings"]) await gotoPage(page, p);
  expect(loads).toEqual([]);
});

test.describe("テーマに合わせる", () => {
  test.use({ colorScheme: "light" });
  test("表示モード・テーマカラー・文字の大きさを変えると描き直す", async ({ page }) => {
    await gotoPage(page, "/rules");
    await waitDiagrams(page);
    const light = await firstNodeFill(page);
    const card = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--yn-card").trim());
    expect(card).not.toBe("");
    // 自動（PC に合わせる）なので、PC の設定をダークにすると描き直す
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(() => firstNodeFill(page)).not.toBe(light);
    const dark = await firstNodeFill(page);
    // テーマカラー
    await page.evaluate(() => (document.documentElement.dataset.accent = "green"));
    await expect.poll(() => firstNodeFill(page)).not.toBe(dark);
    // 文字の大きさ
    const fontOf = () => page.locator(".yn-prose pre.yn-mermaid svg").first().evaluate((svg) => getComputedStyle(svg.querySelector(".nodeLabel, .label, text") ?? svg).fontSize);
    const before = Number.parseFloat(await fontOf());
    await page.evaluate(() => (document.documentElement.dataset.textSize = "xxl"));
    await expect.poll(async () => Number.parseFloat(await fontOf())).toBeGreaterThan(before);
  });
});

test.describe("スマホ幅", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  test("390px のダークでもページが横にはみ出さない（図は枠の中でスクロール）", async ({ page }) => {
    await gotoPage(page, "/guide");
    await waitDiagrams(page);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over).toBeLessThanOrEqual(1);
  });
});

test("README・docs の図の記法が正しい", async ({ page }) => {
  // コメントの中に書いた図（CONTRIBUTING「目印の決まり」）は、矢印を --\> と書いてあるので戻してから確かめる
  const docs = ["README.md", "CONTRIBUTING.md", "tests/e2e/README.md", ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
  const blocks = docs.flatMap((f) => [...readFileSync(join(ROOT, f), "utf-8").replaceAll("--\\>", "-->").matchAll(/^```mermaid\r?\n([\s\S]*?)^```$/gm)].map((m, i) => ({ id: `${f} の ${i + 1} 番目`, src: m[1]! })));
  expect(blocks.length).toBeGreaterThan(50);
  let tiny = "";
  page.on("request", (r) => {
    if (TINY.test(new URL(r.url()).pathname)) tiny = r.url();
  });
  await gotoPage(page, "/rules");
  await waitDiagrams(page);
  expect(tiny).not.toBe("");
  const failures = await page.evaluate(
    async ({ url, blocks }) => {
      const mermaid = (await import(url)).default;
      const out: string[] = [];
      for (const b of blocks) {
        try {
          await mermaid.parse(b.src);
        } catch (e) {
          out.push(`${b.id}: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
        }
      }
      return out;
    },
    { url: tiny, blocks },
  );
  expect(failures).toEqual([]);
});
