import { describe, expect, it } from "vitest";
import { forecastTotals } from "../../src/core/aggregate.js";
import { parseDataset, type DatasetFiles } from "../../src/core/csv.js";
import { impactBetween, MASTER_FILES, parseMasterDoc, updateRow } from "../../src/core/masterEdit.js";
import { buildModel, usableProfit } from "../../src/core/model.js";
import { bucketMonths, type SeriesMonth } from "../../src/core/timeBuckets.js";
import { validateDataset } from "../../src/core/validate.js";
import { baseConfig, contract, dataset, member, rate, rule, team, worklog } from "./fixtures.js";

/**
 * 営業の利益（SPEC §199）
 * 契約 2026-04〜2027-03、総額 2,400,000。M1（単価 5,000）が 4〜9 月に毎月 20h → 実績 100,000/月
 * 全月平均の着地: 実績 600,000 ＋ 残り 6 か月 × 100,000 = 1,200,000 → 残予算（着地）1,200,000
 */
function ds(profitAmount?: number, hours = 20) {
  const C = "ABC株式会社";
  const P = "保守";
  return dataset({
    contracts: [contract({ contractId: "C1", customerName: C, projectName: P, teamId: "T1", ...(profitAmount !== undefined ? { profitAmount } : {}) })],
    mappings: [rule(C, P, "C1")],
    teams: [team("T1", null)],
    members: [member({ memberId: "M1", name: "山田", title: "SE", teamId: "T1" })],
    rates: [rate("SE", 5000)],
    worklogs: ["04", "05", "06", "07", "08", "09"].map((m) => worklog({ date: `2026-${m}-10`, memberId: "M1", hours, customerName: C, projectName: P })),
  });
}
const modelOf = (profit?: number, hours?: number) => buildModel(ds(profit, hours), { asOf: "2026-10-27", generatedAt: "t" });

