/**
 * 工数以外の費用（外注費・部材費など。SPEC §198）: 月への割り方、実績と先の分、着地見込み、種類ごとの予実、検証
 */
import { describe, expect, it } from "vitest";
import { buildModel } from "../../src/core/model.js";
import { parseDataset } from "../../src/core/csv.js";
import { validateDataset } from "../../src/core/validate.js";
import { aggregate } from "../../src/core/aggregate.js";
import { expenseCostTypeId, rebaseExpenseMonth, splitExpense, splitExpenseByContracts, summarizeExpenses } from "../../src/core/expenses.js";
import { dailyProgress, encodeDaily } from "../../src/core/daily.js";
import { contractDailyActuals, encodeDailyHistory } from "../../src/core/timeBuckets.js";
import { rebaseModel } from "../../src/core/rebase.js";
import { impactOfChange } from "../../src/core/masterEdit.js";
import type { Expense } from "../../src/core/types.js";
import { baseConfig, contract, dataset, member, rate, rule, worklog } from "./fixtures.js";

const ex = (o: Partial<Expense> & { startDate: string; amount: number }): Expense => ({ contractId: "C1", type: "外注費", endDate: "", vendor: "", note: "", ...o });

describe("splitExpense（月への割り方）", () => {
  it("終了日が空なら開始日の月に一括。開始日が今日より先なら実績 0", () => {
    expect(splitExpense(ex({ startDate: "2026-05-10", amount: 100_000 }), "2026-10-15", [])).toEqual([{ month: "2026-05", amount: 100_000, actual: 100_000 }]);
    expect(splitExpense(ex({ startDate: "2026-12-01", amount: 100_000 }), "2026-10-15", [])).toEqual([{ month: "2026-12", amount: 100_000, actual: 0 }]);
    // 今日の日付は実績に入る（作業時間 §178 と同じ）
    expect(splitExpense(ex({ startDate: "2026-10-15", amount: 1 }), "2026-10-15", [])[0]!.actual).toBe(1);
  });

  it("期間は営業日で按分し、端数は最後の月。合計は金額と一致", () => {
    // 平日: 4 月 22 日・5 月 21 日・6 月 22 日 = 65 日
    const s = splitExpense(ex({ startDate: "2026-04-01", endDate: "2026-06-30", amount: 1_000_000 }), "2026-03-31", []);
    expect(s.map((x) => x.amount)).toEqual([338_461, 323_076, 338_463]);
    expect(s.reduce((a, x) => a + x.amount, 0)).toBe(1_000_000);
    expect(s.every((x) => x.actual === 0)).toBe(true);
  });

  it("月の途中まで来ていれば、その月は今日までの営業日の分だけ実績（切り捨て）。月が終われば全額", () => {
    const s = splitExpense(ex({ startDate: "2026-04-01", endDate: "2026-06-30", amount: 1_000_000 }), "2026-05-15", []);
    // 5 月は 1〜15 日の平日 11 日 / 21 日
    expect(s.map((x) => x.actual)).toEqual([338_461, Math.trunc((323_076 * 11) / 21), 0]);
  });

  it("祝日は営業日から除く。期間に営業日が無ければ暦日で割る", () => {
    const withHoliday = splitExpense(ex({ startDate: "2026-04-30", endDate: "2026-05-01", amount: 100 }), "2026-01-01", [{ date: "2026-05-01", name: "休み" }]);
    expect(withHoliday).toEqual([{ month: "2026-04", amount: 100, actual: 0 }]);
    const weekend = splitExpense(ex({ startDate: "2026-05-02", endDate: "2026-05-03", amount: 100 }), "2026-01-01", []);
    expect(weekend).toEqual([{ month: "2026-05", amount: 100, actual: 0 }]);
  });

  it("形式の誤りの行は割らない（検証のエラーで知らせる）", () => {
    expect(splitExpense(ex({ startDate: "2026-13-01", amount: 1 }), "2026-10-15", [])).toEqual([]);
    expect(splitExpense(ex({ startDate: "2026-05-02", endDate: "2026-05-01", amount: 1 }), "2026-10-15", [])).toEqual([]);
    expect(splitExpense(ex({ startDate: "2026-05-02", amount: 1.5 }), "2026-10-15", [])).toEqual([]);
    expect(splitExpense(ex({ startDate: "2026-05-02", amount: 1, type: " " }), "2026-10-15", [])).toEqual([]);
  });
});

