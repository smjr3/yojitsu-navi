/**
 * 気づいたことから関連情報をたどる（SPEC §187）: 名前のリンク・作業内容・計算根拠・案件 → リソース計画・期間表示
 */
import { test, expect, gotoPage, tableByCaption, query } from "./helpers/app.js";
import { getModel } from "./helpers/core.js";

const model = getModel();
/** 実績のある案件（月の表・メンバー別・作業種別の内訳が出る）。実績の大きい順の先頭 */
const contract = [...model.contracts].filter((r) => r.contract.teamId && r.months.some((m) => m.costLines.length > 0)).sort((a, b) => b.months.reduce((s, m) => s + m.cost, 0) - a.months.reduce((s, m) => s + m.cost, 0))[0]!;
const cid = contract.contract.contractId;

test("案件詳細: 主担当チームはチーム詳細へ、所属（当時）もチーム詳細へ、この案件のリソース計画", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, `/contract?id=${cid}`);
  const facts = page.locator(".yn-facts");
  await expect(facts.locator(`a[href*="team?id=${contract.contract.teamId}"]`)).toHaveCount(1);
  const members = tableByCaption(page, "メンバー別の実績");
  await expect(members.locator('tbody a[href*="./team?id="]').first()).toBeVisible();
  // 時間を押すと月ごとの実績行
  await members.locator("tbody tr").first().locator("td button.yn-num").first().click();
  await expect(page.locator("dialog[open]")).toContainText("メンバー別実績の計算根拠");
  await page.keyboard.press("Escape");
  await page.locator("#yn-contract-plan-link").click();
  await expect(page).toHaveURL(/\/plan\?/);
  expect(query(page).get("contract")).toBe(cid);
  await expect(page.locator("#yn-me-plan-q")).toHaveValue(`${contract.contract.customerName} / ${contract.contract.projectName}`);
  await expect(page.locator("tr.yn-me-plan-row").first()).toBeVisible();
  // 開いた案件の行は案件詳細へのリンク、人の横の「↗」はメンバー詳細
  await expect(page.locator("a.yn-me-plan-name").first()).toHaveAttribute("href", /\.\/contract\?id=/);
  await expect(page.locator("a.yn-me-plan-link").first()).toHaveAttribute("href", /\.\/member\?id=/);
});

test("案件詳細: 月の表の時間・作業者数と、計算根拠の人・所属のリンク", async ({ page }) => {
  await gotoPage(page, `/contract?id=${cid}`);
  const monthly = tableByCaption(page, "月ごとの予実");
  const row = monthly.locator("tbody tr").first();
  const hoursCol = await monthly.locator("thead th").evaluateAll((ths) => ths.findIndex((th) => th.textContent?.trim().startsWith("時間")));
  await row.locator("th, td").nth(hoursCol).locator("button").click();
  const dlg = page.locator("dialog[open]");
  await expect(dlg).toContainText("実績の計算根拠");
  await expect(dlg.locator('a[href*="./member?id="]').first()).toBeVisible();
  await expect(dlg.locator('a[href*="./team?id="]').first()).toBeVisible();
});

test("作業種別の内訳の時間 → 人ごと・日ごとの作業時間", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, `/contract?id=${cid}`);
  const tasks = tableByCaption(page, "作業種別の内訳");
  await tasks.locator("tbody tr").first().locator("button.yn-num").first().click();
  const dlg = page.locator("dialog[open]");
  await expect(dlg).toContainText("メンバーごとの内訳");
  await expect(dlg.locator('a[href*="./member?id="]').first()).toBeVisible();
  await dlg.getByRole("button", { name: "作業時間を読み込む" }).click();
  await expect(dlg).toContainText("日ごとの作業時間");
  await expect(dlg.locator('a[href*="./contract?id="]').first()).toBeVisible();
});

test("メンバー詳細・チーム詳細の作業時間（元データ）に案件の列", async ({ page }) => {
  const memberId = contract.months.flatMap((m) => m.costLines).find((l) => model.members.some((x) => x.memberId === l.memberId))!.memberId;
  await gotoPage(page, `/member?id=${memberId}`);
  await page.getByRole("button", { name: "作業時間を読み込む" }).click();
  const wl = page.locator(".yn-worklog table");
  await expect(wl.locator("thead")).toContainText("案件");
  await expect(wl.locator('tbody a[href*="./contract?id="]').first()).toBeVisible();
  await gotoPage(page, `/team?id=${contract.contract.teamId}`);
  await page.getByRole("button", { name: "作業時間を読み込む" }).click();
  await expect(page.locator(".yn-worklog tbody tr").first()).toBeVisible();
  await expect(page.locator('.yn-worklog tbody a[href*="./member?id="]').first()).toBeVisible();
});

test("案件一覧の期間: 顧客の見出し・担当チームのリンク、今月の速報の棒、名前の列の幅", async ({ page }) => {
  await gotoPage(page, "/contracts");
  await expect(page.locator("a.yn-tl-group-name").first()).toHaveAttribute("href", /\.\/customer\?/);
  await expect(page.locator('.yn-tl-sub a[href*="./team?id="]').first()).toBeVisible();
  if (model.meta.asOfMonth >= contract.contract.startMonth && contract.months.some((m) => m.status === "preliminary" && m.budget > 0)) {
    await expect(page.locator(".yn-tl-bar.is-prelim").first()).toBeAttached();
  }
  const label = page.locator(".yn-tl-head .yn-tl-label");
  const before = (await label.boundingBox())!.width;
  const handle = label.locator(".yn-col-resizer");
  await handle.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await label.boundingBox())!.width).toBeGreaterThan(before + 20);
  // 再読み込みしても覚えている
  await page.reload();
  await expect.poll(async () => (await page.locator(".yn-tl-head .yn-tl-label").boundingBox())!.width).toBeGreaterThan(before + 20);
});

test("全体サマリーの月次推移の表: 実績を押すと案件ごとの内訳", async ({ page }) => {
  await gotoPage(page, "/");
  await page.locator("summary", { hasText: "表で見る" }).first().click();
  const table = tableByCaption(page, "月次推移").first();
  await table.locator("tbody tr").first().locator("button.yn-num").first().click();
  await expect(page.locator("dialog[open]")).toContainText("案件ごとの内訳");
});

test("目標の表の見出しは「着地の残予算率」", async ({ page }) => {
  const target = (model.targets ?? []).find((t) => t.kind === "team");
  test.skip(!target, "チームの目標が無い");
  await gotoPage(page, `/team?id=${target!.targetId}`);
  await expect(page.locator(".yn-targets-table thead")).toContainText("着地の残予算率");
});