describe("営業の利益（§199）", () => {
  it("月の利益は予算と同じく営業日で按分し、足すと登録した利益（端数は最終月）", () => {
    const m = modelOf(1_000_000);
    const c = m.contracts[0]!;
    const profits = c.months.map((x) => x.profit ?? NaN);
    expect(profits.reduce((a, b) => a + b, 0)).toBe(1_000_000);
    // 営業日 261 日のうち 4 月 22 日・5 月 21 日（祝日なし）: floor(1,000,000 × 日数 / 261)
    expect(profits.slice(0, 2)).toEqual([84_291, 80_459]);
  });

  it("利益が空・0 なら月に profit を付けず、着地見込みにも targetProfit を付けない", () => {
    for (const p of [undefined, 0]) {
      const m = modelOf(p);
      expect(m.contracts[0]!.months.every((x) => !("profit" in x))).toBe(true);
      const f = m.contracts[0]!.forecasts.all;
      expect("targetProfit" in f).toBe(false);
      expect("isProfitShort" in f).toBe(false);
    }
  });

  it("予算は工数の見積り（利益を含まない）。予算 ＋ 利益 を超えれば赤字見込み、予算だけ超えれば予実超過", () => {
    // 月 50h → 着地実績 250,000 × 12 = 3,000,000、予算 2,400,000 → 残予算（着地）−600,000
    const short = modelOf(1_000_000, 50).contracts[0]!.forecasts.all;
    expect(short.forecastGrossProfit).toBe(-600_000);
    expect(short.targetProfit).toBe(1_000_000);
    expect([short.isDeficit, short.isLoss, short.isProfitShort]).toEqual([true, false, true]);
    // ちょうど 予算 ＋ 利益 なら赤字ではない（予実超過）
    const edge = modelOf(600_000, 50).contracts[0]!.forecasts.all;
    expect([edge.isLoss, edge.isProfitShort]).toEqual([false, true]);
    const loss = modelOf(500_000, 50).contracts[0]!.forecasts.all;
    expect([loss.isDeficit, loss.isLoss, loss.isProfitShort]).toEqual([true, true, false]);
    // 予算を超えなければどちらでもない
    const ok = modelOf(1_000_000).contracts[0]!.forecasts.all;
    expect([ok.isDeficit, ok.isLoss, ok.isProfitShort]).toEqual([false, false, false]);
  });

  it("forecastTotals は利益の合計と、赤字見込み・予実超過の案件を返す。利益の無い案件は赤字見込みにせず、予算を超えれば予実超過", () => {
    const t = forecastTotals(modelOf(1_000_000, 50), undefined, "all");
    expect(t.targetProfit).toBe(1_000_000);
    expect([t.deficitContractIds, t.lossContractIds, t.profitShortContractIds]).toEqual([["C1"], [], ["C1"]]);
    const none = forecastTotals(modelOf(undefined, 50), undefined, "all");
    expect([none.deficitContractIds, none.lossContractIds, none.profitShortContractIds]).toEqual([["C1"], [], ["C1"]]);
  });

  it("usableProfit は 1 以上の整数だけ", () => {
    const c = (profitAmount?: number) => contract({ contractId: "C", ...(profitAmount !== undefined ? { profitAmount } : {}) });
    expect([undefined, 0, -1, 1.5, Number.NaN, 1].map((p) => usableProfit(c(p)))).toEqual([false, false, false, false, false, true]);
  });

  it("csv: profit_amount は任意の列。カンマ入りも読み、空・列なしなら付けない", () => {
    const f = (contracts: string): DatasetFiles => ({ config: baseConfig, contracts, mapping: "worklog_customer_name,worklog_project_name,contract_id\n", assignments: "member_id,contract_id,start_month,end_month,allocation\n", teams: "team_id,name,parent_team_id,effective_from\n", members: "member_id,name,kind,title,department,section,team_id,effective_from\n", rates: "key,hourly_rate,effective_from\n", holidays: "date,name\n", worklogs: [] });
    const { dataset: d } = parseDataset(f("contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount,profit_amount\nC1,A,P,,2026-04-01,2027-03-31,100,\"1,000\"\nC2,B,Q,,2026-04-01,2027-03-31,100,\n"));
    expect(d.contracts[0]?.profitAmount).toBe(1000);
    expect("profitAmount" in (d.contracts[1] ?? {})).toBe(false);
  });

  it("検証: 整数でない・マイナスは警告（公開は止めない）。契約総額より大きくてもよい（予算は利益を含まない）", () => {
    const issues = (profitAmount: number) => validateDataset(dataset({ contracts: [contract({ contractId: "C1", profitAmount })] })).filter((i) => i.code.startsWith("CONTRACT_PROFIT"));
    expect(issues(-1).map((i) => [i.code, i.severity])).toEqual([["CONTRACT_PROFIT_INVALID", "warning"]]);
    expect(issues(1.5).map((i) => i.code)).toEqual(["CONTRACT_PROFIT_INVALID"]);
    expect(issues(3_000_000)).toEqual([]);
    expect(issues(2_400_000)).toEqual([]);
  });

  it("マスタ編集「案件」: 任意の列で、入れたときだけ見出しに足す", () => {
    const def = MASTER_FILES.contracts.columns.find((c) => c.name === "profit_amount")!;
    expect(def).toMatchObject({ required: false, onlyIfPresent: true, addOnInput: true, input: "number" });
    expect(MASTER_FILES.contracts.editableColumns).toContain("profit_amount");
  });

  it("マスタ編集「案件」: 利益だけ変えても、期間の過去の月の確認と影響（営業の利益の見方）を出す", () => {
    const before = parseMasterDoc("contracts", "contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount,note,profit_amount\nC1,A社,保守,T1,2025-04-01,2026-03-31,1200000,,\n");
    const after = updateRow(before, "o0", { profit_amount: "300000" });
    const imp = impactBetween(before, after, { fromMonth: "2025-01", toMonth: "2025-12" });
    expect(imp.months).toEqual(["2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"]);
    expect(imp.columns).toEqual(["profit_amount"]);
  });

  it("四半期・年度: 利益を足し、予算 ＋ 利益 を出す。利益の無い期間は出さない", () => {
    const s: SeriesMonth[] = [
      { month: "2026-04", status: "final", budget: 300, cost: 200, hours: 0, isActual: true, forecastCost: null, profit: 60, profitCap: 360 },
      { month: "2026-05", status: "final", budget: 300, cost: 200, hours: 0, isActual: true, forecastCost: null, profit: 60, profitCap: 360 },
      { month: "2026-07", status: "final", budget: 300, cost: 200, hours: 0, isActual: true, forecastCost: null },
    ];
    const [q1, q2] = bucketMonths(s, "quarter", 4);
    expect([q1!.profit, q1!.profitCap]).toEqual([120, 720]);
    expect("profitCap" in q2!).toBe(false);
  });
});
