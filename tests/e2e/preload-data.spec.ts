/**
 * 開いてすぐ読むデータの先読み（SPEC §203、scripts/lib/preload-data.ts）
 *
 * 先読みの指定（head の <link rel="preload" as="fetch">）と、ページが実際に読むデータが全ページで合っていること:
 *   - 指定したデータは必ず使われ、通信は 1 回（使わないものを取らない・二重に取らない）
 *   - 開いた直後に読むデータは、すべて指定してある（新しいデータを足したら scripts/lib/preload-data.ts にも足す）
 */
import { test, expect, gotoPage } from "./helpers/app.js";

const PAGES = [
  "/",
  "/teams",
  "/teams?view=table",
  "/customers",
  "/contracts",
  "/contracts?view=table",
  "/members",
  "/workload",
  "/plan",
  "/masters",
  "/data-check",
  "/settings",
  "/contract?id=C008",
  "/contract?id=NOPE",
  "/customer?key=NOPE",
  "/team?id=S11",
  "/team?id=NOPE",
  "/member?id=M011",
  "/member?id=NOPE",
  "/guide",
  "/guide-plan",
  "/rules",
];

/** 開いた直後に読むが、表示の切り替え・ID の有無で読まないこともあるので先読みしないもの */
const NOT_PRELOADED: Record<string, RegExp> = {
  // 体制図のときだけ読む（表のときは読まない）
  "/teams": /^member-months\./,
  // その人の分のファイルが無いときだけ、全員分を読む（§191）
  "/member?id=NOPE": /^(member-months|work-hours)\./,
};

const dataName = (url: string) => new URL(url).pathname.replace(/^.*\/_file\/data\//, "");

for (const path of PAGES) {
  test(`先読みの指定と実際に読むデータが合っている: ${path}`, async ({ page }) => {
    const requested: string[] = [];
    const warnings: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/_file/data/")) requested.push(dataName(r.url()));
    });
    page.on("console", (m) => {
      if (/preload/i.test(m.text())) warnings.push(m.text());
    });
    await gotoPage(page, path);
    const atOpen = [...requested];
    const preloaded = await page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="fetch"]')].map((l) => l.href));
    expect(preloaded.length).toBeGreaterThan(0);
    for (const l of await page.locator('link[rel="preload"][as="fetch"]').all()) await expect(l).toHaveAttribute("crossorigin", "");
    const names = preloaded.map(dataName);
    // 使われない先読みは、少し待つとブラウザが警告を出す
    await page.waitForTimeout(4000);
    expect(warnings).toEqual([]);
    for (const n of names) expect(requested.filter((r) => r === n), `${n} の通信は 1 回`).toHaveLength(1);
    const skip = NOT_PRELOADED[path];
    expect([...new Set(atOpen)].filter((n) => !skip?.test(n)).sort(), "開いた直後に読むデータはすべて先読みする").toEqual([...names].sort());
  });
}
