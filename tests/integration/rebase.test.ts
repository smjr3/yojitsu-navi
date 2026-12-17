/**
 * 計算基準日の置き換え（SPEC §75）: ビルドした日の Model を、画面で開いた人の今日に置き換える。
 * 置き換えた Model は、その日にビルドした Model と（作業時間から作る値はそのままで）同じになる。
 */
import { beforeAll, describe, expect, it } from "vitest";
import { buildModel } from "../../src/core/model.js";
import { addMonths, isWorklogStale, rebaseModel, todayJst, viewerAsOf, withoutFutureWorklogs } from "../../src/core/index.js";
import type { Dataset, Model } from "../../src/core/types.js";
import { loadDataset } from "../../scripts/lib/load.js";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "..", "..");
const BASE = "2026-10-27";
const GEN = `${BASE}T00:00:00Z`;

/** BASE から n 日後（YYYY-MM-DD） */
function plusDays(n: number): string {
  const [y, m, d] = BASE.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}

let dataset: Dataset;
let base: Model;
beforeAll(() => {
  dataset = loadDataset(REPO).dataset;
  base = buildModel(dataset, { asOf: BASE, generatedAt: GEN });
});

/** 比べる値（作業時間の明細・警告・生成時刻は除く） */
function comparable(m: Model) {
  return {
    meta: { ...m.meta, generatedAt: null, asOfFixed: undefined },
    contracts: m.contracts.map((r) => ({
      id: r.contract.contractId,
      status: r.months.map((cm) => `${cm.month}:${cm.status}`),
      forecasts: r.forecasts,
      plan: r.assignmentPlan,
    })),
    teamTree: m.teamTree,
    rootTeamIds: m.rootTeamIds,
  };
}

describe("rebaseModel", () => {
  it.each([
    ["同じ月の数日後（取り込みが止まった）", 4],
    ["翌月（工数の確定日の前後）", 6],
    ["翌月の確定日の後", 10],
    ["2 か月後", 45],
    ["翌年度", 170],
  ])("%s: その日にビルドした Model と同じ", (_label, days) => {
    const asOf = plusDays(days);
    const rebased = rebaseModel(base, asOf);
    // 取り込んだ日（BASE）の時点で先の日付だった作業時間は、置き換えでは足し直さない（§178。次のビルドで入る）ので、その日のビルドも同じデータで比べる
    const fresh = buildModel(withoutFutureWorklogs(dataset, BASE), { asOf, generatedAt: GEN });
    expect(comparable(rebased)).toEqual(comparable(fresh));
  });

  it("取り込みが前月の確定日より前で止まっていれば、確定日を過ぎても前月は速報のまま（§8・§136）", () => {
    expect(dataset.worklogFetchedAt?.slice(0, 10)).toBe(BASE);
    const rebased = rebaseModel(base, plusDays(22)); // 11 月の確定日（第 3 営業日）の後
    expect(rebased.meta.lastFinalMonth).toBe("2026-09");
    const oct = rebased.contracts.flatMap((r) => r.months.filter((cm) => cm.month === "2026-10"));
    expect(oct.length).toBeGreaterThan(0);
    expect(oct.every((cm) => cm.status === "preliminary")).toBe(true);
    // 取り込みが追いつけば確定
    const caughtUp = buildModel({ ...dataset, worklogFetchedAt: `${plusDays(22)}T09:00:00+09:00` }, { asOf: plusDays(22), generatedAt: GEN });
    expect(caughtUp.meta.lastFinalMonth).toBe("2026-10");
  });

  it("同じ日なら元の Model をそのまま返し、元の Model は変えない", () => {
    expect(rebaseModel(base, BASE)).toBe(base);
    const before = JSON.stringify(comparable(base));
    rebaseModel(base, plusDays(40));
    expect(JSON.stringify(comparable(base))).toBe(before);
  });

  it("実績・予算（作業時間から作る値）と取得日時は変わらない", () => {
    const rebased = rebaseModel(base, plusDays(40));
    expect(rebased.meta.worklogFetchedAt).toBe(base.meta.worklogFetchedAt);
    // 工数以外の費用（§198）は日付で今日までの分を数え直すので、作業時間の分（cost − otherCost）で比べる
    const labor = (m: Model["contracts"][number]["months"][number]) => [m.cost - (m.otherCost ?? 0), m.budget, m.hours];
    rebased.contracts.forEach((r, i) => {
      expect(r.months.map(labor)).toEqual(base.contracts[i]!.months.map(labor));
    });
  });

  it("工数以外の費用（§198）: 置き換えた日までの分が実績になり、登録済みの額は変わらない", () => {
    const rebased = rebaseModel(base, plusDays(40));
    const before = base.contracts.find((r) => r.contract.contractId === "C011")!;
    const after = rebased.contracts.find((r) => r.contract.contractId === "C011")!;
    const sum = (r: typeof before, k: "otherCost" | "otherScheduled") => r.months.reduce((a, m) => a + (m[k] ?? 0), 0);
    expect(sum(after, "otherCost")).toBeGreaterThan(sum(before, "otherCost"));
    expect(sum(after, "otherScheduled")).toBe(sum(before, "otherScheduled"));
    after.months.forEach((m) => expect(m.cost - (m.otherCost ?? 0)).toBe(before.months.find((x) => x.month === m.month)!.cost - (before.months.find((x) => x.month === m.month)!.otherCost ?? 0)));
  });

  it("不正な日付は受け付けない", () => {
    expect(() => rebaseModel(base, "2026-13-01")).toThrow(RangeError);
  });
});

