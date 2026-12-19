/**
 * 実操作 QA で見つかった不具合の再発防止
 * - URL の team にプロトタイプのキー（constructor 等）を入れても例外にならず、全体に戻る
 * - 1024px 未満でも上部タブがすべて見える（2 段目に回る）。1024px 以上はヘッダーが 1 段（単位のボタンも折り返さない）
 * - 並べ替えは絞り込み・単位の変更や「戻る」で既定に戻らない。絞り込み・検索は「戻る」で復元される
 * - 案件詳細の ID は前後の空白・大文字小文字の違いを許す
 * - 最終 QA（2026-10-29）: 「戻る」でスクロール位置を戻す、「＋ 変更」で ID を変えさせない、色付きの値の読み上げ名、
 *   スマホ幅の計算根拠の長い案件名、Excel の見出しの重複、計画も実績も無いメンバーの差額の文
 * - 不具合の一括点検（§200）: 姓名の間に空白の無い検索、新しいメンバーにもうある社員番号、見つからない ID のパンくず、
 *   データ確認の未紐付けのタイルと節の件数
 */
import { createRequire } from "node:module";
import { test, expect, gotoPage, kpiValue } from "./helpers/app.js";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof import("xlsx");

for (const team of ["constructor", "__proto__", "toString"]) {
  test(`team=${team} は未知のチームとして全体に戻る`, async ({ page }) => {
    await gotoPage(page, `/?team=${team}`);
    await expect(kpiValue(page, 0)).not.toHaveText(/^0\.0/);
    expect(new URL(page.url()).searchParams.get("team")).toBe("");
    await gotoPage(page, "/contracts?view=table");
    expect(await page.locator("table tbody tr[data-key]").count()).toBeGreaterThan(0);
  });
}

for (const width of [768, 900, 1000]) {
  test(`${width}px 幅で上部タブがすべて見える`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoPage(page, "/contracts?view=table");
    const visible = await page.evaluate(() => {
      const nav = document.querySelector(".yn-tabs")!.getBoundingClientRect();
      return [...document.querySelectorAll(".yn-tab")].every((t) => {
        const r = t.getBoundingClientRect();
        return r.left >= nav.left - 1 && r.right <= nav.right + 1;
      });
    });
    expect(visible).toBe(true);
  });
}

test("1024px 幅ではヘッダーが 1 段（タブ・単位・右上のリンク）で、単位のボタンも折り返さない", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await gotoPage(page, "/");
  const centers = await page.evaluate(() =>
    [".yn-brand", ".yn-tabs", ".yn-unit-slot .yn-seg", ".yn-tools"].map((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return Math.round((r.top + r.bottom) / 2);
    }),
  );
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(4);
  const unitTops = await page.locator(".yn-unit-slot .yn-seg-btn").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(unitTops).size).toBe(1);
});

test("案件一覧: 並べ替え・絞り込み・検索が、絞り込み変更と詳細からの「戻る」で保たれる", async ({ page }) => {
  await gotoPage(page, "/contracts?view=table");
  const sortTh = page.locator('th[data-key="grossMargin"]');
  await sortTh.locator("button.yn-sort").click();
  const dir = await sortTh.getAttribute("aria-sort");
  await page.locator('label[for="yn-f-prelim"]').click();
  await expect(page.locator('th[data-key="grossMargin"]')).toHaveAttribute("aria-sort", dir!);
  await page.fill("#yn-f-text", "保守");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("保守");
  expect(new URL(page.url()).searchParams.get("f")).toBe("prelim");
  const count = await page.locator("table tbody tr[data-key]").count();
  await page.locator(".yn-row-link").first().click();
  await expect(page).toHaveURL(/\/contract\?/);
  await page.goBack();
  await expect(page.locator("#yn-f-text")).toHaveValue("保守");
  await expect(page.locator("#yn-f-prelim")).toBeChecked();
  await expect(page.locator('th[data-key="grossMargin"]')).toHaveAttribute("aria-sort", dir!);
  await expect(page.locator("table tbody tr[data-key]")).toHaveCount(count);
});

test("案件詳細: ID の前後の空白と大文字小文字の違いを許す", async ({ page }) => {
  await gotoPage(page, "/contract?id=c008%20");
  await expect(page.locator("h1")).toHaveText("こもれび出版 / 会員サイト保守");
  await expect(page.getByText("見つかりません")).toHaveCount(0);
});

