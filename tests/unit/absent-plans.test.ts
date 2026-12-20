import { describe, expect, it } from "vitest";
import { withoutAbsentPlans } from "../../src/core/absentPlans.js";
import { createMasterIndex } from "../../src/core/masters.js";
import { buildModel } from "../../src/core/model.js";
import { periodShareAt } from "../../src/core/periodDates.js";
import type { MemberRecord } from "../../src/core/types.js";
import { assignment, contract, dataset, member, rate, team, weekdayHours } from "./fixtures.js";

/**
 * 不在（一時不在・終了）の期間に掛かる計画は数えない（SPEC §207）
 *
 * 入力した行は変えず、集計（計画時間・計画額・着地見込み）に渡す行だけを在籍の日に切り分ける。
 */
const active = member({ memberId: "M1", teamId: "T1" });
const index = (members: MemberRecord[]) => createMasterIndex({ members, rates: [], teams: [] });
const a = assignment({ memberId: "M1", contractId: "C1", startMonth: "2026-04", endMonth: "2027-03", allocation: 1 });

describe("withoutAbsentPlans", () => {
  it("不在に掛からない行は元の行のまま返す", () => {
    const out = withoutAbsentPlans([a], index([active]));
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(a);
  });

  it("終了した月から後ろを切る（日付の無い行は月の 1 日から）", () => {
    const out = withoutAbsentPlans([a], index([active, member({ memberId: "M1", effectiveFrom: "2026-09", status: "left" })]));
    expect(out).toEqual([{ ...a, endMonth: "2026-08" }]);
  });

  it("月の途中で終了したら、その日の前までを日割りで数える", () => {
    const out = withoutAbsentPlans([a], index([active, member({ memberId: "M1", effectiveFrom: "2026-09", effectiveDate: "2026-09-16", status: "left" })]));
    expect(out).toEqual([{ ...a, endMonth: "2026-09", endDate: "2026-09-15" }]);
    // 9 月の平日 22 日のうち 1〜15 日の 11 日
    expect(periodShareAt(out[0]!, "2026-09", [])).toBeCloseTo(11 / 22, 10);
  });

  it("一時不在から戻ったら、不在のあいだだけ抜けて 2 行になる", () => {
    const members = [
      active,
      member({ memberId: "M1", effectiveFrom: "2026-06", effectiveDate: "2026-06-10", status: "left", leave: "temporary" }),
      member({ memberId: "M1", effectiveFrom: "2026-08", teamId: "T1" }),
    ];
    const out = withoutAbsentPlans([a], index(members));
    expect(out).toEqual([
      { ...a, endMonth: "2026-06", endDate: "2026-06-09" },
      { ...a, startMonth: "2026-08" },
    ]);
  });

  it("全部が不在の期間の行は無くなる。開始日・終了日のある行は端の日付を保つ", () => {
    const left = [active, member({ memberId: "M1", effectiveFrom: "2026-05", status: "left" })];
    expect(withoutAbsentPlans([{ ...a, startMonth: "2026-06" }], index(left))).toEqual([]);
    const dated = { ...a, startDate: "2026-04-10" };
    expect(withoutAbsentPlans([dated], index(left))).toEqual([{ ...dated, endMonth: "2026-04" }]);
  });

  it("メンバーに登録の無い人・月の形式が違う行は触らない", () => {
    const unknown = { ...a, memberId: "M9" };
    const broken = { ...a, startMonth: "2026-13" };
    const out = withoutAbsentPlans([unknown, broken], index([active, member({ memberId: "M1", effectiveFrom: "2026-05", status: "left" })]));
    expect(out[0]).toBe(unknown);
    expect(out[1]).toBe(broken);
  });
});

describe("集計に入る計画", () => {
  const ds = (members: MemberRecord[]) =>
    dataset({
      contracts: [contract({ contractId: "C1", teamId: "T1" })],
      teams: [team("T1", null)],
      members,
      rates: [rate("SE", 5000)],
      assignments: [a],
    });
  const ASOF = "2026-10-27";

  it("終了した人の計画は、着地見込みの計画の明細にもメンバー別の計画にも入らない", () => {
    const base = buildModel(ds([active]), { asOf: ASOF });
    const left = buildModel(ds([active, member({ memberId: "M1", effectiveFrom: "2026-12", status: "left" })]), { asOf: ASOF });
    const lines = (m: typeof base) => m.contracts[0]!.assignmentPlan.lines;
    expect(lines(base).map((l) => l.month)).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(lines(left).map((l) => l.month)).toEqual(["2026-10", "2026-11"]);
    expect(lines(left).reduce((s, l) => s + l.amount, 0)).toBe((weekdayHours("2026-10") + weekdayHours("2026-11")) * 5000);
    const planned = (m: typeof base) => m.memberMonths.filter((x) => x.memberId === "M1" && x.plannedHours > 0).map((x) => x.month);
    expect(planned(left).at(-1)).toBe("2026-11");
    expect(planned(base).at(-1)).toBe("2027-03");
    // 入力した行は変えない
    expect(left.contracts[0]!.assignmentPlan.hasAssignments).toBe(true);
  });
});