describe("buildModel（実績・着地見込み）", () => {
  const ds = dataset({
    contracts: [contract({ contractId: "C1", totalAmount: 2_400_000 })],
    expenses: [ex({ startDate: "2026-05-10", amount: 100_000 }), ex({ startDate: "2026-12-01", amount: 200_000, note: "発注済み" }), ex({ type: "ライセンス費", startDate: "2026-10-01", endDate: "2026-11-30", amount: 42_000 })],
    expenseBudgets: [ex({ startDate: "2026-04-01", endDate: "2027-03-31", amount: 600_000 })],
  });
  const model = buildModel(ds, { asOf: "2026-10-15", generatedAt: "t" });
  const r = model.contracts[0]!;
  const month = (m: string) => r.months.find((x) => x.month === m)!;

  it("実績の種類に費用の種類が足され、表の「列」に出る", () => {
    expect(model.config.costTypes.map((t) => t.id)).toEqual(["labor", expenseCostTypeId("ライセンス費"), expenseCostTypeId("外注費")]);
    expect(baseConfig.costTypes.map((t) => t.id)).toEqual(["labor"]);
  });

  it("今日までの分は実績（cost・残予算）に入り、先の分は入らない", () => {
    expect(month("2026-05").costs[expenseCostTypeId("外注費")]).toBe(100_000);
    expect(month("2026-05").cost).toBe(100_000);
    expect(month("2026-05").grossProfit).toBe(month("2026-05").budget - 100_000);
    expect(month("2026-12").cost).toBe(0);
    expect(month("2026-12").otherScheduled).toBe(200_000);
    // 10 月は 1〜15 日の営業日の分だけ
    expect(month("2026-10").otherCost).toBeGreaterThan(0);
    expect(month("2026-10").otherCost).toBeLessThan(month("2026-10").otherScheduled!);
    expect(aggregate(model, { period: { from: "2026-04", to: "2027-03" } }).costs[expenseCostTypeId("外注費")]).toBe(100_000);
  });

  it("着地見込みは、作業時間の見積り ＋ 残り月に登録済みの費用（平均で伸ばさない）", () => {
    for (const method of ["recent3", "recent12", "all", "assignment"] as const) {
      const b = r.forecasts[method].breakdown;
      expect(b.laborRemainingCost, method).toBe(0);
      expect(b.otherRemaining, method).toEqual([
        { month: "2026-10", amount: month("2026-10").otherScheduled },
        { month: "2026-11", amount: month("2026-11").otherScheduled },
        { month: "2026-12", amount: 200_000 },
      ]);
      expect(b.remainingCost, method).toBe(42_000 + 200_000);
      expect(r.forecasts[method].forecastCost, method).toBe(100_000 + 42_000 + 200_000);
    }
  });

  it("費用の無い案件の着地見込みには、内訳の項目を付けない（前と同じ形）", () => {
    const plain = buildModel(dataset({ contracts: [contract({ contractId: "C1" })] }), { asOf: "2026-10-15", generatedAt: "t" });
    expect(plain.contracts[0]!.forecasts.recent3.breakdown.otherRemaining).toBeUndefined();
    expect(plain.contracts[0]!.months[0]!.otherCost).toBeUndefined();
    expect(plain.config.costTypes.map((t) => t.id)).toEqual(["labor"]);
  });

  it("種類ごとの予実: 予算枠のある種類が先、予算枠の無い種類は「予定外」", () => {
    const rows = summarizeExpenses(r.months, { from: "2026-04", to: "2027-03" });
    expect(rows.map((x) => [x.type, x.budget, x.actual, x.forecast, x.unplanned, x.overBudget])).toEqual([
      ["外注費", 600_000, 100_000, 300_000, false, false],
      ["ライセンス費", 0, month("2026-10").otherCost, 42_000, true, false],
    ]);
    expect(rows[0]!.burnRate).toBeCloseTo(100_000 / 600_000, 9);
    expect(rows[1]!.burnRate).toBeNull();
    // 期間を絞ると、その月の分だけ
    const may = summarizeExpenses(r.months, { from: "2026-05", to: "2026-05" });
    expect(may.find((x) => x.type === "外注費")).toMatchObject({ actual: 100_000, forecast: 100_000 });
    // 枠を超える見込み
    const over = summarizeExpenses([{ month: "2026-05", expenseLines: [{ type: "部材費", startDate: "2026-05-01", endDate: "", vendor: "", note: "", total: 120, amount: 120, actual: 120 }], expenseBudgets: { 部材費: 100 } }]);
    expect(over[0]).toMatchObject({ overBudget: true, burnRate: 1.2 });
  });

  it("計算基準日を置き換えると、その日までの分が実績になる（その日にビルドした値と同じ）", () => {
    const later = "2026-12-10";
    const rebased = rebaseModel(model, later);
    const fresh = buildModel(ds, { asOf: later, generatedAt: "t" });
    const pick = (m: typeof model) => m.contracts[0]!.months.map((x) => [x.month, x.cost, x.otherCost ?? 0, x.costs[expenseCostTypeId("外注費")] ?? 0]);
    expect(pick(rebased)).toEqual(pick(fresh));
    expect(rebased.contracts[0]!.forecasts.recent3.forecastCost).toBe(fresh.contracts[0]!.forecasts.recent3.forecastCost);
    // 費用の無い月はそのまま（同じオブジェクト）
    const cm = model.contracts[0]!.months[0]!;
    expect(rebaseExpenseMonth(cm, later, [])).toBe(cm);
  });
});

