/**
 * 環境の設定（SPEC §175。data/settings.csv、マスタ編集の「環境の設定」タブ）
 *
 * 導入先ごとに変わる値を、リポジトリ（config.json）を直さずにマスタ編集から変える。
 * 1 行 = 1 項目（key,value）。値が空・無い項目は config.json の値を使う。
 * 読み込み（parseDataset）で config に重ねるので、画面・計算は Config だけを見ればよい。
 */
import type { Config, MoneyUnit } from "./types.js";
import type { ValidationIssue } from "./validate.js";
import { T } from "../i18n/index.js";

/** 項目（key の値）。並びはタブの入力欄の順 */
export const SITE_SETTING_KEYS = ["worklog_entry_url", "links", "default_unit", "hours_per_business_day", "notice_months", "standard_hours_per_month", "closing_business_day", "plan_gap_ratio", "plan_gap_min_hours"] as const;
export type SiteSettingKey = (typeof SITE_SETTING_KEYS)[number];

export const MONEY_UNITS: readonly MoneyUnit[] = ["yen", "thousandYen", "millionYen"];

/** 他システムへのリンク（右上「⋯」に並べる） */
export interface SiteLink {
  name: string;
  url: string;
}

/** http・https の URL か（javascript: などは使わない） */
export function isWebUrl(v: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(v.trim());
}

/**
 * 「ほかのシステムへのリンク」の欄（1 行に「名前 URL」。名前と URL の間は空白かタブ）を読む。
 * 読めない行は bad に行番号（1 から）を入れて飛ばす
 */
export function parseSiteLinks(text: string): { links: SiteLink[]; bad: number[] } {
  const links: SiteLink[] = [];
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const s = line.trim();
    if (s === "") return;
    const m = /^(.*?)[\s　]+(https?:\/\/\S+)$/i.exec(s);
    if (!m || m[1]!.trim() === "" || !isWebUrl(m[2]!)) bad.push(i + 1);
    else links.push({ name: m[1]!.trim(), url: m[2]! });
  });
  return { links, bad };
}

/**
 * 「1 日の実働時間」の欄（§183）を時間（小数）にする。「7.75」も「7:45」も 7.75。全角の数字も読む。
 * 0 より大きく 24 以下でなければ null（使わない）
 */
export function parseDayHours(text: string): number | null {
  const s = text.normalize("NFKC").trim();
  let h: number;
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(s);
  if (hm) h = Number(hm[1]) + Number(hm[2]) / 60;
  else if (/^\d+(\.\d+)?$/.test(s)) h = Number(s);
  else return null;
  return Number.isFinite(h) && h > 0 && h <= 24 ? h : null;
}

/** 確認が必要な実績を通知する月数の範囲（§188。今月を含む） */
export const NOTICE_MONTHS_MIN = 1;
export const NOTICE_MONTHS_MAX = 12;

/** 「通知する期間」の欄（§188）を月数にする。全角の数字も読む。1〜12 の整数でなければ null（使わない） */
export function parseNoticeMonths(text: string): number | null {
  const s = text.normalize("NFKC").trim();
  if (!/^\d{1,2}$/.test(s)) return null;
  const n = Number(s);
  return n >= NOTICE_MONTHS_MIN && n <= NOTICE_MONTHS_MAX ? n : null;
}

/**
 * 「今月＋確定前の前月」（§197）の値。notice_months に月数の代わりに書く。
 * 今月の分と、前月の確定日（closing_business_day）までは前月の分も通知する
 */
export const NOTICE_UNTIL_CLOSING = "closing";

/** notice_months が「今月＋確定前の前月」（§197）か。大文字・全角も読む */
export function isNoticeUntilClosing(text: string): boolean {
  return text.normalize("NFKC").trim().toLowerCase() === NOTICE_UNTIL_CLOSING;
}

