/**
 * CSV の読み込み（SPEC §15, docs/DATA.md）
 *
 * RFC 4180 準拠のパーサ（引用符内のカンマ・改行・二重引用符、CRLF、BOM 除去、空行スキップ）と、
 * 各 CSV を Dataset に変換する parseDataset。文字コード変換（Shift_JIS）は scripts 側の責務。
 */
import { CONTRACT_DATE_COLUMNS, CONTRACT_MONTH_COLUMNS, contractPeriodOfCells } from "./periodDates.js";
import { applySiteSettings, validateSiteSettings } from "./siteSettings.js";
import { isValidISODate } from "./calendar.js";
import { normalizeName, splitKeywords } from "./normalize.js";
import type { Assignment, Expense, FetchFailure, OutsidePlan, ProjectAlias, Target, Config, Contract, Dataset, Holiday, MappingRule, Project, CustomerTeam, LeaveKind, MemberKind, MemberRecord, RateRecord, TaskTypeRule, TeamRecord, Worklog } from "./types.js";
import { parseTaskCategory } from "./workTypes.js";
import { validateDataset, type ValidationIssue } from "./validate.js";
import { T, fmt } from "../i18n/index.js";

// ---------------------------------------------------------------------------
// 低レベル: テキスト → 行列
// ---------------------------------------------------------------------------