describe("CSV の読み込みと検証", () => {
  const files = (expenses: string, expenseBudgets = "") => ({
    config: baseConfig,
    contracts: "contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount\nC1,A社,保守,,2026-04-01,2027-03-31,1000000\n",
    mapping: "worklog_customer_name,worklog_project_name,contract_id\n",
    assignments: "member_id,contract_id,start_month,end_month,allocation\n",
    teams: "team_id,name,parent_team_id,effective_from\n",
    members: "member_id,name,kind,title,department,section,team_id,effective_from\n",
    rates: "key,hourly_rate,effective_from\n",
    holidays: "date,name\n",
    worklogs: [],
    expenses,
    expenseBudgets,
  });
  const H = "contract_id,expense_type,start_date,end_date,amount,vendor,note\n";

  it("金額のカンマ・全角・円も読み、取引先・メモを持つ。ファイルが無ければ項目を作らない", () => {
    const { dataset: ds, issues } = parseDataset(files(`${H}C1,外注費,2026-05-01,,"1,200,000",サンプル商会,"メモ, カンマ"\nC1,部材費,2026-06-01,2026-07-31,１２０００円,,\n`));
    expect(issues.filter((i) => i.file === "expenses.csv")).toEqual([]);
    expect(ds.expenses).toEqual([
      { contractId: "C1", type: "外注費", startDate: "2026-05-01", endDate: "", amount: 1_200_000, vendor: "サンプル商会", note: "メモ, カンマ" },
      { contractId: "C1", type: "部材費", startDate: "2026-06-01", endDate: "2026-07-31", amount: 12_000, vendor: "", note: "" },
    ]);
    expect(parseDataset(files("")).dataset.expenses).toBeUndefined();
  });

  it("形式の誤り・知らない案件はエラー、期間の外・予算枠の合計が総額を超えるのは確認要求", () => {
    const { issues } = parseDataset(
      files(
        `${H},外注費,2026-05-01,,1,,\nC9,外注費,2026-05-01,,1,,\nC1,,2026-05-01,,1,,\nC1,外注費,2026/05/01,,1,,\nC1,外注費,2026-05-02,2026-05-01,1,,\nC1,外注費,2026-05-01,,1.5,,\nC1,外注費,2027-04-01,,1,,\n`,
        `${H}C1,外注費,2026-04-01,2027-03-31,900000,,\nC1,部材費,2026-05-01,,200000,,\n`,
      ),
    );
    const mine = issues.filter((i) => i.file === "expenses.csv" || i.file === "expense-budgets.csv").map((i) => [i.file, i.severity, i.code, i.row ?? null]);
    expect(mine).toEqual([
      ["expense-budgets.csv", "warning", "EXPENSE_BUDGET_OVER_CONTRACT", null],
      ["expenses.csv", "error", "EXPENSE_MISSING_CONTRACT", 2],
      ["expenses.csv", "error", "EXPENSE_UNKNOWN_CONTRACT", 3],
      ["expenses.csv", "error", "EXPENSE_MISSING_TYPE", 4],
      ["expenses.csv", "error", "EXPENSE_INVALID_DATE", 5],
      ["expenses.csv", "error", "EXPENSE_PERIOD_INVERTED", 6],
      ["expenses.csv", "error", "EXPENSE_INVALID_AMOUNT", 7],
      ["expenses.csv", "warning", "EXPENSE_OUTSIDE_CONTRACT", 8],
    ]);
    // 確認要求の文に案件の名前を添える
    expect(issues.find((i) => i.code === "EXPENSE_OUTSIDE_CONTRACT")!.message).toContain("A社 / 保守");
  });

  it("validateDataset だけでも同じ（データ確認・CI）", () => {
    const ds = dataset({ contracts: [contract({ contractId: "C1" })], expenses: [ex({ startDate: "2026-05-01", amount: 1 })] });
    expect(validateDataset(ds).filter((i) => i.code.startsWith("EXPENSE_"))).toEqual([]);
  });
});

