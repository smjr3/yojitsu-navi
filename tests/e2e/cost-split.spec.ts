/**
 * 実績を工数と費用に分けて見る（SPEC §211）
 *   - 月次推移の単位の切り替えの横に「合計｜工数｜費用」。工数以外の費用（§198）のある対象だけ出す
 *   - 合計: 費用があれば実績・見込みの棒が工数と費用の 2 段。工数・費用: それぞれの実績をそれぞれの予算と比べる
 *     （費用の予算 = 費用の予算枠、工数の予算 = 予算 − 費用の予算枠）
 *   - 効くのは月次推移のグラフと「表で見る」だけ。選んだ値はこのブラウザに覚える
 * 年度・月はデータの基準日から求める（特定の年度を書かない）。金額は URL に unit=yen を付けて比べる。
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, tableByCaption, headerIndex, col, cellText, kpiValue } from "./helpers/app.js";
import { fiscalPeriod, getModel, cellYen } from "./helpers/core.js";

const model = getModel();
const FY = fiscalPeriod(model);
const ASOF = model.meta.asOfMonth;
const U = "unit=yen";

/** 年度内の実績の月に工数以外の費用と予算枠がある案件と、費用の登録が無い案件 */
function pick() {
  const inFy = (m: string) => m >= FY.from && m <= FY.to;
  const withExpense = model.contracts.find((r) => r.months.some((cm) => inFy(cm.month) && cm.month < ASOF && (cm.otherCost ?? 0) > 0 && cm.expenseBudgets));
  const without = model.contracts.find((r) => r.months.some((cm) => inFy(cm.month)) && r.months.every((cm) => cm.otherCost === undefined && cm.otherScheduled === undefined && !cm.expenseBudgets));
  if (!withExpense || !without) throw new Error("工数以外の費用のある案件・無い案件がダミーデータにいない");
  return { withExpense, without };
}

const figure = (page: Page) => page.locator(".yn-unit-figure").first();
const partBtn = (page: Page, part: "total" | "labor" | "expense") => figure(page).locator(`.yn-chart-part [data-part="${part}"]`);
const legend = (page: Page) => figure(page).locator(".yn-legend");
const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);

test("案件詳細: 合計は 2 段。工数・費用に切り替えると、それぞれの実績と予算になり、足すと合計。上の数字は変わらない", { tag: "@smoke" }, async ({ page }) => {
  const { withExpense } = pick();
  const id = withExpense.contract.contractId;
  const cm = withExpense.months.find((m) => m.month >= FY.from && m.month < ASOF && (m.otherCost ?? 0) > 0 && m.expenseBudgets)!;
  const expense = cm.otherCost ?? 0;
  await gotoPage(page, `/contract?id=${id}&from=${FY.from}&to=${FY.to}&${U}`);

  // 合計（既定）: 凡例が工数と費用の 2 段。月ごとの予実の表に工数・費用の列
  await expect(partBtn(page, "total")).toHaveAttribute("aria-pressed", "true");
  await expect(legend(page)).toContainText("実績（工数）");
  await expect(legend(page)).toContainText("実績（費用）");
  const monthly = tableByCaption(page, "月ごとの予実");
  const idx = await headerIndex(monthly);
  const row = monthly.locator(`tbody tr[data-key="${cm.month}"]`);
  expect(await cellText(row, col(idx, "実績（費用）"))).toBe(cellYen(expense));
  expect(await cellText(row, col(idx, "実績（工数）"))).toBe(cellYen(cm.cost - expense));
  expect(await cellText(row, col(idx, "実績（円）"))).toBe(cellYen(cm.cost));
  const kpiBefore = await kpiValue(page, 0).innerText();

  // 費用: 棒は費用だけ。工数: 棒は工数だけ（値は全体サマリーのテストで表と比べる）
  await partBtn(page, "expense").click();
  await expect(partBtn(page, "expense")).toHaveAttribute("aria-pressed", "true");
  await expect(partBtn(page, "expense")).toBeFocused();
  await expect(legend(page)).toContainText("実績（費用）");
  await expect(legend(page)).not.toContainText("実績（工数）");
  await partBtn(page, "labor").click();
  await expect(legend(page)).toContainText("実績（工数）");
  await expect(legend(page)).not.toContainText("実績（費用）");

  // 画面の上の数字（合計）は変わらない。選んだ値は開き直しても残る
  expect(await kpiValue(page, 0).innerText()).toBe(kpiBefore);
  await gotoPage(page, `/contract?id=${id}&from=${FY.from}&to=${FY.to}&${U}`);
  await expect(partBtn(page, "labor")).toHaveAttribute("aria-pressed", "true");
  await partBtn(page, "total").click();
  await expect(legend(page)).toContainText("実績（費用）");
});

