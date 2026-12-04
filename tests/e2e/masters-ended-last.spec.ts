/**
 * マスタ編集「メンバー」で終了した人（SPEC §156）
 * - 既定で隠し、「終了した人も表示」で出す。一時不在の人はいつも出す
 * - 出したときの並び: 在籍 → 一時不在 → 終了（各段の中は CSV の順）。終了の人は名前を薄く
 * - 見出しで並べ替えても段は保つ。在籍の列で並べたときだけ段を外す
 * - 直している途中の人は隠さない（終了にした直後に消えない）
 */
import { test, expect, gotoPage } from "./helpers/app.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

/** 表の行ごとの在籍の段（0 在籍・1 一時不在・2 終了） */
async function ranks(page: import("@playwright/test").Page): Promise<number[]> {
  // 値の欄（.yn-me-val）だけを見る（「7月〜 終了」のような予告は数えない）
  return page.locator("table.yn-me-table tbody tr.yn-me-group").evaluateAll((trs) =>
    trs.map((tr) => {
      const vals = [...tr.querySelectorAll("td > .yn-me-val")].map((el) => (el.textContent ?? "").trim());
      return vals.includes("終了") ? 2 : vals.includes("一時不在") ? 1 : 0;
    }),
  );
}

test("既定は終了した人を隠し、一時不在は出す。「終了した人も表示」で最下部に薄く出す。並べ替えても段は保つ", async ({ page }) => {
  await gotoPage(page, "/masters");
  const rowsLoc = page.locator("table.yn-me-table tbody tr.yn-me-group");
  await expect(rowsLoc.first()).toBeVisible();
  const hidden = await ranks(page);
  expect(hidden).not.toContain(2);
  expect(hidden).toContain(1);
  expect(hidden).toEqual([...hidden].sort((a, b) => a - b));
  const shownN = hidden.length;

  await page.getByLabel("終了した人も表示").check();
  const first = await ranks(page);
  expect(first.length).toBeGreaterThan(shownN);
  expect(first.filter((r) => r === 2).length).toBe(first.length - shownN);
  expect(first).toEqual([...first].sort((a, b) => a - b));
  // 終了の行は名前を薄く
  const ended = page.locator("table.yn-me-table tbody tr.yn-me-group.is-ended");
  await expect(ended).toHaveCount(first.length - shownN);
  const muted = await ended.first().locator(".yn-me-lead-name").evaluate((el) => getComputedStyle(el).color);
  const normal = await page.locator("table.yn-me-table tbody tr.yn-me-group:not(.is-ended) .yn-me-lead-name").first().evaluate((el) => getComputedStyle(el).color);
  expect(muted).not.toBe(normal);

  // 名前で並べ替え（昇順・降順とも）: 終了は下のまま
  await page.locator('[data-fk="sort:members:__lead"]').click();
  const asc = await ranks(page);
  expect(asc).toEqual([...asc].sort((a, b) => a - b));
  await page.locator('[data-fk="sort:members:__lead"]').click();
  const desc = await ranks(page);
  expect(desc).toEqual([...desc].sort((a, b) => a - b));

  // 外すとまた隠れる
  await page.getByLabel("終了した人も表示").uncheck();
  await expect(rowsLoc).toHaveCount(shownN);
});

test("単価（§182）: 終了した人の個人単価を既定で隠し、「終了した人も表示」で最下部に薄く出す。役職の単価は隠さない", async ({ page }) => {
  await gotoPage(page, "/masters?view=rates");
  const rowsLoc = page.locator("table.yn-me-table tbody tr.yn-me-group");
  await expect(rowsLoc.first()).toBeVisible();
  // ダミーの P101・P102 は契約終了（個人単価あり）
  const keys = () => rowsLoc.evaluateAll((trs) => trs.map((tr) => (tr.getAttribute("data-key") ?? "") + "|" + (tr.querySelector("th")?.textContent ?? "")));
  const hidden = await keys();
  expect(hidden.some((k) => k.includes("村上 真央") || k.includes("岡本 葵"))).toBe(false);
  expect(hidden.some((k) => k.includes("部長"))).toBe(true);
  const shownN = hidden.length;

  await page.getByLabel("終了した人も表示").check();
  await expect(rowsLoc).toHaveCount(shownN + 2);
  const ended = page.locator("table.yn-me-table tbody tr.yn-me-group.is-ended");
  await expect(ended).toHaveCount(2);
  // 最下部
  const flags = await rowsLoc.evaluateAll((trs) => trs.map((tr) => tr.classList.contains("is-ended")));
  expect(flags.slice(-2)).toEqual([true, true]);

  await page.getByLabel("終了した人も表示").uncheck();
  await expect(rowsLoc).toHaveCount(shownN);
});