describe("案件の更新をまたぐ期間（マスタ編集の保存で契約ごとに分ける）", () => {
  const cs = [
    { contractId: "C1", startMonth: "2026-04", endMonth: "2026-10", endDate: "2026-10-15" },
    { contractId: "C2", startMonth: "2026-10", endMonth: "2027-03", startDate: "2026-10-16" },
  ];
  it("各契約に入る営業日の数で金額を分け、端数は最後。合計は元の金額", () => {
    const rows = splitExpenseByContracts({ startDate: "2026-10-01", endDate: "2026-10-31", amount: 100_000 }, cs, [])!;
    // 10/1〜15 の平日 11 日、10/16〜31 の平日 11 日
    expect(rows.map((r) => [r.contractId, r.startDate, r.endDate, r.amount])).toEqual([
      ["C1", "2026-10-01", "2026-10-15", 50_000],
      ["C2", "2026-10-16", "2026-10-31", 50_000],
    ]);
  });
  it("1 つの契約に収まる・一括・形式の誤りは分けない（null）", () => {
    expect(splitExpenseByContracts({ startDate: "2026-05-01", endDate: "2026-06-30", amount: 1 }, cs, [])).toBeNull();
    expect(splitExpenseByContracts({ startDate: "2026-10-10", endDate: "", amount: 1 }, cs, [])).toBeNull();
    expect(splitExpenseByContracts({ startDate: "2026-10-01", endDate: "2026-10-31", amount: Number.NaN }, cs, [])).toBeNull();
  });
  it("期間の月の中なら開始日の前の日付でも数えるので、確認要求は月の外だけ", () => {
    const ds = dataset({ contracts: [contract({ contractId: "C1", startDate: "2026-04-15" })], expenses: [ex({ startDate: "2026-04-10", amount: 1 }), ex({ startDate: "2026-03-31", amount: 1 })] });
    expect(validateDataset(ds).filter((i) => i.code === "EXPENSE_OUTSIDE_CONTRACT").map((i) => i.row)).toEqual([3]);
  });
});

