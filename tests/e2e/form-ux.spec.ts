/**
 * 登録・修正の画面（SPEC §194）
 * - 欄を決める順のまとまりに分ける（案件: どの案件か → 期間と実行予算 → 担当と資料）。新しい案件の案件ID は下の行に値だけ
 * - 変更の追加: いつから（適用開始日）が先頭、変えられない欄は値だけ、変えた欄に印と変更前の値
 * - 必須は「必須」の札、入力もれは欄の下にも出す。ボタンは下に固定
 * - 入力したあとに Esc・キャンセルで閉じるときは破棄してよいか確かめる（何も変えていなければそのまま閉じる）
 * - 組織は文字で探して選ぶ。区分に英語を出さない。金額は 3 桁ごとのカンマ（CSV はカンマなし）
 * - 390px・ダークで横にはみ出さない
 */
import { test, expect, gotoPage, useDarkTheme } from "./helpers/app.js";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

const dialog = (page: import("@playwright/test").Page) => page.locator("dialog.yn-me-dialog[open]");

test("新しい案件: まとまりの順に並び、案件ID は下の行に値だけ。入力もれは欄の下に出る", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  await page.locator('[data-fk="add:contracts"]').click();
  await page.locator('dialog[open] [data-role="manual"]').click();
  const d = dialog(page);
  await expect(d.locator(".yn-me-fgroup-title")).toHaveText([/^どの案件か/, /^期間と実行予算/, /^担当と資料/]);
  // 各まとまりの欄
  const cols = async (i: number) => d.locator(".yn-me-fgroup").nth(i).locator(".yn-me-field").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.col));
  expect((await cols(0)).filter((c) => c !== "project_id")).toEqual(["customer_name", "project_name"]);
  expect(await cols(1)).toEqual(["start_date", "end_date", "total_amount", "profit_amount"]);
  expect((await cols(2))[0]).toBe("team_id");
  expect(await cols(2)).toContain("note");
  // 案件ID は入力欄ではなく下の行に
  await expect(d.locator(".yn-me-foot-note")).toHaveText(/^案件ID C\d{3}$/);
  await expect(d.locator('#yn-me-f-contract_id[type="hidden"]')).toHaveValue(/^C\d{3}$/);
  // 必須は札、補足は欄の下に出さない（見出しの「?」へ）
  await expect(d.locator('label[for="yn-me-f-customer_name"] .yn-me-req')).toHaveText("必須");
  expect(await d.locator(".yn-me-field-hint").evaluateAll((els) => els.every((e) => e.classList.contains("visually-hidden")))).toBe(true);
  await expect(d.locator(".yn-me-fgroup").nth(1).locator(".yn-tip-btn")).toHaveCount(1);
  // 入力もれ: 欄の下に「入力してください」、入れると消える
  await d.locator('[data-role="submit"]').click();
  await expect(d.locator(".yn-me-field[data-col=project_name] .yn-me-field-err")).toHaveText("入力してください");
  await expect(d.locator(".yn-me-form-msg")).toContainText("入力してください");
  await d.locator("#yn-me-f-project_name").fill("テスト保守");
  await expect(d.locator(".yn-me-field[data-col=project_name] .yn-me-field-err")).toHaveCount(0);
  // 金額は離れるとカンマ付きで見せる
  await d.locator("#yn-me-f-total_amount").fill("1200000");
  await d.locator("#yn-me-f-total_amount").blur();
  await expect(d.locator("#yn-me-f-total_amount")).toHaveValue("1,200,000");
});

test("閉じる前に確かめる: 何も変えていなければそのまま、入力があれば「入力に戻る」「破棄して閉じる」", async ({ page }) => {
  await gotoPage(page, "/masters?view=holidays");
  await page.locator('[data-fk="add:holidays"]').click();
  const d = dialog(page);
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);
  await page.locator('[data-fk="add:holidays"]').click();
  await d.locator("#yn-me-f-name").fill("テストの休み");
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
  await expect(d.locator(".yn-me-foot-ask")).toContainText("入力した内容を破棄しますか");
  await d.getByRole("button", { name: "入力に戻る" }).click();
  await expect(d.locator("#yn-me-f-name")).toHaveValue("テストの休み");
  await d.getByRole("button", { name: "キャンセル" }).click();
  await d.getByRole("button", { name: "破棄して閉じる" }).click();
  await expect(d).toHaveCount(0);
});

test("メンバーの変更の追加: いつからが先頭、社員番号・氏名は値だけ、変えた欄に印と変更前の値。区分に英語を出さない", async ({ page }) => {
  await gotoPage(page, "/masters?view=members");
  await page.locator('[data-fk^="next:"]').first().click();
  const d = dialog(page);
  // 先頭は適用開始日
  await expect(d.locator(".yn-me-fields > *").first()).toHaveClass(/yn-me-when/);
  await expect(d.locator(".yn-me-when label")).toContainText("適用開始日");
  // 社員番号・氏名は入力欄にしない（値だけ）
  await expect(d.locator(".yn-me-fixed")).toContainText("社員番号");
  await expect(d.locator('#yn-me-f-member_id[type="hidden"]')).toHaveCount(1);
  await expect(d.locator('input[type="text"]#yn-me-f-name')).toHaveCount(0);
  // 区分は日本語だけ
  await expect(d.locator("#yn-me-f-kind option")).toHaveText(["社員", "パートナー"]);
  // 変えた欄に印、戻すと消える
  const field = d.locator(".yn-me-field[data-col=title]");
  const before = await d.locator("#yn-me-f-title").inputValue();
  const other = await d.locator("#yn-me-f-title option").evaluateAll((os, b) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v !== "" && v !== b)!, before);
  await d.locator("#yn-me-f-title").selectOption(other);
  await expect(field).toHaveClass(/is-changed/);
  await expect(field.locator(".yn-me-was")).toContainText(`変更前 ${before || "（なし）"}`);
  await d.locator("#yn-me-f-title").selectOption(before);
  await expect(field).not.toHaveClass(/is-changed/);
  await expect(field.locator(".yn-me-was")).toHaveCount(0);
});