test("スマホ幅ではヘッダを固定しない（画面の 1/4 を占めない）。PC 幅では固定する", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoPage(page, "/contracts?view=table");
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.evaluate(() => document.querySelector("#observablehq-header")!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => document.querySelector("#observablehq-header")!.getBoundingClientRect().top)).toBe(0);
});

test("「速報含む」のアイコンはフォントに頼らず円で描く", async ({ page }) => {
  await gotoPage(page, "/contracts?view=table");
  const icon = page.locator(".yn-icon-prelim").first();
  await expect(icon).toBeVisible();
  const box = (await icon.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(10);
  expect(box.height).toBeGreaterThanOrEqual(10);
});

test("スマホ幅のマスタ編集: 行を追加して表が右へスクロールしても、行のエラー文が見える", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("yojitsu-navi:masters-draft:v1"));
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoPage(page, "/masters");
  await page.getByRole("tab", { name: /組織/ }).click();
  await page.locator('button[data-fk="add:teams"]').click();
  const dlg = page.locator("dialog[open]");
  // 親組織に自分自身を指す ID を入れてエラーの行を作る（リーダー・親組織は候補から選ぶ欄なので、存在しない値は ID 欄で作る）
  await dlg.locator('[name="team_id"]').fill("NOPE");
  await dlg.locator('[name="name"]').fill("自分が親");
  await dlg.locator('input[type="hidden"][name="parent_team_id"]').evaluate((el: HTMLInputElement) => {
    el.value = "NOPE";
  });
  await dlg.locator('[data-role="submit"]').click();
  if (await page.locator("dialog[open] .yn-me-confirm").isVisible().catch(() => false)) await page.locator('dialog[open] [data-role="submit"]').click();
  const ul = page.locator(".yn-me-issue-row .yn-me-issues").first();
  await expect(ul).toContainText("NOPE");
  await page.locator(".yn-me-issue-row").first().evaluate((tr) => tr.closest(".yn-table-wrap")!.scrollTo({ left: 10000 }));
  const box = (await ul.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test("リソース計画のセルの編集欄を開いたまま狭い画面に変えても、画面内に収まり操作できる（モンキーテストで発見）", async ({ page }) => {
  await gotoPage(page, "/plan?team=T111");
  await page.locator('tr.yn-me-plan-row[data-member="M010"] [data-fk="plan:cell:M010:all:2027-01"]').click();
  const pop = page.locator("dialog.yn-plan-pop[open]");
  await expect(pop).toBeVisible();
  for (const width of [414, 1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(async () => {
      const box = (await pop.boundingBox())!;
      return box.x >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 801;
    }, { message: `${width}px` }).toBe(true);
  }
  await pop.locator("#yn-plan-pop-new").click();
  await expect(pop.locator("#yn-plan-pop-new")).toBeFocused();
});

test("リソース計画のセルの編集欄を開いたまま画面の高さを縮めても、ボタンが画面内に残る（モンキーテストで発見）", async ({ page }) => {
  await page.setViewportSize({ width: 828, height: 985 });
  await gotoPage(page, "/plan?team=T111");
  const btn = page.locator('[data-fk="plan:cell:M010:all:2027-01"]');
  await btn.scrollIntoViewIfNeeded();
  // セルが画面の下の方にある状態で開く
  await page.evaluate(() => window.scrollBy(0, -200));
  await btn.click();
  const pop = page.locator("dialog.yn-plan-pop[open]");
  await expect(pop).toBeVisible();
  for (const height of [626, 480, 985]) {
    await page.setViewportSize({ width: 828, height });
    // 置き直しは resize イベントの後（次のフレーム）なので、収まるまで待つ
    await expect.poll(async () => {
      const box = (await pop.boundingBox())!;
      return box.y >= 0 && box.y + box.height <= height + 1;
    }, { message: `${height}px` }).toBe(true);
  }
  await expect(pop.getByRole("button", { name: "反映" })).toBeInViewport();
});

// ---- リリース前の最終 QA（2026-10-29） ---------------------------------------------

test("一覧を下までスクロールして詳細を開き「戻る」と、元のスクロール位置に戻る（ページと表の中。§200）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoPage(page, "/contracts?view=table");
  const wrap = page.locator(".yn-data-table-wrap").first();
  await expect(wrap.locator("tbody tr").first()).toBeVisible();
  // ページを表まで送り、表の中も下へ送る
  await wrap.evaluate((el) => el.scrollIntoView());
  await wrap.evaluate((el) => (el.scrollTop = 1200));
  await expect.poll(() => wrap.evaluate((el) => Math.round(el.scrollTop))).toBeGreaterThan(1100);
  const page0 = await page.evaluate(() => Math.round(scrollY));
  const inner0 = await wrap.evaluate((el) => Math.round(el.scrollTop));
  await page.waitForTimeout(300);
  // 見えている行の案件を開く（クリック前に要素へスクロールさせない）
  const link = page.locator(".yn-row-link").nth(30);
  await link.evaluate((a) => (a as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/contract\?/);
  await page.goBack();
  await expect(page.locator("table tbody tr[data-key]").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => Math.round(scrollY)), { timeout: 10_000 }).toBeGreaterThan(page0 - 50);
  await expect.poll(() => page.locator(".yn-data-table-wrap").first().evaluate((el) => Math.round(el.scrollTop)), { timeout: 10_000 }).toBeGreaterThan(inner0 - 50);
});

test("マスタ編集の「＋ 変更」では対象の ID を変えられない（変えると別人の行になるため）", async ({ page }) => {
  await gotoPage(page, "/masters");
  await page.getByRole("button", { name: /^佐藤 健一 の変更を追加/ }).first().click();
  const d = page.locator("dialog.yn-me-dialog[open]");
  // 変えられない欄は入力欄にせず値だけ（§194）
  await expect(d.locator("#yn-me-f-member_id")).toHaveAttribute("type", "hidden");
  await expect(d.locator(".yn-me-fixed")).toContainText("M001");
  await expect(d.locator("#yn-me-f-member_id-hint")).toHaveText("変更の追加では変えられません");
  // 所属チームは名前で選ぶ欄なので「英数字の ID」の注記は出さない
  await expect(d.locator("#yn-me-f-team_id-hint")).toHaveText("");
  await d.locator("#yn-me-f-title").selectOption("部長");
  await d.locator('[data-role="submit"]').click();
  if (await d.isVisible()) await d.locator('[data-role="submit"]').click();
  await expect(page.locator(".yn-me-diff-table")).toContainText("M001");
  await expect(page.locator(".yn-me-diff-table")).toContainText("部長");
});

test("色付きの値（消化率超過など）のボタンも、読み上げ名に値が入る", async ({ page }) => {
  await gotoPage(page, "/contracts?view=table");
  const labels = await page.locator('tbody td button[aria-label*="消化率"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  expect(labels.length).toBeGreaterThan(0);
  for (const l of labels) expect(l).toMatch(/^消化率 -?[\d.,]+% の計算根拠を表示$|^消化率 — の計算根拠を表示$/);
});

test("スマホ幅の計算根拠: 長い案件名は折り返し、表の横幅を広げすぎない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoPage(page, "/contract?id=C160");
  await page.locator('button[aria-label*="計算根拠"]').first().click();
  const cell = page.locator("dialog[open] .yn-bd-section table tbody td").first();
  await expect(cell).toBeVisible();
  const w = await cell.evaluate((td) => td.getBoundingClientRect().width);
  expect(w).toBeLessThan(260);
});

test("計算根拠の表: 長い案件名は「…」で他の列の見出しを潰さず、表は幅いっぱい。横スクロールしても先頭列は見出しと本文がそろって固定される", async ({ page }) => {
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoPage(page, "/contract?id=C160");
    await page.locator('button[aria-label*="計算根拠"]').first().click();
    const wrap = page.locator("dialog[open] .yn-bd-section .yn-table-wrap").first();
    const first = wrap.locator("tbody td").first();
    await expect(first).toBeVisible();
    // 全文は title。幅は上限まで（他の列の見出しが見える）
    await expect(first).toHaveAttribute("title", /シングルサインオン連携基盤の維持管理業務/);
    if (width === 768) expect(await first.evaluate((td) => td.getBoundingClientRect().width)).toBeLessThanOrEqual(300);
    const heads = await wrap.locator("thead th").evaluateAll((ths) => ths.map((th) => th.getBoundingClientRect().width));
    for (const hw of heads) expect(hw).toBeGreaterThan(20);
    // 1280px は横スクロール無し。狭い幅で横に送っても、先頭列の見出しと本文は同じ位置に固定
    const [sw, cw] = await wrap.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    if (width === 1280) {
      expect(sw).toBeLessThanOrEqual(cw);
      // 表はダイアログの幅いっぱい（余った幅は案件名の列へ）
      expect(await wrap.locator("table").evaluate((t) => t.getBoundingClientRect().width)).toBeGreaterThanOrEqual(cw - 2);
    }
    else {
      await wrap.evaluate((el) => (el.scrollLeft = 200));
      const x = async (sel: string) => wrap.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().left));
      expect(await x("tbody td")).toBe(await x("thead th"));
      // 2 列目の見出しは先頭列の右に見えている（重ならない）
      const firstRight = await wrap.locator("thead th").first().evaluate((el) => el.getBoundingClientRect().right);
      const visibleHead = await wrap.locator("thead th").evaluateAll((ths, r) => ths.slice(1).some((th) => th.getBoundingClientRect().left >= r - 1), firstRight);
      expect(visibleHead).toBe(true);
    }
    await page.keyboard.press("Escape");
  }
});