describe("今月の進捗（§61）にも費用の実績が入る", () => {
  it("一括はその日、期間の行は今日までの営業日に均等。月の実績と合う", () => {
    const ds = dataset({
      contracts: [contract({ contractId: "C1", totalAmount: 12_000_000 })],
      expenses: [ex({ startDate: "2026-10-05", amount: 300_000 }), ex({ startDate: "2026-10-01", endDate: "2026-10-31", amount: 220_000 })],
    });
    const model = buildModel(ds, { asOf: "2026-10-15", generatedAt: "t" });
    const daily = encodeDaily(model);
    const p = dailyProgress(model, daily, ["C1"])!;
    const cm = model.contracts[0]!.months.find((m) => m.month === "2026-10")!;
    expect(Math.round(p.actual)).toBe(cm.cost);
    expect(daily.days.C1!.find(([d]) => d === 5)![1]).toBeGreaterThanOrEqual(300_000);
  });
});

describe("日・週のグラフ（contractDailyActuals）でも費用はその日に置く", () => {
  it("作業時間のある日に配らない。今月の進捗と同じ日に同じ額", () => {
    const ds = dataset({
      contracts: [contract({ contractId: "C1", totalAmount: 12_000_000 })],
      mappings: [rule("ABC株式会社", "保守", "C1")],
      members: [member({ memberId: "M1" })],
      rates: [rate("SE", 5000)],
      worklogs: [worklog({ date: "2026-10-08", memberId: "M1", hours: 8 }), worklog({ date: "2026-10-14", memberId: "M1", hours: 8 })],
      expenses: [ex({ startDate: "2026-10-01", amount: 1_000_000 })],
    });
    const model = buildModel(ds, { asOf: "2026-10-15", generatedAt: "t" });
    const act = contractDailyActuals(model, encodeDailyHistory(model), ["C1"], { from: "2026-10", to: "2026-10" });
    expect(act.get("2026-10-01")?.cost).toBe(1_000_000);
    expect(act.get("2026-10-08")?.cost).toBe(40_000);
    expect(act.get("2026-10-14")?.cost).toBe(40_000);
    const cm = model.contracts[0]!.months.find((m) => m.month === "2026-10")!;
    expect([...act.values()].reduce((a, v) => a + v.cost, 0)).toBeCloseTo(cm.cost);
  });
});

describe("マスタ編集の確認（過去の月への影響）", () => {
  it("費用の実績を足す・直すと、その日付の月のうち過去の月を出す。先の日付だけなら影響なし", () => {
    const H = ["contract_id", "expense_type", "start_date", "end_date", "amount", "vendor", "note"];
    const base = [["C1", "外注費", "2026-05-10", "", "100", "", ""]];
    const range = { fromMonth: "2026-04", toMonth: "2026-10" };
    expect(impactOfChange("expenses", H, base, [...base, ["C1", "部材費", "2026-09-20", "2026-11-30", "300", "", ""]], range).months).toEqual(["2026-09", "2026-10"]);
    expect(impactOfChange("expenses", H, base, [...base, ["C1", "部材費", "2026-12-01", "", "300", "", ""]], range).months).toEqual([]);
    const edited = impactOfChange("expenses", H, base, [["C1", "外注費", "2026-05-10", "", "200", "", ""]], range);
    expect([edited.months, edited.columns]).toEqual([["2026-05"], ["amount"]]);
  });
});
