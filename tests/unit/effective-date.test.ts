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
import { createMasterIndex, isWorkingAt, leftDateOf, memberAt, monthPresenceAt, monthRateFor, rateFor, scopeShareAt } from "../../src/core/masters.js";
import { buildMemberMonths } from "../../src/core/members.js";
import { mergeMembers } from "../../scripts/lib/members-merge.js";
import { assignmentPlanOf } from "../../src/core/forecast.js";
import { validateDataset } from "../../src/core/validate.js";
import { impactOfChange, parseMasterDoc, planSourcesFromDocs } from "../../src/core/masterEdit.js";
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

  it("月の途中から単価が引ける人（入社前は単価なし）は、単価のある日だけで平均する（0 円の日で薄めない）", () => {
    const m = createMasterIndex(dataset({ members: [member({ memberId: "M9", title: "一般", effectiveFrom: "2026-07", effectiveDate: DAY })], rates: [rate("一般", 5000, "2025-04")] }));
    const r = monthRateFor(m, "M9", "2026-07");
    expect(r.hourlyRate).toBe(5000);
    expect(r.rateMissing).toBe(false);
    // 個人単価が月の途中から始まり、役職単価の受け皿も無い
    const p = createMasterIndex(dataset({ members: [member({ memberId: "M1", title: "" })], rates: [{ key: "M1", hourlyRate: 6000, effectiveFrom: "2026-07", effectiveDate: DAY }] }));
    expect(monthRateFor(p, "M1", "2026-07").hourlyRate).toBe(6000);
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

describe("Codex レビュー 2（§186）", () => {
  it("重複: 日付の無い行と同じ月の 1 日の行は同じ日なので重複", () => {
    const r = validateDataset(dataset({ members: [member({ memberId: "M1", effectiveFrom: "2026-07" }), member({ memberId: "M1", title: "主任", effectiveFrom: "2026-07", effectiveDate: "2026-07-01" })], rates: [rate("SE", 1), rate("主任", 1)] }));
    expect(r.some((i) => i.code === "DUPLICATE_MEMBER_ROW")).toBe(true);
  });

  it("月の途中で不在になって戻る月も在籍の日だけ数える", () => {
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: DAY }), member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-20" })] }));
    // 16・17 日の 2 営業日だけ不在
    expect(monthPresenceAt((id, m) => idx.members.at(id, m), "M1", "2026-07", [])).toEqual({ present: 21, total: 23 });
  });

  it("異動: 前の組織に営業日が 1 日も無ければ、前の組織の割合は 0", () => {
    // 2026-08: 1・2 日は土日、3 日（月）に T1 → T2
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-08", effectiveDate: "2026-08-03" })] }));
    const at = (id: string, m: string) => idx.members.at(id, m);
    expect(scopeShareAt(at, "M1", "2026-08", (t) => t === "T1", [])).toBe(0);
    expect(scopeShareAt(at, "M1", "2026-08", (t) => t === "T2", [])).toBe(1);
  });
});

