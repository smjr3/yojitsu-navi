/**
 * 案件の契約期間を日付で持つ（contracts.csv の start_date / end_date。SPEC §181）
 *   - CSV: 開始日・終了日の列を読む。前の形式（開始月・終了月）も月の初めから終わりまでとして読み、移行を促す警告
 *   - 予算: 月の途中から・途中までの端の月は、その月の営業日のうち契約期間に入る日で按分（§118 の延長）。日付が月の初日・末日なら今までと同じ数字
 *   - 作業時間: 端の月は日付で契約に振り分け、開始日より前・終了日より後は契約期間外（OUT_OF_PERIOD。依頼者の決定）
 *   - 検証・計画の区切り・通知・マスタ編集・移行コマンド
 */
import { describe, expect, it } from "vitest";
import { parseDataset, type DatasetFiles } from "../../src/core/csv.js";
import { budgetSchedule, contractInvalidReason } from "../../src/core/budget.js";
import { businessDaysInMonth } from "../../src/core/calendar.js";
import { mapWorklogs } from "../../src/core/mapping.js";
import { buildModel } from "../../src/core/model.js";
import { validateDataset } from "../../src/core/validate.js";
import { contractSegments } from "../../src/core/plan.js";
import { replaceRange } from "../../src/core/ledger.js";
import { noticeItemsByMember } from "../../src/core/notices.js";
import { contractCoversDate, contractDateCells, contractPeriodOfCells, periodText } from "../../src/core/periodDates.js";
import { contractPeriodsOf, impactBetween, parseMasterDoc, serializeMasterDoc, updateRow } from "../../src/core/masterEdit.js";
import { migrateContractsText } from "../../packages/app/lib/contracts-migrate.mjs";
import { assignment, baseConfig, contract, dataset, member, rate, rule, worklog } from "./fixtures.js";

// 祝日なし。2026-11 は 1 日が日曜で平日 21 日、16 日（月）からの平日 11 日、13 日（金）までの平日 10 日
const bd = (m: string) => businessDaysInMonth(m, []);

