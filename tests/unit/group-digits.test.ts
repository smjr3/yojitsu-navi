/** 金額・単価の入力欄のカンマ（SPEC §194） */
import { describe, expect, it } from "vitest";
// @ts-expect-error 画面側の JS（型定義なし）
import { groupDigits } from "../../src/components/format.js";

describe("groupDigits", () => {
  it("3 桁ごとにカンマを付ける", () => {
    expect(groupDigits("1200000")).toBe("1,200,000");
    expect(groupDigits("999")).toBe("999");
    expect(groupDigits("1000")).toBe("1,000");
    expect(groupDigits("-50000")).toBe("-50,000");
  });
  it("小数はそのまま（整数部だけ区切る）", () => {
    expect(groupDigits("12500.5")).toBe("12,500.5");
  });
  it("カンマ入り（全角も）は付け直す", () => {
    expect(groupDigits("1,2,0,0")).toBe("1,200");
    expect(groupDigits("１２")).toBe("１２");
    expect(groupDigits("3，000")).toBe("3,000");
  });
  it("数でなければそのまま返す（検証で知らせる）", () => {
    expect(groupDigits("")).toBe("");
    expect(groupDigits("12000円")).toBe("12000円");
    expect(groupDigits("abc")).toBe("abc");
    expect(groupDigits(null)).toBe("");
  });
});
