import { describe, expect, it } from "vitest";
import { aggregate } from "../../src/core/aggregate.js";
import { encodeDaily } from "../../src/core/daily.js";
import { buildModel, withoutFutureWorklogs } from "../../src/core/model.js";
import { encodeDailyHistory, encodeMemberDays } from "../../src/core/timeBuckets.js";
import type { Dataset, Worklog } from "../../src/core/types.js";
import { validateDataset } from "../../src/core/validate.js";
import { contract, dataset, member, rate, rule, team, worklog } from "./fixtures.js";

/**
 * 今日より後の日付の作業時間は数えない（SPEC §178）
 *
 * 別のシステムの都合で、今月の残りや翌月の分まで先に登録されることがある。
 * 速報・実績・消化率・時間には今日（asOf）までの分だけを入れ、先の日付の分は知らせずに読み飛ばす。
 * その日が来れば（その日のビルドで）数に入る。
 */
const C = "ABC株式会社";
const P = "保守";
const ASOF = "2026-10-27";

const pastAndToday: Worklog[] = [
  worklog({ date: "2026-09-10", memberId: "M1", customerName: C, projectName: P, hours: 25 }),
  worklog({ date: "2026-10-01", memberId: "M1", customerName: C, projectName: P, hours: 8 }),
  worklog({ date: "2026-10-27", memberId: "M2", customerName: C, projectName: P, hours: 6 }), // 今日は数える
];
const future: Worklog[] = [
  worklog({ date: "2026-10-28", memberId: "M1", customerName: C, projectName: P, hours: 8 }),
  worklog({ date: "2026-10-30", memberId: "M2", customerName: C, projectName: P, hours: 40 }),
  worklog({ date: "2026-11-02", memberId: "M1", customerName: C, projectName: P, hours: 80 }),
  worklog({ date: "2026-10-29", memberId: "M3", customerName: "未登録の顧客", projectName: "", hours: 3 }), // 紐付かない未来の行
];

function ds(worklogs: Worklog[]): Dataset {
  return dataset({
    contracts: [contract({ contractId: "C1", customerName: C, projectName: P, teamId: "T1" })],
    mappings: [rule(C, P, "C1")],
    teams: [team("T1", null)],
    members: [member({ memberId: "M1", name: "山田", title: "SE", teamId: "T1" }), member({ memberId: "M2", name: "鈴木", title: "SE", teamId: "T1" })],
    rates: [rate("SE", 5000)],
    worklogs,
    worklogFetchedAt: "2026-10-27T01:00:00Z",
  });
}

const opts = { asOf: ASOF, generatedAt: "2026-10-27T02:00:00Z" };
// 先の日付の行を途中に混ぜる（並び順に依らない）
const mixed = ds([pastAndToday[0]!, future[0]!, pastAndToday[1]!, future[1]!, future[3]!, pastAndToday[2]!, future[2]!]);
const withFuture = buildModel(mixed, opts);
const withoutFuture = buildModel(ds(pastAndToday), opts);

describe("今日より後の日付の作業時間（§178）", () => {
  it("先の日付の行があっても無くても、Model はまったく同じ（警告・確認要求も増えない）", () => {
    // 違うのはリソース計画に取り込む材料（futureWork。§192）だけ
    const { futureWork, ...rest } = withFuture;
    const { futureWork: none, ...restWithout } = withoutFuture;
    expect(rest).toEqual(restWithout);
    expect(none).toEqual([]);
    expect(futureWork!.length).toBeGreaterThan(0);
  });

  it("今月は今日の分まで、過去の月は変わらない、先の月は 0", () => {
    const months = new Map(withFuture.contracts[0]!.months.map((m) => [m.month, m]));
    expect(months.get("2026-09")!.hours).toBe(25);
    expect(months.get("2026-09")!.cost).toBe(125_000);
    expect(months.get("2026-10")!.hours).toBe(14);
    expect(months.get("2026-10")!.cost).toBe(70_000);
    expect(months.get("2026-10")!.worklogs.map((w) => w.date)).toEqual(["2026-10-01", "2026-10-27"]);
    expect(months.get("2026-11")!.hours).toBe(0);
    expect(months.get("2026-11")!.cost).toBe(0);
    expect(withFuture.unmapped).toEqual([]);
  });

  it("集計（実績・消化率）も今日までの分だけ", () => {
    const period = { from: "2026-10", to: "2026-10" };
    expect(aggregate(withFuture, { period }).cost).toBe(70_000);
    expect(aggregate(withFuture, { period })).toEqual(aggregate(withoutFuture, { period }));
  });

  it("画面に配る日ごと・メンバーごとのデータも同じ", () => {
    expect(encodeDaily(withFuture)).toEqual(encodeDaily(withoutFuture));
    expect(encodeDailyHistory(withFuture)).toEqual(encodeDailyHistory(withoutFuture));
    const plans = { assignments: [], outsidePlans: [] };
    expect(encodeMemberDays(withFuture, plans)).toEqual(encodeMemberDays(withoutFuture, plans));
    expect(withFuture.memberMonths).toEqual(withoutFuture.memberMonths);
    expect(withFuture.workRows).toEqual(withoutFuture.workRows);
  });

  it("その日が来れば数に入る（翌日以降のビルド）", () => {
    const later = buildModel(mixed, { ...opts, asOf: "2026-10-30" });
    const oct = later.contracts[0]!.months.find((m) => m.month === "2026-10")!;
    expect(oct.hours).toBe(14 + 8 + 40);
    expect(later.unmapped.reduce((a, g) => a + g.hours, 0)).toBe(3);
    // 過去の月は変わらない
    const sep = (m: typeof later) => m.contracts[0]!.months.find((x) => x.month === "2026-09");
    expect(sep(later)).toEqual(sep(withFuture));
  });

  it("元のデータは変えない。先の日付が無ければ同じものを返す", () => {
    const before = mixed.worklogs.length;
    const cut = withoutFutureWorklogs(mixed, ASOF);
    expect(mixed.worklogs).toHaveLength(before);
    expect(cut.worklogs.map((w) => w.date)).toEqual(["2026-09-10", "2026-10-01", "2026-10-27"]);
    const plain = ds(pastAndToday);
    expect(withoutFutureWorklogs(plain, ASOF)).toBe(plain);
  });

  it("データ確認の点検（未紐付けなど）にも数えない。日付・時間の不正は全行で数える", () => {
    const bad = ds([...pastAndToday, ...future, worklog({ date: "2026-11-31", memberId: "M1", customerName: C, projectName: P, hours: 1 })]);
    const codes = (asOf?: string) => validateDataset(bad, asOf ? { asOf } : {}).map((i) => i.code);
    expect(codes(ASOF)).not.toContain("UNMAPPED_WORKLOG");
    expect(codes(ASOF)).toContain("WORKLOG_INVALID_DATE");
    // 基準日を渡さなければ今までどおり全行（その日が来れば出る）
    expect(codes()).toContain("UNMAPPED_WORKLOG");
    expect(codes("2026-10-29")).toContain("UNMAPPED_WORKLOG");
  });
});
