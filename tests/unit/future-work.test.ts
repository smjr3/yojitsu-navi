import { describe, expect, it } from "vitest";
import { futureWorkOf, raisedAllocation } from "../../src/core/futureWork.js";
import { buildModel } from "../../src/core/model.js";
import type { Dataset, Worklog } from "../../src/core/types.js";
import { contract, dataset, member, rate, rule, team, worklog } from "./fixtures.js";

/**
 * 先の日付まで登録された作業時間をリソース計画に取り込む材料（SPEC §192）
 *
 * - 案件に紐付いた運用保守の作業時間を人 × 契約 × 月にまとめる。今月は今日までの分と先の日付の分の合計、来月以降は先の日付の分
 * - 先の日付の分が無い人 × 契約 × 月は出さない。紐付かない分・運用保守以外は数えない
 * - 計画に書く人月は、計画より多いときだけ（下げない）
 */
const C = "ABC株式会社";
const P = "保守";
const ASOF = "2026-10-27";

function ds(worklogs: Worklog[], extra: Partial<Dataset> = {}): Dataset {
  return dataset({
    contracts: [contract({ contractId: "C1", customerName: C, projectName: P, teamId: "T1" })],
    mappings: [rule(C, P, "C1")],
    teams: [team("T1", null)],
    members: [member({ memberId: "M1", name: "山田", title: "SE", teamId: "T1" }), member({ memberId: "M2", name: "鈴木", title: "SE", teamId: "T1" })],
    rates: [rate("SE", 5000)],
    worklogs,
    worklogFetchedAt: "2026-10-27T01:00:00Z",
    ...extra,
  });
}
const opts = { asOf: ASOF, generatedAt: "2026-10-27T02:00:00Z" };