/** CSV テキストを行（セル配列）に分解する。BOM を除き、空行（空白だけの行）は捨てる */
export function parseCsvText(text: string): string[][] {
  let src = text;
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const n = src.length;
  const endRow = (): void => {
    row.push(cell);
    cell = "";
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };
  while (i < n) {
    const ch = src[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      if (src[i] === "\n") i++;
      endRow();
      continue;
    }
    if (ch === "\n") {
      i++;
      endRow();
      continue;
    }
    cell += ch;
    i++;
  }
  // 最終行（末尾改行なし）
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

export interface CsvTable {
  header: string[];
  /** ヘッダ名 → 値（trim 済み）。row はファイル内の行番号（ヘッダ = 1） */
  rows: Array<{ row: number; get(column: string): string }>;
}

/** 1 行目をヘッダとして各行を名前で引けるようにする。セルは trim 済み。余分な列は無視 */
export function parseCsvTable(text: string): CsvTable {
  const raw = parseCsvText(text);
  const header = (raw[0] ?? []).map((h) => h.trim());
  const colIndex = new Map<string, number>();
  header.forEach((h, i) => {
    if (!colIndex.has(h)) colIndex.set(h, i);
  });
  // 空行は parseCsvText で捨てられているので行番号は復元できない。ここでは「データ行の通し番号 + 1」を行番号とする
  const rows = raw.slice(1).map((cells, i) => ({
    row: i + 2,
    get(column: string): string {
      const idx = colIndex.get(column);
      if (idx === undefined) return "";
      return (cells[idx] ?? "").trim();
    },
  }));
  return { header, rows };
}

// ---------------------------------------------------------------------------
// セルの変換
// ---------------------------------------------------------------------------

/**
 * 数値セルの変換。"1,000" のカンマ・全角数字は受け付ける。
 * 空・"abc"・"1,0,0" のような不正値は NaN（検証でエラーにする）。
 */
export function parseNumberCell(cell: string): number {
  // 金額の「¥1,200,000」「1200000円」も受け付ける（Excel の通貨書式のまま貼られることがある）
  const t = cell.normalize("NFKC").trim().replace(/^([+-]?)[¥\\]\s*/, "$1").replace(/\s*円$/, "");
  // カンマは 3 桁区切りとしてだけ受け付ける（"1,5" を 15 と読まない。小数のつもりの入力を 10 倍にしないため）
  if (t.includes(",") && !/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) return Number.NaN;
  const s = t.replace(/,/g, "");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return Number.NaN;
  return Number(s);
}

/** 割合のセル（§63）: "20" / "20%" / "２０％" → 0.2、"-50" / "▲50" → -0.5。空・数値でない → NaN */
export function parsePercentCell(cell: string): number {
  // 負の数は「-50」のほか、数学のマイナス「−50」・会計の「▲50」「△50」も受け付ける（超過を減らす目標）
  const t = cell.normalize("NFKC").trim().replace(/\s*%$/, "").replace(/^[\u2212▲△]\s*/, "-");
  if (t === "" || t.includes(",")) return Number.NaN;
  const n = parseNumberCell(t);
  return Number.isFinite(n) ? n / 100 : Number.NaN;
}

/** 空文字 → null */
function nullable(cell: string): string | null {
  return cell === "" ? null : cell;
}

// ---------------------------------------------------------------------------
// Dataset の組み立て
// ---------------------------------------------------------------------------

export interface DatasetFiles {
  config: Config;
  contracts: string;
  mapping: string;
  assignments: string;
  teams: string;
  members: string;
  rates: string;
  holidays: string;
  /** 作業種別の分類表（§30.1）。省略・空 = 分類なし（すべて契約内） */
  taskTypes?: string;
  /** 契約外予定（§36）。省略・空 = なし */
  outsidePlans?: string;
  /** 目標（§63）。省略・空 = なし */
  targets?: string;
  /** 案件名の別名（§97）。省略・空 = なし */
  projectAliases?: string;
  /** 正式な案件の一覧（§98。data/projects.csv）。省略・空 = 取り込んでいない */
  projects?: string;
  /** 顧客の既定の担当チーム（§103。data/customer-teams.csv）。省略・空 = なし */
  customerTeams?: string;
  /** 環境の設定（§175。data/settings.csv）。省略・空 = config.json のまま */
  settings?: string;
  /** 工数以外の費用の予算枠（§198。data/expense-budgets.csv）。省略・空 = なし */
  expenseBudgets?: string;
  /** 工数以外の費用の実績（§198。data/expenses.csv）。省略・空 = なし */
  expenses?: string;
  /** 月ごとのファイル内容（順不同） */
  worklogs: string[];
  /** worklogs と同じ順のファイル名（警告にファイル名・行番号を出すため。無ければ worklogs[i]） */
  worklogNames?: string[];
  /** 作業時間のフォルダにあったが、ファイル名が YYYY-MM.csv でないため読まなかったファイル */
  skippedWorklogFiles?: string[];
  worklogFetchedAt?: string;
  /** 前回の取り込みの失敗（§87。_meta.json の lastFailure） */
  fetchFailures?: FetchFailure[];
}

export interface ParsedDataset {
  dataset: Dataset;
  /** 構造上の問題（必須列の欠落）＋ validateDataset の結果 */
  issues: ValidationIssue[];
}

/** ファイルごとの必須の列（無ければ MISSING_COLUMN）。マスタ編集の列（masterEdit.ts の MASTER_FILES）はこれを含む（tests/unit/extension-registry.test.ts） */
export const REQUIRED_COLUMNS: Record<Exclude<keyof DatasetFiles, "config" | "worklogs" | "worklogFetchedAt" | "fetchFailures" | "worklogNames" | "skippedWorklogFiles"> | "worklogs", readonly string[]> = {
  taskTypes: ["task", "category"],
  outsidePlans: ["member_id", "start_month", "end_month", "person_months"],
  targets: ["target_type", "target_id", "end_month", "remaining_rate"],
  projectAliases: ["alias", "project_name"],
  projects: ["project_id", "customer_name", "project_name"],
  customerTeams: ["customer_name", "team_id"],
  settings: ["key", "value"],
  expenseBudgets: ["contract_id", "expense_type", "start_date", "amount"],
  expenses: ["contract_id", "expense_type", "start_date", "amount"],
  // 期間は start_date / end_date（§181）。前の形式の start_month / end_month のファイルも読む（checkContractPeriodColumns）
  contracts: ["contract_id", "customer_name", "project_name", "team_id", "total_amount"],
  mapping: ["worklog_customer_name", "worklog_project_name", "contract_id"],
  assignments: ["member_id", "contract_id", "start_month", "end_month", "allocation"],
  teams: ["team_id", "name", "parent_team_id", "effective_from"],
  members: ["member_id", "name", "kind", "title", "department", "section", "team_id", "effective_from"],
  rates: ["key", "hourly_rate", "effective_from"],
  holidays: ["date", "name"],
  worklogs: ["date", "member_id", "member_name", "customer_name", "project_name", "task", "hours"],
};

function checkColumns(file: string, table: CsvTable, required: readonly string[], issues: ValidationIssue[]): void {
  const present = new Set(table.header);
  for (const col of required) {
    if (!present.has(col)) {
      issues.push({ severity: "error", code: "MISSING_COLUMN", message: fmt(T.checks.missingColumn, { file, column: col }), file, row: 1, ref: { column: col } });
    }
  }
}

/**
 * contracts.csv の期間の列（§181）: 開始日・終了日（start_date / end_date）。無ければ前の形式の開始月・終了月（start_month / end_month）で読み、
 * 移行（yojitsu-navi migrate-contracts）を促す警告を出す。どちらも無ければ列の欠落
 */
function checkContractPeriodColumns(table: CsvTable, issues: ValidationIssue[]): void {
  if (table.header.length === 0) return;
  const file = "contracts.csv";
  const present = new Set(table.header);
  const legacy = CONTRACT_DATE_COLUMNS.some((c) => !present.has(c)) && CONTRACT_MONTH_COLUMNS.every((c) => present.has(c));
  if (legacy) {
    issues.push({ severity: "warning", code: "CONTRACT_MONTH_COLUMNS", message: fmt(T.checks.contractMonthColumns, { file }), file, row: 1 });
    return;
  }
  checkColumns(file, table, CONTRACT_DATE_COLUMNS, issues);
}

/** 引用符が閉じないまま終わる CSV なら、その引用符が始まった物理行（1 始まり）。閉じていれば null */
export function unclosedQuoteLine(text: string): number | null {
  let line = 1;
  let openedAt: number | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") line++;
    else if (ch === '"') {
      if (openedAt === null) openedAt = line;
      else if (text[i + 1] === '"') i++;
      else openedAt = null;
    }
  }
  return openedAt;
}

