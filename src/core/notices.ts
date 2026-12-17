/**
 * 確認が必要な実績の通知（SPEC §157）。ヘッダー右上のベル
 *
 * データ確認の「案件に紐付かない作業時間」「契約期間外の実績」（§103）と同じ判定結果（Model.unmapped）を、人・月に分けて出すだけ。
 * 判定はやり直さない。取り込み後のビルドで作り、data/my-month.json に入れる（画面は重い計算をしない）。
 *  - 本人の分と、同じチーム（リーダーなら率いるチームと配下のチーム）のメンバーの分
 *  - 期間は今月を含む直近 NOTICE_MONTHS か月（環境の設定 notice_months で 1〜12 に変えられる。§188。古い分は通知しない。データ確認には残る）
 *  - 「今月＋確定前の前月」（notice_months = closing。§197）: 今月と、前月の確定日（翌月の第 N 営業日）までは前月も。
 *    境目は閲覧した日（閲覧者の日本時間の今日）で画面が決める。ビルドは閲覧する月ごとの前月の確定日（closing）を添えるだけ
 */
import { addMonths, closingDateOf, type HolidayLookup } from "./calendar.js";
import { periodBounds } from "./periodDates.js";
import { effectiveStartDateOf, teamTreeAt } from "./masters.js";
import { HolidaySet } from "./holidays.js";
import type { Config, Holiday, ISODate, MemberRecord, TeamRecord, UnmappedMemberMonth, UnmappedWorklogGroup, YearMonth } from "./types.js";

/** 通知する月の数の既定（今月を含む。環境の設定 notice_months が無いとき。§188） */
export const NOTICE_MONTHS = 3;

/**
 * 通知の種類
 *  - notFound: 案件が見つからない（紐付けルールなし・未登録の案件）
 *  - ended: 終わった案件に付けた（契約期間・対応表の期間を過ぎた月）
 *  - outOfPeriod: 契約の期間外（始まる前の月など）
 *  - ruleOutOfPeriod: 対応表（mapping.csv）の行の期間外（契約は続いていてもよい。契約の期間外とは言わない）
 * 契約ID が無い・不備で除外中の案件は、管理する人がマスタを直すものなので通知しない（データ確認だけ）
 */
export type NoticeKind = "notFound" | "ended" | "outOfPeriod" | "ruleOutOfPeriod";

export interface NoticeItem {
  kind: NoticeKind;
  customerName: string;
  /** 案件名（作業コードでまとめたものは「作業コード ○○」の形にしない。作業時間の案件名か、作業名から抜き出した案件名） */
  projectName: string;
  month: YearMonth;
  hours: number;
  count: number;
  /** 終了した案件（ended）: 契約が終わった月（名前が合った案件の契約のいちばん遅い終わり） */
  endMonth?: YearMonth;
  /** 始まる前の月（outOfPeriod で契約がすべてその月より後に始まる）: 契約が始まる月 */
  startMonth?: YearMonth;
  /** 契約の終了日・開始日（§181。月の途中で終わる・始まる契約のとき、endMonth・startMonth と一緒に付ける） */
  endDate?: string;
  startDate?: string;
  /** 日・作業名ごとの時間（日付の昇順） */
  days: Array<{ date: string; task: string; hours: number }>;
}

export interface NoticesPayload {
  /** 通知する月の数（今月を含む。環境の設定か NOTICE_MONTHS。画面は閲覧した月から数える） */
  months: number;
  /** 社員番号 → 確認が必要な実績（新しい月 → 時間の多い順） */
  items: Record<string, NoticeItem[]>;
  /** 社員番号 → 氏名（items のある人だけ） */
  names: Record<string, string>;
  /** 月 → 閲覧する人の社員番号 → 見られるチームのメンバー（本人を除く・items のある人だけ・氏名順）。その月に在籍している閲覧する人だけ（載っていない人にはベルを出さない） */
  teams: Record<YearMonth, Record<string, string[]>>;
  /** 「今月＋確定前の前月」（§197）のときだけ: 閲覧する月 → 前月の確定日（この日まで前月の分も出す） */
  closing?: Record<YearMonth, ISODate>;
}

/**
 * 「今月＋確定前の前月」（§197）の境目: 閲覧する月ごとの前月の確定日。
 * 確定日は祝日（holidays.csv）と環境の設定の確定日で決まるので、ビルドで求めて data に入れる（画面は日付を比べるだけ）
 */
