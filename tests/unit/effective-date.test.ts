/**
 * 異動・役職・単価を日付で効かせる（SPEC §186）
 *   - CSV の任意列 effective_date（members.csv は旧名 status_date も読む、rates.csv にも）
 *   - 日付で引く索引（月で引くとその月に効く最後の行）
 *   - 実績の額・所属は作業時間の日付の時点（月の途中で変わった人は行を分ける）
 *   - 計画・見込みの単価は月の途中で変わる月だけ営業日で重み付け
 *   - 同じ月でも効く日が違えば重複でない
 */
import { describe, expect, it } from "vitest";
import { parseDataset } from "../../src/core/csv.js";
import { computeMonthCost, createLaborProvider, indexWorklogs } from "../../src/core/cost.js";
import { createMasterIndex, memberAt, monthRateFor, rateFor } from "../../src/core/masters.js";
import { validateDataset } from "../../src/core/validate.js";
import { parseMasterDoc, planSourcesFromDocs } from "../../src/core/masterEdit.js";
import { planView } from "../../src/core/plan.js";
import { orgChartAt } from "../../src/core/orgChart.js";
import { buildModel } from "../../src/core/model.js";
import { contract, dataset, member, rate, rule, team, worklog } from "./fixtures.js";

// 2026-07: 1 日が水曜。土日を除くと 23 営業日。16 日（木）より前の営業日は 11 日
const DAY = "2026-07-16";

describe("effective_date 列の読み方", () => {
  const base = { config: dataset().config, contracts: "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\n", mapping: "worklog_customer_name,worklog_project_name,contract_id\n", assignments: "member_id,contract_id,start_month,end_month,allocation\n", teams: "team_id,name,parent_team_id,effective_from\nT1,T,,2025-04\nT2,U,,2025-04\n", holidays: "date,name\n", worklogs: [] };
  const MEMBERS = "member_id,name,kind,title,department,section,team_id,effective_from\nM1,A,employee,一般,,,T1,2025-04\n";
  const RATES = "key,hourly_rate,effective_from\n一般,5000,2025-04\n";

  it("members.csv: effective_date を読む。旧名 status_date も同じ。両方あれば effective_date", () => {
    const now = parseDataset({ ...base, rates: RATES, members: `member_id,name,kind,title,department,section,team_id,effective_from,effective_date\nM1,A,employee,一般,,,T1,2026-07,${DAY}\n` });
    expect(now.dataset.members[0]!.effectiveDate).toBe(DAY);
    const old = parseDataset({ ...base, rates: RATES, members: `member_id,name,kind,title,department,section,team_id,effective_from,status_date\nM1,A,employee,一般,,,T1,2026-07,${DAY}\n` });
    expect(old.dataset.members[0]!.effectiveDate).toBe(DAY);
    const both = parseDataset({ ...base, rates: RATES, members: `member_id,name,kind,title,department,section,team_id,effective_from,effective_date,status_date\nM1,A,employee,一般,,,T1,2026-07,${DAY},2026-07-20\n` });
    expect(both.dataset.members[0]!.effectiveDate).toBe(DAY);
  });

  it("rates.csv: effective_date を読む。月の外の日付はエラー", () => {
    const ok = parseDataset({ ...base, members: MEMBERS, rates: `key,hourly_rate,effective_from,effective_date\n一般,5000,2025-04,\n一般,6000,2026-07,${DAY}\n` });
    expect(ok.dataset.rates.map((r) => r.effectiveDate)).toEqual([undefined, DAY]);
    expect(validateDataset(ok.dataset).filter((i) => i.code === "RATE_EFFECTIVE_DATE_INVALID")).toEqual([]);
    const bad = parseDataset({ ...base, members: MEMBERS, rates: "key,hourly_rate,effective_from,effective_date\n一般,6000,2026-07,2026-08-01\n" });
    expect(validateDataset(bad.dataset).find((i) => i.code === "RATE_EFFECTIVE_DATE_INVALID")).toMatchObject({ severity: "error", ref: { key: "一般" } });
  });
});