describe("先の日付の作業時間のまとめ（§192）", () => {
  it("今月は今日までの分と先の分の合計、来月は先の分。先の分が無い人・月は出さない", () => {
    const m = buildModel(
      ds([
        worklog({ date: "2026-09-30", memberId: "M1", customerName: C, projectName: P, hours: 99 }), // 先月は入れない
        worklog({ date: "2026-10-01", memberId: "M1", customerName: C, projectName: P, hours: 8 }),
        worklog({ date: "2026-10-27", memberId: "M1", customerName: C, projectName: P, hours: 6 }), // 今日（実績側）
        worklog({ date: "2026-10-28", memberId: "M1", customerName: C, projectName: P, hours: 8 }),
        worklog({ date: "2026-11-02", memberId: "M1", customerName: C, projectName: P, hours: 7.5 }),
        worklog({ date: "2026-11-04", memberId: "M1", customerName: C, projectName: P, hours: 7.5 }),
        worklog({ date: "2026-10-05", memberId: "M2", customerName: C, projectName: P, hours: 40 }), // M2 は先の分が無い
      ]),
      opts,
    );
    expect(m.futureWork).toEqual([
      { memberId: "M1", contractId: "C1", month: "2026-10", hours: 22, future: true },
      { memberId: "M1", contractId: "C1", month: "2026-11", hours: 15, future: true },
    ]);
  });

  it("紐付かない作業時間・運用保守以外は数えない", () => {
    const m = buildModel(
      ds(
        [
          worklog({ date: "2026-10-28", memberId: "M1", customerName: "未登録の顧客", projectName: "何か", hours: 8 }),
          worklog({ date: "2026-10-29", memberId: "M1", customerName: C, projectName: P, task: "提案", hours: 4 }),
          worklog({ date: "2026-10-30", memberId: "M1", customerName: C, projectName: P, task: "問い合わせ対応", hours: 2 }),
        ],
        { taskTypes: [{ task: "提案", category: "outside" }, { task: "問い合わせ対応", category: "contract" }] },
      ),
      opts,
    );
    expect(m.futureWork).toEqual([{ memberId: "M1", contractId: "C1", month: "2026-10", hours: 2, future: true }]);
  });

  it("月の途中で契約が切り替わる案件: 先の分が無い前の契約の今日までの分も future: false で出す（案件ごとに合わせて数える）", () => {
    const m = buildModel(
      ds(
        [
          worklog({ date: "2026-10-06", memberId: "M1", customerName: C, projectName: P, hours: 40 }), // 前の契約（10/15 まで）
          worklog({ date: "2026-10-20", memberId: "M1", customerName: C, projectName: P, hours: 20 }), // 次の契約・今日まで
          worklog({ date: "2026-10-28", memberId: "M1", customerName: C, projectName: P, hours: 8 }), // 次の契約・先の日付
        ],
        {
          contracts: [
            contract({ contractId: "C1", customerName: C, projectName: P, teamId: "T1", startMonth: "2026-04", endMonth: "2026-10", endDate: "2026-10-15" }),
            contract({ contractId: "C2", customerName: C, projectName: P, teamId: "T1", startMonth: "2026-10", endMonth: "2027-03", startDate: "2026-10-16" }),
          ],
          mappings: [rule(C, P, "C1"), rule(C, P, "C2")],
        },
      ),
      opts,
    );
    expect(m.futureWork).toEqual([
      { memberId: "M1", contractId: "C1", month: "2026-10", hours: 40, future: false },
      { memberId: "M1", contractId: "C2", month: "2026-10", hours: 28, future: true },
    ]);
  });

  it("先の日付の行が無ければ空（紐付けをやり直さない）", () => {
    let called = 0;
    const out = futureWorkOf([worklog({ date: "2026-10-27", memberId: "M1", hours: 8 })], ASOF, () => {
      called++;
      return [];
    });
    expect(out).toEqual([]);
    expect(called).toBe(0);
  });

  it("並びは社員番号 → 月 → 契約ID で決まる（入力の順に依らない）", () => {
    const logs = [
      worklog({ date: "2026-11-02", memberId: "M2", hours: 1 }),
      worklog({ date: "2026-10-28", memberId: "M2", hours: 1 }),
      worklog({ date: "2026-10-29", memberId: "M1", hours: 1 }),
    ];
    const assign = (ls: Worklog[]) => ls.map((w) => ({ worklog: w, month: w.date.slice(0, 7), contractId: w.memberId === "M1" ? "C2" : "C1" }));
    const a = futureWorkOf(logs, ASOF, assign);
    const b = futureWorkOf([...logs].reverse(), ASOF, assign);
    expect(a).toEqual(b);
    expect(a.map((x) => `${x.memberId}|${x.month}`)).toEqual(["M1|2026-10", "M2|2026-10", "M2|2026-11"]);
  });
});

describe("計画に書く人月（§192）", () => {
  it("登録の時間を人月に直し、計画より多いときだけ返す（小数 2 桁に切り上げ）", () => {
    // 160h の月に 70.75h = 0.4421... → 0.45
    expect(raisedAllocation(0.3, 1, 70.75, 160)).toBe(0.45);
    // ちょうどの値は切り上げない（浮動小数の誤差で 0.51 にしない）
    expect(raisedAllocation(0, 1, 80, 160)).toBe(0.5);
    expect(raisedAllocation(0, 1, 0.1 * 3 * 160, 160)).toBe(0.3);
  });

  it("計画のほうが多い・同じなら下げない（null）", () => {
    expect(raisedAllocation(0.9, 1, 80, 160)).toBeNull();
    expect(raisedAllocation(0.5, 1, 80, 160)).toBeNull();
  });

  it("月の途中から掛かる行は、その月に掛かる割合で割り戻す", () => {
    // 半月だけ掛かる行（割合 0.5）で 40h / 160h = 0.25 → 行に書くのは 0.5
    expect(raisedAllocation(0.2, 0.5, 40, 160)).toBe(0.5);
  });

  it("月の時間が 0・時間が 0 以下・割合が 0・数でない値は null", () => {
    expect(raisedAllocation(0, 1, 10, 0)).toBeNull();
    expect(raisedAllocation(0, 1, 0, 160)).toBeNull();
    expect(raisedAllocation(0, 0, 10, 160)).toBeNull();
    expect(raisedAllocation(Number.NaN, 1, 10, 160)).toBeNull();
  });
});
