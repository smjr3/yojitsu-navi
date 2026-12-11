/**
 * 表示用の書式（計算コア money.ts のラッパ ＋ 単位切替 ＋ 日付・月・ラベル）
 *
 * 画面側の単位は "m"（百万円）| "k"（千円）| "yen"（円）。既定は config.json の currency.defaultUnit（このリポジトリは円。§169）。計算コアの MoneyUnit へ変換する。
 */
import { EMPTY_VALUE, formatHours, formatPercent, formatPersonMonths, formatYen, periodDatesOf, roundToUnit } from "../core/index.js";
import { maxFractionFormat } from "../core/money.js";
import { T, fmt } from "../i18n/index.js";

export { EMPTY_VALUE, formatHours, formatPercent, formatPersonMonths, maxFractionFormat };

export const UNITS = [
  { id: "m", label: T.format.units.m, coreUnit: "millionYen" },
  { id: "k", label: T.format.units.k, coreUnit: "thousandYen" },
  { id: "yen", label: T.format.units.yen, coreUnit: "yen" },
];

export function toCoreUnit(unit) {
  return UNITS.find((u) => u.id === unit)?.coreUnit ?? "yen";
}

/** config の MoneyUnit → 画面の単位 ID */
export function fromCoreUnit(coreUnit) {
  return UNITS.find((u) => u.coreUnit === coreUnit)?.id ?? "m";
}

/** 単位の文字（"{value}円" の "円" など）。表のセルでは見出しに単位を書くので外す（§169） */
const MONEY_SUFFIXES = [T.numbers.millionYen, T.numbers.thousandYen, T.numbers.yen].map((t) => t.replace("{value}", ""));
let bareDepth = 0;

/**
 * fn の中で作る金額を数字だけにする（単位の文字を付けない）。表の金額列のセルを作るときに使う（見出しに単位を 1 回だけ書く。§169）
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
export function withBareMoney(fn) {
  bareDepth++;
  try {
    return fn();
  } finally {
    bareDepth--;
  }
}

/** 金額（円の整数）を選択中の単位で表示（withBareMoney の中では数字だけ） */
export function money(yen, unit = "yen") {
  const s = formatYen(yen, toCoreUnit(unit));
  if (bareDepth === 0 || s === EMPTY_VALUE) return s;
  const suffix = MONEY_SUFFIXES.find((x) => s.endsWith(x));
  return suffix ? s.slice(0, -suffix.length) : s;
}

/**
 * 符号付き金額（差分表示用）。0 は "±0円"。
 * マイナス記号はコアの formatYen（Intl ja-JP の "-"）の出力をそのまま使い、画面で別の記号を組み立てない。
 */
export function moneySigned(yen, unit = "yen") {
  if (typeof yen !== "number" || !Number.isFinite(yen)) return EMPTY_VALUE;
  const s = money(yen, unit);
  if (roundToUnit(yen, toCoreUnit(unit)) === 0) return `±${money(0, unit)}`;
  return yen < 0 ? s : `+${s}`;
}

/**
 * 差額（計画 − 実績）に添える文。判定は表示と同じ丸め後の値で行う（SPEC §12:
 * 「±0.0百万円」なのに「計画より原価が少ない」と出さない）。
 */
export function varianceNote(yen, unit = "yen") {
  if (typeof yen !== "number" || !Number.isFinite(yen)) return "";
  const r = roundToUnit(yen, toCoreUnit(unit));
  return r > 0 ? T.format.varianceLess : r < 0 ? T.format.varianceMore : T.format.varianceEven;
}

/** 割合の差（ポイント）。0.012 → "+1.2pt"。マイナスは formatPercent と同じ記号 */
export function pointsSigned(delta, digits = 1) {
  if (typeof delta !== "number" || !Number.isFinite(delta)) return EMPTY_VALUE;
  const s = formatPercent(delta, digits).replace(/%$/, "pt");
  if (Number(s.slice(0, -2)) === 0) return `±${s.replace(/^-/, "")}`;
  return delta < 0 ? s : `+${s}`;
}

/** 軸ラベル用の短い金額（百万円） */
export function millions(yen) {
  if (typeof yen !== "number" || !Number.isFinite(yen)) return EMPTY_VALUE;
  return maxFractionFormat(1).format(yen / 1e6);
}

/** 整数のカンマ区切り */
export function integer(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return EMPTY_VALUE;
  return maxFractionFormat(0).format(n);
}

/** 小数（最大 digits 桁） */
export function decimal(n, digits = 2) {
  if (typeof n !== "number" || !Number.isFinite(n)) return EMPTY_VALUE;
  return maxFractionFormat(digits).format(n);
}

/** "2026-10" → "2026年10月" */
export function monthJa(ym) {
  if (typeof ym !== "string" || !/^\d{4}-\d{2}$/.test(ym)) return EMPTY_VALUE;
  return fmt(T.format.month, { year: ym.slice(0, 4), month: Number(ym.slice(5, 7)) });
}

/** "2026-10-15" → "2026年10月15日" */
export function dateJa(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return EMPTY_VALUE;
  return fmt(T.format.date, { year: d.slice(0, 4), month: Number(d.slice(5, 7)), day: Number(d.slice(8, 10)) });
}