test("案件一覧の Excel: 見出しに同じ名前の列が無い（顧客 / 案件・顧客・案件）", async ({ page }) => {
  await gotoPage(page, "/contracts?view=table");
  const dl = page.waitForEvent("download");
  await page.locator(".yn-export").first().click();
  const d = await dl;
  const wb = XLSX.readFile((await d.path())!);
  const aoa = XLSX.utils.sheet_to_json<Array<string | number | null>>(wb.Sheets[wb.SheetNames[0]!]!, { header: 1, defval: null });
  const header = aoa.find((r) => r.includes("案件ID"))!;
  expect(header[0]).toBe("顧客 / 案件");
  expect(new Set(header).size).toBe(header.length);
});

test("計画も実績も無い期間のメンバーでは、差額に「計画どおり」と出さない", async ({ page }) => {
  // M122 は 2026-04 に退職（今年度は計画も実績も無い）
  await gotoPage(page, "/member?id=M122");
  const tile = page.locator(".yn-kpi").filter({ hasText: "差額" }).first();
  await expect(tile).toBeVisible();
  await expect(tile).not.toContainText("計画どおり");
});

test("姓と名の間に空白の無い検索でも当たる（メンバー別・リソース計画。§200）", async ({ page }) => {
  await gotoPage(page, "/members");
  await page.locator("#yn-m-text").fill("中村拓也");
  await expect(page.locator("main .yn-table tbody tr", { hasText: "中村 拓也" }).first()).toBeVisible();
  await gotoPage(page, "/plan");
  await page.locator("#yn-me-plan-q").fill("中村拓也");
  await expect(page.locator("main tbody tr", { hasText: "中村 拓也" }).first()).toBeVisible();
});

