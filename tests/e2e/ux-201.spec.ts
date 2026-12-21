/**
 * 操作性の改善（SPEC §201）
 * - ヘッダーの全体検索（「/」・Ctrl+K、期間・チームに関係なく、終わった案件に印、Enter で詳細へ）。検索欄・履歴（§202）
 * - 詳細画面の節の目次（固定・押すとその節へ）
 * - 全体サマリーの「超過見込みの案件 n件」から一覧へ
 * - 月次推移の棒を押すとその月の内訳
 * - 未申請の変更の帯・変更内容の「元に戻す」・新メンバーの組織の自動入力・1.0 人月超の注意
 * - データ確認の「紐付け先を選ぶ」→ 作業時間の紐付け（mapping.csv）の変更・「メンバーに登録」・ベルからの「その人の分だけ」
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, pickComboValue, useDarkTheme, usePlanFiscalYear } from "./helpers/app.js";
import { AS_OF } from "./constants.js";

test.beforeEach(async ({ page }) => {
  await usePlanFiscalYear(page, AS_OF);
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
    sessionStorage.removeItem("yojitsu-navi:plan-cell-scope");
  });
});

const search = (page: Page) => page.locator("dialog.yn-gs[open]");

test.describe("ヘッダーの全体検索", () => {
  // 広い画面はヘッダーの検索欄、狭い画面（639px 以下）は虫めがねのボタンで開くダイアログ（§202）
  const field = (page: Page) => page.locator(".yn-search-box").getByRole("combobox");
  const pop = (page: Page) => page.locator(".yn-gs-pop");

  test("「/」で欄へ、案件名で探して Enter で案件詳細へ。終わった案件には印", { tag: "@smoke" }, async ({ page }) => {
    await gotoPage(page, "/contracts");
    await page.keyboard.press("/");
    await expect(field(page)).toBeFocused();
    await field(page).fill("倉庫管理システム保守");
    const options = pop(page).locator(".yn-gs-item");
    await expect(options.first()).toBeVisible();
    // 更新前後の同じ名前の案件は期間で見分け、終わった方は印付きで後ろ
    await expect(pop(page)).toContainText("2026年4月〜2027年3月");
    await expect(pop(page).locator(".yn-gs-item", { hasText: "2025年4月〜2026年3月" })).toContainText("契約終了");
    await expect(options.first()).not.toContainText("契約終了");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/contract\?id=C002/);
  });

  test("Ctrl+K でも欄へ。Esc で一覧を閉じる。入力欄で「/」を打っても移らない。人・チームも探せる", async ({ page }) => {
    await gotoPage(page, "/members");
    await page.keyboard.press("Control+k");
    await expect(field(page)).toBeFocused();
    await field(page).fill("中村");
    await expect(pop(page).locator(".yn-gs-head", { hasText: "メンバー" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pop(page)).toBeHidden();
    await field(page).fill("インフラ保守");
    await expect(pop(page).locator(".yn-gs-head", { hasText: "チーム" })).toBeVisible();
    await pop(page).locator(".yn-gs-item", { hasText: "インフラ保守チーム" }).first().click();
    await expect(page).toHaveURL(/\/team\?id=/);
    // 入力欄の中の「/」は文字として入る
    const input = page.locator("input.yn-input").first();
    if (await input.count()) {
      await input.focus();
      await page.keyboard.press("/");
      await expect(field(page)).not.toBeFocused();
    }
  });

  test("選んだ項目は履歴に残り、欄が空のとき最近の順で出る。「履歴を消す」で消える", async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("__h")) {
        sessionStorage.setItem("__h", "1");
        localStorage.removeItem("yojitsu-navi:search-history");
      }
    });
    await gotoPage(page, "/members");
    await field(page).click();
    await expect(pop(page)).toBeHidden();
    await field(page).fill("インフラ保守");
    await pop(page).locator(".yn-gs-item", { hasText: "インフラ保守チーム" }).first().click();
    await expect(page).toHaveURL(/\/team\?id=/);
    await field(page).click();
    await field(page).fill("倉庫管理システム保守");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/contract\?id=C002/);
    await field(page).click();
    const items = pop(page).locator(".yn-gs-item");
    await expect(pop(page).locator(".yn-gs-head")).toContainText("最近見たもの");
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText("倉庫管理システム保守");
    await expect(items.nth(1)).toContainText("インフラ保守チーム");
    // ↓ と Enter で履歴から開ける（履歴は選んでいない状態から始まる）
    await expect(items.first()).not.toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(items.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/team\?id=/);
    await field(page).click();
    await expect(pop(page).locator(".yn-gs-item").first()).toContainText("インフラ保守チーム");
    await pop(page).getByRole("button", { name: "履歴を消す" }).click();
    await expect(pop(page)).toBeHidden();
    await expect(field(page)).toBeFocused();
  });

  test("ヘッダーに入りきらない幅では欄を縮め、押すと広がる（ヘッダーの段を増やさない）", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await gotoPage(page, "/contract?id=C002");
    const box = page.locator(".yn-search-box");
    await expect(box).toHaveClass(/is-compact/);
    const before = (await field(page).boundingBox())!.width;
    await field(page).click();
    await expect.poll(async () => (await field(page).boundingBox())!.width).toBeGreaterThan(before + 100);
    await field(page).fill("倉庫");
    await expect(pop(page).locator(".yn-gs-item").first()).toBeVisible();
    // 広い幅・単位の切り替えが無い画面は縮めない
    await page.setViewportSize({ width: 1440, height: 800 });
    await gotoPage(page, "/members");
    await expect(page.locator(".yn-search-box")).not.toHaveClass(/is-compact/);
    await expect(page.getByRole("button", { name: "検索（/）" })).toBeHidden();
  });

  for (const width of [640, 700, 768]) {
    test(`${width}px: 縮めた欄を広げても、欄と一覧が画面の左にはみ出さない。離れると文字を虫めがねに重ねない`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await gotoPage(page, "/");
      await expect(page.locator(".yn-search-box")).toHaveClass(/is-compact/);
      await field(page).click();
      await field(page).fill("倉庫");
      await expect(pop(page).locator(".yn-gs-item").first()).toBeVisible();
      const f = (await field(page).boundingBox())!;
      const p = (await pop(page).boundingBox())!;
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.width).toBeLessThanOrEqual(width);
      // 見出しを押しても一覧は閉じない
      await pop(page).locator(".yn-gs-head").first().click();
      await expect(pop(page)).toBeVisible();
      await expect(field(page)).toBeFocused();
      await page.mouse.click(width - 20, 760);
      await expect(pop(page)).toBeHidden();
      expect(await field(page).evaluate((el) => getComputedStyle(el).color)).toBe("rgba(0, 0, 0, 0)");
    });
  }

  test("右上にボタンが後から足されても測り直す。スマホでは右上のボタンは右端に寄る", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoPage(page, "/members");
    const box = page.locator(".yn-search-box");
    await expect(box).not.toHaveClass(/is-compact/);
    await page.evaluate(() => {
      const b = document.createElement("button");
      b.textContent = "今月の残り 000.0 時間 あと 00 日";
      b.style.cssText = "white-space:nowrap;min-width:420px";
      document.querySelector(".yn-tools")!.prepend(b);
    });
    await expect(box).toHaveClass(/is-compact/);
    await page.setViewportSize({ width: 390, height: 800 });
    await gotoPage(page, "/settings");
    const pos = await page.evaluate(() => {
      const t = document.querySelector(".yn-more-btn")!.getBoundingClientRect();
      return { right: t.right, vw: document.documentElement.clientWidth };
    });
    expect(pos.vw - pos.right).toBeLessThan(24);
  });

  test("読み込みを待つ間に欄を離れたら、一覧を後から開かない", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    await page.route("**/data/search.json", async (route) => {
      await gate;
      await route.continue();
    });
    await gotoPage(page, "/members");
    await field(page).click();
    await field(page).fill("倉庫");
    await page.locator("#observablehq-main h1").click();
    release();
    await page.waitForResponse("**/data/search.json").catch(() => {});
    await page.waitForTimeout(300);
    await expect(pop(page)).toBeHidden();
  });

  test("履歴は行の「×」と Delete で 1 件ずつ消せる（一覧は開いたまま）", async ({ page }) => {
    const seed = ["倉庫管理システム保守", "基幹システム保守", "人事システム保守"].map((main, i) => ({ kind: "contract", href: `./contract?id=C00${i + 2}`, main, sub: "" }));
    await page.addInitScript((list) => {
      if (!sessionStorage.getItem("__h")) {
        sessionStorage.setItem("__h", "1");
        localStorage.setItem("yojitsu-navi:search-history", JSON.stringify(list));
      }
    }, seed);
    await page.setViewportSize({ width: 1440, height: 800 });
    await gotoPage(page, "/members");
    await field(page).click();
    const items = pop(page).locator(".yn-gs-item");
    await expect(items).toHaveCount(3);
    await pop(page).getByRole("button", { name: "基幹システム保守 を履歴から消す" }).click();
    await expect(items).toHaveCount(2);
    await expect(pop(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expect(page).toHaveURL(/\/members/);
    // ↑↓ で選んで Delete。消したあとは同じ位置の行を選ぶ
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Delete");
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText("人事システム保守");
    await expect(items.first()).toHaveAttribute("aria-selected", "true");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("yojitsu-navi:search-history")!).map((h: { main: string }) => h.main))).toEqual(["人事システム保守"]);
    // 文字を入れているときの Delete は文字の削除（履歴は消さない）
    await page.keyboard.press("Delete");
    await expect(pop(page)).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("yojitsu-navi:search-history"))).toBeNull();
  });

  test("狭い画面は虫めがねのボタンでダイアログ。履歴もそこに出る", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.addInitScript(() => localStorage.setItem("yojitsu-navi:search-history", JSON.stringify([{ kind: "contract", href: "./contract?id=C002", main: "倉庫管理システム保守", sub: "青葉物流" }])));
    await gotoPage(page, "/");
    await expect(page.locator(".yn-search-box")).toBeHidden();
    await page.getByRole("button", { name: "検索（/）" }).click();
    const d = search(page);
    await expect(d.getByRole("combobox")).toBeFocused();
    await expect(d.locator(".yn-gs-item").first()).toContainText("倉庫管理システム保守");
    // × はタップしやすい大きさで、押すと消える（ダイアログは開いたまま）
    const x = d.locator(".yn-gs-del").first();
    expect((await x.boundingBox())!.width).toBeGreaterThanOrEqual(28);
    await x.click();
    await expect(d.locator(".yn-gs-item")).toHaveCount(0);
    await expect(d.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search(page)).toHaveCount(0);
    await page.keyboard.press("/");
    await expect(search(page)).toBeVisible();
  });

  test("390px・ダークで横にはみ出さない", async ({ page }) => {
    await useDarkTheme(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await gotoPage(page, "/");
    await page.getByRole("button", { name: "検索（/）" }).click();
    const d = search(page);
    await d.getByRole("combobox").fill("保守");
    await expect(d.locator(".yn-gs-item").first()).toBeVisible();
    const box = await d.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  });
});

