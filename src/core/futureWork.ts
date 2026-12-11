/**
 * 先の日付まで登録された作業時間をリソース計画に取り込む材料（SPEC §192）。
 *
 * 実績は今日（asOf）までしか数えない（§178）が、先の日付の作業時間は「その人がその案件にどれだけ入る予定か」の手がかりになる。
 * ここでは案件に紐付いた運用保守の作業時間を、人 × 契約 × 月の時間にまとめる（今月は今日までの分と先の日付の分の合計、来月以降は先の日付の分）。
 * 先の日付の作業時間が 1 件も無い人 × 月は出さない（取り込むものが無い）。その人 × 月に先の日付の分があれば、先の日付の分が無い契約の行も
 * future: false で出す（月の途中で契約が切り替わる案件は、前の契約の今日までの分も合わせて数えるため。先の分があるかは画面が案件ごとに見る）。
 * 紐付かない分・運用保守以外は数えない。
 * 計画に足すかどうか・いくつにするかは画面（リソース計画）が今の計画と比べて決める（raisedAllocation）。
 */
import { monthOfDate } from "./calendar.js";
import type { FutureWork, ISODate, Worklog, YearMonth } from "./types.js";

/** 紐付けの結果（mapWorklogs の assigned と同じ形） */
export interface AssignedWorklog {
  worklog: Worklog;
  month: YearMonth;
  contractId: string;
}

/**
 * 今月以降の作業時間から、先の日付の分がある人 × 月の、契約ごとの時間を作る（future = その契約に先の日付の分があるか）。
 * assign には今月以降の行だけを渡す（紐付け・運用保守の判定は呼び出し側。buildModel と同じ規則）。
 * 並びは社員番号 → 月 → 契約ID（決まった順）。時間は小数 6 桁で丸める
 */
export function futureWorkOf(worklogs: readonly Worklog[], asOf: ISODate, assign: (logs: Worklog[]) => readonly AssignedWorklog[]): FutureWork[] {
  const from = `${monthOfDate(asOf)}-01`;
  const recent: Worklog[] = [];
  let hasFuture = false;
  for (const w of worklogs) {
    if (w.date < from) continue;
    recent.push(w);
    if (w.date > asOf) hasFuture = true;
  }
  if (!hasFuture) return [];
  const acc = new Map<string, FutureWork>();
  const futureMonths = new Set<string>();
  for (const a of assign(recent)) {
    const key = `${a.worklog.memberId}\u0000${a.contractId}\u0000${a.month}`;
    let x = acc.get(key);
    if (!x) acc.set(key, (x = { memberId: a.worklog.memberId, contractId: a.contractId, month: a.month, hours: 0, future: false }));
    x.hours += a.worklog.hours;
    if (a.worklog.date > asOf) {
      x.future = true;
      futureMonths.add(`${a.worklog.memberId}\u0000${a.month}`);
    }
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...acc.values()]
    .filter((x) => futureMonths.has(`${x.memberId}\u0000${x.month}`) && x.hours > 0)
    .map((x) => ({ ...x, hours: Math.round(x.hours * 1e6) / 1e6 }))
    .sort((a, b) => cmp(a.memberId, b.memberId) || cmp(a.month, b.month) || cmp(a.contractId, b.contractId));
}

/**
 * 計画に取り込む人月（SPEC §192）。登録済みの時間を人月に直し（時間 ÷ 月の稼働時間 §114）、今の計画より多いときだけ返す（下げない）。
 * - current: 今の計画の行の人月（行が無ければ 0）
 * - share: その行（無ければ足す行）がその月に掛かる割合（開始日・終了日のある端の月は 1 未満。§123）。行の人月 × share がその月の計画
 * - 返す値は行に書く人月（その月の人月 ÷ share）。小数 2 桁に切り上げる（登録より少なく計画しない）
 * 計画のほうが多い・同じ、月の稼働時間が 0、時間が 0 以下なら null
 */
export function raisedAllocation(current: number, share: number, hours: number, monthHours: number): number | null {
  if (![current, share, hours, monthHours].every(Number.isFinite) || share <= 1e-9 || monthHours <= 0 || hours <= 0) return null;
  const raw = hours / monthHours / share;
  // 浮動小数の誤差（0.5 が 0.5000000001 になる等）で切り上がらないよう、先に小数 6 桁で丸める
  const next = Math.ceil(Math.round(raw * 1e6) / 1e4) / 100;
  return next > current + 1e-9 ? next : null;
}