/** "2026-10-15" → "10月15日"（年が別の所で分かるときの短い表記） */
export function monthDayJa(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return EMPTY_VALUE;
  return fmt(T.format.monthDay, { month: Number(d.slice(5, 7)), day: Number(d.slice(8, 10)) });
}

/** 案件の契約期間 "2026年4月〜2027年3月"。月の途中の開始日・終了日（§181）は日付まで "2026年4月16日〜2027年3月" */
export function contractPeriodJa(c) {
  const d = periodDatesOf(c);
  return `${d.startDate ? dateJa(d.startDate) : monthJa(c.startMonth)}〜${d.endDate ? dateJa(d.endDate) : monthJa(c.endMonth)}`;
}

/** 案件の契約期間の短い表記（periodCompact。開始日・終了日があれば日付まで。§181） */
export function contractPeriodCompact(c) {
  const d = periodDatesOf(c);
  return periodCompact(d.startDate ?? c.startMonth, d.endDate ?? c.endMonth);
}

/** "2026-10" → "10月"（軸などの短い表示。1月と最初の点には年を付ける） */
export function monthShort(ym, withYear = false) {
  if (typeof ym !== "string" || !/^\d{4}-\d{2}$/.test(ym)) return "";
  const m = Number(ym.slice(5, 7));
  return withYear || m === 1 ? `${ym.slice(2, 4)}/${m}` : fmt(T.format.monthOnly, { month: m });
}

/** 契約期間の短い表記 "26/04–27/03"（title に正式表記を入れて使う） */
export function periodCompact(from, to) {
  // 日付（契約の開始日・終了日。§181）は「26/04/16」
  const f = (ym) => (typeof ym === "string" && ym.length >= 7 ? `${ym.slice(2, 4)}/${ym.slice(5, 7)}${ym.length >= 10 ? `/${ym.slice(8, 10)}` : ""}` : "");
  return `${f(from)}–${f(to)}`;
}

/** 月の並び "2026-04".."2026-10" を "2026年4月〜10月"（年が同じなら年は1回）で */
export function monthSpanJa(months) {
  if (!months || months.length === 0) return T.common.none;
  const a = months[0];
  const b = months[months.length - 1];
  if (a === b) return monthJa(a);
  if (a.slice(0, 4) === b.slice(0, 4)) return fmt(T.format.monthRangeSameYear, { from: monthJa(a), toMonth: Number(b.slice(5, 7)) });
  return fmt(T.format.monthRange, { from: monthJa(a), to: monthJa(b) });
}

/** 期間 "2026-04〜2027-03" を "2026年4月〜2027年3月" で */
export function periodJa(period) {
  if (!period) return EMPTY_VALUE;
  return fmt(T.format.monthRange, { from: monthJa(period.from), to: monthJa(period.to) });
}

/** "2026-10-27" はそのまま（UI でも ISO 日付を使う） */
export function dateIso(iso) {
  return typeof iso === "string" && iso.length >= 10 ? iso.slice(0, 10) : EMPTY_VALUE;
}

let jstDateTimeFormat = null;

/** ISO 日時 → "2026-10-27 09:00"（日本時間） */
export function dateTimeJst(iso) {
  if (typeof iso !== "string" || iso === "") return EMPTY_VALUE;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // 書式は 1 回だけ作って使い回す（作るのが重い。§190）
  jstDateTimeFormat ??= new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = jstDateTimeFormat.formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

export function fiscalYearLabel(fy) {
  return `FY${fy}`;
}

/**
 * 着地見込みの方式名。直近 N か月平均（recent3）は N を名前に入れる（§142）。
 * config は Model の config（forecastRecentMonths を読む。無ければ 3）
 */
export function methodLabel(method, config) {
  return fmt(T.methods.labels[method] ?? method, { n: config?.forecastRecentMonths ?? 3 });
}

/** 文言の {n} は直近何か月で平均するか。methodDescription(m, n) で差し込む */
export const METHOD_DESCRIPTIONS = T.methods.descriptions;

export function methodDescription(method, recentMonths) {
  return fmt(METHOD_DESCRIPTIONS[method], { n: recentMonths });
}

export const STATUS_LABELS = T.monthStatus;

export const WARNING_LABELS = T.warnings;

export const UNMAPPED_REASON_LABELS = T.unmappedReasons;

/** 粗利の黒字/赤字 */
export function profitLabel(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return EMPTY_VALUE;
  return value < 0 ? T.common.deficit : T.common.surplus;
}

/** 不在の種類の画面の言葉（§155）。temporary = 一時不在、それ以外（permanent・種類なし）= 終了 */
export function leaveLabel(kind) {
  return kind === "temporary" ? T.members.leave.temporary : T.members.leave.permanent;
}
/** 数の文字に 3 桁ごとのカンマを付ける（入力欄で見せる形。§194。数でなければそのまま返す） */
export function groupDigits(text) {
  const t = String(text ?? "").trim();
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(t.replace(/[,，]/g, ""));
  if (!m) return String(text ?? "");
  return `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}
