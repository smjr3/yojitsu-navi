/**
 * 環境の設定（SPEC §175。data/settings.csv）
 * - 値があれば config.json に重ねる（作業時間の登録先・ほかのシステムへのリンク・金額の単位の既定）。空・読めない値は config.json のまま
 * - 読めない値は確認要求（公開は止めない）
 * - ビルドの設定（site-settings.js）と計算コア（siteSettings.ts）は同じ読み方
 */
import { describe, expect, it } from "vitest";
import { applySiteSettings, compareWorkPlan, parseClosingDay, parseDayHours, parseGapHours, parseGapPercent, parseNoticeMonths, parseSiteLinks, parseStandardHours, planGapKindOf, planGapThresholds, validateSiteSettings, type Config } from "../../src/core/index.js";
import { impactOfChange } from "../../src/core/masterEdit.js";
import { siteLinksOf, siteSettingsOf } from "../../src/components/site-settings.js";

const config = { currency: { code: "JPY", defaultUnit: "millionYen" }, worklogEntryUrl: "https://a.example/old" } as unknown as Config;
const row = (key: string, value: string, r = 2) => ({ key, value, row: r });

describe("applySiteSettings", () => {
  it("値のある項目だけ重ねる", () => {
    const c = applySiteSettings(config, [row("worklog_entry_url", " https://b.example/x "), row("links", "勤怠 https://b.example/a\n\n案件\thttps://b.example/p"), row("default_unit", "yen")]);
    expect(c.worklogEntryUrl).toBe("https://b.example/x");
    expect(c.links).toEqual([
      { name: "勤怠", url: "https://b.example/a" },
      { name: "案件", url: "https://b.example/p" },
    ]);
    expect(c.currency.defaultUnit).toBe("yen");
    expect(config.currency.defaultUnit).toBe("millionYen");
    // マスタ編集の「config.json のまま」に出す単位は、上書きする前の値
    expect(c.configDefaultUnit).toBe("millionYen");
  });
  it("config.json に currency が無くても読める（URL だけ・単位だけ）", () => {
    const noCur = { worklogEntryUrl: "" } as unknown as Config;
    expect(applySiteSettings(noCur, [row("worklog_entry_url", "https://b.example/x")]).worklogEntryUrl).toBe("https://b.example/x");
    expect(applySiteSettings(noCur, [row("default_unit", "yen")]).currency.defaultUnit).toBe("yen");
  });
  it("同じ項目が 2 行以上なら後の行（ビルド側も同じ）", () => {
    const rows = [row("worklog_entry_url", "https://b.example/first"), row("worklog_entry_url", "https://b.example/last", 3)];
    expect(applySiteSettings(config, rows).worklogEntryUrl).toBe("https://b.example/last");
    expect(siteSettingsOf(config, rows.map((r) => [r.key, r.value])).entryUrl).toBe("https://b.example/last");
  });
  it("空・読めない値は config.json のまま（javascript: の URL は使わない）", () => {
    const c = applySiteSettings(config, [row("worklog_entry_url", "javascript:alert(1)"), row("default_unit", "dollar"), row("links", "")]);
    expect(c.worklogEntryUrl).toBe("https://a.example/old");
    expect(c.currency.defaultUnit).toBe("millionYen");
    expect(c.links).toBeUndefined();
  });
});

describe("validateSiteSettings", () => {
  it("読めない値・使わない項目は確認要求", () => {
    const issues = validateSiteSettings([row("worklog_entry_url", "example.com", 2), row("default_unit", "dollar", 3), row("links", "名前だけ\n勤怠 https://b.example/a\nhttps://only.example", 4), row("color", "red", 5), row("default_unit", "", 6)]);
    expect(issues.map((i) => [i.code, i.severity, i.row])).toEqual([
      ["SETTING_INVALID_URL", "warning", 2],
      ["SETTING_INVALID_UNIT", "warning", 3],
      ["SETTING_INVALID_LINKS", "warning", 4],
      ["SETTING_UNKNOWN_KEY", "warning", 5],
      // 同じ項目の 2 行目（後の行を使う）
      ["SETTING_DUPLICATE_KEY", "warning", 6],
    ]);
    expect(issues[2]!.message).toContain("1、3 行目");
  });
});

