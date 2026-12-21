/**
 * 不在（一時不在・終了）の期間に掛かる計画を数えない（SPEC §207）。
 * アサイン・運用保守以外の予定の行を、その人が在籍している日だけの行に切り分ける。
 * 入力した値（CSV・リソース計画の画面のセル）は変えず、集計（計画時間・計画額・着地見込み）に渡す前に使う。
 * 不在の行は不在になる日から効く（日付の無い行は月の 1 日。§185）。メンバーに登録の無い人・入社前の月はここでは触らない
 */
import { isValidYearMonth, monthRange } from "./calendar.js";
import { isLeftRecord, type MasterIndex } from "./masters.js";
import { firstDayOf, lastDayOf, periodBounds, periodDateErrors, type DatedPeriod } from "./periodDates.js";
import type { ISODate, YearMonth } from "./types.js";

function nextDay(date: ISODate): ISODate {
  const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1));
  return d.toISOString().slice(0, 10);
}

/** 期間 p のうち memberId が在籍している日の並び（[from, to] の列）。全部在籍なら null */
function presentRuns(masters: MasterIndex, memberId: string, p: DatedPeriod): Array<{ from: ISODate; to: ISODate }> | null {
  const at = (d: string) => masters.members.at(memberId, d);
  const bounds = periodBounds(p);
  const absent = (d: string) => isLeftRecord(at(d));
  const runs: Array<{ from: ISODate; to: ISODate }> = [];
  let anyAbsent = false;
  const add = (from: ISODate, to: ISODate) => {
    const last = runs[runs.length - 1];
    if (last && nextDay(last.to) === from) last.to = to;
    else runs.push({ from, to });
  };
  for (const month of monthRange(p.startMonth, p.endMonth)) {
    const lo = month === p.startMonth ? bounds.from : firstDayOf(month);
    const hi = month === p.endMonth ? bounds.to : lastDayOf(month);
    // 最初の日と最後の日に効く行が同じなら、その間に変わる行は無い（行は効く日の順）
    if ((at(lo) ?? null) === (at(hi) ?? null)) {
      if (absent(lo)) anyAbsent = true;
      else add(lo, hi);
      continue;
    }
    for (let d = lo; d <= hi; d = nextDay(d)) {
      if (absent(d)) anyAbsent = true;
      else add(d, d);
    }
  }
  return anyAbsent ? runs : null;
}

/**
 * 不在の期間を除いた計画の行。不在に掛からない行は元の行のまま（同じオブジェクト）返す。
 * 月・日付の形式が正しくない行も元のまま（検証が別に知らせる）
 */
export function withoutAbsentPlans<T extends DatedPeriod & { memberId: string }>(rows: readonly T[], masters: MasterIndex): T[] {
  const out: T[] = [];
  for (const r of rows) {
    if (!isValidYearMonth(r.startMonth) || !isValidYearMonth(r.endMonth) || r.startMonth > r.endMonth || periodDateErrors(r).length > 0 || !masters.members.has(r.memberId)) {
      out.push(r);
      continue;
    }
    const runs = presentRuns(masters, r.memberId, r);
    if (!runs) {
      out.push(r);
      continue;
    }
    for (const run of runs) {
      const startMonth: YearMonth = run.from.slice(0, 7);
      const endMonth: YearMonth = run.to.slice(0, 7);
      const piece: T = { ...r, startMonth, endMonth };
      if (run.from === firstDayOf(startMonth)) delete piece.startDate;
      else piece.startDate = run.from;
      if (run.to === lastDayOf(endMonth)) delete piece.endDate;
      else piece.endDate = run.to;
      out.push(piece);
    }
  }
  return out;
}

/**
 * 契約期間の外の日を除いた計画の行（SPEC §208）。月の途中で始まる・終わる案件（§181）の端の月は、契約期間に入る日だけ残す
 * （予算の按分 §118 と同じ日を数える）。契約期間と重ならない行は無くなる。契約期間の中に収まる行は元の行のまま返す
 */
export function withinContractPlans<T extends DatedPeriod>(rows: readonly T[], contract: DatedPeriod): T[] {
  if (!isValidYearMonth(contract.startMonth) || !isValidYearMonth(contract.endMonth) || periodDateErrors(contract).length > 0) return rows.slice();
  const c = periodBounds(contract);
  const out: T[] = [];
  for (const r of rows) {
    if (!isValidYearMonth(r.startMonth) || !isValidYearMonth(r.endMonth) || r.startMonth > r.endMonth || periodDateErrors(r).length > 0) {
      out.push(r);
      continue;
    }
    const b = periodBounds(r);
    if (b.from >= c.from && b.to <= c.to) {
      out.push(r);
      continue;
    }
    const from = b.from > c.from ? b.from : c.from;
    const to = b.to < c.to ? b.to : c.to;
    if (from > to) continue;
    const startMonth: YearMonth = from.slice(0, 7);
    const endMonth: YearMonth = to.slice(0, 7);
    const piece: T = { ...r, startMonth, endMonth };
    if (from === firstDayOf(startMonth)) delete piece.startDate;
    else piece.startDate = from;
    if (to === lastDayOf(endMonth)) delete piece.endDate;
    else piece.endDate = to;
    out.push(piece);
  }
  return out;
}

/** 集計に数える計画の行: 不在の期間（§207）と契約期間の外の日（§208）を除く */
export function countedPlans<T extends DatedPeriod & { memberId: string }>(rows: readonly T[], masters: MasterIndex, contract: DatedPeriod): T[] {
  return withinContractPlans(withoutAbsentPlans(rows, masters), contract);
}