test("新しいメンバーにもうある社員番号を入れると、追加せず欄の下に知らせる（§200）", async ({ page }) => {
  await gotoPage(page, "/masters");
  await page.getByRole("button", { name: "＋ 新しいメンバー" }).click();
  await page.locator("#yn-me-f-member_id").fill("M010");
  await page.locator("#yn-me-f-name").fill("テスト 太郎");
  await page.locator("dialog[open] button[type=submit]").click();
  await expect(page.locator("dialog[open] .yn-me-field-err", { hasText: "M010" })).toBeVisible();
  await expect(page.locator("dialog[open]")).toBeVisible();
});

test("見つからない ID のパンくずに ID を出さない（§200）", async ({ page }) => {
  for (const [path, id] of [["/contract?id=ZZ999", "ZZ999"], ["/member?id=ZZ998", "ZZ998"], ["/team?id=ZZ997", "ZZ997"]] as const) {
    await gotoPage(page, path);
    await expect(page.locator(".yn-crumbs [aria-current=page]")).toBeVisible();
    await expect(page.locator(".yn-crumbs")).not.toContainText(id);
  }
});

test("データ確認: 未紐付けの作業時間のタイルのグループ数は、同じ名前の節の件数と同じ（契約期間外は別の節。§200）", async ({ page }) => {
  await gotoPage(page, "/data-check");
  const tile = page.locator(".yn-kpi", { hasText: "未紐付けの作業時間" }).first();
  const groups = Number((await tile.innerText()).match(/(\d+) グループ/)?.[1]);
  const head = page.locator("section.yn-fold .yn-fold-head", { has: page.locator(".yn-fold-toggle", { hasText: /^未紐付けの作業時間$/ }) });
  await expect(head).toContainText(`${groups} 件`);
});

test("長い表は枠を画面の高さに収め、表の中でスクロールしても見出しが見える（§200）", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await gotoPage(page, "/members");
  const wrap = page.locator(".yn-data-table-wrap").first();
  await expect(wrap.locator("tbody tr").first()).toBeVisible();
  const r = await wrap.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const th = el.querySelector("thead th")!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { scrolled: el.scrollTop > 0, fits: box.height <= innerHeight, gap: Math.abs(th.top - box.top) };
  });
  expect(r).toMatchObject({ scrolled: true, fits: true });
  expect(r.gap).toBeLessThan(4);
});
