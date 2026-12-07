/**
 * 環境の設定（SPEC §175。data/settings.csv）
 * - 値があれば config.json に重ねる（作業時間の登録先・ほかのシステムへのリンク・金額の単位の既定）。空・読めない値は config.json のまま
 * - 読めない値は確認要求（公開は止めない）
 * - ビルドの設定（site-settings.js）と計算コア（siteSettings.ts）は同じ読み方
 */
import { describe, expect, it } from "vitest";
import { applySiteSettings, parseDayHours, parseNoticeMonths, parseSiteLinks, validateSiteSettings, type Config } from "../../src/core/index.js";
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