describe("CSV の契約期間（§181）", () => {
  const base = (contracts: string): DatasetFiles => ({
    config: baseConfig,
    contracts,
    mapping: "worklog_customer_name,worklog_project_name,contract_id\n",
    assignments: "member_id,contract_id,start_month,end_month,allocation\n",
    teams: "team_id,name,parent_team_id,effective_from\n",
    members: "member_id,name,kind,title,department,section,team_id,effective_from\n",
    rates: "key,hourly_rate,effective_from\n",
    holidays: "date,name\n",
    worklogs: [],
  });

  it("開始日・終了日の列: 月の初日・末日なら日付を持たない（月の契約と同じ）、途中なら持つ", () => {
    const { dataset: d, issues } = parseDataset(base("contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount\nC1,A,P,,2026-04-01,2027-03-31,100\nC2,A,Q,,2026-11-16,2027-06-15,100\n"));
    expect(issues).toEqual([]);
    expect(d.contracts[0]).toMatchObject({ startMonth: "2026-04", endMonth: "2027-03" });
    expect(d.contracts[0]).not.toHaveProperty("startDate");
    expect(d.contracts[0]).not.toHaveProperty("endDate");
    expect(d.contracts[1]).toMatchObject({ startMonth: "2026-11", endMonth: "2027-06", startDate: "2026-11-16", endDate: "2027-06-15" });
  });

  it("前の形式（開始月・終了月）も読み、移行を促す警告を 1 つ出す", () => {
    const { dataset: d, issues } = parseDataset(base("contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\nC1,A,P,,2026-04,2027-03,100\n"));
    expect(d.contracts[0]).toMatchObject({ startMonth: "2026-04", endMonth: "2027-03" });
    expect(issues.map((i) => [i.severity, i.code])).toEqual([["warning", "CONTRACT_MONTH_COLUMNS"]]);
    expect(issues[0]!.message).toContain("migrate-contracts");
  });

  it("どちらの列も無ければ開始日・終了日の列の欠落（エラー）", () => {
    const { issues } = parseDataset(base("contract_id,customer_name,project_name,team_id,total_amount\nC1,A,P,,100\n"));
    expect(issues.filter((i) => i.code === "MISSING_COLUMN").map((i) => i.ref?.column)).toEqual(["start_date", "end_date"]);
  });

  it("形式の違う日付はエラー（開始日・終了日の形式が不正）", () => {
    const { dataset: d } = parseDataset(base("contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount\nC1,A,P,,2026/11/16,2027-03,100\n"));
    const issues = validateDataset(d);
    const msgs = issues.filter((i) => i.code === "INVALID_MONTH").map((i) => i.message);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toContain("開始日（start_date）");
    expect(msgs[1]).toContain("終了日（end_date）");
  });

  it("同じ月の中で開始日が終了日より後はエラー", () => {
    const d = dataset({ contracts: [contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2026-11", startDate: "2026-11-20", endDate: "2026-11-10" })] });
    expect(validateDataset(d).map((i) => i.code)).toContain("PERIOD_DATE_INVERTED");
  });

  it("contractPeriodOfCells・contractDateCells・periodText", () => {
    const get = (o: Record<string, string>) => (c: string) => o[c] ?? "";
    expect(contractPeriodOfCells(get({ start_date: "2026-11-16", end_date: "2026-12-31" }))).toEqual({ startMonth: "2026-11", endMonth: "2026-12", startDate: "2026-11-16" });
    expect(contractPeriodOfCells(get({ start_month: "2026-11", end_month: "2026-12" }))).toEqual({ startMonth: "2026-11", endMonth: "2026-12" });
    expect(contractDateCells({ startMonth: "2026-11", endMonth: "2027-02" })).toEqual({ start_date: "2026-11-01", end_date: "2027-02-28" });
    expect(contractDateCells({ startMonth: "2026-11", endMonth: "2027-02", startDate: "2026-11-16" })).toEqual({ start_date: "2026-11-16", end_date: "2027-02-28" });
    expect(periodText({ startMonth: "2026-11", endMonth: "2027-02", startDate: "2026-11-16" })).toBe("2026-11-16〜2027-02");
    expect(contractCoversDate({ startMonth: "2026-11", endMonth: "2027-02", startDate: "2026-11-16" }, "2026-11-13")).toBe(false);
    expect(contractCoversDate({ startMonth: "2026-11", endMonth: "2027-02", startDate: "2026-11-16" }, "2026-11-16")).toBe(true);
  });
});

describe("予算の按分（§118 の延長）", () => {
  it("日付が無い契約・月の初日〜末日の契約は今までと同じ数字（過去の月の数字は変わらない）", () => {
    const c = contract({ contractId: "C1", startMonth: "2026-04", endMonth: "2027-03", totalAmount: 12_345_678 });
    expect(budgetSchedule(c, bd, [])).toEqual(budgetSchedule(c, bd));
  });

  it("月の途中から始まる契約: 最初の月は契約期間に入る営業日だけ数える。合計は契約総額のまま", () => {
    const c = contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2027-01", startDate: "2026-11-16", totalAmount: 4_200_000 });
    const s = budgetSchedule(c, bd, []);
    const days = [11, bd("2026-12"), bd("2027-01")];
    const total = days.reduce((a, b) => a + b, 0);
    expect(s.map((x) => x.breakdown.businessDays)).toEqual(days);
    expect(s[0]!.breakdown.totalBusinessDays).toBe(total);
    expect(s[0]!.budget).toBe(Math.floor((4_200_000 * 11) / total));
    expect(s[0]!.breakdown.partial).toBe(true);
    expect(s[1]!.breakdown.partial).toBeUndefined();
    expect(s.reduce((a, b) => a + b.budget, 0)).toBe(4_200_000);
  });

  it("月の途中で終わる契約: 最後の月は終了日までの営業日。1 か月の中で始まって終わる契約も", () => {
    const end = budgetSchedule(contract({ contractId: "C1", startMonth: "2026-10", endMonth: "2026-11", endDate: "2026-11-13", totalAmount: 1_000_000 }), bd, []);
    expect(end.map((x) => x.breakdown.businessDays)).toEqual([bd("2026-10"), 10]);
    const one = budgetSchedule(contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2026-11", startDate: "2026-11-16", endDate: "2026-11-20", totalAmount: 500_000 }), bd, []);
    expect(one).toHaveLength(1);
    expect(one[0]!.breakdown.businessDays).toBe(5);
    expect(one[0]!.budget).toBe(500_000);
  });

  it("buildModel: 端の月の予算が日割りになり、計算根拠の営業日も契約期間内の日数", () => {
    const d = dataset({ contracts: [contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16", totalAmount: 1_000_000 })] });
    const m = buildModel(d, { asOf: "2026-10-27", generatedAt: "x" });
    const nov = m.contracts[0]!.months.find((x) => x.month === "2026-11")!;
    expect(nov.budgetBreakdown.businessDays).toBe(11);
    expect(nov.budgetBreakdown.partial).toBe(true);
    expect(m.contracts[0]!.months.reduce((a, b) => a + b.budget, 0)).toBe(1_000_000);
  });
});

describe("作業時間の振り分け（依頼者の決定: 開始日より前・終了日より後は契約期間外）", () => {
  const c1 = contract({ contractId: "C1", startMonth: "2026-04", endMonth: "2026-11", endDate: "2026-11-15" });
  const c2 = contract({ contractId: "C2", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" });

  it("月の途中で契約が切り替わる案件: 作業の日付で前の契約・後の契約に分ける（曖昧にしない）", () => {
    const r = mapWorklogs([worklog({ date: "2026-11-10", memberId: "M1", hours: 1 }), worklog({ date: "2026-11-20", memberId: "M1", hours: 2 })], [rule("ABC株式会社", "保守", "C1"), rule("ABC株式会社", "保守", "C2")], [c1, c2]);
    expect(r.assigned.map((x) => [x.worklog.date, x.contractId])).toEqual([
      ["2026-11-10", "C1"],
      ["2026-11-20", "C2"],
    ]);
    expect(r.warnings.filter((w) => w.code.includes("AMBIGUOUS"))).toEqual([]);
  });

  it("開始日より前の作業は契約期間外（実績に入れず、確認の対象）。開始日の当日からは実績", () => {
    const r = mapWorklogs([worklog({ date: "2026-11-13", memberId: "M1", hours: 1 }), worklog({ date: "2026-11-16", memberId: "M1", hours: 2 })], [rule("ABC株式会社", "保守", "C2")], [c2]);
    expect(r.mappings.map((x) => x.kind)).toEqual(["unmapped", "assigned"]);
    expect(r.unmapped).toHaveLength(1);
    expect(r.unmapped[0]).toMatchObject({ reason: "OUT_OF_PERIOD", hours: 1 });
    expect(r.unmapped[0]!.contracts).toEqual([{ contractId: "C2", projectName: "保守", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" }]);
  });

  it("終了日より後の作業も契約期間外", () => {
    const r = mapWorklogs([worklog({ date: "2026-11-16", memberId: "M1", hours: 1 })], [rule("ABC株式会社", "保守", "C1")], [c1]);
    expect(r.unmapped[0]).toMatchObject({ reason: "OUT_OF_PERIOD" });
  });

  it("通知（ベル）: 終了日の後に付けた作業は「終了」で、終了日を添える。開始日の前は開始日を添える", () => {
    const rEnd = mapWorklogs([worklog({ date: "2026-11-20", memberId: "M1", hours: 1 })], [rule("ABC株式会社", "保守", "C1")], [c1]);
    const ended = noticeItemsByMember({ from: "2026-09", to: "2026-11", unmapped: rEnd.unmapped, unmappedByMember: rEnd.unmappedByMember ?? [] });
    expect(ended.M1![0]).toMatchObject({ kind: "ended", endMonth: "2026-11", endDate: "2026-11-15" });
    const rStart = mapWorklogs([worklog({ date: "2026-11-10", memberId: "M1", hours: 1 })], [rule("ABC株式会社", "保守", "C2")], [c2]);
    const before = noticeItemsByMember({ from: "2026-09", to: "2026-11", unmapped: rStart.unmapped, unmappedByMember: rStart.unmappedByMember ?? [] });
    expect(before.M1![0]).toMatchObject({ kind: "outOfPeriod", startMonth: "2026-11", startDate: "2026-11-16" });
  });

  it("日付の無い契約は今までと同じ（月で判定）", () => {
    const c = contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2027-03" });
    const r = mapWorklogs([worklog({ date: "2026-11-01", memberId: "M1", hours: 1 }), worklog({ date: "2026-10-31", memberId: "M1", hours: 1 })], [rule("ABC株式会社", "保守", "C1")], [c]);
    expect(r.mappings.map((x) => x.kind)).toEqual(["assigned", "unmapped"]);
    const n = noticeItemsByMember({ from: "2026-09", to: "2026-11", unmapped: r.unmapped, unmappedByMember: r.unmappedByMember ?? [] });
    expect(n.M1![0]).toMatchObject({ kind: "outOfPeriod", startMonth: "2026-11" });
    expect(n.M1![0]).not.toHaveProperty("startDate");
  });
});

describe("アサインとの関係", () => {
  it("アサインが契約の開始日より前の日を含むと警告（月は契約期間の中でも）", () => {
    const d = dataset({
      contracts: [contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" })],
      members: [member({ memberId: "M1" })],
      rates: [rate("SE", 1)],
      assignments: [assignment({ memberId: "M1", contractId: "C1", startMonth: "2026-11", endMonth: "2027-03" })],
    });
    const w = validateDataset(d).filter((i) => i.code === "ASSIGNMENT_OUTSIDE_CONTRACT");
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toContain("2026-11-16〜2027-03");
    // 開始日を合わせれば警告なし
    d.assignments[0]!.startDate = "2026-11-16";
    expect(validateDataset(d).filter((i) => i.code === "ASSIGNMENT_OUTSIDE_CONTRACT")).toEqual([]);
  });

  it("計画を案件の契約に割り当てる: 月の途中で契約が切り替わる所で日付付きの区間に分ける", () => {
    const contracts = [
      { contractId: "C1", startMonth: "2026-04", endMonth: "2026-11", endDate: "2026-11-15" },
      { contractId: "C2", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" },
    ];
    expect(contractSegments(contracts, "2026-10", "2027-01")).toEqual([
      { contractId: "C1", startMonth: "2026-10", endMonth: "2026-11", endDate: "2026-11-15" },
      { contractId: "C2", startMonth: "2026-11", endMonth: "2027-01", startDate: "2026-11-16" },
    ]);
    // 入れた開始日が切り替わりの後なら後の契約だけ
    expect(contractSegments(contracts, "2026-11", "2026-12", { startDate: "2026-11-20" })).toEqual([{ contractId: "C2", startMonth: "2026-11", endMonth: "2026-12", startDate: "2026-11-20" }]);
    // 日付の無い契約だけなら今までと同じ（月で割り当て、日付は付けない）
    expect(contractSegments([{ contractId: "C1", startMonth: "2026-04", endMonth: "2027-03" }], "2026-10", "2026-12", { startDate: "2026-10-16" })).toEqual([{ contractId: "C1", startMonth: "2026-10", endMonth: "2026-12" }]);
  });

  it("期間の置き換え（＋ 変更）でも、切り替わりの日付が行に入る", () => {
    const contracts = [
      { contractId: "C1", startMonth: "2026-04", endMonth: "2026-11", endDate: "2026-11-15" },
      { contractId: "C2", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" },
    ];
    const res = replaceRange([], "2026-10", "2026-12", "1", (f, t, dates) => contractSegments(contracts, f, t, dates));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.edit.adds).toEqual([
      expect.objectContaining({ contractId: "C1", startMonth: "2026-10", endMonth: "2026-11", endDate: "2026-11-15" }),
      expect.objectContaining({ contractId: "C2", startMonth: "2026-11", endMonth: "2026-12", startDate: "2026-11-16" }),
    ]);
  });
});

describe("レビュー指摘の再発防止（§181）", () => {
  it("同じ月の中で開始日 > 終了日の契約は計算から外す（予算を出さない）", () => {
    const c = contract({ contractId: "C1", startMonth: "2026-11", endMonth: "2026-11", startDate: "2026-11-20", endDate: "2026-11-10", totalAmount: 1000 });
    expect(contractInvalidReason(c)).toContain("2026-11-20");
    expect(contractInvalidReason(contract({ contractId: "C2", startMonth: "2026-11", endMonth: "2026-11", startDate: "2026-11-10", endDate: "2026-11-20" }))).toBeNull();
  });

  it("＋ 変更で値だけ変えても、切り替わりの日より内側のアサインの日付（空き）を残す", () => {
    const contracts = [
      { contractId: "C1", startMonth: "2026-04", endMonth: "2026-11", endDate: "2026-11-15" },
      { contractId: "C2", startMonth: "2026-11", endMonth: "2027-03", startDate: "2026-11-16" },
    ];
    const rows = [
      { id: "r1", contractId: "C1", startMonth: "2026-10", endMonth: "2026-11", endDate: "2026-11-12", value: "0.5" },
      { id: "r2", contractId: "C2", startMonth: "2026-11", endMonth: "2026-12", startDate: "2026-11-20", value: "0.5" },
    ];
    const res = replaceRange(rows, "2026-10", "2026-12", "0.8", (f, t, dates) => contractSegments(contracts, f, t, dates));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const all = [...res.edit.updates.values(), ...res.edit.adds];
    expect(all).toEqual(expect.arrayContaining([
      expect.objectContaining({ contractId: "C1", endMonth: "2026-11", endDate: "2026-11-12", value: "0.8" }),
      expect.objectContaining({ contractId: "C2", startMonth: "2026-11", startDate: "2026-11-20", value: "0.8" }),
    ]));
  });
});

describe("マスタ編集（案件）", () => {
  const LEGACY = "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount,note\nC1,A社,保守,T1,2025-04,2026-02,1200000,\"メモ, あり\"\n";

  it("前の形式のファイルは開始日・終了日の列に変えて読む（保存すると移行される）。読んだだけでは変更なし", () => {
    const doc = parseMasterDoc("contracts", LEGACY);
    expect(doc.header).toEqual(["contract_id", "customer_name", "project_name", "team_id", "start_date", "end_date", "total_amount", "note"]);
    expect(serializeMasterDoc(doc).text).toBe("contract_id,customer_name,project_name,team_id,start_date,end_date,total_amount,note\nC1,A社,保守,T1,2025-04-01,2026-02-28,1200000,\"メモ, あり\"\n");
    expect(contractPeriodsOf(doc)).toEqual([{ startMonth: "2025-04", endMonth: "2026-02" }]);
  });

  it("開始日を月の途中に変えると、期間の月すべての予算が変わる（影響の月）", () => {
    const before = parseMasterDoc("contracts", LEGACY);
    const after = updateRow(before, "o0", { start_date: "2025-04-16" });
    const impact = impactBetween(before, after, { fromMonth: "2025-04", toMonth: "2025-06" });
    expect(impact.months).toEqual(["2025-04", "2025-05", "2025-06"]);
    expect(impact.columns).toEqual(["start_date"]);
  });
});

describe("移行コマンド（yojitsu-navi migrate-contracts）", () => {
  it("見出しと 2 つの列だけ変える。引用符・改行コード・BOM・ほかの列はそのまま", () => {
    const text = "﻿contract_id,customer_name,start_month,end_month,total_amount,note\r\nC1,\"A, 社\",2025-04,2026-02,100,\"改行\r\nあり\"\r\nC2,B社,2024-02,2024-02,5,\r\n";
    const r = migrateContractsText(text);
    expect(r.status).toBe("migrated");
    expect(r.rows).toBe(2);
    expect(r.invalid).toEqual([]);
    expect(r.text).toBe("﻿contract_id,customer_name,start_date,end_date,total_amount,note\r\nC1,\"A, 社\",2025-04-01,2026-02-28,100,\"改行\r\nあり\"\r\nC2,B社,2024-02-01,2024-02-29,5,\r\n");
    // 変えた結果は新しい形式として警告なしで読める
    expect(contractPeriodOfCells((c) => ({ start_date: "2024-02-01", end_date: "2024-02-29" })[c] ?? "")).toEqual({ startMonth: "2024-02", endMonth: "2024-02" });
  });

  it("年月でない値は変えずに知らせる。移行済み・列の無いファイルは変えない", () => {
    const r = migrateContractsText("contract_id,start_month,end_month\nC1,2025/04,\n");
    expect(r.invalid).toEqual([
      { row: 2, column: "start_month", value: "2025/04" },
      { row: 2, column: "end_month", value: "" },
    ]);
    expect(r.text).toBe("contract_id,start_date,end_date\nC1,2025/04,\n");
    expect(migrateContractsText("contract_id,start_date,end_date\nC1,2025-04-01,2026-03-31\n").status).toBe("already");
    expect(migrateContractsText("contract_id,total_amount\n").status).toBe("no-columns");
  });
});