describe("ビルドの設定（site-settings.js）は計算コアと同じ読み方", () => {
  const texts = ["勤怠 https://b.example/a\n名前だけ\n 案件　https://b.example/p \nhttps://x.example\nftp ftp://x", ""];
  it.each(texts)("リンク %#", (t) => {
    expect(siteLinksOf(t)).toEqual(parseSiteLinks(t).links);
  });
  it("登録先: settings.csv の値 → 無ければ config.json の値", () => {
    expect(siteSettingsOf({ worklogEntryUrl: "https://a.example/old" }, [["worklog_entry_url", "https://b.example/x"]]).entryUrl).toBe("https://b.example/x");
    expect(siteSettingsOf({ worklogEntryUrl: "https://a.example/old" }, [["worklog_entry_url", "bad"]]).entryUrl).toBe("https://a.example/old");
    expect(siteSettingsOf({}, []).entryUrl).toBe("");
  });
});

describe("1 日の実働時間（§183）", () => {
  const base = { ...config, hoursPerBusinessDay: 8 } as Config;
  it("7.75 も 7:45 も 7.75 時間。全角も読む。0 以下・24 超・読めない値は null", () => {
    expect(parseDayHours("7.75")).toBe(7.75);
    expect(parseDayHours(" 7:45 ")).toBe(7.75);
    expect(parseDayHours("７．７５")).toBe(7.75);
    expect(parseDayHours("8")).toBe(8);
    for (const bad of ["", "0", "25", "-1", "7時間", "7:60", "abc"]) expect(parseDayHours(bad)).toBeNull();
  });
  it("値があれば config.json に重ね、上書きする前の値を残す。読めない値は config.json のまま", () => {
    const c = applySiteSettings(base, [row("hours_per_business_day", "7.75")]);
    expect(c.hoursPerBusinessDay).toBe(7.75);
    expect(c.configHoursPerBusinessDay).toBe(8);
    expect(applySiteSettings(base, [row("hours_per_business_day", "x")]).hoursPerBusinessDay).toBe(8);
    expect(validateSiteSettings([row("hours_per_business_day", "x", 2)]).map((i) => i.code)).toEqual(["SETTING_INVALID_HOURS"]);
    expect(validateSiteSettings([row("hours_per_business_day", "7:45", 2)])).toEqual([]);
  });
  it("通知する期間（§188）: 1〜12 の月数だけ使う。読めない値は既定のまま・確認要求", () => {
    expect(parseNoticeMonths("6")).toBe(6);
    expect(parseNoticeMonths("１２")).toBe(12);
    for (const bad of ["", "0", "13", "1.5", "三", "-1"]) expect(parseNoticeMonths(bad)).toBeNull();
    expect(applySiteSettings(base, [row("notice_months", "6")]).noticeMonths).toBe(6);
    expect(applySiteSettings(base, [row("notice_months", "13")]).noticeMonths).toBeUndefined();
    expect(validateSiteSettings([row("notice_months", "13", 2)]).map((i) => i.code)).toEqual(["SETTING_INVALID_NOTICE_MONTHS"]);
    expect(validateSiteSettings([row("notice_months", "6", 2)])).toEqual([]);
    // 今月＋確定前の前月（§197）: 月数は 1、前月は確定日まで
    const c = applySiteSettings(base, [row("notice_months", "closing")]);
    expect([c.noticeMonths, c.noticeUntilClosing]).toEqual([1, true]);
    expect(applySiteSettings(base, [row("notice_months", "ＣＬＯＳＩＮＧ")]).noticeUntilClosing).toBe(true);
    expect(applySiteSettings(base, [row("notice_months", "6")]).noticeUntilClosing).toBeUndefined();
    expect(validateSiteSettings([row("notice_months", "closing", 2)])).toEqual([]);
  });
  it("変えると計算の範囲の月すべてに影響。同じ時間（7.75 と 7:45・空と config.json と同じ値）やリンクだけの変更は影響なし", () => {
    const range = { fromMonth: "2026-04", toMonth: "2026-06" };
    const ctx = { configHoursPerBusinessDay: 8 };
    const h = ["key", "value"];
    const imp = (before: string[][], after: string[][]) => impactOfChange("settings", h, before, after, range, ctx);
    expect(imp([], [["hours_per_business_day", "7.75"]])).toEqual({ months: ["2026-04", "2026-05", "2026-06"], keys: ["hours_per_business_day"], columns: ["value"] });
    expect(imp([["hours_per_business_day", "7.75"]], [["hours_per_business_day", "7:45"]]).months).toEqual([]);
    expect(imp([], [["hours_per_business_day", "8"]]).months).toEqual([]);
    expect(imp([["hours_per_business_day", "7.75"]], []).months).toHaveLength(3);
    expect(imp([], [["links", "勤怠 https://b.example/a"]]).months).toEqual([]);
    expect(imp([], [["notice_months", "6"]]).months).toEqual([]);
  });
});

