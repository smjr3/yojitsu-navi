/**
 * 表の横スクロールの印（端の影・「横にスクロールできます」）が、表がいくつもある画面でも表ごとに正しく付く（SPEC §204）。
 * 判定は画面の中の表をまとめて「全部測ってから全部書く」ので、測った表と書く表がずれていないことを確かめる
 */
import { test, expect, gotoPage } from "./helpers/app.js";

type State = { scrollable: boolean; cls: boolean; atStart: boolean; atEnd: boolean; hintHidden: boolean };

const states = (page: import("@playwright/test").Page): Promise<State[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".yn-table-block")].flatMap((block) => {
      const scroller = block.querySelector<HTMLElement>(":scope > .yn-table-scroll");
      const wrap = scroller?.querySelector<HTMLElement>(":scope > .yn-data-table-wrap");
      const hint = block.querySelector<HTMLElement>(".yn-scroll-hint");
      // 閉じた「表で見る」の中の表は描かれていない（開いたときに測る）ので対象外
      if (!scroller || !wrap || !hint || !wrap.offsetParent || block.closest("details:not([open])")) return [];
      return [
        {
          scrollable: wrap.scrollWidth > wrap.clientWidth + 1,
          cls: scroller.classList.contains("is-scrollable"),
          atStart: scroller.classList.contains("at-start"),
          atEnd: scroller.classList.contains("at-end"),
          hintHidden: hint.hidden,
        },
      ];
    }),
  );

const settled = async (page: import("@playwright/test").Page): Promise<State[]> => {
  await expect.poll(async () => (await states(page)).every((s) => s.cls === s.scrollable && s.hintHidden === !s.scrollable)).toBe(true);
  return states(page);
};

for (const path of ["/", "/team?id=S11", "/workload"]) {
  test(`表ごとに横スクロールの印が合っている: ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await gotoPage(page, path);
    const narrow = await settled(page);
    expect(narrow.length).toBeGreaterThan(1);
    // 狭い幅では横に入りきらない表がある。はみ出す表は左端にいて、はみ出さない表は両端
    expect(narrow.some((s) => s.scrollable)).toBe(true);
    for (const s of narrow) {
      expect(s.atStart).toBe(true);
      expect(s.atEnd).toBe(!s.scrollable);
    }
    // 幅を広げると、入りきった表から印が消える
    await page.setViewportSize({ width: 1920, height: 1000 });
    const wide = await settled(page);
    expect(wide.filter((s) => s.scrollable).length).toBeLessThan(narrow.filter((s) => s.scrollable).length);
    for (const s of wide) expect(s.atEnd).toBe(!s.scrollable);
  });
}

test("横にスクロールすると端の印が変わる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await gotoPage(page, "/");
  await settled(page);
  const scroller = page.locator(".yn-table-scroll.is-scrollable").first();
  await expect(scroller).toHaveClass(/at-start/);
  await scroller.locator("> .yn-data-table-wrap").evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(scroller).toHaveClass(/at-end/);
  await expect(scroller).not.toHaveClass(/at-start/);
});