test("詳細画面の節の目次: 見出しが並び、押すとその節へ。スクロールしても残る", async ({ page }) => {
  await gotoPage(page, "/contract?id=C002");
  const nav = page.getByRole("navigation", { name: "このページの節" });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("link")).not.toHaveCount(0);
  await nav.getByRole("link", { name: "月ごとの予実" }).click();
  await expect(page.locator("h2.yn-section-title", { hasText: "月ごとの予実" })).toBeInViewport();
  await expect(nav).toBeInViewport();
  for (const path of ["/team?id=T111", "/member?id=M010"]) {
    await gotoPage(page, path);
    await expect(page.getByRole("navigation", { name: "このページの節" }).getByRole("link")).not.toHaveCount(0);
  }
});

test("全体サマリーの「超過見込みの案件 n件」を押すと、下の一覧へ", async ({ page }) => {
  await gotoPage(page, "/");
  const chip = page.locator("a.yn-chip-link", { hasText: "超過見込み" });
  if ((await chip.count()) === 0) test.skip(true, "このデータには超過見込みの案件が無い");
  await chip.click();
  await expect(page).toHaveURL(/#deficit-contracts$/);
  await expect(page.locator("#deficit-contracts")).toBeInViewport();
});

test("顧客詳細・チーム詳細の件数を押すと、その超過見込みの案件だけ（件数と一覧の数が合う）", async ({ page }) => {
  await gotoPage(page, "/customers");
  const hrefs = await page.locator("a[href*='customer?key=']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  let checked = 0;
  for (const href of hrefs) {
    await gotoPage(page, "/" + href!.replace(/^\.\//, ""));
    const chip = page.locator("a.yn-chip-link", { hasText: "超過見込み" });
    if ((await chip.count()) === 0) continue;
    const n = Number((await chip.first().innerText()).match(/(\d+)\s*件/)?.[1]);
    await expect(chip.first()).toHaveAttribute("href", /customer=/);
    await expect(chip.first()).not.toHaveAttribute("href", /[?&]q=/);
    await chip.first().click();
    await expect(page.locator(".yn-table tbody tr")).toHaveCount(n);
    if (++checked >= 3) break;
  }
  if (!checked) test.skip(true, "このデータには超過見込みの案件がある顧客が無い");
  // チーム詳細も同じ
  await gotoPage(page, "/teams?view=table");
  const teams = await page.locator("a[href*='team?id=']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  for (const href of teams.slice(0, 20)) {
    await gotoPage(page, "/" + href!.replace(/^\.\//, ""));
    const chip = page.locator("a.yn-chip-link", { hasText: "超過見込み" });
    if ((await chip.count()) === 0) continue;
    const n = Number((await chip.first().innerText()).match(/(\d+)\s*件/)?.[1]);
    await chip.first().click();
    await expect(page.locator(".yn-table tbody tr")).toHaveCount(n);
    break;
  }
});

test("案件詳細の月次推移: 棒を押すとその月の実績の内訳", async ({ page }) => {
  await gotoPage(page, "/contract?id=C002");
  const plot = page.locator(".yn-chart-pickable").first();
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  await plot.click({ position: { x: box.width * 0.12, y: box.height * 0.6 } });
  const d = page.locator("dialog[open]");
  await expect(d).toContainText("実績の計算根拠");
  await expect(d).toContainText("2026年4月");
});

test.describe("マスタ編集", () => {
  test("未申請の変更の帯: 件数と申請・取り消し。「元に戻す」で 1 件ずつ取り消すと帯が消える", async ({ page }) => {
    await gotoPage(page, "/masters?view=holidays");
    await page.getByRole("button", { name: "＋ 新しい祝日" }).click();
    const d = page.getByRole("dialog");
    await d.locator('[name="date"]').fill("2027-08-13");
    await d.locator('[name="name"]').fill("夏季休暇");
    await d.getByRole("button", { name: /追加/ }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /祝日/ })).toContainText("変更 1");
    await page.evaluate(() => scrollTo(0, 0));
    const bar = page.locator(".yn-me-bar");
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("未申請の変更 1 件");
    await bar.getByRole("button", { name: "内容を見る" }).click();
    await expect(page.locator('[data-fk="diff:heading"]')).toBeFocused();
    await page.locator(".yn-me-undo").first().click();
    await expect(page.locator(".yn-me-diff-table")).toHaveCount(0);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(bar).toBeHidden();
  });

  test("新しいメンバー: 所属チームを選ぶと事業本部・部・課が入る（直せる）", async ({ page }) => {
    await gotoPage(page, "/masters");
    await page.getByRole("button", { name: "＋ 新しいメンバー" }).click();
    const d = page.getByRole("dialog");
    await pickComboValue(d.locator("#yn-me-f-team_id"), "T111");
    const dept = d.locator('[name="department"]');
    await expect(dept).not.toHaveValue("");
    await dept.fill("手で直した部");
    await expect(dept).toHaveValue("手で直した部");
  });

  test("リソース計画: 1 つの作業に 1.0 人月を超えて入れると注意（止めない）", async ({ page }) => {
    await gotoPage(page, "/plan?team=T111");
    await page.locator('[data-fk="plan:cell:M010:all:2026-11"]').click();
    const p = page.locator("dialog.yn-plan-pop[open]");
    await p.locator("#yn-plan-pop-0").fill("1.5");
    await expect(p.locator(".yn-plan-pop-big")).toContainText("1.0 人月を超えています");
    await expect(p.locator("#yn-plan-pop-0")).toHaveClass(/is-big/);
    await p.locator("#yn-plan-pop-0").fill("0.5");
    await expect(p.locator(".yn-plan-pop-big")).toBeEmpty();
  });
});

test.describe("データ確認の対応", () => {
  test("未紐付けの「紐付け先を選ぶ」→ 案件を選ぶと、作業時間の紐付けが変更内容に入る", { tag: "@smoke" }, async ({ page }) => {
    await gotoPage(page, "/data-check");
    const link = page.locator("a.yn-row-action", { hasText: "紐付け先を選ぶ" }).first();
    if ((await link.count()) === 0) test.skip(true, "このデータには紐付けルールの無い作業時間が無い");
    await link.click();
    await expect(page).toHaveURL(/\/masters\?view=contracts&link=1/);
    const d = page.getByRole("dialog");
    await expect(d).toContainText("作業時間の紐付け先を選ぶ");
    await expect(d.locator("[data-role=confirm-link]")).toBeDisabled();
    await pickComboValue(d.locator("#yn-me-link-project"));
    await d.locator("[data-role=confirm-link]").click();
    const diff = page.locator(".yn-me-diff-slot");
    await expect(diff).toContainText("作業時間の紐付け");
    await expect(diff).toContainText("追加");
    await expect(page.locator('[data-fk="diff:heading"]')).toBeFocused();
  });

  test("マスタに無い人の「メンバーに登録」は社員番号・氏名を入れて開く", async ({ page }) => {
    await gotoPage(page, "/data-check");
    const link = page.locator("a.yn-row-action", { hasText: "メンバーに登録" }).first();
    if ((await link.count()) === 0) test.skip(true, "このデータにはマスタに無い人がいない");
    const href = (await link.getAttribute("href"))!;
    const id = new URL(href, "http://x/").searchParams.get("member_id")!;
    await link.click();
    const d = page.getByRole("dialog");
    await expect(d.locator('[name="member_id"]')).toHaveValue(id);
  });

  test("?member= でその人の分だけ出し、「すべて表示」で戻る", async ({ page }) => {
    await gotoPage(page, "/data-check?member=M010#dc-unmapped");
    const note = page.locator(".yn-filter-note").first();
    await expect(note).toContainText("さんの分だけ");
    await note.getByRole("link", { name: "すべて表示" }).click();
    await expect(page).not.toHaveURL(/member=/);
    await expect(page.locator(".yn-filter-note")).toHaveCount(0);
  });
});

test("詳細画面の節の目次: 単位を切り替えて描き直しても、前の目次のスクロールの監視が残らない（§209）", async ({ page }) => {
  // window の scroll の登録と解除を数える
  await page.addInitScript(() => {
    const w = window as unknown as { __scrollNet: number };
    w.__scrollNet = 0;
    const add = window.addEventListener.bind(window);
    const rem = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, fn: EventListener, o?: AddEventListenerOptions) => {
      if (type === "scroll") w.__scrollNet++;
      return add(type, fn, o);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, fn: EventListener, o?: EventListenerOptions) => {
      if (type === "scroll") w.__scrollNet--;
      return rem(type, fn, o);
    }) as typeof window.removeEventListener;
  });
  await gotoPage(page, "/contract?id=C002");
  await expect(page.locator(".yn-section-nav a").first()).toBeVisible();
  const net = () => page.evaluate(() => (window as unknown as { __scrollNet: number }).__scrollNet);
  const before = await net();
  const units = await page.locator("#yn-filter-unit option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  for (let i = 0; i < 8; i++) {
    await page.selectOption("#yn-filter-unit", units[(i + 1) % units.length]!);
    await expect(page.locator(".yn-section-nav a").first()).toBeVisible();
  }
  // スクロールせずに描き直しを重ねても、登録は増えない
  expect(await net()).toBe(before);
});
