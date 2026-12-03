import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fitAllocation } from "../../src/core/plan.js";

describe("fitAllocation（§173 ワンクリック調整）", () => {
  it("超過はそのセルから引き、不足はそのセルに足す", () => {
    expect(fitAllocation(0.5, 1, 1.2, 1)).toBeCloseTo(0.3, 10);
    expect(fitAllocation(0.3, 1, 0.7, 1)).toBeCloseTo(0.6, 10);
    expect(fitAllocation(0, 1, 0.4, 1)).toBeCloseTo(0.6, 10);
  });
  it("浮動小数の誤差を残さない（0.1 + 0.2 など）", () => {
    expect(fitAllocation(0.1, 1, 0.3, 1)).toBe(0.8);
    expect(String(fitAllocation(0.2, 1, 0.1 + 0.6 + 0.2, 1))).toBe("0.3");
  });
  it("上限が 1.0 でない月（途中入社・不在。§119）はその上限に合わせる", () => {
    expect(fitAllocation(0.8, 1, 0.8, 0.5)).toBeCloseTo(0.5, 10);
    expect(fitAllocation(0.2, 1, 0.2, 0.5)).toBeCloseTo(0.5, 10);
  });
  it("引ききれないときは 0（その月の計画から外す）", () => {
    expect(fitAllocation(0.2, 1, 1.5, 1)).toBe(0);
    expect(fitAllocation(0.2, 1, 1.2, 1)).toBe(0);
  });
  it("日割りの月（share < 1）は合計の差を割合で割り戻す", () => {
    // 半月だけ掛かる 1.0 の行 → 0.5 として数えられている。合計 0.9 を 1.0 にするには行の値を 0.2 増やす
    expect(fitAllocation(1, 0.5, 0.9, 1)).toBeCloseTo(1.2, 10);
  });
  it("ちょうど・増減できない・値が不正なら null", () => {
    expect(fitAllocation(0.5, 1, 1, 1)).toBeNull();
    expect(fitAllocation(0, 1, 1.3, 1)).toBeNull();
    expect(fitAllocation(0.5, 0, 0.5, 1)).toBeNull();
    expect(fitAllocation(Number.NaN, 1, 0.5, 1)).toBeNull();
  });
  it("性質: 結果は 0 以上で、0 にしない限り合計はちょうど上限になる", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 3, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true }), fc.double({ min: 0, max: 3, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true }), (value, share, others, limit) => {
        const total = others + value * share;
        const next = fitAllocation(value, share, total, limit);
        if (next === null) return;
        expect(next).toBeGreaterThanOrEqual(0);
        const after = others + next * share;
        if (next > 0) expect(Math.abs(after - limit)).toBeLessThan(1e-9);
        else expect(after).toBeGreaterThan(limit - 1e-6);
      }),
    );
  });
});