/** 数（全角・桁区切りも読む）。読めなければ null */
function numberOf(text: string): number | null {
  const s = text.normalize("NFKC").trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** 確定日（翌月の第 N 営業日。§189）の範囲 */
export const CLOSING_DAY_MIN = 1;
export const CLOSING_DAY_MAX = 10;
/** 「月の確定日」の欄（§189）。1〜10 の整数でなければ null（使わない） */
export function parseClosingDay(text: string): number | null {
  const n = numberOf(text);
  return n !== null && Number.isInteger(n) && n >= CLOSING_DAY_MIN && n <= CLOSING_DAY_MAX ? n : null;
}

/** 「1.0 人月の標準時間」の欄（§189）。0 より大きく 744（31 日 × 24 時間）以下でなければ null */
export function parseStandardHours(text: string): number | null {
  const n = numberOf(text);
  return n !== null && n > 0 && n <= 744 ? n : null;
}

/** ずれの比率の選択肢（%。§189） */
export const PLAN_GAP_PERCENTS: readonly number[] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
/** 「ずれとみなす比率」の欄（§189。% の整数、「30%」も可）を比率（0.3）にする。1〜100 でなければ null */
export function parseGapPercent(text: string): number | null {
  const n = numberOf(text.normalize("NFKC").trim().replace(/%$/, ""));
  return n !== null && Number.isInteger(n) && n >= 1 && n <= 100 ? n / 100 : null;
}

/** 「ずれとみなす最小の時間差」の欄（§189）。0 以上 744 以下でなければ null */
export function parseGapHours(text: string): number | null {
  const n = numberOf(text);
  return n !== null && n >= 0 && n <= 744 ? n : null;
}

/** settings.csv の行（key → value。同じ key は後の行） */
export function settingsMap(rows: ReadonlyArray<{ key: string; value: string }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) out.set(r.key.trim(), r.value);
  return out;
}

/** config に環境の設定を重ねる（空・不正な値は重ねない。不正な値は validateSiteSettings が知らせる） */
export function applySiteSettings(config: Config, rows: ReadonlyArray<{ key: string; value: string }>): Config {
  const m = settingsMap(rows);
  // currency は config.json で省略できる（型は必須だが読み込みは補わない）ので ?. で読む
  const base = (config as Partial<Config>).currency;
  const out: Config = { ...config };
  const configUnit = config.configDefaultUnit ?? base?.defaultUnit;
  if (configUnit !== undefined) out.configDefaultUnit = configUnit;
  const url = (m.get("worklog_entry_url") ?? "").trim();
  if (isWebUrl(url)) out.worklogEntryUrl = url;
  const links = parseSiteLinks(m.get("links") ?? "").links;
  if (links.length > 0) out.links = links;
  const unit = (m.get("default_unit") ?? "").trim() as MoneyUnit;
  if (MONEY_UNITS.includes(unit)) out.currency = { ...(base ?? { code: "JPY" }), defaultUnit: unit };
  // 1 日の実働時間（§183）。上書きする前の config.json の値は configHoursPerBusinessDay に残す（画面の「config.json のまま」・変更の影響の比べる元）
  out.configHoursPerBusinessDay = config.configHoursPerBusinessDay ?? config.hoursPerBusinessDay;
  const dayHours = parseDayHours(m.get("hours_per_business_day") ?? "");
  if (dayHours !== null) out.hoursPerBusinessDay = dayHours;
  // 確認が必要な実績を通知する期間（§188）。空なら NOTICE_MONTHS（3 か月）。「今月＋確定前の前月」（§197）は月数 1 ＋ 確定日まで前月も
  const noticeRaw = m.get("notice_months") ?? "";
  const noticeMonths = parseNoticeMonths(noticeRaw);
  if (noticeMonths !== null) out.noticeMonths = noticeMonths;
  else if (isNoticeUntilClosing(noticeRaw)) {
    out.noticeMonths = 1;
    out.noticeUntilClosing = true;
  }
  // 確定日・1.0 人月の標準時間（§189）。上書きする前の config.json の値を残す（画面の「config.json のまま」）
  out.configClosingBusinessDay = config.configClosingBusinessDay ?? config.closingBusinessDay;
  const closing = parseClosingDay(m.get("closing_business_day") ?? "");
  if (closing !== null) out.closingBusinessDay = closing;
  out.configStandardHoursPerMonth = config.configStandardHoursPerMonth ?? config.standardHoursPerMonth;
  const stdHours = parseStandardHours(m.get("standard_hours_per_month") ?? "");
  if (stdHours !== null) out.standardHoursPerMonth = stdHours;
  // 計画と実績のずれの目安（§189）。空なら PLAN_GAP_RATIO・PLAN_GAP_MIN_HOURS
  const gapRatio = parseGapPercent(m.get("plan_gap_ratio") ?? "");
  if (gapRatio !== null) out.planGapRatio = gapRatio;
  const gapHours = parseGapHours(m.get("plan_gap_min_hours") ?? "");
  if (gapHours !== null) out.planGapMinHours = gapHours;
  return out;
}

