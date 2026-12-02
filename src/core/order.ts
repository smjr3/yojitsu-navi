/**
 * 表の「基本の順」（SPEC §168）。どの表もここの比べ方で並べてから表に渡し、
 * 見出しの並べ替えで同じ値になった行もこの順に落ち着かせる（並べ替えは安定ソート）。
 *
 * - 人: 組織の木の順 → その組織のリーダー → 社員 → パートナー → マスタに無い人 → 社員番号（体制図 §154 と同じ）
 * - 案件: 顧客名 → 案件名 → 開始月 → 案件ID
 * - 組織: 木の順（組織マスタの並び。§11）
 * - 文字は日本語の照合順（Intl.Collator "ja"、数字は数の大きさ）。ID は文字コード順（Windows/Linux で同じ。§79）
 */
import { teamTreeAt } from "./masters.js";
import { memberRecordAt } from "./members.js";
import type { Dataset, MemberRecord, TeamNode, YearMonth } from "./types.js";

let collator: Intl.Collator | null = null;

/** 文字の比べ方（空は後ろ） */
export function compareText(a: string | null | undefined, b: string | null | undefined): number {
  const ae = a === null || a === undefined || a === "";
  const be = b === null || b === undefined || b === "";
  if (ae || be) return ae === be ? 0 : ae ? 1 : -1;
  collator ??= new Intl.Collator("ja", { numeric: true });
  return collator.compare(a as string, b as string);
}

/** ID の比べ方（文字コード順） */
export function compareId(a: string | null | undefined, b: string | null | undefined): number {
  const x = a ?? "";
  const y = b ?? "";
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * 木を上から順にたどった組織の番号（木に無い組織は後ろ）。
 * rootTeamIds = 最上位の組織の順（teamTreeAt の rootTeamIds。組織マスタの順）。数字だけの ID はオブジェクトの列挙で数の順になるので、渡せるときは渡す
 */
export function teamRankOf(tree: Record<string, TeamNode>, rootTeamIds?: readonly string[]): (teamId: string | null | undefined) => number {
  const rank = new Map<string, number>();
  const visit = (id: string) => {
    const node = Object.hasOwn(tree, id) ? tree[id] : undefined;
    if (!node || rank.has(id)) return;
    rank.set(id, rank.size);
    for (const c of node.children) visit(c);
  };
  for (const id of rootTeamIds ?? []) visit(id);
  for (const n of Object.values(tree)) if (n.parentTeamId === null) visit(n.teamId);
  for (const id of Object.keys(tree)) visit(id);
  const none = Number.MAX_SAFE_INTEGER;
  return (teamId) => (teamId && rank.has(teamId) ? (rank.get(teamId) as number) : none);
}

/** 組織の木の順で比べる */
export function teamComparator(tree: Record<string, TeamNode>, rootTeamIds?: readonly string[]): (a: string | null | undefined, b: string | null | undefined) => number {
  const rank = teamRankOf(tree, rootTeamIds);
  return (a, b) => rank(a) - rank(b) || compareId(a, b);
}

export interface PersonKey {
  teamRank: number;
  roleRank: number;
  memberId: string;
}

/**
 * 人の基本の順の比べ方。month の組織・マスタで決める（不在の月はその人の最後の行）。
 * 返す関数は社員番号どうしを比べる。同じ表で何度も呼ぶので、人ごとの順位は覚えておく
 */
export function personComparator(dataset: Pick<Dataset, "teams" | "members">, month: YearMonth): (a: string | null | undefined, b: string | null | undefined) => number {
  const { tree, rootTeamIds } = teamTreeAt(dataset, month);
  const teamRank = teamRankOf(tree, rootTeamIds);
  const cache = new Map<string, PersonKey>();
  const keyOf = (id: string): PersonKey => {
    let k = cache.get(id);
    if (k) return k;
    const rec: MemberRecord | null = id ? memberRecordAt(dataset, id, month) : null;
    const teamId = rec?.teamId ?? null;
    const node = teamId && Object.hasOwn(tree, teamId) ? tree[teamId] : undefined;
    const roleRank = !rec ? 3 : node?.leaderMemberId === id ? 0 : rec.kind === "partner" ? 2 : 1;
    k = { teamRank: rec ? teamRank(teamId) : Number.MAX_SAFE_INTEGER, roleRank, memberId: id };
    cache.set(id, k);
    return k;
  };
  return (a, b) => {
    const x = keyOf(a ?? "");
    const y = keyOf(b ?? "");
    return x.teamRank - y.teamRank || x.roleRank - y.roleRank || compareId(x.memberId, y.memberId);
  };
}

export interface ContractLike {
  customerName?: string | null | undefined;
  projectName?: string | null | undefined;
  startMonth?: string | null | undefined;
  contractId?: string | null | undefined;
}

/** 案件の基本の順: 顧客名 → 案件名 → 開始月 → 案件ID */
export function compareContracts(a: ContractLike | null | undefined, b: ContractLike | null | undefined): number {
  const x = a ?? {};
  const y = b ?? {};
  return compareText(x.customerName, y.customerName) || compareText(x.projectName, y.projectName) || compareId(x.startMonth, y.startMonth) || compareId(x.contractId, y.contractId);
}

/** 行を比べ方 cmp で並べた新しい配列（同じなら元の順） */
export function sortedBy<R>(rows: readonly R[], cmp: (a: R, b: R) => number): R[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => cmp(a.r, b.r) || a.i - b.i)
    .map((x) => x.r);
}