test("費用の無い案件には切り替えを出さない（工数を選んだままでも合計の表示）", async ({ page }) => {
  const { withExpense, without } = pick();
  await gotoPage(page, `/contract?id=${withExpense.contract.contractId}&from=${FY.from}&to=${FY.to}&${U}`);
  await partBtn(page, "labor").click();
  await gotoPage(page, `/contract?id=${without.contract.contractId}&from=${FY.from}&to=${FY.to}&${U}`);
  await expect(figure(page).locator("svg[role=img]")).toBeVisible();
  await expect(page.locator(".yn-chart-part")).toHaveCount(0);
  await expect(legend(page)).not.toContainText("実績（工数）");
  await expect(legend(page)).toContainText("実績");
});

test("全体サマリー: 四半期・週でも切り替えられ、工数 ＋ 費用 ＝ 合計（表で見る）", async ({ page }) => {
  await gotoPage(page, `/?from=${FY.from}&to=${FY.to}&${U}`);
  await figure(page).locator(".yn-chart-unit button", { hasText: /^(✓ )?四半期$/ }).click();
  const firstRow = async (label: string) => {
    await figure(page).locator("summary", { hasText: "表で見る" }).click();
    const table = figure(page).locator("table");
    const h = await headerIndex(table);
    const text = await cellText(table.locator("tbody tr").first(), col(h, label));
    return Number(text.replace(/[^\d-]/g, ""));
  };
  const total = await firstRow("予算");
  await partBtn(page, "labor").click();
  const labor = await firstRow("予算");
  await partBtn(page, "expense").click();
  const expense = await firstRow("予算");
  // 費用の予算 = 最初の四半期の費用の予算枠の合計（core の値）
  const q1 = [0, 1, 2].map((i) => {
    const [y, m] = FY.from.split("-").map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  const expected = model.contracts.flatMap((r) => r.months).filter((cm) => q1.includes(cm.month)).reduce((a, cm) => a + sum(cm.expenseBudgets), 0);
  expect(expected).toBeGreaterThan(0);
  expect(Math.abs(expense - expected)).toBeLessThanOrEqual(1);
  expect(Math.abs(labor + expense - total)).toBeLessThanOrEqual(1);
  // 週でも切り替えが残り、費用の棒だけになる
  await figure(page).locator(".yn-chart-unit button", { hasText: /^(✓ )?週$/ }).click();
  await expect(partBtn(page, "expense")).toHaveAttribute("aria-pressed", "true");
  await expect(legend(page)).toContainText("実績（費用）");
  await expect(legend(page)).not.toContainText("実績（工数）");
  // 日・週は読み込みのあとで図が入れ替わる。入れ替わったあとも押したボタンにフォーカスが戻る
  await partBtn(page, "labor").click();
  await expect(legend(page)).toContainText("実績（工数）");
  await expect(partBtn(page, "labor")).toBeFocused();
});

test("利益を含めて見る設定でも、工数・費用はそれぞれの予算を超えた分を「予算超過」（赤）で出す。合計は利益の層", async ({ page }) => {
  await gotoPage(page, "/settings");
  await page.locator("[data-role=profit-view]").check();
  await gotoPage(page, `/?from=${FY.from}&to=${FY.to}&${U}`);
  await expect(legend(page)).toContainText("利益");
  await partBtn(page, "expense").click();
  await expect(legend(page)).toContainText("実績（費用）");
  await expect(legend(page)).not.toContainText("利益");
  await expect(legend(page)).not.toContainText("予実超過");
  await expect(legend(page)).toContainText("予算超過");
});