test("組織は文字で探して選ぶ（木の順・上位の名前でも探せる）", async ({ page }) => {
  await gotoPage(page, "/masters?view=members");
  await page.locator('[data-fk^="next:"]').first().click();
  const d = dialog(page);
  const input = d.locator("#yn-me-f-team_id");
  await expect(input).toHaveAttribute("role", "combobox");
  await input.click();
  const list = d.locator("#yn-me-f-team_id-listbox");
  await expect(list).toBeVisible();
  // 子は親より字下げされる
  const depths = await list.locator("li").evaluateAll((lis) => lis.map((li) => (li as HTMLElement).style.getPropertyValue("--depth")).filter(Boolean));
  expect(depths.length).toBeGreaterThan(0);
  await input.fill("保守チーム");
  const first = list.locator('[role="option"]').first();
  await expect(first).toBeVisible();
  const value = await first.getAttribute("data-value");
  await first.click();
  await expect(d.locator('input[type="hidden"][name="team_id"]')).toHaveValue(value!);
  await expect(d.locator(".yn-me-field[data-col=team_id]")).toHaveClass(/is-changed/);
});

for (const width of [390, 1280]) {
  test(`幅 ${width}px・ダーク: 新しい案件の画面が横にはみ出さず、ボタンが見えている`, async ({ page }) => {
    await useDarkTheme(page);
    await page.setViewportSize({ width, height: 700 });
    await gotoPage(page, "/masters?view=contracts");
    await page.locator('[data-fk="add:contracts"]').click();
    await page.locator('dialog[open] [data-role="manual"]').click();
    const d = dialog(page);
    await expect(d.getByRole("button", { name: "追加する" })).toBeInViewport();
    const overflow = await d.locator(".yn-dialog-body").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("新しい案件はまず正式な案件から探す（§196）: 未登録の正式な案件を選ぶと顧客名・案件名の入った登録へ。無ければ「正式な案件に無い案件として入力」", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/masters?view=contracts");
  await page.locator('[data-fk="add:contracts"]').click();
  const d = dialog(page);
  await expect(d.locator(".yn-dialog-title")).toHaveText("＋ 新しい案件");
  const input = d.locator("#yn-me-official-pick");
  await expect(input).toBeFocused();
  const list = d.locator("#yn-me-official-pick-listbox");
  await expect(list).toBeVisible();
  // 候補はまだ案件に結び付いていない正式な案件だけ
  const first = list.locator('[role="option"]').first();
  const name = (await first.locator(".yn-combo-label").innerText()).trim();
  await first.click();
  // 登録の画面: 正式な案件・顧客名・案件名が入っている（顧客名・案件名は正式な値で変えられない）
  await expect(d.locator(".yn-me-fgroup-title").first()).toHaveText(/^どの案件か/);
  await expect(d.locator("#yn-me-f-project_name")).toHaveValue(name);
  await expect(d.locator("#yn-me-f-project_name")).toBeDisabled();
  await expect(d.locator('input[type="hidden"][name="project_id"]')).not.toHaveValue("");
  // 閉じて、正式な案件に無い案件として入力
  await page.keyboard.press("Escape");
  if (await d.locator('[data-role="discard"]').isVisible().catch(() => false)) await d.locator('[data-role="discard"]').click();
  await page.locator('[data-fk="add:contracts"]').click();
  await d.locator('[data-role="manual"]').click();
  await expect(d.locator("#yn-me-f-project_name")).toHaveValue("");
  await expect(d.locator("#yn-me-f-project_name")).toBeEnabled();
  // 案件名どおりに打ってから × で閉じても、登録の画面には進まない（欄を離れたときの確定で進まない）
  await page.keyboard.press("Escape");
  if (await d.locator('[data-role="discard"]').isVisible().catch(() => false)) await d.locator('[data-role="discard"]').click();
  await page.locator('[data-fk="add:contracts"]').click();
  await input.fill(name);
  await d.locator(".yn-dialog-head button.yn-btn-icon").click();
  await page.waitForTimeout(200);
  await expect(d).toHaveCount(0);
  // 画面の外を押して閉じても同じ
  await page.locator('[data-fk="add:contracts"]').click();
  await input.fill(name);
  await page.mouse.click(5, 5);
  await page.waitForTimeout(200);
  await expect(d).toHaveCount(0);
  // Enter で決めたときは進む
  await page.locator('[data-fk="add:contracts"]').click();
  await input.fill(name);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(d.locator("#yn-me-f-project_name")).toHaveValue(name);
});