describe("Codex レビュー 3（§186）", () => {
  it("月の初めの営業日から不在の月は、在籍 0 日（全部の月とみなさない）", () => {
    // 2026-08: 1・2 日は土日
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", effectiveFrom: "2026-08", status: "left", effectiveDate: "2026-08-03" })] }));
    expect(monthPresenceAt((id, m) => idx.members.at(id, m), "M1", "2026-08", [])).toEqual({ present: 0, total: 21 });
  });

  it("異動と不在が同じ月: 所属の割合は在籍した日のうちの割合（不在を二重に引かない）", () => {
    // 7/10 に T1 → T2、7/20 から不在。在籍 13 営業日のうち T1 7 日・T2 6 日
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: "2026-07-10" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-20" })] }));
    const at = (id: string, m: string) => idx.members.at(id, m);
    const p = monthPresenceAt(at, "M1", "2026-07", [])!;
    expect(p).toEqual({ present: 13, total: 23 });
    expect((scopeShareAt(at, "M1", "2026-07", (t) => t === "T1", []) * p.present) / p.total).toBeCloseTo(7 / 23);
    expect((scopeShareAt(at, "M1", "2026-07", (t) => t === "T2", []) * p.present) / p.total).toBeCloseTo(6 / 23);
  });

  it("リソース計画: 月の中で 2 回異動した人は間の組織にも出る", () => {
    const TEAMS = "team_id,name,parent_team_id,effective_from\nT1,一課,,2026-04\nT2,二課,,2026-04\nT3,三課,,2026-04\n";
    const MEMBERS = ["member_id,name,kind,title,department,section,team_id,effective_from,status,effective_date", "M1,異動,employee,一般,,,T1,2026-04,,", "M1,異動,employee,一般,,,T2,2026-07,,2026-07-10", "M1,異動,employee,一般,,,T3,2026-07,,2026-07-20"].join("\n");
    const v = planView(planSourcesFromDocs({ teams: parseMasterDoc("teams", TEAMS), members: parseMasterDoc("members", MEMBERS), assignments: parseMasterDoc("assignments", "member_id,contract_id,start_month,end_month,allocation\n") }, "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\n"), "T2", ["2026-07"]);
    const row = v.rows.find((r) => r.memberId === "M1")!;
    expect(row.teamShare[0]).toBeCloseTo(6 / 23);
  });

  it("影響: 効く日だけ動かした変更も過去の月に影響あり", () => {
    const header = ["key", "hourly_rate", "effective_from", "effective_date"];
    const before = [["一般", "5000", "2025-04", ""], ["一般", "6000", "2026-07", "2026-07-16"]];
    const after = [["一般", "5000", "2025-04", ""], ["一般", "6000", "2026-07", "2026-07-10"]];
    expect(impactOfChange("rates", header, before, after, { fromMonth: "2026-04", toMonth: "2026-10" }).months).toEqual(["2026-07"]);
  });

  it("不在の期間に付いた作業時間: 月の中で戻ってまた不在になっても、その日に不在なら警告", () => {
    const d = dataset({
      members: [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-10" }), member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-15" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-20" })],
      worklogs: [worklog({ date: "2026-07-13", memberId: "M1", hours: 2 }), worklog({ date: "2026-07-16", memberId: "M1", hours: 3 })],
    });
    const w = validateDataset(d).find((i) => i.code === "WORKLOG_AFTER_LEFT");
    expect(w?.ref).toMatchObject({ memberId: "M1", hours: 2 });
  });
});

describe("Codex レビュー 4（§186）", () => {
  it("不在になった日: 月の中で戻ってまた不在になった人は後の不在の日", () => {
    const rows = [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-10" }), member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-15" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-20" })];
    expect(leftDateOf(rows)).toBe("2026-07-20");
    // 並びが日付の順でなくても
    expect(leftDateOf([rows[0]!, rows[3]!, rows[1]!, rows[2]!])).toBe("2026-07-20");
  });
});

describe("Codex レビュー 5（§186）", () => {
  it("運用保守以外の実績の額も作業時間の日付の単価", () => {
    const m = createMasterIndex(dataset({ members: [member({ memberId: "M1", title: "一般" })], rates: [rate("一般", 5000, "2025-04"), { key: "一般", hourlyRate: 6000, effectiveFrom: "2026-07", effectiveDate: DAY }] }));
    const out = buildMemberMonths([], [], m, () => 160, { actuals: [{ memberId: "M1", memberName: "M1", month: "2026-07", type: "会議", hours: 8, date: "2026-07-10" }] });
    expect(out[0]!.byContract[0]!.actualCost).toBe(40000);
  });

  it("前月も月末も不在で、月の中だけ在籍した月は稼働", () => {
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", effectiveFrom: "2026-06", status: "left" }), member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-10" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-20" })] }));
    const at = (id: string, d: string) => idx.members.at(id, d);
    expect(isWorkingAt(at, "M1", "2026-07", () => false)).toBe(true);
    expect(monthPresenceAt(at, "M1", "2026-07", [])).toEqual({ present: 6, total: 23 });
    expect(isWorkingAt(at, "M1", "2026-08", () => false)).toBe(false);
  });
});

describe("Codex レビュー 6（§186）", () => {
  const m = createMasterIndex(dataset({ members: [member({ memberId: "M1", title: "一般" })], rates: [rate("一般", 5000, "2025-04"), { key: "一般", hourlyRate: 10000, effectiveFrom: "2026-07", effectiveDate: DAY }] }));
  const a = { memberId: "M1", contractId: "C1", startMonth: "2026-07", endMonth: "2026-07", startDate: DAY, allocation: 1 };

  it("計画の単価は、アサインの期間に入る日だけで重み付け（着地見込み・メンバー別）", () => {
    const plan = assignmentPlanOf({ asOfMonth: "2026-07", config: dataset().config, masters: m, monthHours: () => 184, assignments: [a] }, contract({ contractId: "C1", startMonth: "2026-04", endMonth: "2027-03", totalAmount: 1 }));
    expect(plan.lines[0]!.hourlyRate).toBe(10000);
    const c = contract({ contractId: "C1", startMonth: "2026-04", endMonth: "2027-03", totalAmount: 1 });
    const mm = buildMemberMonths([{ contract: c, months: [] } as never], [a], m, () => 184);
    // 12 営業日 / 23 × 184h × 10,000
    expect(mm[0]!.plannedCost).toBe(Math.round((12 / 23) * 184 * 10000));
  });

  it("応援の人: 一日も組織の範囲にいない月は、役職だけ変わる行があっても 1", () => {
    const idx = createMasterIndex(dataset({ members: [member({ memberId: "M1", teamId: "T2", effectiveFrom: "2025-04" }), member({ memberId: "M1", title: "主任", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })] }));
    expect(scopeShareAt((id, d) => idx.members.at(id, d), "M1", "2026-07", (t) => t === "T1", [])).toBe(1);
  });

  it("人事データの取り込み: 同じ月の行がファイルで日付の順でなくても、効いている行を直す", () => {
    const base = { member_id: "M1", kind: "employee", title: "一般", department: "", section: "", status: "" };
    const rows = [{ ...base, name: "A", team_id: "T2", effective_from: "2026-07", effective_date: "2026-07-20" }, { ...base, name: "A", team_id: "T1", effective_from: "2026-07", effective_date: "2026-07-10" }];
    const r = mergeMembers(rows, [{ memberId: "M1", name: "B" }], "2026-08");
    expect(r.rows.at(-1)).toMatchObject({ effective_from: "2026-08", name: "B", team_id: "T2" });
  });
});

describe("Codex レビュー 7（§186）", () => {
  it("リソース計画: 不在のまま月の途中に別の組織へ戻った人は、前の組織に出さない", () => {
    const TEAMS = "team_id,name,parent_team_id,effective_from\nT1,一課,,2026-04\nT2,二課,,2026-04\n";
    const MEMBERS = ["member_id,name,kind,title,department,section,team_id,effective_from,status,effective_date", "M1,復帰,employee,一般,,,T1,2026-04,,", "M1,復帰,employee,一般,,,T1,2026-06,left,", `M1,復帰,employee,一般,,,T2,2026-07,,${DAY}`].join("\n");
    const v = (t: string) => planView(planSourcesFromDocs({ teams: parseMasterDoc("teams", TEAMS), members: parseMasterDoc("members", MEMBERS), assignments: parseMasterDoc("assignments", "member_id,contract_id,start_month,end_month,allocation\n") }, "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\n"), t, ["2026-07"]);
    expect(v("T1").rows.find((r) => r.memberId === "M1")).toBeUndefined();
    expect(v("T2").rows.find((r) => r.memberId === "M1")).toBeDefined();
  });
});

describe("Codex レビュー 8（§186）", () => {
  it("ヘッダーのユーザー名の引き当ても効く日の順", async () => {
    const { gitlabUsernameIndex } = await import("../../src/core/myHours.js");
    const rows = [member({ memberId: "M1", effectiveFrom: "2025-04" }), { ...member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-20" }), gitlabUsername: "new_user" }, { ...member({ memberId: "M1", effectiveFrom: "2026-07", effectiveDate: "2026-07-10" }), gitlabUsername: "old_user" }];
    expect([...gitlabUsernameIndex(rows, "2026-07")].map(([u]) => u)).toEqual(["new_user"]);
  });
});

describe("Codex レビュー 9（§186）", () => {
  it("運用保守以外の作業種別の行も、所属は作業時間の日付の時点", () => {
    const d = dataset({
      teams: [team("T1", null, "2025-04"), team("T2", null, "2025-04")],
      members: [member({ memberId: "M1", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("SE", 1000)],
      taskTypes: [{ task: "社内会議", category: "outside", group: "会社業務" }],
      worklogs: [worklog({ date: "2026-07-10", memberId: "M1", hours: 8, customerName: "", projectName: "", task: "社内会議" }), worklog({ date: "2026-07-20", memberId: "M1", hours: 8, customerName: "", projectName: "", task: "社内会議" })],
    });
    const rows = buildModel(d, { asOf: "2026-10-27" }).workRows.filter((r) => r.category === "outside" && r.month === "2026-07");
    expect(rows.map((r) => [r.teamId, r.hours])).toEqual([["T1", 8], ["T2", 8]]);
  });
});

describe("Codex レビュー 10（§186）", () => {
  it("リソース計画の不在の日は、表示の期間に依らず最後に続く不在の最初の日", () => {
    const TEAMS = "team_id,name,parent_team_id,effective_from\nT1,一課,,2026-04\n";
    const MEMBERS = ["member_id,name,kind,title,department,section,team_id,effective_from,status,effective_date", "M1,戻る,employee,一般,,,T1,2026-04,,", "M1,戻る,employee,一般,,,T1,2026-06,left,2026-06-10", "M1,戻る,employee,一般,,,T1,2026-07,,2026-07-15", "M1,戻る,employee,一般,,,T1,2026-07,left,2026-07-20"].join("\n");
    const v = (ms: string[]) => planView(planSourcesFromDocs({ teams: parseMasterDoc("teams", TEAMS), members: parseMasterDoc("members", MEMBERS), assignments: parseMasterDoc("assignments", "member_id,contract_id,start_month,end_month,allocation\n") }, "contract_id,customer_name,project_name,team_id,start_month,end_month,total_amount\n"), "T1", ms).rows.find((r) => r.memberId === "M1")!;
    expect(v(["2026-06", "2026-07"]).leftDate).toBe("2026-07-20");
    expect(v(["2026-07"]).leftDate).toBe("2026-07-20");
  });
});

describe("Codex レビュー 11（§186）", () => {
  it("メンバー詳細の履歴も効く日の順", async () => {
    const { memberRecordsOf } = await import("../../src/core/members.js");
    const rows = [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: "2026-07-20" }), member({ memberId: "M1", teamId: "T1", effectiveFrom: "2026-07", effectiveDate: "2026-07-10" })];
    expect(memberRecordsOf({ members: rows }, "M1").map((r) => r.effectiveDate ?? "")).toEqual(["", "2026-07-10", "2026-07-20"]);
  });

  it("チーム詳細の応援の印: 月の途中で異動した人は月末の所属で（原価の行の順に依らない）", async () => {
    const { teamMemberCosts } = await import("../../src/core/team-detail.js");
    const d = dataset({
      contracts: [contract({ contractId: "C1", customerName: "A社", teamId: "T1", startMonth: "2026-04", endMonth: "2027-03", totalAmount: 1_200_000 })],
      mappings: [rule("A社", "", "C1")],
      teams: [team("T1", null, "2025-04"), team("T2", null, "2025-04")],
      members: [member({ memberId: "M1", teamId: "T1", effectiveFrom: "2025-04" }), member({ memberId: "M1", teamId: "T2", effectiveFrom: "2026-07", effectiveDate: DAY })],
      rates: [rate("SE", 1000)],
      worklogs: [worklog({ date: "2026-07-10", memberId: "M1", hours: 3, customerName: "A社" }), worklog({ date: "2026-07-20", memberId: "M1", hours: 4, customerName: "A社" })],
    });
    const m = buildModel(d, { asOf: "2026-10-27" });
    const r = teamMemberCosts(m, ["C1"], { from: "2026-07", to: "2026-07" }, new Set(["T1"]));
    expect(r[0]).toMatchObject({ memberId: "M1", supportAtLast: true });
  });
});

describe("Codex レビュー 12（§186）", () => {
  it("不在の途中に役職・所属だけ変えた不在の行があっても、不在の期間の作業時間は警告（不在の日は最初の日）", () => {
    const d = dataset({
      members: [member({ memberId: "M1", effectiveFrom: "2025-04" }), member({ memberId: "M1", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-10" }), member({ memberId: "M1", title: "主任", effectiveFrom: "2026-07", status: "left", effectiveDate: "2026-07-15" })],
      rates: [rate("SE", 1), rate("主任", 1)],
      worklogs: [worklog({ date: "2026-07-01", memberId: "M1", hours: 1 }), worklog({ date: "2026-07-16", memberId: "M1", hours: 2 })],
    });
    const w = validateDataset(d).find((i) => i.code === "WORKLOG_AFTER_LEFT");
    expect(w?.ref).toMatchObject({ memberId: "M1", hours: 2 });
    expect(w?.message).toContain("2026-07-10");
  });
});