export function noticeClosingDates(months: readonly YearMonth[], config: Pick<Config, "closingBusinessDay">, holidays: HolidayLookup): Record<YearMonth, ISODate> {
  // 行の無い年の国民の祝日も補う（月の状態 §8・§49 と同じ HolidaySet。CSV の行だけだと確定日が早くなる）
  const set = holidays instanceof Set ? holidays : new HolidaySet(holidays as readonly Holiday[]);
  const out: Record<YearMonth, ISODate> = {};
  for (const m of [...new Set(months)].sort()) out[m] = closingDateOf(addMonths(m, -1), config, set);
  return out;
}

/** 通知する月の始まり（今月を含む直近 span か月。前月の確定日まで前月も出すときは前月から） */
export function noticeFirstMonth(asOfMonth: YearMonth, span: number, untilClosing = false): YearMonth {
  return addMonths(asOfMonth, -(Math.max(span, untilClosing ? 2 : 1) - 1));
}

/** その人・その月の作業の最初の日・最後の日（日ごとの時間が無ければ月の初日・末日） */
function workedSpan(month: YearMonth, days: ReadonlyArray<{ date: string }>): { first: string; last: string } {
  if (days.length === 0) return { first: `${month}-01`, last: `${month}-31` };
  let first = days[0]!.date;
  let last = first;
  for (const d of days) {
    if (d.date < first) first = d.date;
    if (d.date > last) last = d.date;
  }
  return { first, last };
}

function kindOf(g: UnmappedWorklogGroup, month: YearMonth, worked: { first: string; last: string }): NoticeKind | null {
  switch (g.reason) {
    case "NO_RULE":
    case "UNREGISTERED_PROJECT":
      return "notFound";
    case "OUT_OF_PERIOD": {
      // 契約の終了日（§181）があれば日で比べる（月の途中で終わった案件に、その月の後半に付けた作業も「終了」）
      const ends = (g.contracts ?? []).map((c) => periodBounds(c).to);
      return ends.length > 0 && ends.every((e) => e < worked.first) ? "ended" : "outOfPeriod";
    }
    case "RULE_OUT_OF_PERIOD":
      return "ruleOutOfPeriod";
    default:
      return null;
  }
}

/** month 時点の有効な行（effective_from <= month で最新。同じ月なら後の行。無ければいちばん早い行） */
function recordsAt(members: readonly MemberRecord[], month: YearMonth): Map<string, MemberRecord> {
  const out = new Map<string, MemberRecord>();
  // 同じ月の行は効く日の順（§186）
  const sorted = members.map((m, i) => ({ m, i, day: effectiveStartDateOf(m) })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.i - b.i));
  for (const { m } of sorted) {
    const prev = out.get(m.memberId);
    if (!prev || m.effectiveFrom <= month) out.set(m.memberId, m);
  }
  return out;
}

/**
 * 人ごとの確認が必要な実績（閲覧する人で絞らない）。from〜to の月だけ。新しい月 → 時間の多い順
 * ベル（buildNotices）とメンバー別の画面（data/member-months.json）が使う
 */
export function noticeItemsByMember(input: {
  from: YearMonth;
  to: YearMonth;
  unmapped: readonly UnmappedWorklogGroup[];
  unmappedByMember: readonly UnmappedMemberMonth[];
}): Record<string, NoticeItem[]> {
  const items: Record<string, NoticeItem[]> = {};
  for (const r of input.unmappedByMember) {
    if (r.month < input.from || r.month > input.to) continue;
    const g = input.unmapped[r.group];
    if (!g) continue;
    const worked = workedSpan(r.month, r.days ?? []);
    const kind = kindOf(g, r.month, worked);
    if (!kind) continue;
    const cs = g.reason === "OUT_OF_PERIOD" ? (g.contracts ?? []) : [];
    // 終わり・始まりは日で比べ、月の途中（§181）なら日付も添える
    const end = kind === "ended" ? cs.map((c) => periodBounds(c)).reduce((a, b) => (b.to > a.to ? b : a)) : undefined;
    const endMonth = end ? end.to.slice(0, 7) : undefined;
    const endDate = end && cs.some((c) => c.endDate === end.to) ? end.to : undefined;
    const starts = cs.map((c) => periodBounds(c).from);
    const start = kind === "outOfPeriod" && starts.length > 0 && starts.every((s) => s > worked.last) ? starts.reduce((a, b) => (b < a ? b : a)) : undefined;
    const startMonth = start ? start.slice(0, 7) : undefined;
    const startDate = start && cs.some((c) => c.startDate === start) ? start : undefined;
    (items[r.memberId] ??= []).push({
      kind,
      customerName: r.customerName ?? g.customerName,
      projectName: r.projectName ?? g.projectName,
      month: r.month,
      hours: r.hours,
      count: r.count,
      ...(endMonth ? { endMonth } : {}),
      ...(startMonth ? { startMonth } : {}),
      ...(endDate ? { endDate } : {}),
      ...(startDate ? { startDate } : {}),
      days: r.days ?? [],
    });
  }
  for (const list of Object.values(items)) list.sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0) || b.hours - a.hours || a.projectName.localeCompare(b.projectName, "ja"));
  return items;
}