function parseTable(file: string, text: string, required: readonly string[], issues: ValidationIssue[]): CsvTable {
  const table = parseCsvTable(text);
  // 引用符の閉じ忘れは以降の行がすべて 1 セルに飲み込まれ、別の行のエラーとして現れるので、原因の行を示す
  const unclosed = unclosedQuoteLine(text);
  if (unclosed !== null) {
    issues.push({ severity: "error", code: "UNCLOSED_QUOTE", message: fmt(T.checks.unclosedQuote, { file, row: unclosed }), file, row: unclosed });
  }
  // 空ファイルはヘッダ無しとみなし、列の欠落を報告する
  checkColumns(file, table, required, issues);
  return table;
}

/** 一時的な不在と読む status の値（§155。休職・育休・産休・休業・一時不在など）。ほかの値は離脱（退職・契約終了など） */
const TEMPORARY_LEAVE = /休|一時/;

/**
 * members.csv の status 列（§35・§155）: 空・「在籍」・active = 在籍。それ以外は何が書いてあっても不在（status "left"）。
 * 理由の値は書き換えない。「休」「一時」を含む値は一時的な不在（leave "temporary"）、それ以外は離脱（leave "permanent"）
 */
export function memberStatus(raw: string): { status?: string; leave?: LeaveKind } {
  const v = raw.normalize("NFKC").trim();
  if (v === "" || v === "在籍" || v.toLowerCase() === "active") return {};
  return { status: "left", leave: TEMPORARY_LEAVE.test(v) ? "temporary" : "permanent" };
}