describe("日付で引く", () => {
  const masters = createMasterIndex(
    dataset({
      members: [member({ memberId: "M1", title: "一般", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", title: "主任", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("一般", 5000, "2025-04"), rate("主任", 6000, "2025-04")],
    }),
  );

  it("日で引くとその日の時点、月で引くとその月に効く最後の行（月末の時点）", () => {
    expect(memberAt(masters, "M1", "2026-07-15")?.teamId).toBe("T1");
    expect(memberAt(masters, "M1", DAY)?.teamId).toBe("T2");
    expect(memberAt(masters, "M1", "2026-07")?.teamId).toBe("T2");
    expect(memberAt(masters, "M1", "2026-06")?.teamId).toBe("T1");
    expect(rateFor(masters, "M1", "2026-07-15").hourlyRate).toBe(5000);
    expect(rateFor(masters, "M1", "2026-07-31").hourlyRate).toBe(6000);
  });

  it("計画・見込みの単価は、月の途中で変わる月だけ営業日で重み付け", () => {
    expect(monthRateFor(masters, "M1", "2026-07").hourlyRate).toBeCloseTo((5000 * 11 + 6000 * 12) / 23);
    expect(monthRateFor(masters, "M1", "2026-06").hourlyRate).toBe(5000);
    expect(monthRateFor(masters, "M1", "2026-08").hourlyRate).toBe(6000);
  });

  it("個人単価が月の途中で変わっても日付から", () => {
    const m = createMasterIndex(dataset({ members: [member({ memberId: "M1", title: "一般" })], rates: [rate("一般", 5000), { key: "M1", hourlyRate: 7000, effectiveFrom: "2026-07", effectiveDate: DAY }] }));
    expect(rateFor(m, "M1", "2026-07-15").hourlyRate).toBe(5000);
    expect(rateFor(m, "M1", DAY).hourlyRate).toBe(7000);
  });
});

describe("実績の額と所属は作業時間の日付の時点", () => {
  const masters = createMasterIndex(
    dataset({
      members: [member({ memberId: "M1", name: "山田", title: "一般", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", name: "山田", title: "主任", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("一般", 5000, "2025-04"), rate("主任", 6000, "2025-04")],
    }),
  );
  const logs = [
    { contractId: "C1", month: "2026-07", worklog: worklog({ date: "2026-07-10", memberId: "M1", hours: 2 }) },
    { contractId: "C1", month: "2026-07", worklog: worklog({ date: "2026-07-14", memberId: "M1", hours: 1 }) },
    { contractId: "C1", month: "2026-07", worklog: worklog({ date: "2026-07-20", memberId: "M1", hours: 4 }) },
  ];

  it("変わる前と後で行を分ける（単価・所属）。合計は日ごとの単価で", () => {
    const r = computeMonthCost([createLaborProvider(masters, indexWorklogs(logs))], ["labor"], "C1", "2026-07");
    expect(r.costLines.map((l) => [l.memberId, l.hours, l.hourlyRate, l.memberTeamId, l.amount])).toEqual([
      ["M1", 3, 5000, "T1", 15000],
      ["M1", 4, 6000, "T2", 24000],
    ]);
    expect(r.cost).toBe(39000);
    expect(r.worklogs.map((w) => w.hourlyRate)).toEqual([5000, 5000, 6000]);
  });

  it("変わらない月は今までどおり 1 行", () => {
    const r = computeMonthCost([createLaborProvider(masters, indexWorklogs(logs.map((l) => ({ ...l, month: "2026-06", worklog: { ...l.worklog, date: l.worklog.date.replace("2026-07", "2026-06") } }))))], ["labor"], "C1", "2026-06");
    expect(r.costLines).toHaveLength(1);
    expect(r.costLines[0]).toMatchObject({ hours: 7, hourlyRate: 5000, memberTeamId: "T1", amount: 35000 });
  });
});

describe("重複の検証", () => {
  it("同じ月でも効く日が違えば重複でない。同じ日なら重複", () => {
    const base = [member({ memberId: "M1", effectiveFrom: "2025-04" })];
    const two = validateDataset(dataset({ members: [...base, member({ memberId: "M1", teamId: null, effectiveFrom: "2026-07" }), member({ memberId: "M1", title: "主任", effectiveFrom: "2026-07", effectiveDate: DAY })], rates: [rate("SE", 1), rate("主任", 1)] }));
    expect(two.filter((i) => i.code === "DUPLICATE_MEMBER_ROW")).toEqual([]);
    const dup = validateDataset(dataset({ members: [...base, member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: DAY }), member({ memberId: "M1", title: "主任", effectiveFrom: "2026-07", effectiveDate: DAY })], rates: [rate("SE", 1), rate("主任", 1)] }));
    expect(dup.find((i) => i.code === "DUPLICATE_MEMBER_ROW")?.message).toContain(DAY);
  });
});

describe("月の途中の異動（日割りで両方の組織に。§186）", () => {
  const TEAMS = "team_id,name,parent_team_id,effective_from\nT1,一課,,2026-04\nT2,二課,,2026-04\n";
  const MEMBERS = ["member_id,name,kind,title,department,section,team_id,effective_from,status,effective_date", "M1,異動,employee,一般,,,T1,2026-04,,", `M1,異動,employee,一般,,,T2,2026-07,,${DAY}`, "M2,一課,employee,一般,,,T1,2026-04,,"].join("\n");
  const ASSIGN = "member_id,contract_id,start_month,end_month,allocation\nM1,C1,2026-04,2027-03,0.5\n";
  const CONTRACTS = "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\nC1,顧客,保守,T1,2026-04,2027-03,1200\n";
  const MONTHS = ["2026-06", "2026-07", "2026-08"];
  const view = (team: string) => planView(planSourcesFromDocs({ teams: parseMasterDoc("teams", TEAMS), members: parseMasterDoc("members", MEMBERS), assignments: parseMasterDoc("assignments", ASSIGN) }, CONTRACTS), team, MONTHS);

  it("リソース計画: 異動の月は両方の組織に出し、人数 × 1.0 は組織にいた営業日の割合", () => {
    const t1 = view("T1").rows.find((r) => r.memberId === "M1")!;
    expect(t1.teamShare[0]).toBe(1);
    expect(t1.teamShare[1]).toBeCloseTo(11 / 23);
    const t2 = view("T2").rows.find((r) => r.memberId === "M1")!;
    expect(t2.teamShare[1]).toBeCloseTo(12 / 23);
    expect(t2.teamShare[2]).toBe(1);
    // 人の上限（1 人分）は変わらない
    expect(t2.capacity).toEqual([1, 1, 1]);
  });

  it("体制図: 月末の所属に「＋」、前の所属に「−」。チップの負荷の上限はその組織にいた日の割合", () => {
    const d = dataset({
      teams: [team("T1", null, "2026-04"), team("T2", null, "2026-04")],
      members: [member({ memberId: "M1", teamId: "T1", effectiveFrom: "2026-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("SE", 1000)],
    });
    const c = orgChartAt(buildModel(d, { asOf: "2026-10-27" }), "2026-07");
    const inT2 = c.nodes.T2!.members.find((p) => p.memberId === "M1")!;
    expect(inT2).toMatchObject({ change: "joined", otherTeamId: "T1" });
    expect(inT2.capacity).toBeCloseTo(12 / 23);
    expect(c.nodes.T1!.members.find((p) => p.memberId === "M1")).toMatchObject({ change: "left", otherTeamId: "T2" });
  });
});

describe("Codex レビュー（§186）", () => {
  it("作業種別の行（workRows）は分けた原価の行をすべて使い、額と所属が案件の実績と合う", () => {
    const d = dataset({
      contracts: [contract({ contractId: "C1", customerName: "A社", teamId: "T1", startMonth: "2026-04", endMonth: "2027-03", totalAmount: 1_200_000 })],
      mappings: [rule("A社", "", "C1")],
      teams: [team("T1", null, "2025-04"), team("T2", null, "2025-04")],
      members: [member({ memberId: "M1", title: "一般", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", title: "主任", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("一般", 5000, "2025-04"), rate("主任", 6000, "2025-04")],
      worklogs: [worklog({ date: "2026-07-10", memberId: "M1", hours: 3, customerName: "A社" }), worklog({ date: "2026-07-20", memberId: "M1", hours: 4, customerName: "A社" })],
    });
    const m = buildModel(d, { asOf: "2026-10-27" });
    const rows = m.workRows.filter((r) => r.month === "2026-07" && r.contractId === "C1");
    expect(rows.reduce((s, r) => s + (r.amount ?? 0), 0)).toBe(39000);
    expect(rows.map((r) => [r.teamId, r.hours, r.amount]).sort()).toEqual([["T1", 3, 15000], ["T2", 4, 24000]]);
  });

  it("計画の単価: 月の途中で上がって月末までに戻っても、間の単価を重み付けに入れる", () => {
    const m = createMasterIndex(dataset({ members: [member({ memberId: "M1", title: "一般" })], rates: [rate("一般", 5000, "2025-04"), { key: "一般", hourlyRate: 10000, effectiveFrom: "2026-07", effectiveDate: "2026-07-10" }, { key: "一般", hourlyRate: 5000, effectiveFrom: "2026-07", effectiveDate: "2026-07-20" }] }));
    // 7/1〜9 の営業日 7 日、10〜17 日 6 日、20〜31 日 10 日
    expect(monthRateFor(m, "M1", "2026-07").hourlyRate).toBeCloseTo((5000 * 7 + 10000 * 6 + 5000 * 10) / 23);
  });
});