/**
 * 通知の中身。viewers = 閲覧する人（GitLab のユーザー名で本人が分かる人）の社員番号を月ごとに
 * months = 閲覧する月の候補（ビルドの基準月と翌月）
 */
export function buildNotices(input: {
  asOfMonth: YearMonth;
  months: readonly YearMonth[];
  viewers: Record<YearMonth, readonly string[]>;
  unmapped: readonly UnmappedWorklogGroup[];
  unmappedByMember: readonly UnmappedMemberMonth[];
  members: readonly MemberRecord[];
  teams: readonly TeamRecord[];
  /** 通知する月の数（今月を含む。省略 = NOTICE_MONTHS。§188） */
  noticeMonths?: number;
  /** 「今月＋確定前の前月」（§197）: 閲覧する月 → 前月の確定日（noticeClosingDates） */
  closing?: Record<YearMonth, ISODate>;
}): NoticesPayload {
  const span = input.noticeMonths ?? NOTICE_MONTHS;
  const last = input.months.reduce((a, b) => (b > a ? b : a), input.asOfMonth);
  const first = noticeFirstMonth(input.asOfMonth, span, input.closing !== undefined);
  const items = noticeItemsByMember({ from: first, to: last, unmapped: input.unmapped, unmappedByMember: input.unmappedByMember });

  const current = recordsAt(input.members, input.asOfMonth);
  const names: NoticesPayload["names"] = {};
  for (const id of Object.keys(items).sort()) names[id] = current.get(id)?.name || id;
  const byName = (a: string, b: string) => (names[a] ?? a).localeCompare(names[b] ?? b, "ja") || (a < b ? -1 : a > b ? 1 : 0);

  const teams: NoticesPayload["teams"] = {};
  for (const month of input.months) {
    const viewers = input.viewers[month] ?? [];
    teams[month] = {};
    if (viewers.length === 0) continue;
    const recs = recordsAt(input.members, month);
    const { tree } = teamTreeAt({ teams: input.teams as TeamRecord[] }, month);
    // チーム → その月に在籍していて、確認が必要な実績のある人
    const inTeam = new Map<string, string[]>();
    for (const id of Object.keys(items)) {
      const rec = recs.get(id);
      if (!rec || !rec.teamId || rec.status === "left") continue;
      if (!inTeam.has(rec.teamId)) inTeam.set(rec.teamId, []);
      inTeam.get(rec.teamId)!.push(id);
    }
    for (const viewer of viewers) {
      // 終了・一時不在の人には本人の分も出さない（teams に載らない人は画面がベルを出さない）
      const self = recs.get(viewer);
      if (!self || self.status === "left") continue;
      const teamIds = new Set<string>();
      const own = recs.get(viewer)?.teamId;
      if (own) teamIds.add(own);
      for (const node of Object.values(tree)) if (node.leaderMemberId === viewer) for (const t of node.descendantIds) teamIds.add(t);
      const seen = new Set<string>();
      for (const t of teamIds) for (const id of inTeam.get(t) ?? []) if (id !== viewer) seen.add(id);
      teams[month][viewer] = [...seen].sort(byName);
    }
  }
  // 誰も見ない人の分は出さない（data/my-month.json を小さく保つ）
  const shown = new Set<string>();
  for (const month of input.months) {
    for (const [v, ids] of Object.entries(teams[month] ?? {})) {
      shown.add(v);
      for (const id of ids) shown.add(id);
    }
  }
  const outItems: NoticesPayload["items"] = {};
  const outNames: NoticesPayload["names"] = {};
  for (const id of Object.keys(items).sort()) {
    if (!shown.has(id)) continue;
    outItems[id] = items[id]!;
    outNames[id] = names[id]!;
  }
  return { months: span, items: outItems, names: outNames, teams, ...(input.closing ? { closing: input.closing } : {}) };
}
