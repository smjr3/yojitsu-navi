/**
 * 工数と費用を分ける（SPEC §211）
 *   - 月次推移の単位の切り替えの横の小さなチェック。既定は切、工数以外の費用（§198）のある対象だけ出す
 *   - 入れると凡例・棒・表が工数と費用に分かれる（合計・予算との比べ方は変えない）。URL（split=1）と保存先に覚え、他の画面の表にも効く
 * 年度・月はデータの基準日から求める（特定の年度を書かない）。金額は URL に unit=yen を付けて比べる。
 */
import { test, expect, gotoPage, tableByCaption, headerIndex, col, cellText } from "./helpers/app.js";
import { fiscalPeriod, getModel, cellYen } from "./helpers/core.js";

const model = getModel();
const FY = fiscalPeriod(model);
const ASOF = model.meta.asOfMonth;
const U = "unit=yen";

/** 年度内の実績の月に工数以外の費用がある案件と、費用の登録が無い案件 */
function pick() {
  const inFy = (m: string) => m >= FY.from && m <= FY.to;
  const withExpense = model.contracts.find((r) => r.months.some((cm) => inFy(cm.month) && cm.month < ASOF && (cm.otherCost ?? 0) > 0));
  const without = model.contracts.find((r) => r.months.some((cm) => inFy(cm.month)) && r.months.every((cm) => cm.otherCost === undefined && cm.otherScheduled === undefined));
  if (!withExpense || !without) throw new Error("工数以外の費用のある案件・無い案件がダミーデータにいない");
  return { withExpense, without };
}

const box = (page: import("@playwright/test").Page) => page.locator("[data-role=cost-split]").first();
const legend = (page: import("@playwright/test").Page) => page.locator(".yn-unit-figure .yn-legend").first();

test("案件詳細: 既定は合計。入れると凡例と月別の表が工数と費用に分かれ、足すと実績。他の画面にも効き、外すと戻る", { tag: "@smoke" }, async ({ page }) => {
  const { withExpense } = pick();
  const id = withExpense.contract.contractId;
  await gotoPage(page, `/contract?id=${id}&from=${FY.from}&to=${FY.to}&${U}`);
  await expect(box(page)).not.toBeChecked();
  await expect(legend(page)).not.toContainText("実績（費用）");
  expect(new URL(page.url()).searchParams.has("split")).toBe(false);
  const table = () => tableByCaption(page, "月ごとの予実");
  await expect(table().locator("thead")).not.toContainText("実績（費用）");

  await box(page).check();
  await expect(legend(page)).toContainText("実績（工数）");
  await expect(legend(page)).toContainText("実績（費用）");
  await expect.poll(() => new URL(page.url()).searchParams.get("split")).toBe("1");
  // 描き直した後もチェックにフォーカスが残る（キーボードで続けて操作できる）
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toBeChecked();

  // 月別の表: 実績の月は 工数 ＋ 費用 ＝ 実績、費用は core の値
  const idx = await headerIndex(table());
  const cm = withExpense.months.find((m) => m.month >= FY.from && m.month < ASOF && (m.otherCost ?? 0) > 0)!;
  const row = table().locator(`tbody tr[data-key="${cm.month}"]`);
  expect(await cellText(row, col(idx, "実績（費用）"))).toBe(cellYen(cm.otherCost));
  expect(await cellText(row, col(idx, "実績（工数）"))).toBe(cellYen(cm.cost - (cm.otherCost ?? 0)));
  expect(await cellText(row, col(idx, "実績（円）"))).toBe(cellYen(cm.cost));

  // 案件一覧の表にも列が出る（合計は core の値）
  await gotoPage(page, `/contracts?view=table&from=${FY.from}&to=${FY.to}&${U}`);
  await expect(page.locator("table thead").first()).toContainText("実績（費用）");

  // 外すと元に戻り、URL からも消える
  await gotoPage(page, `/contract?id=${id}&from=${FY.from}&to=${FY.to}&${U}`);
  await expect(box(page)).toBeChecked();
  await box(page).uncheck();
  await expect(legend(page)).not.toContainText("実績（費用）");
  await expect.poll(() => new URL(page.url()).searchParams.has("split")).toBe(false);
  await expect(table().locator("thead")).not.toContainText("実績（費用）");
});

test("費用の無い案件にはチェックを出さない。分ける設定のままでも合計の表示", async ({ page }) => {
  const { without } = pick();
  await gotoPage(page, `/contract?id=${without.contract.contractId}&from=${FY.from}&to=${FY.to}&${U}&split=1`);
  await expect(page.locator(".yn-unit-figure svg[role=img]").first()).toBeVisible();
  await expect(page.locator("[data-role=cost-split]")).toHaveCount(0);
  await expect(legend(page)).not.toContainText("実績（費用）");
});

test("四半期・週・拡大でも分かれ、表で見るに工数・費用の列", async ({ page }) => {
  await gotoPage(page, `/?from=${FY.from}&to=${FY.to}&${U}&split=1`);
  const figure = page.locator(".yn-unit-figure").first();
  await expect(box(page)).toBeChecked();
  for (const label of ["四半期", "週", "月"]) {
    await figure.locator(".yn-chart-unit button", { hasText: new RegExp(`^(✓ )?${label}$`) }).click();
    await expect(figure.locator(".yn-legend")).toContainText("実績（費用）");
    await expect(box(page)).toBeChecked();
  }
  await figure.locator("summary", { hasText: "表で見る" }).click();
  await expect(figure.locator("table thead")).toContainText("実績（工数）");
  await expect(figure.locator("table thead")).toContainText("見込み（費用）");
});
