/**
 * マージ待ちの変更がある行の印（SPEC §126.3）
 *
 * マージ待ちの MR の行の差分（§26 の「内容を見る」と同じ形）から、ファイルごとに「対象のキー（台帳の 1 行目の列 = 社員番号・単価のキーなど）→ その対象を変える MR」を作る。
 * マスタ編集の台帳・リソース計画の人の行に「マージ待ち」の印を出し、同じ人を続けて直して重なるのを防ぐ。
 */
import { MASTER_FILES, MASTER_FILE_IDS, diffMasterDoc, issueText } from "./masterEdit.js";
import type { EditValidation, MasterDoc, MasterFileId, RowIssue } from "./masterEdit.js";
import type { ValidationIssue } from "./validate.js";
import { T, fmt } from "../i18n/index.js";

export interface PendingMr {
  iid: number;
  title: string;
  /** 作成者の表示名 */
  author: string;
}

type Rec = Record<string, string | undefined>;
export interface PendingFileDiff {
  id?: MasterFileId | string;
  diff: { added: Array<{ after: Rec }>; changed: Array<{ before: Rec; after: Rec }>; removed: Array<{ before: Rec }> } | null;
}

/** ファイル → キー → そのキーを変える MR（同じ MR は 1 回） */
export type PendingKeys = Partial<Record<MasterFileId, Map<string, PendingMr[]>>>;

export function pendingKeysOf(entries: ReadonlyArray<{ mr: PendingMr; files: readonly PendingFileDiff[] }>): PendingKeys {
  const out: PendingKeys = {};
  for (const { mr, files } of entries) {
    for (const f of files) {
      const id = f.id as MasterFileId | undefined;
      if (!id || !f.diff || !MASTER_FILES[id]) continue;
      const def = MASTER_FILES[id];
      // 目標はキーの 1 列目（種類）では対象が決まらないので、種類と対象の 2 列でまとめる
      const keyOf = (r: Rec) => (id === "targets" ? [r.target_type, r.target_id].map((v) => (v ?? "").trim()).join("\u0001") : (r[def.keyColumns[0] as string] ?? "").trim());
      const keys = new Set<string>();
      for (const r of f.diff.added) keys.add(keyOf(r.after));
      for (const r of f.diff.changed) {
        keys.add(keyOf(r.before));
        keys.add(keyOf(r.after));
      }
      for (const r of f.diff.removed) keys.add(keyOf(r.before));
      keys.delete("");
      keys.delete("\u0001");
      if (keys.size === 0) continue;
      const map = (out[id] ??= new Map());
      for (const k of keys) {
        const list = map.get(k) ?? [];
        if (!list.some((x) => x.iid === mr.iid)) list.push(mr);
        map.set(k, list);
      }
    }
  }
  return out;
}

/** キーを変えるマージ待ちの MR（複数ファイル分をまとめ、同じ MR は 1 回） */
export function pendingFor(pending: PendingKeys, fileIds: readonly MasterFileId[], key: string): PendingMr[] {
  const out: PendingMr[] = [];
  for (const id of fileIds) for (const mr of pending[id]?.get(key) ?? []) if (!out.some((x) => x.iid === mr.iid)) out.push(mr);
  return out;
}

/**
 * 申請中の変更が足す行の「同じ値なら重複になる列の組」（MASTER_FILES の uniqueColumns。SPEC §160）。
 * ファイル → 組の値（uniqueSig）→ その行を足す MR。保存の前に、同じ組の行を足していないか確かめる
 */
export function pendingAddedOf(entries: ReadonlyArray<{ mr: PendingMr; files: readonly PendingFileDiff[] }>): PendingKeys {
  const out: PendingKeys = {};
  for (const { mr, files } of entries) {
    for (const f of files) {
      const id = f.id as MasterFileId | undefined;
      if (!id || !f.diff || !MASTER_FILES[id]?.uniqueColumns) continue;
      const rows = [...f.diff.added.map((r) => r.after), ...f.diff.changed.filter((r) => uniqueSig(id, r.before) !== uniqueSig(id, r.after)).map((r) => r.after)];
      for (const rec of rows) {
        const k = uniqueSig(id, rec);
        if (k === null) continue;
        const map = (out[id] ??= new Map());
        const list = map.get(k) ?? [];
        if (!list.some((x) => x.iid === mr.iid)) list.push(mr);
        map.set(k, list);
      }
    }
  }
  return out;
}