describe("viewerAsOf", () => {
  const now = new Date(Date.UTC(2026, 10, 3, 16, 0)); // 日本時間では 11 月 4 日 1 時
  it("固定していなければ日本時間の今日（端末のタイムゾーンに依らない）", () => {
    expect(todayJst(now)).toBe("2026-11-04");
    expect(viewerAsOf({ asOf: BASE }, now)).toBe("2026-11-04");
  });
  it("YOJITSU_AS_OF で固定したビルドはそのまま", () => {
    expect(viewerAsOf({ asOf: BASE, asOfFixed: true }, now)).toBe(BASE);
  });
  it("端末の時計がビルドした日より前でも、ビルドした日より前に戻さない", () => {
    expect(viewerAsOf({ asOf: "2026-11-10" }, now)).toBe("2026-11-10");
  });
  it("基準月が進むと期間の既定（今月）も進む", () => {
    const rebased = rebaseModel(base, viewerAsOf({ asOf: BASE }, now));
    expect(rebased.meta.asOfMonth).toBe(addMonths(base.meta.asOfMonth, 1));
  });
});

describe("isWorklogStale", () => {
  it("最後の取得が今日か昨日（日本時間）なら止まっていない、それより前なら止まっている", () => {
    // 2026-10-26T22:00Z = 日本時間 10 月 27 日 7 時
    const meta = { worklogFetchedAt: "2026-10-26T22:00:00Z" };
    expect(isWorklogStale({ ...meta, asOf: "2026-10-27" })).toBe(false);
    expect(isWorklogStale({ ...meta, asOf: "2026-10-28" })).toBe(false);
    expect(isWorklogStale({ ...meta, asOf: "2026-10-29" })).toBe(true);
    // 月をまたぐ
    expect(isWorklogStale({ worklogFetchedAt: "2026-10-30T15:30:00Z", asOf: "2026-11-01" })).toBe(false);
    expect(isWorklogStale({ worklogFetchedAt: "2026-10-30T14:30:00Z", asOf: "2026-11-01" })).toBe(true);
  });
  it("取得したことが無い・日時が壊れているときは止まっていない扱い（「未取得」と出す）", () => {
    expect(isWorklogStale({ worklogFetchedAt: null, asOf: BASE })).toBe(false);
    expect(isWorklogStale({ worklogFetchedAt: "x", asOf: BASE })).toBe(false);
  });
});