describe("1 人月の標準時間・月の確定日・計画とのずれの目安（§189）", () => {
  const base = { ...config, standardHoursPerMonth: 160, closingBusinessDay: 3 } as Config;
  it("読み方（全角・桁区切り・% も読む。範囲外・小数の日・文字は null）", () => {
    expect(parseStandardHours("１５５．５")).toBe(155.5);
    for (const bad of ["", "0", "745", "-1", "abc"]) expect(parseStandardHours(bad)).toBeNull();
    expect(parseClosingDay("５")).toBe(5);
    expect(parseClosingDay("10")).toBe(10);
    for (const bad of ["", "0", "11", "2.5", "x"]) expect(parseClosingDay(bad)).toBeNull();
    expect(parseGapPercent("30")).toBe(0.3);
    expect(parseGapPercent("５０％")).toBe(0.5);
    for (const bad of ["", "0", "101", "12.5", "0.3"]) expect(parseGapPercent(bad)).toBeNull();
    expect(parseGapHours("0")).toBe(0);
    expect(parseGapHours("7.5")).toBe(7.5);
    for (const bad of ["", "-1", "745", "x"]) expect(parseGapHours(bad)).toBeNull();
  });
  it("値があれば重ね、上書きする前の config.json の値を残す。空・読めない値は今までどおり", () => {
    const c = applySiteSettings(base, [row("standard_hours_per_month", "155"), row("closing_business_day", "5"), row("plan_gap_ratio", "50"), row("plan_gap_min_hours", "8")]);
    expect([c.standardHoursPerMonth, c.configStandardHoursPerMonth, c.closingBusinessDay, c.configClosingBusinessDay]).toEqual([155, 160, 5, 3]);
    expect(planGapThresholds(c)).toEqual({ ratio: 0.5, minHours: 8 });
    const d = applySiteSettings(base, [row("standard_hours_per_month", "x"), row("closing_business_day", "11"), row("plan_gap_ratio", ""), row("plan_gap_min_hours", "-1")]);
    expect([d.standardHoursPerMonth, d.closingBusinessDay]).toEqual([160, 3]);
    expect(planGapThresholds(d)).toEqual({ ratio: 0.3, minHours: 16 });
    // 2 回重ねても config.json の値を覚えている
    expect(applySiteSettings(c, []).configStandardHoursPerMonth).toBe(160);
  });
  it("読めない値は確認要求（公開は止めない）", () => {
    const codes = validateSiteSettings([row("standard_hours_per_month", "0"), row("closing_business_day", "15"), row("plan_gap_ratio", "200"), row("plan_gap_min_hours", "x")]).map((i) => [i.code, i.severity]);
    expect(codes).toEqual([
      ["SETTING_INVALID_STANDARD_HOURS", "warning"],
      ["SETTING_INVALID_CLOSING_DAY", "warning"],
      ["SETTING_INVALID_GAP_RATIO", "warning"],
      ["SETTING_INVALID_GAP_HOURS", "warning"],
    ]);
    expect(validateSiteSettings([row("standard_hours_per_month", "150"), row("closing_business_day", "1"), row("plan_gap_ratio", "30%"), row("plan_gap_min_hours", "0")])).toEqual([]);
  });
  it("ずれの判定は変えた目安で（作業時間の計画との比較も同じ）", () => {
    // 計画 100h・実績 120h: 既定（30%・16h）ではずれなし、10%・8h なら多い
    expect(planGapKindOf(100, 120)).toBeNull();
    const t = planGapThresholds({ planGapRatio: 0.1, planGapMinHours: 8 });
    expect(planGapKindOf(100, 120, t.ratio, t.minHours)).toBe("over");
    const judged = { from: "2026-04", to: "2026-04" };
    const plans = [{ month: "2026-04", hours: 100 }] as unknown as Parameters<typeof compareWorkPlan>[0];
    const rows = [{ month: "2026-04", hours: 120, category: "contract" }] as unknown as Parameters<typeof compareWorkPlan>[1];
    expect(compareWorkPlan(plans, rows, judged).kind).toBeNull();
    expect(compareWorkPlan(plans, rows, judged, t).kind).toBe("over");
  });
});