/** 行の uniqueColumns の値をつないだもの。組の無いファイル・最初の列が空なら null */
export function uniqueSig(fileId: MasterFileId, rec: Rec): string | null {
  const cols = MASTER_FILES[fileId]?.uniqueColumns;
  if (!cols) return null;
  // 効く日（§186）は、日付の無い行を月の 1 日として比べる（旧名 status_date も読む）
  const valOf = (c: string) => {
    const v = (rec[c] ?? "").trim();
    if (c !== "effective_date" || v !== "") return v;
    const legacy = (rec.status_date ?? "").trim();
    if (legacy !== "") return legacy;
    const from = (rec.effective_from ?? "").trim();
    return from === "" ? "" : `${from}-01`;
  };
  const vals = cols.map(valOf);
  if (vals[0] === "") return null;
  return vals.join("\u0001");
}

/**
 * 保存しようとしている行が、申請中の変更が足す行と同じ組（uniqueColumns）なら error にする（§160）。
 * 両方が承認されるとデータ検証が重複で止まるので、保存の前に止める（validateEdited の結果に足して返す）
 */
export function withPendingDuplicates(v: EditValidation, docs: Partial<Record<MasterFileId, MasterDoc>>, added: PendingKeys): EditValidation {
  const extra: RowIssue[] = [];
  for (const id of MASTER_FILE_IDS) {
    const map = added[id];
    const doc = docs[id];
    if (!map?.size || !doc) continue;
    const def = MASTER_FILES[id];
    const d = diffMasterDoc(doc);
    const rows = [...d.added.map((r) => ({ rowId: r.rowId, rec: r.after })), ...d.changed.filter((r) => uniqueSig(id, r.before) !== uniqueSig(id, r.after)).map((r) => ({ rowId: r.rowId, rec: r.after }))];
    for (const { rowId, rec } of rows) {
      const k = uniqueSig(id, rec);
      const mrs = k === null ? undefined : map.get(k);
      if (!mrs?.length) continue;
      // 1 列なら「案件ID C900」、2 列以上は 2 列目から（「適用開始月 2026-11」。1 列目の対象は行の見出しに名前で出ている）
      const cols = def.uniqueColumns ?? [];
      const labeled = (c: string) => `${def.columns.find((x) => x.name === c)?.label ?? c} ${(rec[c] ?? "").trim()}`;
      const what = cols.length === 1 ? labeled(cols[0] as string) : cols.slice(cols[0] === "target_type" ? 2 : 1).map(labeled).join("・");
      const mr = mrs[0] as PendingMr;
      const message = fmt(T.masters.pendingDuplicate, { what, name: mr.author, title: mr.title });
      extra.push({ severity: "error", code: "PENDING_DUPLICATE", message, file: def.issueFile, fileId: id, rowId });
    }
  }
  if (extra.length === 0) return v;
  const byRow = Object.fromEntries(Object.entries(v.byRow).map(([id, m]) => [id, { ...m }])) as EditValidation["byRow"];
  for (const i of extra) (byRow[i.fileId as MasterFileId][i.rowId as string] ??= []).push(i);
  return { ...v, issues: [...v.issues, ...extra], errors: v.errors + extra.length, byRow };
}

/** 問題の比べ方: 行番号は前後で変わるので外す */
function issueSig(i: ValidationIssue): string {
  return `${i.code}|${i.file ?? ""}|${issueText(i).replace(/\d+(?:, \d+)*(?= 行目|）)/g, "#")}`;
}

/**
 * 承認の直前の確かめ（§160）: 本体の今の内容（before）と、申請の変更を当てた内容（after）の検証結果を比べ、
 * 承認すると新しく増える error だけを返す（本体に前からある error は申請のせいではないので数えない）
 */
export function newErrorsAfterMerge(before: readonly ValidationIssue[], after: readonly ValidationIssue[]): ValidationIssue[] {
  const count = new Map<string, number>();
  for (const i of before) if (i.severity === "error") count.set(issueSig(i), (count.get(issueSig(i)) ?? 0) + 1);
  const out: ValidationIssue[] = [];
  for (const i of after) {
    if (i.severity !== "error") continue;
    const n = count.get(issueSig(i)) ?? 0;
    if (n > 0) count.set(issueSig(i), n - 1);
    else out.push(i);
  }
  return out;
}