/** ISO 8601 → 日本時間の「YYYY-MM-DD HH:mm」（読めなければそのまま） */
function jstMinute(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

/** 仮の値の印（rates.csv の provisional 列。§103） */
export function isProvisionalCell(value: string): boolean {
  const v = value.normalize("NFKC").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "仮";
}

/** 顧客名（正規化）→ 既定の担当チーム。同じ顧客が何行あっても最初の行（重複は検証でエラー） */
export function customerTeamIndex(rows: readonly CustomerTeam[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of rows) {
    const k = normalizeName(r.customerName);
    if (k !== "" && r.teamId !== "" && !map.has(k)) map.set(k, r.teamId);
  }
  return map;
}

/** team_id が空の案件に顧客の既定の担当チームを入れる（§103。書いてある案件はそのまま = 例外の上書き） */
export function applyCustomerTeams(contracts: Contract[], rows: readonly CustomerTeam[]): void {
  const index = customerTeamIndex(rows);
  if (index.size === 0) return;
  for (const c of contracts) {
    if (c.teamId !== null && c.teamId !== "") continue;
    const t = index.get(normalizeName(c.customerName));
    if (t === undefined) continue;
    c.teamId = t;
    c.teamFromCustomer = true;
  }
}

/** 期間の開始日・終了日（任意の列 start_date / end_date。§123）。空なら付けない */
function periodDateCells(r: { get(name: string): string }): { startDate?: string; endDate?: string } {
  const s = r.get("start_date").trim();
  const e = r.get("end_date").trim();
  return { ...(s !== "" ? { startDate: s } : {}), ...(e !== "" ? { endDate: e } : {}) };
}

/** 各 CSV テキストから Dataset を組み立てる。検証結果（§14）も issues に含める */
/**
 * @param options.asOf 計算基準日。指定すると、日付がこれより後の作業時間を中身の点検（未紐付け・作業コード・単価なしなど）に数えない（§178。buildModel と同じ）。
 *   日付・時間の不正と行数は全行で見る
 */
export function parseDataset(files: DatasetFiles, options: { asOf?: string } = {}): ParsedDataset {
  const issues: ValidationIssue[] = [];

  const contractTable = parseTable("contracts.csv", files.contracts, REQUIRED_COLUMNS.contracts, issues);
  checkContractPeriodColumns(contractTable, issues);
  const contracts: Contract[] = contractTable.rows.map((r) => {
    const note = r.get("note");
    const c: Contract = {
      contractId: r.get("contract_id"),
      customerName: r.get("customer_name"),
      projectName: r.get("project_name"),
      teamId: nullable(r.get("team_id")),
      // 開始日・終了日（§181）。前の形式（開始月・終了月）も読む
      ...contractPeriodOfCells((c) => r.get(c)),
      totalAmount: parseNumberCell(r.get("total_amount")),
    };
    if (note !== "") c.note = note;
    // 契約書の置き場所（§180）は省略可の列。前後の空白だけ除く（円記号・空白・日本語はそのまま）
    const documentPath = r.get("document_path").trim();
    if (documentPath !== "") c.documentPath = documentPath;
    // 原価試算表の置き場所（§193）も同じ扱い
    const costEstimatePath = r.get("cost_estimate_path").trim();
    if (costEstimatePath !== "") c.costEstimatePath = costEstimatePath;
    // 営業の利益（§199）は省略可の列。空なら持たない（利益 0）。数値でない・整数でない値は検証で知らせる
    const profit = r.get("profit_amount").trim();
    if (profit !== "") c.profitAmount = parseNumberCell(profit);
    // 正式な案件の ID（§98）は省略可の列
    const projectId = r.get("project_id").trim();
    if (projectId !== "") c.projectId = projectId;
    return c;
  });

  const mappings: MappingRule[] = parseTable("mapping.csv", files.mapping, REQUIRED_COLUMNS.mapping, issues).rows.map((r) => {
    // 作業名のキーワード（§62.1）は省略可の列。無ければ条件なし
    const include = splitKeywords(r.get("task_include"));
    const exclude = splitKeywords(r.get("task_exclude"));
    const taskCode = r.get("task_code").trim();
    const startMonth = r.get("start_month").trim();
    const endMonth = r.get("end_month").trim();
    return {
      worklogCustomerName: r.get("worklog_customer_name"),
      worklogProjectName: r.get("worklog_project_name"),
      contractId: r.get("contract_id"),
      ...(include.length > 0 ? { taskInclude: include } : {}),
      ...(exclude.length > 0 ? { taskExclude: exclude } : {}),
      // 作業コードと行の期間（§92）も省略可の列
      ...(taskCode !== "" ? { taskCode } : {}),
      ...(startMonth !== "" ? { startMonth } : {}),
      ...(endMonth !== "" ? { endMonth } : {}),
    };
  });

  const assignments: Assignment[] = parseTable("assignments.csv", files.assignments, REQUIRED_COLUMNS.assignments, issues).rows.map((r) => ({
    memberId: r.get("member_id"),
    contractId: r.get("contract_id"),
    startMonth: r.get("start_month"),
    endMonth: r.get("end_month"),
    ...periodDateCells(r),
    allocation: parseNumberCell(r.get("allocation")),
  }));

  const teams: TeamRecord[] = parseTable("masters/teams.csv", files.teams, REQUIRED_COLUMNS.teams, issues).rows.map((r) => ({
    teamId: r.get("team_id"),
    name: r.get("name"),
    parentTeamId: nullable(r.get("parent_team_id")),
    effectiveFrom: r.get("effective_from"),
    // 省略可の列（§21・§22）。列が無ければ空
    level: r.get("level"),
    leaderMemberId: nullable(r.get("leader_member_id")),
  }));

  const members: MemberRecord[] = parseTable("masters/members.csv", files.members, REQUIRED_COLUMNS.members, issues).rows.map((r) => ({
    memberId: r.get("member_id"),
    name: r.get("name"),
    // 区分の妥当性は validateDataset で検証する（ここでは文字列のまま通す）
    kind: r.get("kind").toLowerCase() as MemberKind,
    title: r.get("title"),
    // 事業本部（省略可の列。§60）。空なら項目を持たない
    ...(r.get("division") ? { division: r.get("division") } : {}),
    department: r.get("department"),
    section: r.get("section"),
    teamId: nullable(r.get("team_id")),
    effectiveFrom: r.get("effective_from"),
    // 省略可の列（§35）。空・「在籍」は在籍（項目を持たない）
    ...memberStatus(r.get("status")),
    // 省略可の列（§119・§186）。effective_date（旧名 status_date）。空なら項目を持たない（形式・月の検証は validateDataset）
    ...((r.get("effective_date").trim() || r.get("status_date").trim()) ? { effectiveDate: r.get("effective_date").trim() || r.get("status_date").trim() } : {}),
    // 省略可の列（§113）。空なら項目を持たない
    ...(r.get("gitlab_username").trim() ? { gitlabUsername: r.get("gitlab_username").trim() } : {}),
  }));

  const rates: RateRecord[] = parseTable("masters/rates.csv", files.rates, REQUIRED_COLUMNS.rates, issues).rows.map((r) => ({
    key: r.get("key"),
    hourlyRate: parseNumberCell(r.get("hourly_rate")),
    effectiveFrom: r.get("effective_from"),
    // 省略可の列（§186）。空なら項目を持たない（形式・月の検証は validateDataset）
    ...(r.get("effective_date").trim() ? { effectiveDate: r.get("effective_date").trim() } : {}),
    // 仮の値（§103）。省略可の列。1・true・yes・仮 なら仮
    ...(isProvisionalCell(r.get("provisional")) ? { provisional: true as const } : {}),
  }));

  const holidays: Holiday[] = parseTable("holidays.csv", files.holidays, REQUIRED_COLUMNS.holidays, issues).rows.map((r) => ({
    date: r.get("date"),
    name: r.get("name"),
  }));

  const worklogs: Worklog[] = [];
  // 不正行の場所（先頭数件）。validateDataset の件数だけの警告に添える
  const badDates: string[] = [];
  const badHours: string[] = [];
  files.worklogs.forEach((text, i) => {
    const file = files.worklogNames?.[i] ?? `worklogs[${i}]`;
    const table = parseTable(file, text, REQUIRED_COLUMNS.worklogs, issues);
    table.rows.forEach((r, j) => {
      const w: Worklog = {
        date: normalizeWorklogDate(r.get("date")),
        memberId: r.get("member_id"),
        memberName: r.get("member_name"),
        customerName: r.get("customer_name"),
        projectName: r.get("project_name"),
        task: r.get("task"),
        hours: parseNumberCell(r.get("hours")),
      };
      // 作業コード（§92）は省略可の列
      const code = r.get("task_code").trim();
      if (code !== "") w.taskCode = code;
      const where = fmt(T.checks.worklogRowAt, { file, row: j + 2 });
      if (!isValidISODate(w.date) && badDates.length < WORKLOG_EXAMPLES) badDates.push(fmt(T.checks.worklogRowValue, { where, value: r.get("date") }));
      if ((!Number.isFinite(w.hours) || w.hours <= 0) && badHours.length < WORKLOG_EXAMPLES) badHours.push(fmt(T.checks.worklogRowValue, { where, value: r.get("hours") }));
      worklogs.push(w);
    });
  });
  for (const f of files.skippedWorklogFiles ?? []) {
    issues.push({ severity: "warning", code: "WORKLOG_FILE_SKIPPED", message: fmt(T.checks.worklogFileSkipped, { file: f }), file: f });
  }
  // 前回の取り込みの失敗（§87）。既存の CSV は書き換えていないので、前回までのデータのまま表示していることを知らせる
  for (const f of files.fetchFailures ?? []) {
    const code = f.source === "members" ? "MEMBER_FETCH_FAILED" : f.source === "projects" ? "PROJECT_FETCH_FAILED" : "WORKLOG_FETCH_FAILED";
    const text = f.source === "members" ? T.checks.memberFetchFailed : f.source === "projects" ? T.checks.projectFetchFailed : T.checks.worklogFetchFailed;
    issues.push({ severity: "warning", code, message: fmt(text, { at: jstMinute(f.at), message: f.message }) });
  }

  const taskTypes = parseTaskTypes(files.taskTypes, issues);
  // 契約外予定（§36）: 省略可。空なら読まない（列の欠落も問わない）
  const outsidePlans: OutsidePlan[] =
    (files.outsidePlans ?? "").trim() === ""
      ? []
      : parseTable("outside-plans.csv", files.outsidePlans as string, REQUIRED_COLUMNS.outsidePlans, issues).rows.map((r) => ({
          memberId: r.get("member_id"),
          type: r.get("type"),
          startMonth: r.get("start_month"),
          endMonth: r.get("end_month"),
          ...periodDateCells(r),
          personMonths: parseNumberCell(r.get("person_months")),
          note: r.get("note"),
        }));

  // 目標（§63）: 省略可。残予算率は % の数値（20 = 20%。末尾の % は付けても付けなくてもよい）
  const targets: Target[] =
    (files.targets ?? "").trim() === ""
      ? []
      : parseTable("targets.csv", files.targets as string, REQUIRED_COLUMNS.targets, issues).rows.map((r) => ({
          kind: r.get("target_type"),
          targetId: r.get("target_id"),
          startMonth: r.get("start_month"),
          endMonth: r.get("end_month"),
          remainingRate: parsePercentCell(r.get("remaining_rate")),
          note: r.get("note"),
        }));

  // 案件名の別名（§97）: 省略可
  const projectAliases: ProjectAlias[] =
    (files.projectAliases ?? "").trim() === ""
      ? []
      : parseTable("project-aliases.csv", files.projectAliases as string, REQUIRED_COLUMNS.projectAliases, issues).rows.map((r) => ({ alias: r.get("alias"), projectName: r.get("project_name") }));

  // 環境の設定（§175）: 省略可。config.json に重ねる（値が空・読めない項目は config.json のまま）
  const settingRows =
    (files.settings ?? "").trim() === ""
      ? []
      : parseTable("settings.csv", files.settings as string, REQUIRED_COLUMNS.settings, issues).rows.map((r, i) => ({ key: r.get("key"), value: r.get("value"), row: i + 2 }));
  issues.push(...validateSiteSettings(settingRows));
  const config = settingRows.length > 0 ? applySiteSettings(files.config, settingRows) : files.config;
  const dataset: Dataset = { config, contracts, mappings, assignments, teams, members, rates, holidays, worklogs };
  if (projectAliases.length > 0) dataset.projectAliases = projectAliases;
  if (taskTypes.length > 0) dataset.taskTypes = taskTypes;
  if (outsidePlans.length > 0) dataset.outsidePlans = outsidePlans;
  if (targets.length > 0) dataset.targets = targets;
  // 工数以外の費用（§198）: 省略可。予算枠と実績は同じ形
  const expenseBudgets = parseExpenses("expense-budgets.csv", files.expenseBudgets, issues);
  if (expenseBudgets.length > 0) dataset.expenseBudgets = expenseBudgets;
  const expenses = parseExpenses("expenses.csv", files.expenses, issues);
  if (expenses.length > 0) dataset.expenses = expenses;
  // 正式な案件の一覧（§98）。無い・空なら照合しない
  const projects: Project[] =
    (files.projects ?? "").trim() === ""
      ? []
      : parseTable("projects.csv", files.projects ?? "", REQUIRED_COLUMNS.projects, issues).rows.map((r) => ({
          projectId: r.get("project_id").trim(),
          customerName: r.get("customer_name"),
          projectName: r.get("project_name"),
        }));
  if (projects.length > 0) dataset.projects = projects;
  // 顧客の既定の担当チーム（§103）: 省略可。案件の team_id が空なら顧客名（正規化して完全一致）の既定を使う
  const customerTeams: CustomerTeam[] =
    (files.customerTeams ?? "").trim() === ""
      ? []
      : parseTable("customer-teams.csv", files.customerTeams as string, REQUIRED_COLUMNS.customerTeams, issues).rows.map((r) => {
          const note = r.get("note");
          return { customerName: r.get("customer_name"), teamId: r.get("team_id").trim(), ...(note !== "" ? { note } : {}) };
        });
  if (customerTeams.length > 0) {
    dataset.customerTeams = customerTeams;
    applyCustomerTeams(contracts, customerTeams);
  }
  if (files.worklogFetchedAt !== undefined) dataset.worklogFetchedAt = files.worklogFetchedAt;

  // 列の欠落・引用符の閉じ忘れがあるファイルは、行ごとのエラーが同じ原因で大量に出るだけなので、元のエラーだけを残す
  const broken = new Set(issues.filter((i) => i.severity === "error" && (i.code === "MISSING_COLUMN" || i.code === "UNCLOSED_QUOTE")).map((i) => i.file));
  const worklogNames = new Set(files.worklogs.map((_, i) => files.worklogNames?.[i] ?? `worklogs[${i}]`));
  if ([...broken].some((f) => f !== undefined && worklogNames.has(f))) broken.add("worklogs");
  for (const issue of validateDataset(dataset, options)) {
    if (issue.file !== undefined && broken.has(issue.file)) continue;
    const examples = issue.code === "WORKLOG_INVALID_DATE" ? badDates : issue.code === "WORKLOG_INVALID_HOURS" ? badHours : [];
    issues.push(examples.length > 0 ? { ...issue, message: `${issue.message}${fmt(T.checks.worklogExamples, { examples: examples.join("、") })}` } : issue);
  }
  return { dataset, issues };
}

const WORKLOG_EXAMPLES = 5;

/**
 * task-types.csv（§30.1）。ファイルが無い・空なら分類なし。
 * 区分が不正・作業種別が空の行は使わない（error）。同じ作業種別（正規化後）の 2 行目以降も使わない（error）。
 */
function parseTaskTypes(text: string | undefined, issues: ValidationIssue[]): TaskTypeRule[] {
  if (text === undefined || text.trim() === "" || text.trim() === "\ufeff") return [];
  const file = "task-types.csv";
  const table = parseTable(file, text, REQUIRED_COLUMNS.taskTypes, issues);
  const out: TaskTypeRule[] = [];
  const seen = new Map<string, number>();
  table.rows.forEach((r, i) => {
    const row = i + 2;
    const task = r.get("task");
    const key = normalizeName(task);
    if (key === "") {
      issues.push({ severity: "error", code: "TASK_TYPE_EMPTY", message: fmt(T.checks.taskTypeEmpty, { file, row }), file, row });
      return;
    }
    const category = parseTaskCategory(r.get("category"));
    if (category === null) {
      issues.push({ severity: "error", code: "TASK_CATEGORY_INVALID", message: fmt(T.checks.taskCategoryInvalid, { file, row, task, value: r.get("category") }), file, row, ref: { task } });
      return;
    }
    const first = seen.get(key);
    if (first !== undefined) {
      issues.push({ severity: "error", code: "DUPLICATE_TASK_TYPE", message: fmt(T.checks.duplicateTaskType, { file, row, task, first }), file, row, ref: { task } });
      return;
    }
    const match = parseTaskMatch(r.get("match"));
    if (match === null) {
      issues.push({ severity: "error", code: "TASK_MATCH_INVALID", message: fmt(T.checks.taskMatchInvalid, { file, row, task, value: r.get("match") }), file, row, ref: { task } });
      return;
    }
    seen.set(key, row);
    const note = r.get("note");
    // 計画の種別（§50.1）は契約外の行だけ使う
    const group = category === "outside" ? r.get("group") : "";
    out.push({ task, category, ...(group !== "" ? { group } : {}), ...(match === "contains" ? { match } : {}), ...(note !== "" ? { note } : {}) });
  });
  return out;
}

/** match 列（§62.2）: 空・完全一致・exact → 完全一致（"exact"）、含む・contains → "contains"、それ以外 → null */
export function parseTaskMatch(value: string | null | undefined): "exact" | "contains" | null {
  const v = (value ?? "").normalize("NFKC").trim().toLowerCase();
  if (v === "" || v === "完全一致" || v === "exact") return "exact";
  if (v === "含む" || v === "contains") return "contains";
  return null;
}

/** 作業時間の日付: YYYY/MM/DD・YYYY/M/D・YYYY-M-D も受け付けて YYYY-MM-DD に揃える（それ以外はそのまま返し、検証で不正になる） */
export function normalizeWorklogDate(value: string): string {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value.trim());
  if (!m) return value;
  return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
}

/** 参考: マッピング側の顧客名正規化（データ確認画面用） */
export { normalizeName };

/** 工数以外の費用（§198）の CSV。金額は「1,200,000」「１２０００００」「1200000円」も読む（形式の誤りは validateDataset が知らせる） */
function parseExpenses(file: string, text: string | undefined, issues: ValidationIssue[]): Expense[] {
  if ((text ?? "").trim() === "") return [];
  return parseTable(file, text as string, REQUIRED_COLUMNS.expenses, issues).rows.map((r) => ({
    contractId: r.get("contract_id").trim(),
    type: r.get("expense_type").trim(),
    startDate: r.get("start_date").trim(),
    endDate: r.get("end_date").trim(),
    amount: parseNumberCell(r.get("amount")),
    vendor: r.get("vendor").trim(),
    note: r.get("note"),
  }));
}