/** 値の確かめ（読めない値は使わずに config.json の値のまま。公開は止めない） */
export function validateSiteSettings(rows: ReadonlyArray<{ key: string; value: string; row?: number }>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const file = "settings.csv";
  const seen = new Set<string>();
  for (const r of rows) {
    const key = r.key.trim();
    const v = r.value.trim();
    const at = r.row !== undefined ? { row: r.row } : {};
    // 同じ項目が 2 行以上あるときは後の行を使う（settingsMap・ビルド側と同じ）。前の行は使わないと知らせる
    if (seen.has(key)) issues.push({ severity: "warning", code: "SETTING_DUPLICATE_KEY", file, ...at, message: T.checks.settingDuplicateKey.replace("{key}", key) });
    seen.add(key);
    if (!(SITE_SETTING_KEYS as readonly string[]).includes(key)) {
      issues.push({ severity: "warning", code: "SETTING_UNKNOWN_KEY", file, ...at, message: T.checks.settingUnknownKey.replace("{key}", key) });
      continue;
    }
    if (v === "") continue;
    if (key === "worklog_entry_url" && !isWebUrl(v)) issues.push({ severity: "warning", code: "SETTING_INVALID_URL", file, ...at, message: T.checks.settingInvalidUrl });
    if (key === "default_unit" && !(MONEY_UNITS as readonly string[]).includes(v)) issues.push({ severity: "warning", code: "SETTING_INVALID_UNIT", file, ...at, message: T.checks.settingInvalidUnit });
    if (key === "hours_per_business_day" && parseDayHours(v) === null) issues.push({ severity: "warning", code: "SETTING_INVALID_HOURS", file, ...at, message: T.checks.settingInvalidHours });
    if (key === "notice_months" && parseNoticeMonths(v) === null && !isNoticeUntilClosing(v)) issues.push({ severity: "warning", code: "SETTING_INVALID_NOTICE_MONTHS", file, ...at, message: T.checks.settingInvalidNoticeMonths });
    if (key === "closing_business_day" && parseClosingDay(v) === null) issues.push({ severity: "warning", code: "SETTING_INVALID_CLOSING_DAY", file, ...at, message: T.checks.settingInvalidClosingDay });
    if (key === "standard_hours_per_month" && parseStandardHours(v) === null) issues.push({ severity: "warning", code: "SETTING_INVALID_STANDARD_HOURS", file, ...at, message: T.checks.settingInvalidStandardHours });
    if (key === "plan_gap_ratio" && parseGapPercent(v) === null) issues.push({ severity: "warning", code: "SETTING_INVALID_GAP_RATIO", file, ...at, message: T.checks.settingInvalidGapRatio });
    if (key === "plan_gap_min_hours" && parseGapHours(v) === null) issues.push({ severity: "warning", code: "SETTING_INVALID_GAP_HOURS", file, ...at, message: T.checks.settingInvalidGapHours });
    if (key === "links") {
      const bad = parseSiteLinks(r.value).bad;
      if (bad.length > 0) issues.push({ severity: "warning", code: "SETTING_INVALID_LINKS", file, ...at, message: T.checks.settingInvalidLinks.replace("{lines}", bad.join("、")) });
    }
  }
  return issues;
}
