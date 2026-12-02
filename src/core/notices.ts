/**
 * 確認が必要な実績の通知（SPEC §157）。ヘッダー右上のベル
 *
 * データ確認の「案件に紐付かない作業実績」「契約期間外の実績」（§103）と同じ判定結果（Model.unmapped）を、人・月に分けて出すだけ。
 * 判定はやり直さない。取り込み後のビルドで作り、data/my-month.json に入れる（画面は重い計算をしない）。
 *  - 本人の分と、同じチーム（リーダーなら率いるチームと配下のチーム）のメンバーの分
 *  - 期間は今月を含む直近 NOTICE_MONTHS か月（古い分は通知しない。データ確認には残る）
 */
import { addMonths } from "./calendar.js";
import { teamTreeAt } from "./masters.js";
import type { MemberRecord, TeamRecord, UnmappedMemberMonth, UnmappedWorklogGroup, YearMonth } from "./types.js";

/** 通知する月の数（今月を含む） */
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
  /** 案件名（作業コードでまとめたものは「作業コード ○○」の形にしない。作業実績の案件名か、作業名から抜き出した案件名） */
  projectName: string;
  month: YearMonth;
  hours: number;
  count: number;
  /** 終了した案件（ended）: 契約が終わった月（名前が合った案件の契約のいちばん遅い終わり） */
  endMonth?: YearMonth;
  /** 始まる前の月（outOfPeriod で契約がすべてその月より後に始まる）: 契約が始まる月 */
  startMonth?: YearMonth;
  /** 日・作業名ごとの時間（日付の昇順） */
  days: Array<{ date: string; task: string; hours: number }>;
}

export interface NoticesPayload {
  /** 通知する月の数（今月を含む。NOTICE_MONTHS。画面は閲覧した月から数える） */
  months: number;
  /** 社員番号 → 確認が必要な実績（新しい月 → 時間の多い順） */
  items: Record<string, NoticeItem[]>;
  /** 社員番号 → 氏名（items のある人だけ） */
  names: Record<string, string>;
  /** 月 → 閲覧する人の社員番号 → 見られるチームのメンバー（本人を除く・items のある人だけ・氏名順）。その月に在籍している閲覧する人だけ（載っていない人にはベルを出さない） */
  teams: Record<YearMonth, Record<string, string[]>>;
}

function kindOf(g: UnmappedWorklogGroup, month: YearMonth): NoticeKind | null {
  switch (g.reason) {
    case "NO_RULE":
    case "UNREGISTERED_PROJECT":
      return "notFound";
    case "OUT_OF_PERIOD": {
      const ends = (g.contracts ?? []).map((c) => c.endMonth);
      return ends.length > 0 && ends.every((e) => e < month) ? "ended" : "outOfPeriod";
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
  const sorted = members.map((m, i) => ({ m, i })).sort((a, b) => a.m.effectiveFrom.localeCompare(b.m.effectiveFrom) || a.i - b.i);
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
    const kind = kindOf(g, r.month);
    if (!kind) continue;
    const cs = g.reason === "OUT_OF_PERIOD" ? (g.contracts ?? []) : [];
    const endMonth = kind === "ended" ? cs.map((c) => c.endMonth).reduce((a, b) => (b > a ? b : a)) : undefined;
    const starts = cs.map((c) => c.startMonth);
    const startMonth = kind === "outOfPeriod" && starts.length > 0 && starts.every((s) => s > r.month) ? starts.reduce((a, b) => (b < a ? b : a)) : undefined;
    (items[r.memberId] ??= []).push({
      kind,
      customerName: r.customerName ?? g.customerName,
      projectName: r.projectName ?? g.projectName,
      month: r.month,
      hours: r.hours,
      count: r.count,
      ...(endMonth ? { endMonth } : {}),
      ...(startMonth ? { startMonth } : {}),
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
}): NoticesPayload {
  const last = input.months.reduce((a, b) => (b > a ? b : a), input.asOfMonth);
  const first = addMonths(input.asOfMonth, -(NOTICE_MONTHS - 1));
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
  return { months: NOTICE_MONTHS, items: outItems, names: outNames, teams };
}
