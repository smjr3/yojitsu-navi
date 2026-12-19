/**
 * マスタ編集（SPEC §19）の純粋ロジック — 画面（src/masters.md）から使う
 *
 * - CSV を「元の行テキスト ＋ セル」の行列として持ち、編集後に書き出す。
 *   変更していない行は元のテキストをそのまま（バイト単位で）書き戻し、差分を最小にする。
 *   書き出しは列順 = 元ファイルのヘッダ順、改行 LF、UTF-8（BOM なし）、末尾改行 1 つで固定。
 * - 差分（追加・変更・削除）、過去月への影響月数、編集後データの parseDataset + validateDataset。
 *
 * DOM にも fetch にも依存しない（GitLab API は gitlab.ts）。
 */
import { contractPeriodOfCells } from "./periodDates.js";
import { addMonths, isValidISODate, isValidYearMonth } from "./calendar.js";
import { HolidaySet } from "./holidays.js";
import { parseDayHours } from "./siteSettings.js";
import { customerTeamIndex, memberStatus, parseCsvTable, parseDataset, parseNumberCell, type DatasetFiles } from "./csv.js";
import { normalizeName } from "./normalize.js";
import type { PlanAssignment, PlanSources } from "./plan.js";
import type { Config, Dataset, MemberRecord, TeamRecord, YearMonth } from "./types.js";
import type { ValidationIssue } from "./validate.js";
import { T, fmt } from "../i18n/index.js";

// ---------------------------------------------------------------------------
// 対象ファイルの定義
// ---------------------------------------------------------------------------

/**
 * 画面で編集するファイル（マスタ）の ID。新しいマスタを足すときは、ここと下の MASTER_FILES に 1 件ずつ足す
 * （ほかに直す場所は docs/EXTENDING.md。漏れは tests/unit/extension-registry.test.ts が見つける）
 */
export type MasterFileId = "members" | "rates" | "teams" | "contracts" | "mapping" | "customerTeams" | "holidays" | "assignments" | "outside" | "targets" | "expenseBudgets" | "expenses" | "settings";

/** parseDataset に渡すファイルの項目名（DatasetFiles のうち CSV の本文を持つもの） */
export type MasterDatasetKey = Exclude<{ [K in keyof DatasetFiles]-?: DatasetFiles[K] extends string | undefined ? K : never }[keyof DatasetFiles], "worklogFetchedAt">;

export interface MasterColumnDef {
  /** CSV の列名 */
  name: string;
  /** 画面の見出し */
  label: string;
  /** 入力の種類（画面のフォーム部品を決める） */
  input: "text" | "customer" | "flag" | "month" | "number" | "kind" | "status" | "team" | "member" | "memberKey" | "project" | "rateKey" | "title" | "level" | "org" | "allocation" | "outsideType" | "targetType" | "target" | "percent" | "date" | "officialProject" | "expenseType";
  required: boolean;
  /** true: CSV に列があるときだけ扱う（無いファイルに見出しを足さない。§98 の project_id） */
  onlyIfPresent?: boolean;
  /** true（onlyIfPresent と一緒に使う）: 列が無くても入力欄は出し、値を入れたときだけ見出しの末尾に足す（§103 の provisional） */
  addOnInput?: boolean;
  /** true: 新しく作るファイルの見出しに入れない（使う行が出たときだけ足す列。§123 の開始日・終了日） */
  notInNewFile?: boolean;
  /** true: 台帳の一覧の列には出さない（修正のダイアログには出す。§98 の project_id。表を横に広げないため） */
  listHidden?: boolean;
}

export interface MasterFileDef {
  id: MasterFileId;
  /** リポジトリ内のパス（data/ からの相対ではなくプロジェクトルートから）。scripts/lib/load.ts の DATA_FILES と同じ値（テストで確かめる） */
  path: string;
  /** parseDataset（csv.ts）に渡すときの DatasetFiles の項目名（outside → outsidePlans のように id と違うことがある） */
  datasetKey: MasterDatasetKey;
  /**
   * どの画面で編集するか（SPEC §158）
   *  - ledger: マスタ編集の台帳のタブ（タブの並びは masters.js の LEDGER_VIEWS）
   *  - plan:   リソース計画
   */
  page: "ledger" | "plan";
  /**
   * 台帳で、自分のタブを持たずに別のタブの中で編集するときのタブ（§201 の作業時間の紐付け = 案件のタブ。§80 のとおりタブにしない）。
   * 省略 = 自分の ID のタブ
   */
  view?: MasterFileId;
  /** true: 保存するときに変更者・変更日（STAMP_COLUMNS）を書き込む（§56） */
  stamped?: boolean;
  /** 行の「いつ」の列（timeColumnOf。省略 = 履歴の種類で決まる列） */
  timeColumn?: string;
  /** 列ごとの「変わる内容」（列 → [順位, 文, 原価が変わるか]。確認ダイアログに出す。§19.1）。無い列は「その他」の文 */
  effects?: Readonly<Record<string, readonly [number, string, boolean]>>;
  /** parseDataset / validateDataset が報告するファイル名 */
  issueFile: string;
  label: string;
  /** 列（docs/DATA.md と同じ順） */
  columns: MasterColumnDef[];
  /**
   * 履歴の種類
   *  - effective: effective_from 付きの履歴（§5）。キー列ごとに「月 m の有効レコード」を引く
   *  - period:    start_month〜end_month の期間（アサイン）
   *  - list:      1 行が 1 件（案件 §80・目標 §63）。履歴を持たない。目標は過去の月の数値に影響しない（案件は期間の月の予算が変わる）
   */
  history: "effective" | "period" | "list";
  /** 影響範囲を判定するキー列 */
  keyColumns: string[];
  /** period の値の列（人月。影響月の判定に使う） */
  valueColumn?: string;
  /** 省略可のファイル（無ければ見出しだけの空のファイルとして扱う。§36） */
  optional?: boolean;
  /**
   * 画面で変えられるのはこの列だけ（他システムから取り込む列は変えさせない。案件 §80）。
   * 指定したファイルは行の追加・削除・CSV で編集もできない（行は取り込みで増減する）
   */
  editableColumns?: readonly string[];
  /**
   * true: editableColumns があっても、画面で新しい行を足せる（足した行は保存するまですべての列を入れられる）。
   * 案件（§103）: 未登録の案件の確認から登録する。取り込み済みの行の顧客名・案件名は変えない
   */
  addable?: boolean;
  /**
   * 新しい行を入れる位置の手がかり（キー列で同じ行が無いときに使う列。§120）。
   * この列の値が同じ最後の行のすぐ後ろに入れる（別の人の MR と同じ所＝ファイル末尾を書き換えないため）
   */
  placeAfter?: readonly string[];
  /**
   * 同じ値の行が 2 つあるとデータ検証が error にする列の組（§160）。
   * 申請中の変更と同じ組の行を足す保存を止める（別々の申請が承認後に重複するのを防ぐ）。無いファイルは期間の重なりなどで別に見る（承認の直前の確かめ）
   */
  uniqueColumns?: readonly string[];
}

export const MASTER_FILES: Record<MasterFileId, MasterFileDef> = {
  members: {
    id: "members",
    datasetKey: "members",
    page: "ledger",
    effects: {
      title: [0, T.masterFiles.effectRate, true],
      member_id: [1, T.masterFiles.effectMemberId, false],
      team_id: [2, T.masterFiles.effectTeamId, false],
      division: [3, T.masterFiles.effectDepartment, false],
      department: [3, T.masterFiles.effectDepartment, false],
      section: [3, T.masterFiles.effectDepartment, false],
      name: [4, T.masterFiles.effectName, false],
      kind: [5, T.masterFiles.effectKind, false],
    },
    path: "data/masters/members.csv",
    issueFile: "masters/members.csv",
    label: T.masterFiles.members,
    history: "effective",
    keyColumns: ["member_id"],
    uniqueColumns: ["member_id", "effective_from", "effective_date"],
    placeAfter: ["team_id"],
    columns: [
      { name: "member_id", label: T.masterFiles.colMemberId, input: "memberKey", required: true },
      { name: "name", label: T.masterFiles.colName, input: "text", required: true },
      { name: "kind", label: T.masterFiles.colKind, input: "kind", required: true },
      { name: "title", label: T.masterFiles.colTitle, input: "title", required: false },
      // 所属の 3 段（事業本部・部・課）。事業本部は省略可（旧ファイルには無い。無ければ見出しの末尾に足す。§60）
      { name: "division", label: T.masterFiles.colDivision, input: "org", required: false },
      { name: "department", label: T.masterFiles.colDepartment, input: "org", required: false },
      { name: "section", label: T.masterFiles.colSection, input: "org", required: false },
      { name: "team_id", label: T.masterFiles.colTeamId, input: "team", required: false },
      { name: "effective_from", label: T.masterFiles.colEffectiveFrom, input: "month", required: true },
      // 在籍状態（§35）。省略可。何か書いてある行（退職・休職など）の effective_from から不在
      { name: "status", label: T.masterFiles.colStatus, input: "status", required: false },
      // この行が効く日（§119・§186）。省略可。適用開始月の中の日付。列が無いファイルは、入力した行を保存するときに見出しの末尾に足す
      { name: "effective_date", label: T.masterFiles.colEffectiveDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
      // 旧名（§119）。読むだけ。画面で保存した行は effective_date に移して空にする
      { name: "status_date", label: T.masterFiles.colStatusDate, input: "date", required: false, onlyIfPresent: true, listHidden: true },
      // GitLab のユーザー名（§113）。省略可。列が無いファイルは、入力した行を保存するときに見出しの末尾に足す。台帳の一覧には出さない（修正のダイアログで入れる）
      { name: "gitlab_username", label: T.masterFiles.colGitlabUsername, input: "text", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
    ],
  },
  rates: {
    id: "rates",
    datasetKey: "rates",
    page: "ledger",
    effects: {
      key: [0, T.masterFiles.effectRate, true],
      hourly_rate: [0, T.masterFiles.effectRate, true],
      provisional: [1, T.masterFiles.effectProvisional, false],
    },
    path: "data/masters/rates.csv",
    issueFile: "masters/rates.csv",
    label: T.masterFiles.rates,
    history: "effective",
    keyColumns: ["key"],
    uniqueColumns: ["key", "effective_from", "effective_date"],
    columns: [
      { name: "key", label: T.masterFiles.colRateKey, input: "rateKey", required: true },
      { name: "hourly_rate", label: T.masterFiles.colHourlyRate, input: "number", required: true },
      { name: "effective_from", label: T.masterFiles.colEffectiveFrom, input: "month", required: true },
      // この行が効く日（§186）。省略可。適用開始月の中の日付。列が無いファイルは、入力した行を保存するときに見出しの末尾に足す
      { name: "effective_date", label: T.masterFiles.colEffectiveDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
      // 仮の値（§103。動作確認用で本番の単価ではない）。省略可。列が無いファイルは、画面で仮にした行を保存するときに見出しの末尾に足す
      { name: "provisional", label: T.masterFiles.colProvisional, input: "flag", required: false, onlyIfPresent: true, addOnInput: true },
    ],
  },
  teams: {
    id: "teams",
    datasetKey: "teams",
    page: "ledger",
    effects: {
      team_id: [0, T.masterFiles.effectTeamTree, false],
      parent_team_id: [1, T.masterFiles.effectParent, false],
      name: [2, T.masterFiles.effectTeamName, false],
      level: [3, T.masterFiles.effectLevel, false],
      leader_member_id: [4, T.masterFiles.effectLeader, false],
    },
    path: "data/masters/teams.csv",
    issueFile: "masters/teams.csv",
    label: T.masterFiles.teams,
    history: "effective",
    keyColumns: ["team_id"],
    uniqueColumns: ["team_id", "effective_from"],
    placeAfter: ["parent_team_id"],
    columns: [
      { name: "team_id", label: T.masterFiles.colTeamIdKey, input: "text", required: true },
      { name: "name", label: T.masterFiles.colTeamName, input: "text", required: true },
      { name: "parent_team_id", label: T.masterFiles.colParentTeam, input: "team", required: false },
      { name: "effective_from", label: T.masterFiles.colEffectiveFrom, input: "month", required: true },
      { name: "level", label: T.masterFiles.colLevel, input: "level", required: false },
      { name: "leader_member_id", label: T.masterFiles.colLeader, input: "member", required: false },
    ],
  },
  // 案件（§80）。1 行 = 1 契約。顧客名・案件名は案件管理システムから取り込むので、画面で変えられるのは期間・金額・担当チーム・メモだけ（§152）。
  // ただし正式な案件ID の無い行（取り込みで書き換わらない行）は、正式な案件を選んで結び付けるか、顧客名・案件名を直せる（§137）。
  // 正式な案件ID のある行も、正式な案件の一覧があれば結び付け先を選び直せる（§152。masters.js の linkable）
  contracts: {
    id: "contracts",
    datasetKey: "contracts",
    page: "ledger",
    stamped: true,
    effects: {
      total_amount: [0, T.masterFiles.effectContractBudget, false],
      start_date: [0, T.masterFiles.effectContractBudget, false],
      end_date: [0, T.masterFiles.effectContractBudget, false],
      contract_id: [0, T.masterFiles.effectContractBudget, false],
      team_id: [1, T.masterFiles.effectContractTeam, false],
      customer_name: [2, T.masterFiles.effectContractName, false],
      project_name: [2, T.masterFiles.effectContractName, false],
      profit_amount: [3, T.masterFiles.effectContractProfit, false],
    },
    path: "data/contracts.csv",
    issueFile: "contracts.csv",
    label: T.masterFiles.contracts,
    history: "list",
    keyColumns: ["contract_id"],
    uniqueColumns: ["contract_id"],
    placeAfter: ["customer_name"],
    editableColumns: ["start_date", "end_date", "total_amount", "profit_amount", "team_id", "note", "document_path", "cost_estimate_path"],
    timeColumn: "end_date",
    addable: true,
    columns: [
      { name: "contract_id", label: T.masterFiles.colContractKey, input: "text", required: true },
      { name: "customer_name", label: T.masterFiles.colCustomer, input: "customer", required: true },
      { name: "project_name", label: T.masterFiles.colProjectName, input: "text", required: true },
      // 正式な案件ID（§98）。列があるときだけ一覧に出す。入っている行では変えない。列が無くても新しい案件の登録（§103.3）・結び付け（§137）で入れたら見出しに足す。
      // 正式な案件の一覧（projects.csv）があれば、案件名で選ぶ欄にする
      { name: "project_id", label: T.masterFiles.colProjectId, input: "officialProject", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
      // 契約期間は日付（§181）。前の形式（開始月・終了月）のファイルは読み込むときに日付の列へ変える（parseMasterDoc）
      { name: "start_date", label: T.masterFiles.colStartDate, input: "date", required: true },
      { name: "end_date", label: T.masterFiles.colEndDate, input: "date", required: true },
      { name: "total_amount", label: T.masterFiles.colTotalAmount, input: "number", required: true },
      // 利益（§199）。列が無くても入力欄を出し、入れたときだけ見出しの末尾に足す
      { name: "profit_amount", label: T.masterFiles.colProfitAmount, input: "number", required: false, onlyIfPresent: true, addOnInput: true },
      { name: "team_id", label: T.masterFiles.colContractTeam, input: "team", required: false },
      { name: "note", label: T.masterFiles.colNote, input: "text", required: false },
      // 契約書の置き場所（§180）。列が無くても入力欄を出し、入れたときだけ見出しの末尾に足す。計算には使わない
      { name: "document_path", label: T.masterFiles.colDocumentPath, input: "text", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
      // 原価試算表の置き場所（§193）。契約書と同じ扱い
      { name: "cost_estimate_path", label: T.masterFiles.colCostEstimatePath, input: "text", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true },
    ],
  },
  // 顧客の既定の担当チーム（§103）。1 行 = 1 顧客。案件の team_id が空ならこのチーム（案件に書けばそちらが優先）
  customerTeams: {
    id: "customerTeams",
    datasetKey: "customerTeams",
    page: "ledger",
    stamped: true,
    effects: {
      customer_name: [0, T.masterFiles.effectContractTeam, false],
      team_id: [0, T.masterFiles.effectContractTeam, false],
    },
    path: "data/customer-teams.csv",
    issueFile: "customer-teams.csv",
    label: T.masterFiles.customerTeams,
    history: "list",
    keyColumns: ["customer_name"],
    uniqueColumns: ["customer_name"],
    optional: true,
    columns: [
      { name: "customer_name", label: T.masterFiles.colCustomer, input: "customer", required: true },
      { name: "team_id", label: T.masterFiles.colCustomerTeam, input: "team", required: true },
      { name: "note", label: T.masterFiles.colNote, input: "text", required: false },
    ],
  },
  // 作業時間の紐付け（mapping.csv。§10・§201）。タブにはせず（§80）、データ確認の未紐付けの行から紐付け先の案件を選んで足す（案件のタブで編集・申請）
  mapping: {
    id: "mapping",
    datasetKey: "mapping",
    page: "ledger",
    view: "contracts",
    effects: {
      contract_id: [0, T.masterFiles.effectMapping, true],
    },
    path: "data/mapping.csv",
    issueFile: "mapping.csv",
    label: T.masterFiles.mapping,
    history: "list",
    keyColumns: ["worklog_customer_name", "worklog_project_name", "contract_id"],
    optional: true,
    columns: [
      { name: "worklog_customer_name", label: T.masterFiles.colWorklogCustomer, input: "text", required: true },
      { name: "worklog_project_name", label: T.masterFiles.colWorklogProject, input: "text", required: false },
      { name: "contract_id", label: T.masterFiles.colProject, input: "project", required: true },
      { name: "task_include", label: T.masterFiles.colTaskInclude, input: "text", required: false, onlyIfPresent: true },
      { name: "task_exclude", label: T.masterFiles.colTaskExclude, input: "text", required: false, onlyIfPresent: true },
      { name: "task_code", label: T.masterFiles.colTaskCode, input: "text", required: false, onlyIfPresent: true },
      { name: "start_month", label: T.masterFiles.colStartMonth, input: "month", required: false, onlyIfPresent: true },
      { name: "end_month", label: T.masterFiles.colEndMonth, input: "month", required: false, onlyIfPresent: true },
    ],
  },
  // 祝日・会社の休日（§80）。1 行 = 1 日。営業日（工数の確定日・今月の進捗の目安）の数え方に使う
  holidays: {
    id: "holidays",
    datasetKey: "holidays",
    page: "ledger",
    effects: {
      date: [0, T.masterFiles.effectHolidays, false],
    },
    path: "data/holidays.csv",
    issueFile: "holidays.csv",
    label: T.masterFiles.holidays,
    history: "list",
    keyColumns: ["date"],
    columns: [
      { name: "date", label: T.masterFiles.colHolidayDate, input: "date", required: true },
      { name: "name", label: T.masterFiles.colHolidayName, input: "text", required: true },
    ],
  },
  assignments: {
    id: "assignments",
    datasetKey: "assignments",
    page: "plan",
    stamped: true,
    effects: {
      allocation: [0, T.masterFiles.effectAllocation, false],
    },
    path: "data/assignments.csv",
    issueFile: "assignments.csv",
    label: T.masterFiles.assignments,
    history: "period",
    keyColumns: ["member_id", "contract_id"],
    valueColumn: "allocation",
    columns: [
      { name: "member_id", label: T.masterFiles.colMember, input: "member", required: true },
      { name: "contract_id", label: T.masterFiles.colProject, input: "project", required: true },
      { name: "start_month", label: T.masterFiles.colStartMonth, input: "month", required: true },
      { name: "end_month", label: T.masterFiles.colEndMonth, input: "month", required: true },
      { name: "allocation", label: T.masterFiles.colAllocation, input: "allocation", required: true },
      // 開始日・終了日（§123）。省略可。画面では開始・終了の日付の欄 1 つで入れ、月の初日・末日でないときだけ書く。列が無いファイルは書くときに見出しの末尾に足す
      { name: "start_date", label: T.masterFiles.colStartDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true, notInNewFile: true },
      { name: "end_date", label: T.masterFiles.colEndDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true, notInNewFile: true },
    ],
  },
  outside: {
    id: "outside",
    datasetKey: "outsidePlans",
    page: "plan",
    stamped: true,
    effects: {
      person_months: [0, T.masterFiles.effectOutside, false],
    },
    path: "data/outside-plans.csv",
    issueFile: "outside-plans.csv",
    label: T.masterFiles.outside,
    history: "period",
    keyColumns: ["member_id", "type"],
    valueColumn: "person_months",
    optional: true,
    columns: [
      { name: "member_id", label: T.masterFiles.colMember, input: "member", required: true },
      // 契約外の種別（§50.1）。省略可（旧ファイルには無い。無ければ見出しの末尾に足す）
      { name: "type", label: T.masterFiles.colOutsideType, input: "outsideType", required: false },
      { name: "start_month", label: T.masterFiles.colStartMonth, input: "month", required: true },
      { name: "end_month", label: T.masterFiles.colEndMonth, input: "month", required: true },
      { name: "person_months", label: T.masterFiles.colPersonMonths, input: "allocation", required: true },
      { name: "note", label: T.masterFiles.colNote, input: "text", required: false },
      // 開始日・終了日（§123。アサインと同じ）
      { name: "start_date", label: T.masterFiles.colStartDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true, notInNewFile: true },
      { name: "end_date", label: T.masterFiles.colEndDate, input: "date", required: false, onlyIfPresent: true, addOnInput: true, listHidden: true, notInNewFile: true },
    ],
  },
  targets: {
    id: "targets",
    datasetKey: "targets",
    page: "ledger",
    stamped: true,
    path: "data/targets.csv",
    issueFile: "targets.csv",
    label: T.masterFiles.targets,
    history: "list",
    keyColumns: ["target_type", "target_id"],
    uniqueColumns: ["target_type", "target_id", "end_month"],
    optional: true,
    columns: [
      // 対象の種類と対象は、画面では 1 つの欄（チーム・顧客・案件から選ぶ）で入れる
      { name: "target_type", label: T.masterFiles.colTargetType, input: "targetType", required: true },
      { name: "target_id", label: T.masterFiles.colTarget, input: "target", required: true },
      { name: "end_month", label: T.masterFiles.colEndMonth, input: "month", required: true },
      { name: "remaining_rate", label: T.masterFiles.colRemainingRate, input: "percent", required: true },
      { name: "start_month", label: T.masterFiles.colTargetStart, input: "month", required: false },
      { name: "note", label: T.masterFiles.colNote, input: "text", required: false },
    ],
  },
  // 工数以外の費用の予算枠（§198）。1 行 = 1 件。終了日が空なら開始日の月に一括、あれば営業日で按分
  expenseBudgets: {
    id: "expenseBudgets",
    datasetKey: "expenseBudgets",
    page: "ledger",
    stamped: true,
    path: "data/expense-budgets.csv",
    issueFile: "expense-budgets.csv",
    label: T.masterFiles.expenseBudgets,
    history: "list",
    keyColumns: ["contract_id"],
    placeAfter: ["contract_id"],
    timeColumn: "start_date",
    optional: true,
    columns: expenseColumns(),
  },
  // 工数以外の費用の実績（§198）。予算枠と同じ形。今日より先の日付の分は実績に入れず着地見込みにだけ入る
  expenses: {
    id: "expenses",
    datasetKey: "expenses",
    page: "ledger",
    stamped: true,
    effects: {
      amount: [0, T.masterFiles.effectExpense, true],
      start_date: [0, T.masterFiles.effectExpense, true],
      end_date: [0, T.masterFiles.effectExpense, true],
      contract_id: [0, T.masterFiles.effectExpense, true],
      expense_type: [1, T.masterFiles.effectExpenseType, false],
    },
    path: "data/expenses.csv",
    issueFile: "expenses.csv",
    label: T.masterFiles.expenses,
    history: "list",
    keyColumns: ["contract_id"],
    placeAfter: ["contract_id"],
    timeColumn: "start_date",
    optional: true,
    columns: expenseColumns(),
  },
  // 環境の設定（§175）。1 行 = 1 項目（key,value）。表ではなく入力欄のフォームで編集する（masters.js の settingsPanel）
  settings: {
    id: "settings",
    datasetKey: "settings",
    page: "ledger",
    path: "data/settings.csv",
    issueFile: "settings.csv",
    label: T.masterFiles.settings,
    history: "list",
    // 計算の値を変えるのは 1 日の実働時間（§183）の行の value だけ（settingsImpact がそのときだけ value を返す）
    effects: {
      value: [0, T.masterFiles.effectDayHours, false],
    },
    keyColumns: ["key"],
    uniqueColumns: ["key"],
    optional: true,
    columns: [
      { name: "key", label: T.masterFiles.colSettingKey, input: "text", required: true },
      { name: "value", label: T.masterFiles.colSettingValue, input: "text", required: false },
    ],
  },
};

/** 工数以外の費用（§198）の列。予算枠と実績で同じ */
function expenseColumns(): MasterColumnDef[] {
  return [
    { name: "contract_id", label: T.masterFiles.colProject, input: "project", required: true },
    { name: "expense_type", label: T.masterFiles.colExpenseType, input: "expenseType", required: true },
    { name: "start_date", label: T.masterFiles.colExpenseDate, input: "date", required: true },
    // 空 = 開始日に一括。入れたら開始日〜終了日の営業日で按分
    { name: "end_date", label: T.masterFiles.colExpenseEndDate, input: "date", required: false },
    { name: "amount", label: T.masterFiles.colAmount, input: "number", required: true },
    { name: "vendor", label: T.masterFiles.colVendor, input: "text", required: false },
    { name: "note", label: T.masterFiles.colNote, input: "text", required: false },
  ];
}

/** MASTER_FILES の順（保存・検証の順） */
export const MASTER_FILE_IDS: readonly MasterFileId[] = Object.freeze(Object.keys(MASTER_FILES) as MasterFileId[]);

/** 行の「いつ」の列（履歴 = 適用開始月、期間 = 開始月、一覧 = 終了月） */
export function timeColumnOf(def: Pick<MasterFileDef, "history" | "timeColumn">): string {
  return def.timeColumn ?? (def.history === "effective" ? "effective_from" : def.history === "list" ? "end_month" : "start_month");
}

/** 省略可のファイルが無いときの中身（見出しだけ） */
export function emptyMasterText(fileId: MasterFileId): string {
  return `${MASTER_FILES[fileId].columns.filter((c) => !c.notInNewFile).map((c) => c.name).join(",")}\n`;
}

/** memberSource で取り込める列（§20.2。team_id は取り込まない。実際に取り込むのは config の columns に書いた列だけ） */
export const MEMBER_IMPORTED_COLUMNS: readonly string[] = ["name", "kind", "title", "division", "department", "section"];

/** メンバーで画面から変えさせない列（社員番号・氏名は人事から取り込む。§81）。新しいメンバーの追加では入力する */
export const MEMBER_FIXED_COLUMNS: readonly string[] = ["member_id", "name"];

// ---------------------------------------------------------------------------
// CSV: 行テキストを保ったまま読む
// ---------------------------------------------------------------------------

export interface RawRecord {
  /** 元の 1 レコードのテキスト（改行コードを含まない。引用符内の改行は含む） */
  raw: string;
  /** 引用符を外したセル（trim しない） */
  cells: string[];
}

/**
 * CSV テキストをレコード単位に分ける（core/csv.ts の parseCsvText と同じ規則: BOM 除去、CRLF/LF、
 * 引用符内のカンマ・改行・""、空白だけの行は捨てる）。各レコードの元テキストも返す
 */
export function splitCsvRecords(text: string): RawRecord[] {
  let src = text;
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  const out: RawRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let start = 0;
  let i = 0;
  const n = src.length;
  const end = (stop: number): void => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== "")) out.push({ raw: src.slice(start, stop), cells });
    cells = [];
    cell = "";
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
      cells.push(cell);
      cell = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      const stop = i;
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
      end(stop);
      start = i;
      continue;
    }
    cell += ch;
    i++;
  }
  // 末尾に改行の無い最終レコード
  if (start < n) end(n);
  return out;
}

/** 1 セルを CSV 用に書く。カンマ・二重引用符・改行を含むときだけ引用符で囲む */
export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** セル配列 → 1 レコードのテキスト */
export function formatCsvRecord(cells: readonly string[]): string {
  return cells.map(escapeCsvCell).join(",");
}

export interface MasterRow {
  /** 行の識別子。元ファイルの行は "o<データ行の通し番号>"、追加した行は "n<連番>" */
  id: string;
  /** 現在の値（ヘッダの列数に揃える。元の行に余分な列があれば後ろに残す） */
  cells: string[];
}

export interface MasterDoc {
  fileId: MasterFileId;
  header: string[];
  /** ヘッダ行の元テキスト（ヘッダを変えない限りそのまま書き戻す） */
  headerRaw: string | null;
  rows: MasterRow[];
  /** 元ファイルの行（id → 元テキストとセル）。差分と「未変更行はそのまま」の判定に使う */
  originals: Record<string, { raw: string; cells: string[]; index: number }>;
  /** 次に追加する行の番号 */
  nextId: number;
}

function padCells(cells: readonly string[], width: number): string[] {
  const out = cells.slice();
  while (out.length < width) out.push("");
  return out;
}

/**
 * 元テキストから編集用の文書を作る。
 * 必須の列（MASTER_FILES の columns）がヘッダに無ければ末尾に足す（その場合ヘッダ行は書き換わる）
 */
export function parseMasterDoc(fileId: MasterFileId, text: string): MasterDoc {
  const def = MASTER_FILES[fileId];
  const records = splitCsvRecords(text);
  const first = records[0];
  const header = first ? first.cells.map((h) => h.trim()) : [];
  let headerRaw: string | null = first ? first.raw : null;
  // 前の形式の案件（開始月・終了月。§181）は日付の列に変えて読む。保存すると日付の列で書く（移行）
  if (fileId === "contracts") {
    const converted = contractsWithDateColumns(header, records.slice(1));
    if (converted) return finishParse(fileId, def, converted.header, null, converted.records);
  }
  return finishParse(fileId, def, header, headerRaw, records.slice(1));
}

/** 前の形式の contracts.csv（start_month / end_month があり start_date / end_date が無い）の見出しと行を日付の列に変える。前の形式でなければ null */
function contractsWithDateColumns(header: readonly string[], records: ReadonlyArray<{ cells: string[]; raw: string }>): { header: string[]; records: Array<{ cells: string[]; raw: string }> } | null {
  const si = header.indexOf("start_month");
  const ei = header.indexOf("end_month");
  if (si < 0 || ei < 0 || header.includes("start_date") || header.includes("end_date")) return null;
  const next = header.slice();
  next[si] = "start_date";
  next[ei] = "end_date";
  const toDate = (v: string, edge: "start" | "end") => {
    const m = v.trim();
    return isValidYearMonth(m) ? (edge === "start" ? `${m}-01` : lastDayOfMonth(m)) : v;
  };
  return {
    header: next,
    records: records.map((r) => {
      const cells = r.cells.slice();
      if (si < cells.length) cells[si] = toDate(cells[si] ?? "", "start");
      if (ei < cells.length) cells[ei] = toDate(cells[ei] ?? "", "end");
      return { cells, raw: formatCsvRecord(cells) };
    }),
  };
}

function lastDayOfMonth(m: YearMonth): string {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
  return `${m}-${String(d).padStart(2, "0")}`;
}

function finishParse(fileId: MasterFileId, def: MasterFileDef, header: string[], headerRawIn: string | null, body: ReadonlyArray<{ cells: string[]; raw: string }>): MasterDoc {
  let headerRaw = headerRawIn;
  for (const c of def.columns) {
    if (!header.includes(c.name) && !c.onlyIfPresent) {
      header.push(c.name);
      headerRaw = null;
    }
  }
  const originals: MasterDoc["originals"] = {};
  const rows: MasterRow[] = body.map((r, i) => {
    const id = `o${i}`;
    const cells = padCells(r.cells, header.length);
    originals[id] = { raw: r.raw, cells, index: i };
    return { id, cells: cells.slice() };
  });
  return { fileId, header, headerRaw, rows, originals, nextId: 1 };
}

/** 列名 → 列番号（無ければ -1） */
export function columnIndex(doc: Pick<MasterDoc, "header">, column: string): number {
  return doc.header.indexOf(column);
}

/** 行の値を列名で引く（trim 済み。CSV 読み込みと同じ） */
export function cellOf(doc: Pick<MasterDoc, "header">, row: Pick<MasterRow, "cells">, column: string): string {
  const i = columnIndex(doc, column);
  return i < 0 ? "" : (row.cells[i] ?? "").trim();
}

/** 列名 → 値 のオブジェクト（画面表示・フォームの初期値用） */
export function rowRecord(doc: Pick<MasterDoc, "header">, row: Pick<MasterRow, "cells">): Record<string, string> {
  const out: Record<string, string> = {};
  doc.header.forEach((h, i) => (out[h] = row.cells[i] ?? ""));
  return out;
}

function sameCells(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 行がすべて空（書き出さない・CSV 読み込みでも捨てられる） */
function isBlankRow(cells: readonly string[]): boolean {
  return !cells.some((c) => c.trim() !== "");
}

/** 行の状態 */
export function rowState(doc: MasterDoc, row: MasterRow): "unchanged" | "changed" | "added" {
  const o = doc.originals[row.id];
  if (!o) return "added";
  return sameCells(o.cells, row.cells) ? "unchanged" : "changed";
}

export interface SerializedDoc {
  text: string;
  /** 書き出したデータ行（ヘッダの次から）の行 id。CSV 読み込み後の行番号 = 添字 + 2 */
  rowIds: string[];
}

/**
 * 文書を CSV テキストに書き出す。
 * - 変更していない行（セルが元と同じ）は元のテキストをそのまま使う（引用符の付け方・余分な空白も保つ）
 * - 変更・追加した行は escapeCsvCell で書く
 * - 改行は LF、BOM なし、末尾に改行 1 つ。すべて空の行は書かない
 */
export function serializeMasterDoc(doc: MasterDoc): SerializedDoc {
  const lines: string[] = [doc.headerRaw ?? formatCsvRecord(doc.header)];
  const rowIds: string[] = [];
  for (const row of doc.rows) {
    if (isBlankRow(row.cells)) continue;
    const o = doc.originals[row.id];
    lines.push(o && sameCells(o.cells, row.cells) ? o.raw : formatCsvRecord(row.cells));
    rowIds.push(row.id);
  }
  return { text: lines.join("\n") + "\n", rowIds };
}

/** 変更者・変更日の列（リソース計画の変更の履歴・目標の一覧に出す。§56）。保存するときに画面が書き込み、フォームでは編集しない */
export const STAMP_COLUMNS = { by: "updated_by", at: "updated_at" } as const;
/** 変更者・変更日を書き込むファイル */
export const STAMPED_FILES: readonly MasterFileId[] = Object.freeze(MASTER_FILE_IDS.filter((id) => MASTER_FILES[id].stamped === true));

/**
 * 追加・変更した行に変更者（GitLab のユーザー名。分からなければ空）と変更日（YYYY-MM-DD）を書き込む（§56）。
 * 列が無いファイルには見出しの末尾に足す。変更していない行はそのまま（元のテキストで書き出す）
 */
/** 変更者・変更日の列が見出しに無ければ末尾に足す（元の行も列数を揃える。行の値・状態は変えない） */
export function withStampColumns(doc: MasterDoc): MasterDoc {
  const missing = [STAMP_COLUMNS.by, STAMP_COLUMNS.at].filter((c) => !doc.header.includes(c));
  if (missing.length === 0) return doc;
  const header = [...doc.header, ...missing];
  const width = header.length;
  const originals: MasterDoc["originals"] = {};
  for (const [id, o] of Object.entries(doc.originals)) originals[id] = { ...o, cells: padCells(o.cells, width) };
  return { ...doc, header, headerRaw: null, originals, rows: doc.rows.map((r) => ({ id: r.id, cells: padCells(r.cells, width) })) };
}

/**
 * 別の版の見出し（MR の後の中身・貼り付けた CSV など）にあって doc に無い列を末尾に足す（§123 の開始日・終了日、§103 の provisional など、
 * 値を入れたときだけ見出しに足す列）。行の値・状態は変えない
 */
export function withColumnsOf(doc: MasterDoc, header: readonly string[]): MasterDoc {
  let out = doc;
  for (const c of header) if (c !== "" && !out.header.includes(c)) out = withColumn(out, c);
  return out;
}

/** 列が見出しに無ければ末尾に足す（元の行も列数を揃える。行の値・状態は変えない。§103 の provisional） */
export function withColumn(doc: MasterDoc, column: string): MasterDoc {
  if (doc.header.includes(column)) return doc;
  const header = [...doc.header, column];
  const width = header.length;
  const originals: MasterDoc["originals"] = {};
  for (const [id, o] of Object.entries(doc.originals)) originals[id] = { ...o, cells: padCells(o.cells, width) };
  return { ...doc, header, headerRaw: null, originals, rows: doc.rows.map((r) => ({ id: r.id, cells: padCells(r.cells, width) })) };
}

export function stampChangedRows(doc: MasterDoc, by: string, at: string): MasterDoc {
  if (!STAMPED_FILES.includes(doc.fileId)) return doc;
  const targets = doc.rows.filter((r) => rowState(doc, r) !== "unchanged" && !isBlankRow(r.cells));
  if (targets.length === 0) return doc;
  const { header, headerRaw, originals } = withStampColumns(doc);
  const width = header.length;
  const iBy = header.indexOf(STAMP_COLUMNS.by);
  const iAt = header.indexOf(STAMP_COLUMNS.at);
  const ids = new Set(targets.map((r) => r.id));
  const rows = doc.rows.map((r) => {
    const cells = padCells(r.cells, width);
    if (ids.has(r.id)) {
      cells[iBy] = by;
      cells[iAt] = at;
    }
    return { id: r.id, cells };
  });
  return { ...doc, header, headerRaw, rows, originals };
}

/** 編集が 1 つも無いか（行の並び・値とも元どおり） */
export function isPristine(doc: MasterDoc): boolean {
  const originalIds = Object.keys(doc.originals);
  if (doc.rows.length !== originalIds.length) return false;
  return doc.rows.every((r, i) => r.id === `o${i}` && rowState(doc, r) === "unchanged") && doc.headerRaw !== null;
}

// ---------------------------------------------------------------------------
// 編集操作（すべて新しい文書を返す。元の文書は変えない）
// ---------------------------------------------------------------------------

function cellsFromRecord(doc: MasterDoc, values: Record<string, string>, base?: readonly string[]): string[] {
  const cells = base ? padCells(base, doc.header.length) : doc.header.map(() => "");
  doc.header.forEach((h, i) => {
    if (Object.prototype.hasOwnProperty.call(values, h)) cells[i] = String(values[h] ?? "").trim();
  });
  return cells;
}

/**
 * 新しい行を入れる位置（rows の添字。§120）: キー列が同じ最後の行のすぐ後ろ。
 * 無ければキー列の先頭から順に短くした組（アサインなら同じ人）、次に placeAfter の列が同じ最後の行の後ろ。どれも無ければ末尾。
 * 同じキーの行より後ろに入るので「同じキー・同じ適用開始月なら後の行」（§5）の意味は末尾に足したときと変わらない。
 * 別々の人を直した MR どうしがファイル末尾で衝突しないようにする
 */
export function insertionIndex(def: MasterFileDef, header: readonly string[], rows: readonly { cells: readonly string[] }[], cells: readonly string[]): number {
  const val = (c: readonly string[], col: string): string => {
    const i = header.indexOf(col);
    return i < 0 ? "" : (c[i] ?? "").trim();
  };
  const groups: string[][] = [];
  for (let n = def.keyColumns.length; n >= 1; n--) groups.push(def.keyColumns.slice(0, n));
  for (const col of def.placeAfter ?? []) groups.push([col]);
  for (const cols of groups) {
    const want = cols.map((c) => val(cells, c));
    if (want.every((v) => v === "")) continue;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i]!.cells;
      if (!isBlankRow(r as string[]) && cols.every((c, k) => val(r, c) === want[k])) return i + 1;
    }
  }
  return rows.length;
}

/** 行を追加する（同じキーの行のすぐ後ろ。insertionIndex） */
export function addRow(doc: MasterDoc, values: Record<string, string>): { doc: MasterDoc; rowId: string } {
  const rowId = `n${doc.nextId}`;
  const row: MasterRow = { id: rowId, cells: cellsFromRecord(doc, values) };
  const rows = doc.rows.slice();
  rows.splice(insertionIndex(MASTER_FILES[doc.fileId], doc.header, rows, row.cells), 0, row);
  return { doc: { ...doc, rows, nextId: doc.nextId + 1 }, rowId };
}

/** 行の値を変える（values に無い列はそのまま） */
export function updateRow(doc: MasterDoc, rowId: string, values: Record<string, string>): MasterDoc {
  return { ...doc, rows: doc.rows.map((r) => (r.id === rowId ? { ...r, cells: cellsFromRecord(doc, values, r.cells) } : r)) };
}

/** 行を消す */
export function deleteRow(doc: MasterDoc, rowId: string): MasterDoc {
  return { ...doc, rows: doc.rows.filter((r) => r.id !== rowId) };
}

/** 変更した行を元の値に戻す（追加した行は消す） */
export function revertRow(doc: MasterDoc, rowId: string): MasterDoc {
  const o = doc.originals[rowId];
  if (!o) return deleteRow(doc, rowId);
  return { ...doc, rows: doc.rows.map((r) => (r.id === rowId ? { ...r, cells: o.cells.slice() } : r)) };
}

/** 削除した元の行を元の位置に戻す */
export function restoreRow(doc: MasterDoc, rowId: string): MasterDoc {
  const o = doc.originals[rowId];
  if (!o || doc.rows.some((r) => r.id === rowId)) return doc;
  const rows = doc.rows.slice();
  // 元の通し番号より前にある最後の元行のすぐ後ろから、キーの違う追加行だけを飛ばした所に入れる。
  // 同じキーの追加行はこの行の後ろに足したもの（§120.1）なので、その手前に戻す（「後の行が有効」§5 を変えない）
  const def = MASTER_FILES[doc.fileId];
  const key = keyOf(def, doc.header, o.cells);
  let at = 0;
  rows.forEach((r, i) => {
    const ro = doc.originals[r.id];
    if (ro && ro.index < o.index) at = i + 1;
  });
  while (at < rows.length && !doc.originals[rows[at]!.id] && keyOf(def, doc.header, rows[at]!.cells) !== key) at++;
  rows.splice(at, 0, { id: rowId, cells: o.cells.slice() });
  return { ...doc, rows };
}

// ---------------------------------------------------------------------------
// 差分
// ---------------------------------------------------------------------------

export interface RowChange {
  rowId: string;
  before: Record<string, string>;
  after: Record<string, string>;
  /** 値が変わった列名（ヘッダ順） */
  columns: string[];
}

export interface MasterDiff {
  fileId: MasterFileId;
  added: Array<{ rowId: string; after: Record<string, string> }>;
  changed: RowChange[];
  removed: Array<{ rowId: string; before: Record<string, string> }>;
  /** 追加 + 変更 + 削除 の件数 */
  count: number;
}

/** 元ファイルとの差分（追加・変更・削除）。値はセルを trim せずに比べる */
export function diffMasterDoc(doc: MasterDoc): MasterDiff {
  const added: MasterDiff["added"] = [];
  const changed: RowChange[] = [];
  const present = new Set<string>();
  for (const row of doc.rows) {
    present.add(row.id);
    const o = doc.originals[row.id];
    if (!o) {
      if (!isBlankRow(row.cells)) added.push({ rowId: row.id, after: rowRecord(doc, row) });
      continue;
    }
    if (sameCells(o.cells, row.cells)) continue;
    const columns = doc.header.filter((_, i) => (o.cells[i] ?? "") !== (row.cells[i] ?? ""));
    changed.push({ rowId: row.id, before: rowRecord(doc, { cells: o.cells }), after: rowRecord(doc, row), columns });
  }
  const removed = Object.entries(doc.originals)
    .filter(([id]) => !present.has(id))
    .sort((a, b) => a[1].index - b[1].index)
    .map(([rowId, o]) => ({ rowId, before: rowRecord(doc, { cells: o.cells }) }));
  return { fileId: doc.fileId, added, changed, removed, count: added.length + changed.length + removed.length };
}

// ---------------------------------------------------------------------------
// 過去月への影響
// ---------------------------------------------------------------------------

export interface ImpactRange {
  /** 影響を数える最初の月（データの最小月。これより前は計算に使われない） */
  fromMonth: YearMonth;
  /** 影響を数える最後の月（計算基準月。実績が表示されている月 = 「過去」） */
  toMonth: YearMonth;
}

export interface Impact {
  /** 値が変わる月（昇順） */
  months: YearMonth[];
  /** 関係したキー（"member_id" など keyColumns の値を "|" で連結） */
  keys: string[];
  /**
   * 変わる月に、計算・表示に使う値が変わる列（ヘッダ順）。確認ダイアログで「何が変わるか」を出し分ける（§19.1）。
   * アサインは allocation（その月に掛かる配分の集合が変わる）
   */
  columns: string[];
}

type CellRow = readonly string[];

function keyOf(def: MasterFileDef, header: readonly string[], cells: CellRow): string {
  return def.keyColumns.map((k) => (cells[header.indexOf(k)] ?? "").trim()).join("|");
}

/** 行の効く日（§186。effective_date、旧名 status_date。無い・月の外なら月の 1 日）。effective_from が正しくなければ null */
function rowDayKey(header: readonly string[], cells: CellRow): string | null {
  const ei = header.indexOf("effective_from");
  const di = header.indexOf("effective_date");
  const si = header.indexOf("status_date");
  const from = (cells[ei] ?? "").trim();
  if (!isValidYearMonth(from)) return null;
  const d = ((di >= 0 ? cells[di] : "") ?? "").trim() || ((si >= 0 ? cells[si] : "") ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(`${from}-`) ? d : `${from}-01`;
}

/** 日 day（YYYY-MM-DD）に有効な行（§5: 効く日 <= day で最大、同じなら後の行）。無ければ null */
function effectiveRowAt(header: readonly string[], rows: readonly CellRow[], day: string): CellRow | null {
  let best: CellRow | null = null;
  let bestKey = "";
  for (const cells of rows) {
    const key = rowDayKey(header, cells);
    if (key === null || key > day) continue;
    if (best === null || key >= bestKey) {
      best = cells;
      bestKey = key;
    }
  }
  return best;
}

/** 月 m の中で有効な行が切り替わりうる日（1 日と、編集前後のどちらかの行が効く日。§186） */
function changeDaysIn(header: readonly string[], rows: ReadonlyArray<readonly CellRow[]>, month: YearMonth): string[] {
  const days = new Set<string>([`${month}-01`]);
  for (const list of rows) for (const cells of list) {
    const key = rowDayKey(header, cells);
    if (key !== null && key.startsWith(`${month}-`)) days.add(key);
  }
  return [...days].sort();
}

/**
 * 月 m の有効な行の、編集前後で値が違う列（effective_from は除く。値が同じなら適用開始月が違っても計算は同じ）。
 * 片方にしか有効な行が無ければ、無い側は全列空として比べ、キー列も「変わった列」に含める（登録の有無が変わる）
 */
function effectiveDiffColumns(def: MasterFileDef, header: readonly string[], b: CellRow | null, a: CellRow | null): string[] {
  if (b === null && a === null) return [];
  const out: string[] = [];
  header.forEach((h, i) => {
    if (h === "effective_from" || h === "effective_date" || h === "status_date") return;
    const bv = b ? (b[i] ?? "").trim() : "";
    const av = a ? (a[i] ?? "").trim() : "";
    if (bv !== av || ((b === null) !== (a === null) && def.keyColumns.includes(h))) out.push(h);
  });
  return out;
}

/** 行の開始日・終了日（§123。空なら付けない） */
function periodDatesOfRecord(v: Record<string, string>): { startDate?: string; endDate?: string } {
  const sd = (v.start_date ?? "").trim();
  const ed = (v.end_date ?? "").trim();
  return { ...(sd !== "" ? { startDate: sd } : {}), ...(ed !== "" ? { endDate: ed } : {}) };
}

/**
 * 月 m に掛かるアサイン行の署名（その月の計算に使う allocation を並べ替えて連結。行の順序・期間の端は
 * その月の計算に影響しない。キー = メンバー×契約 でまとめてから呼ぶ）
 */
function periodSignature(header: readonly string[], rows: readonly CellRow[], month: YearMonth, valueColumn: string): string {
  const si = header.indexOf("start_month");
  const ei = header.indexOf("end_month");
  const ai = header.indexOf(valueColumn);
  const sdi = header.indexOf("start_date");
  const edi = header.indexOf("end_date");
  const hits: string[] = [];
  for (const cells of rows) {
    const s = (cells[si] ?? "").trim();
    const e = (cells[ei] ?? "").trim();
    if (!isValidYearMonth(s) || !isValidYearMonth(e) || s > month || e < month) continue;
    // 端の月は開始日・終了日でも値が変わる（§123）
    const sd = s === month && sdi >= 0 ? (cells[sdi] ?? "").trim() : "";
    const ed = e === month && edi >= 0 ? (cells[edi] ?? "").trim() : "";
    hits.push(`${(cells[ai] ?? "").trim()}\u0003${sd}\u0003${ed}`);
  }
  return hits.sort().join("\u0002");
}

/** 影響を求めるときの周りのデータ。祝日の変更は、案件の期間の月すべての予算を変える（§118） */
export interface ImpactContext {
  /** 案件の期間（編集中の案件があればその値） */
  contractPeriods?: ReadonlyArray<{ startMonth: YearMonth; endMonth: YearMonth }>;
  /** config.json の 1 日の実働時間（環境の設定で上書きする前。§183）。環境の設定の行が空・読めないときの値 */
  configHoursPerBusinessDay?: number;
}

/**
 * 環境の設定（§175）の変更で値が変わる月: 1 日の実働時間（§183）が変わるときだけ、計算の範囲の月すべて
 * （リソース計画の 1 人月の時間が全部の月で変わるため）。リンク・単位の既定は計算の値を変えない
 */
function settingsImpact(header: readonly string[], before: readonly CellRow[], after: readonly CellRow[], range: ImpactRange, context: ImpactContext): Impact {
  const ki = header.indexOf("key");
  const vi = header.indexOf("value");
  const dayHours = (rows: readonly CellRow[]) => {
    const r = [...rows].reverse().find((c) => (c[ki] ?? "").trim() === "hours_per_business_day");
    return (r ? parseDayHours(r[vi] ?? "") : null) ?? context.configHoursPerBusinessDay ?? null;
  };
  if (dayHours(before) === dayHours(after)) return { months: [], keys: [], columns: [] };
  const months: YearMonth[] = [];
  for (let m = range.fromMonth; m <= range.toMonth; m = addMonths(m, 1)) months.push(m);
  return { months, keys: ["hours_per_business_day"], columns: ["value"] };
}

/**
 * 祝日（§80）の変更で値が変わる月: 休みの日の集合（行の無い年を国民の祝日で補う分を含む。§49）が変わった日の月と、
 * その月を期間に含む案件の期間の月すべて（予算は契約期間の営業日で按分するため。§118）。名前だけの変更は数えない。
 * 年の最初の行を足す・最後の行を消すと、その年の国民の祝日の補完が切り替わるので、行の日付だけでなく実際の休みの日で比べる
 */
function holidayImpact(header: readonly string[], before: readonly CellRow[], after: readonly CellRow[], range: ImpactRange, context: ImpactContext): Impact {
  const di = header.indexOf("date");
  const dates = (rows: readonly CellRow[]) => [...new Set(rows.map((r) => (r[di] ?? "").trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))];
  const b = dates(before);
  const a = dates(after);
  const bs = new Set(b);
  const as = new Set(a);
  const edited = [...new Set([...b.filter((d) => !as.has(d)), ...a.filter((d) => !bs.has(d))])].sort();
  if (edited.length === 0 && b.length === a.length) return { months: [], keys: [], columns: [] };
  const hb = new HolidaySet(b.map((date) => ({ date, name: "" })));
  const ha = new HolidaySet(a.map((date) => ({ date, name: "" })));
  const periods = (context.contractPeriods ?? []).filter((p) => isValidYearMonth(p.startMonth) && isValidYearMonth(p.endMonth) && p.startMonth <= p.endMonth);
  // 調べる年: 計算の範囲・案件の期間・編集した日の年
  const years = new Set<number>();
  const addYears = (from: YearMonth, to: YearMonth) => {
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.add(y);
  };
  addYears(range.fromMonth, range.toMonth);
  for (const p of periods) addYears(p.startMonth, p.endMonth);
  for (const d of edited) years.add(Number(d.slice(0, 4)));
  const changedMonths = new Set<YearMonth>();
  for (const y of years) {
    for (let m = 1; m <= 12; m++) {
      const ym = `${y}-${String(m).padStart(2, "0")}`;
      const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const date = `${ym}-${String(d).padStart(2, "0")}`;
        if (hb.has(date) !== ha.has(date)) {
          changedMonths.add(ym);
          break;
        }
      }
    }
  }
  if (changedMonths.size === 0) return { months: [], keys: [], columns: [] };
  const months = new Set(changedMonths);
  for (const p of periods) {
    if (![...changedMonths].some((m) => p.startMonth <= m && m <= p.endMonth)) continue;
    for (let m = p.startMonth; m <= p.endMonth; m = addMonths(m, 1)) months.add(m);
  }
  const inRange = [...months].filter((m) => m >= range.fromMonth && m <= range.toMonth).sort();
  return inRange.length ? { months: inRange, keys: edited, columns: ["date"] } : { months: [], keys: [], columns: [] };
}

/** 案件の文書から期間を取り出す（影響の計算用。§181 の日付の列・前の形式の月の列のどちらも） */
export function contractPeriodsOf(doc: MasterDoc | null | undefined): Array<{ startMonth: YearMonth; endMonth: YearMonth; startDate?: string; endDate?: string }> {
  if (!doc) return [];
  return doc.rows.map((r) => contractPeriodOfCells((c) => cellOf(doc, r, c)));
}

/** 案件（§80）の月 m の中身: その月に期間が掛かる行の「予算の月割り・利益（§199）・担当チーム・顧客・案件名」 */
const CONTRACT_COLUMNS = ["contract_id", "customer_name", "project_name", "team_id", "start_date", "end_date", "total_amount", "profit_amount"] as const;
function contractMonthSignature(header: readonly string[], rows: readonly CellRow[], m: YearMonth): string {
  const at = (r: CellRow, c: string) => (r[header.indexOf(c)] ?? "").trim();
  return rows
    .filter((r) => {
      const p = contractPeriodOfCells((c) => at(r, c));
      return isValidYearMonth(p.startMonth) && isValidYearMonth(p.endMonth) && p.startMonth <= m && m <= p.endMonth;
    })
    .map((r) => CONTRACT_COLUMNS.map((c) => at(r, c)).join("\u0001"))
    .sort()
    .join("\u0002");
}

/**
 * 案件の変更で値が変わる月（予算は契約期間の営業日で按分するので、金額・期間を変えると期間の月すべての予算が変わる）。
 * 変わった列は、その月に掛かる行どうしで比べる（片方にしか無ければ contract_id）
 */
function contractImpact(header: readonly string[], before: readonly CellRow[], after: readonly CellRow[], range: ImpactRange): Impact {
  const sig = (r: CellRow) => r.map((c) => c.trim()).join("\u0001");
  const bs = new Set(before.map(sig));
  const as = new Set(after.map(sig));
  const touchedB = before.filter((r) => !as.has(sig(r)));
  const touchedA = after.filter((r) => !bs.has(sig(r)));
  if (touchedB.length === 0 && touchedA.length === 0) return { months: [], keys: [], columns: [] };
  const id = (r: CellRow) => (r[header.indexOf("contract_id")] ?? "").trim();
  const keys = [...new Set([...touchedB, ...touchedA].map(id))].sort();
  const months: YearMonth[] = [];
  const columns = new Set<string>();
  for (let m = range.fromMonth; m <= range.toMonth; m = addMonths(m, 1)) {
    if (contractMonthSignature(header, touchedB, m) === contractMonthSignature(header, touchedA, m)) continue;
    months.push(m);
    for (const k of keys) {
      const b = touchedB.find((r) => id(r) === k);
      const a = touchedA.find((r) => id(r) === k);
      if (!b || !a) columns.add("contract_id");
      else for (const c of CONTRACT_COLUMNS) if ((b[header.indexOf(c)] ?? "").trim() !== (a[header.indexOf(c)] ?? "").trim()) columns.add(c);
    }
  }
  return { months, keys, columns: header.filter((h) => columns.has(h)) };
}

/** 費用の実績（§198）: 追加・修正・削除した行の日付（期間の行は開始日〜終了日）の月のうち、過去の月 */
function expenseImpact(header: readonly string[], before: readonly CellRow[], after: readonly CellRow[], range: ImpactRange): Impact {
  const sig = (r: CellRow) => r.map((c) => c.trim()).join("\u0001");
  const bs = new Set(before.map(sig));
  const as = new Set(after.map(sig));
  const touchedB = before.filter((r) => !as.has(sig(r)));
  const touchedA = after.filter((r) => !bs.has(sig(r)));
  const cell = (r: CellRow, c: string) => (r[header.indexOf(c)] ?? "").trim();
  const months = new Set<YearMonth>();
  const keys = new Set<string>();
  const columns = new Set<string>();
  for (const r of [...touchedB, ...touchedA]) {
    const start = cell(r, "start_date");
    const end = cell(r, "end_date") || start;
    if (!isValidISODate(start) || !isValidISODate(end) || end < start) continue;
    keys.add(cell(r, "contract_id"));
    for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = addMonths(m, 1)) if (m >= range.fromMonth && m <= range.toMonth) months.add(m);
  }
  if (months.size > 0) {
    if (touchedB.length !== touchedA.length) columns.add("amount");
    else for (const c of header) if (touchedB.some((b, i) => cell(b, c) !== cell(touchedA[i]!, c))) columns.add(c);
  }
  return { months: [...months].sort(), keys: [...keys].sort(), columns: header.filter((h) => columns.has(h)) };
}

/**
 * 編集前 → 編集後で、range（過去の月）の計算に使う値が変わる月を求める。
 * 履歴マスタはキーごとに「月 m の有効レコード」、アサインは「月 m に掛かる行の集合」を比べる。
 * 変わったキー（行の追加・変更・削除で触れたキー）だけを調べる。
 */
export function impactOfChange(fileId: MasterFileId, header: readonly string[], before: readonly CellRow[], after: readonly CellRow[], range: ImpactRange, context: ImpactContext = {}): Impact {
  const def = MASTER_FILES[fileId];
  // 目標（§63）は計算の値を変えない
  if (fileId === "settings" && isValidYearMonth(range.fromMonth) && isValidYearMonth(range.toMonth) && range.fromMonth <= range.toMonth) return settingsImpact(header, before, after, range, context);
  if (def.history === "list" && fileId !== "contracts" && fileId !== "holidays" && fileId !== "expenses") return { months: [], keys: [], columns: [] };
  if (!isValidYearMonth(range.fromMonth) || !isValidYearMonth(range.toMonth) || range.fromMonth > range.toMonth) return { months: [], keys: [], columns: [] };
  if (fileId === "expenses") return expenseImpact(header, before, after, range);
  if (fileId === "contracts") return contractImpact(header, before, after, range);
  if (fileId === "holidays") return holidayImpact(header, before, after, range, context);
  // 触れたキー: 片方にしか無い行（値まで含めて比べる）のキー
  const count = (rows: readonly CellRow[]) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const s = r.map((c) => c.trim()).join("\u0001");
      m.set(s, (m.get(s) ?? 0) + 1);
    }
    return m;
  };
  const cb = count(before);
  const ca = count(after);
  const keys = new Set<string>();
  for (const r of [...before, ...after]) {
    const s = r.map((c) => c.trim()).join("\u0001");
    if ((cb.get(s) ?? 0) !== (ca.get(s) ?? 0)) keys.add(keyOf(def, header, r));
  }
  // 同じ行が同数あっても順序が変わると「同じ適用開始月なら後の行」が変わりうる → 順序の違うキーも調べる
  if (def.history === "effective") {
    const order = (rows: readonly CellRow[]) => {
      const m = new Map<string, string[]>();
      for (const r of rows) {
        const k = keyOf(def, header, r);
        const list = m.get(k) ?? [];
        list.push(r.map((c) => c.trim()).join("\u0001"));
        m.set(k, list);
      }
      return m;
    };
    const ob = order(before);
    const oa = order(after);
    for (const [k, list] of ob) if ((oa.get(k) ?? []).join("\u0002") !== list.join("\u0002")) keys.add(k);
    for (const [k, list] of oa) if ((ob.get(k) ?? []).join("\u0002") !== list.join("\u0002")) keys.add(k);
  }
  if (keys.size === 0) return { months: [], keys: [], columns: [] };
  const group = (rows: readonly CellRow[]) => {
    const m = new Map<string, CellRow[]>();
    for (const r of rows) {
      const k = keyOf(def, header, r);
      if (!keys.has(k)) continue;
      const list = m.get(k) ?? [];
      list.push(r);
      m.set(k, list);
    }
    return m;
  };
  const gb = group(before);
  const ga = group(after);
  const months: YearMonth[] = [];
  const columns = new Set<string>();
  for (let m = range.fromMonth; m <= range.toMonth; m = addMonths(m, 1)) {
    let differs = false;
    for (const k of keys) {
      const b = gb.get(k) ?? [];
      const a = ga.get(k) ?? [];
      if (def.history === "effective") {
        // 月の中で有効な行が切り替わる日ごとに比べる（効く日だけ動かした変更・月の途中の行も拾う）
        const cols = new Set<string>();
        for (const d of changeDaysIn(header, [b, a], m)) for (const c of effectiveDiffColumns(def, header, effectiveRowAt(header, b, d), effectiveRowAt(header, a, d))) cols.add(c);
        if (cols.size === 0) continue;
        differs = true;
        for (const c of cols) columns.add(c);
      } else if (periodSignature(header, b, m, def.valueColumn ?? "allocation") !== periodSignature(header, a, m, def.valueColumn ?? "allocation")) {
        differs = true;
        columns.add(def.valueColumn ?? "allocation");
        break;
      }
    }
    if (differs) months.push(m);
  }
  return { months, keys: [...keys].sort(), columns: header.filter((h) => columns.has(h)) };
}

/** 文書 2 つ（編集前・編集後）の影響 */
export function impactBetween(before: MasterDoc, after: MasterDoc, range: ImpactRange, context: ImpactContext = {}): Impact {
  return impactOfChange(
    after.fileId,
    after.header,
    before.rows.map((r) => r.cells),
    after.rows.map((r) => r.cells),
    range,
    context,
  );
}

export interface ImpactEffects {
  /** 変わる内容（重要なものから。例「時間単価と、原価・粗利・消化率・着地見込み」） */
  effects: string[];
  /** 原価・粗利が変わるか */
  costChanges: boolean;
  /** 補足（原価・粗利が変わらないときの明記など）。無ければ null */
  note: string | null;
}

/** 列ごとの「変わる内容」（ファイル → 列 → [順位, 文, 原価が変わるか]）。MASTER_FILES の effects から作る。§19.1 */
const EFFECTS: Record<MasterFileId, Readonly<Record<string, readonly [number, string, boolean]>>> = Object.fromEntries(
  Object.values(MASTER_FILES).map((d) => [d.id, d.effects ?? {}]),
) as Record<MasterFileId, Readonly<Record<string, readonly [number, string, boolean]>>>;

/** Impact.columns から、確認ダイアログに出す「何が変わるか」を作る（§19.1。一律に「原価・粗利など」と書かない） */
export function describeImpactEffects(fileId: MasterFileId, columns: readonly string[]): ImpactEffects {
  const table = EFFECTS[fileId];
  const hits = columns.map((c) => table[c]).filter((e): e is readonly [number, string, boolean] => e !== undefined);
  hits.sort((a, b) => a[0] - b[0]);
  const effects = [...new Set(hits.map((e) => e[1]))];
  const costChanges = hits.some((e) => e[2]);
  if (effects.length === 0) return { effects: [T.masterFiles.effectDefault], costChanges: false, note: null };
  const note = fileId === "members" && !costChanges ? T.masterFiles.noCostChangeNote : null;
  return { effects, costChanges, note };
}

/** 影響の月を「2026-04〜2026-10（7か月）」のように短く言う（連続していない月は「ほか」） */
export function describeImpactMonths(months: readonly YearMonth[]): string {
  if (months.length === 0) return T.common.none;
  const first = months[0] as string;
  const last = months[months.length - 1] as string;
  if (months.length === 1) return fmt(T.masterFiles.oneMonth, { first });
  return fmt(T.masterFiles.monthRange, { first, last, n: months.length });
}

// ---------------------------------------------------------------------------
// 検証（§14 と同じ parseDataset + validateDataset を編集後のデータに対して）
// ---------------------------------------------------------------------------

/** 検証に使う、編集しないファイル（ビルド時の生テキスト） */
export interface ContextFiles {
  /** ビルド時の contracts.csv・holidays.csv（案件・祝日の文書を渡さないときだけ使う。§80） */
  contracts: string;
  mapping: string;
  holidays: string;
  /** 作業種別の分類表（契約外の種別の検証用。§50.1）。省略 = 分類なし */
  taskTypes?: string;
  /** 顧客の既定の担当チーム（§103。文書を渡さないときだけ使う） */
  customerTeams?: string;
}

export interface RowIssue extends ValidationIssue {
  fileId: MasterFileId | null;
  /** 行に結び付けられたときの行 id */
  rowId: string | null;
}

export interface EditValidation {
  issues: RowIssue[];
  errors: number;
  warnings: number;
  /** fileId → rowId → その行の問題 */
  byRow: Record<MasterFileId, Record<string, RowIssue[]>>;
  /** 行に結び付かない問題（循環・列の欠落・編集対象外のファイルの問題） */
  general: RowIssue[];
  /** 書き出したテキスト（保存・ダウンロードに使う） */
  texts: Record<MasterFileId, string>;
  /** 読み込んだデータ（変更の影響の計算に使う。§65） */
  dataset: Dataset;
}

/**
 * 編集後の 4 ファイル ＋ 編集しないファイルで parseDataset（validateDataset を含む）を実行し、
 * 問題を行に結び付ける。作業時間は読み込まない（作業時間に関する警告はビルド後の「データ確認」で見る）
 */
export function validateEdited(docs: Omit<Record<MasterFileId, MasterDoc>, "contracts" | "mapping" | "holidays" | "customerTeams" | "settings" | "expenseBudgets" | "expenses"> & Partial<Pick<Record<MasterFileId, MasterDoc>, "contracts" | "mapping" | "holidays" | "customerTeams" | "settings" | "expenseBudgets" | "expenses">>, context: ContextFiles, config: Config): EditValidation {
  const ser = {} as Record<MasterFileId, SerializedDoc>;
  // 案件・祝日（§80）の文書が無い呼び出し（以前の形）は、ビルド時の contracts.csv・holidays.csv をそのまま使う
  const ids = MASTER_FILE_IDS.filter((id) => docs[id] !== undefined);
  for (const id of ids) ser[id] = serializeMasterDoc(docs[id] as MasterDoc);
  const files: DatasetFiles = {
    config,
    contracts: context.contracts,
    mapping: context.mapping,
    holidays: context.holidays,
    assignments: "",
    teams: "",
    members: "",
    rates: "",
    ...(context.customerTeams !== undefined ? { customerTeams: context.customerTeams } : {}),
    ...(context.taskTypes !== undefined ? { taskTypes: context.taskTypes } : {}),
    worklogs: [],
  };
  // 編集中の文書があればそのテキストを、無ければ上のビルド時のテキスト（MASTER_FILES の datasetKey で DatasetFiles の項目に入れる）
  for (const id of ids) files[MASTER_FILES[id].datasetKey] = ser[id].text;
  const { issues, dataset } = parseDataset(files);
  const byFile = new Map<string, MasterFileId>(ids.map((id) => [MASTER_FILES[id].issueFile, id]));
  const byRow = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, {}])) as EditValidation["byRow"];
  const general: RowIssue[] = [];
  const seen = new Set<string>();
  const out: RowIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.severity}|${issue.code}|${issue.file ?? ""}|${issue.row ?? ""}|${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fileId = issue.file ? (byFile.get(issue.file) ?? null) : null;
    let rowId: string | null = null;
    // MISSING_COLUMN の row=1 はヘッダなので行に結び付けない
    if (fileId && issue.row !== undefined && issue.row >= 2 && issue.code !== "MISSING_COLUMN") rowId = ser[fileId].rowIds[issue.row - 2] ?? null;
    const ri: RowIssue = { ...issue, fileId, rowId };
    out.push(ri);
    if (fileId && rowId) (byRow[fileId][rowId] ??= []).push(ri);
    else general.push(ri);
  }
  const texts = {} as Record<MasterFileId, string>;
  for (const id of ids) texts[id] = ser[id].text;
  return {
    issues: out,
    errors: out.filter((i) => i.severity === "error").length,
    warnings: out.filter((i) => i.severity === "warning").length,
    byRow,
    general,
    texts,
    dataset,
  };
}

/** 行に表示する文（"masters/rates.csv 12 行目: " の接頭辞を外す） */
export function issueText(issue: Pick<ValidationIssue, "message">): string {
  return issue.message.replace(/^[^\s:]+\.csv \d+ 行目: /, "").replace(/^[^\s:]+\.csv: /, "");
}


// ---------------------------------------------------------------------------
// 下書き（localStorage）: 「土台 ＋ 差分」として持ち、復元時に最新の土台へ当て直す（§19.2）
// ---------------------------------------------------------------------------

export const DRAFT_STORAGE_KEY = "yojitsu-navi:masters-draft:v1";
/** このタブで最後に書いた下書きの savedAt（sessionStorage）。同じタブで開き直したときは聞かずに続きから */
export const DRAFT_SESSION_KEY = "yojitsu-navi:masters-draft-session";

/**
 * 1 ファイル分の下書き。差分は土台（baseText）に対して持つ。
 * セルの並びは parseMasterDoc(baseText) のヘッダ順（ヘッダは baseText から決まるので保存しない）
 */
export interface DraftFile {
  /** 編集の土台にした生テキスト */
  baseText: string;
  baseCommitId: string | null;
  /** 変更した土台の行（baseIndex = 土台のデータ行の通し番号）と変更後のセル */
  changed: Array<{ baseIndex: number; cells: string[] }>;
  /** 削除した土台の行の通し番号（昇順） */
  removed: number[];
  /** 追加した行のセル（追加した順） */
  added: string[][];
  /**
   * 追加した各行の位置: 文書でその行より前にある最後の土台の行の通し番号（-1 = 先頭。§120.1）。
   * 当て直しではその行（最新で消えていればその前の残っている行）のすぐ後ろに戻す（git が行を足した位置を保つのと同じ）。無ければ（古い下書き）同じキーの行の後ろ
   */
  addedAfter?: number[];
  /** 編集で見出しの末尾に足した列（§103.5 の provisional）。セルはこの列を足した見出しの順 */
  columns?: string[];
}

export interface MasterDraft {
  version: 2;
  savedAt: string;
  files: Partial<Record<MasterFileId, DraftFile>>;
}

type Bases = Record<MasterFileId, { text: string; lastCommitId: string | null }>;

/** 文書（土台 base から編集したもの）→ 下書きのファイル（土台に対する差分） */
export function draftFileOf(doc: MasterDoc, base: { text: string; lastCommitId: string | null }): DraftFile {
  const changed: DraftFile["changed"] = [];
  const added: string[][] = [];
  const addedAfter: number[] = [];
  const present = new Set<string>();
  let lastBase = -1;
  for (const row of doc.rows) {
    present.add(row.id);
    const o = doc.originals[row.id];
    if (o) lastBase = o.index;
    if (!o) {
      if (!isBlankRow(row.cells)) {
        added.push(row.cells.slice());
        addedAfter.push(lastBase);
      }
    } else if (!sameCells(o.cells, row.cells)) {
      changed.push({ baseIndex: o.index, cells: row.cells.slice() });
    }
  }
  changed.sort((a, b) => a.baseIndex - b.baseIndex);
  const removed = Object.entries(doc.originals)
    .filter(([id]) => !present.has(id))
    .map(([, o]) => o.index)
    .sort((a, b) => a - b);
  // 見出しに足した列（§103.5）。見出しを書き換えたときだけ土台の見出しと比べる
  const columns = doc.headerRaw === null ? (() => {
    const baseHeader = parseMasterDoc(doc.fileId, base.text).header;
    return doc.header.filter((h) => !baseHeader.includes(h));
  })() : [];
  return { baseText: base.text, baseCommitId: base.lastCommitId, changed, removed, added, addedAfter, ...(columns.length > 0 ? { columns } : {}) };
}

/** 下書きのファイルの変更件数（追加 + 変更 + 削除） */
export function draftFileCount(f: DraftFile): number {
  return f.changed.length + f.removed.length + f.added.length;
}

/** 編集のあるファイルだけを下書きにする（編集が無ければ null = 下書きを消す） */
export function makeDraft(docs: Record<MasterFileId, MasterDoc>, bases: Bases, savedAt: string): MasterDraft | null {
  const files: MasterDraft["files"] = {};
  let any = false;
  for (const id of MASTER_FILE_IDS) {
    const f = draftFileOf(docs[id], bases[id]);
    if (draftFileCount(f) === 0) continue;
    any = true;
    files[id] = f;
  }
  return any ? { version: 2, savedAt, files } : null;
}

const isCells = (v: unknown): v is string[] => Array.isArray(v) && v.every((c) => typeof c === "string");
const isIndex = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * 下書きの JSON を読む（壊れていれば null）。
 * 以前の形式（version 1: 土台 ＋ 編集後の全行）は差分の形（version 2）に直して返す
 */
export function parseDraft(json: string | null): MasterDraft | null {
  if (!json) return null;
  try {
    const d = JSON.parse(json) as { version?: unknown; savedAt?: unknown; files?: unknown };
    if (!d || (d.version !== 1 && d.version !== 2) || typeof d.files !== "object" || d.files === null) return null;
    const files: MasterDraft["files"] = {};
    for (const [id, raw] of Object.entries(d.files as Record<string, unknown>)) {
      if (!MASTER_FILE_IDS.includes(id as MasterFileId)) return null;
      const fileId = id as MasterFileId;
      const f = raw as Record<string, unknown> | null;
      if (!f || typeof f.baseText !== "string") return null;
      const baseCommitId = typeof f.baseCommitId === "string" ? f.baseCommitId : null;
      if (d.version === 1) {
        const rows = f.rows as unknown;
        if (!Array.isArray(rows) || !rows.every((r) => r && typeof r.id === "string" && isCells(r.cells))) return null;
        const base = parseMasterDoc(fileId, f.baseText);
        const doc: MasterDoc = { ...base, rows: (rows as MasterRow[]).map((r) => ({ id: r.id, cells: padCells(r.cells, base.header.length) })) };
        files[fileId] = draftFileOf(doc, { text: f.baseText, lastCommitId: baseCommitId });
        continue;
      }
      const changed = f.changed as unknown;
      const removed = f.removed as unknown;
      const added = f.added as unknown;
      if (!Array.isArray(changed) || !changed.every((c) => c && isIndex(c.baseIndex) && isCells(c.cells))) return null;
      if (!Array.isArray(removed) || !removed.every(isIndex)) return null;
      if (!Array.isArray(added) || !added.every(isCells)) return null;
      files[fileId] = {
        baseText: f.baseText,
        baseCommitId,
        changed: (changed as DraftFile["changed"]).map((c) => ({ baseIndex: c.baseIndex, cells: c.cells.slice() })),
        removed: (removed as number[]).slice(),
        added: (added as string[][]).map((c) => c.slice()),
        ...(Array.isArray(f.addedAfter) && f.addedAfter.length === (added as unknown[]).length && f.addedAfter.every((x: unknown) => Number.isInteger(x) && (x as number) >= -1) ? { addedAfter: (f.addedAfter as number[]).slice() } : {}),
        ...(isCells(f.columns) && f.columns.length > 0 ? { columns: (f.columns as string[]).slice() } : {}),
      };
    }
    return { version: 2, savedAt: typeof d.savedAt === "string" ? d.savedAt : "", files };
  } catch {
    return null;
  }
}

/** 下書きのファイルを、下書きの土台（baseText）に対する編集として文書に戻す */
export function docFromDraft(fileId: MasterFileId, f: DraftFile): MasterDoc {
  return rebaseDraftFile(fileId, f, f.baseText).doc;
}

/** 下書きの土台が今のビルドと違うファイル（他の人が先に更新した） */
export function staleDraftFiles(draft: MasterDraft, bases: Bases): MasterFileId[] {
  const out: MasterFileId[] = [];
  for (const id of MASTER_FILE_IDS) {
    const f = draft.files[id];
    if (!f) continue;
    const b = bases[id];
    const commitChanged = f.baseCommitId !== null && b.lastCommitId !== null && f.baseCommitId !== b.lastCommitId;
    if (commitChanged || f.baseText !== b.text) out.push(id);
  }
  return out;
}

// ---- 当て直し（rebase） ----------------------------------------------------

/**
 * 衝突の種類
 *  - both-changed:       下書きで変更した行を、最新側でも別の値に変更した
 *  - changed-vs-deleted: 下書きで変更した行を、最新側では削除した
 *  - deleted-vs-changed: 下書きで削除した行を、最新側では変更した
 */
export type RebaseConflictKind = "both-changed" | "changed-vs-deleted" | "deleted-vs-changed";
export type ConflictChoice = "mine" | "theirs";

export interface RebaseConflict {
  /** 衝突の識別子（下書きの土台の行番号。同じ下書き・同じ最新の土台なら毎回同じ） */
  id: string;
  kind: RebaseConflictKind;
  /** 下書きを作ったときの行（最新のヘッダの列名で） */
  base: Record<string, string>;
  /** 下書きの行（null = 下書きで削除） */
  mine: Record<string, string> | null;
  /** 最新のデータの行（null = 最新側で削除） */
  theirs: Record<string, string> | null;
  /** mine と theirs で値が違う列（片方が削除なら、もう片方の値のある列。最新のヘッダ順） */
  columns: string[];
}

export interface RebaseResult {
  /** 最新の土台に当て直した文書（衝突は choices に従う。選ばれていない衝突は最新のデータのまま） */
  doc: MasterDoc;
  /** 下書きの土台と最新の土台が違うか */
  stale: boolean;
  /** そのまま当て直せた変更の件数（両方が同じ値に変えた・両方が削除した行を含む） */
  applied: number;
  conflicts: RebaseConflict[];
  /** まだ choices で選ばれていない衝突の id */
  unresolved: string[];
}

/** a の各行に対応する b の行番号（無ければ -1）。同じ内容の行を順序を保って最長一致で対応させる */
export function alignRows(a: readonly string[], b: readonly string[]): number[] {
  const map = new Array<number>(a.length).fill(-1);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) {
    map[s] = s;
    s++;
  }
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
    map[ea] = eb;
  }
  const n = ea - s;
  const m = eb - s;
  if (n === 0 || m === 0) return map;
  if (n * m <= 4_000_000) {
    // 最長共通部分列（LCS）
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = a[s + i] === b[s + j] ? (dp[(i + 1) * w + j + 1] as number) + 1 : Math.max(dp[(i + 1) * w + j] as number, dp[i * w + j + 1] as number);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) {
        map[s + i] = s + j;
        i++;
        j++;
      } else if ((dp[(i + 1) * w + j] as number) >= (dp[i * w + j + 1] as number)) i++;
      else j++;
    }
    return map;
  }
  // 行数が非常に多いとき: 順序を保って、次に現れる同じ内容の行に対応させる（貪欲）
  const positions = new Map<string, number[]>();
  for (let j = s; j < eb; j++) {
    const list = positions.get(b[j] as string) ?? [];
    list.push(j);
    positions.set(b[j] as string, list);
  }
  let last = s - 1;
  for (let i = s; i < ea; i++) {
    const list = positions.get(a[i] as string);
    if (!list) continue;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid] as number) <= last) lo = mid + 1;
      else hi = mid;
    }
    if (lo < list.length) {
      last = list[lo] as number;
      map[i] = last;
    }
  }
  return map;
}

/**
 * 下書き（土台 f.baseText に対する差分）を、最新の土台 latestText に当て直す（純粋・決定的）。
 *
 * 1. 下書きの土台の行と最新の土台の行を、内容（最新のヘッダの列名で並べ、trim した値）で対応付ける（alignRows）
 * 2. 対応しなかった土台の行は、同じ区間（前後の対応した行の間）にある最新側の対応しなかった行のうち、
 *    キー列が同じもの（適用開始月／開始月も同じものを優先）と対にする（= 最新側で変更された行）。
 *    対が無ければ最新側で削除された行
 * 3. 下書きの変更・削除は、最新側で変わっていない行にはそのまま当てる。最新側でも変更・削除されていれば衝突
 *    （両方が同じ値に変えた・両方が削除したなら衝突にしない）
 * 4. 下書きで追加した行は、下書きでその行の前にあった土台の行（最新で消えていればその前の残っている行）のすぐ後ろに戻す（addedAfter。§120.1）。
 *    分からなければ（古い下書き）同じキーの行の後ろ（insertionIndex）。
 *    衝突で「自分の下書き」を選んだ、最新側で削除済みの行も同じキーの行の後ろ
 *
 * 当て直した結果を draftFileOf で下書きにし、同じ latestText にもう一度当て直しても結果は変わらない（冪等）
 */
export function rebaseDraftFile(fileId: MasterFileId, f: DraftFile, latestText: string, choices: Readonly<Record<string, ConflictChoice>> = {}): RebaseResult {
  const def = MASTER_FILES[fileId];
  // 下書きで見出しに足した列（§103.5）は、土台にも最新にも足してから当て直す
  let old = parseMasterDoc(fileId, f.baseText);
  let latest = parseMasterDoc(fileId, latestText);
  for (const c of f.columns ?? []) {
    old = withColumn(old, c);
    latest = withColumn(latest, c);
  }
  const header = latest.header;
  const width = header.length;
  const sameHeader = sameCells(old.header, header);
  const colMap = header.map((h) => old.header.indexOf(h));
  /** 下書き側のセル → 最新のヘッダ順（下書きの土台に無い列は fallback の値か空） */
  const remap = (cells: readonly string[], fallback?: readonly string[]): string[] => {
    if (sameHeader) return padCells(cells, width);
    return header.map((_, i) => {
      const at = colMap[i] as number;
      return at < 0 ? (fallback?.[i] ?? "") : (cells[at] ?? "");
    });
  };
  const sig = (cells: readonly string[]): string => header.map((_, i) => (cells[i] ?? "").trim()).join("\u0001");
  const oldCells = old.rows.map((r) => remap(r.cells));
  const latestCells = latest.rows.map((r) => r.cells);
  const map = alignRows(oldCells.map(sig), latestCells.map(sig));

  // 対応しなかった行を、同じ区間・同じキーの行と対にする
  const pair = new Array<number>(old.rows.length).fill(-1);
  const matchedB = new Set<number>(map.filter((j) => j >= 0));
  const timeIndex = header.indexOf(timeColumnOf(def));
  const keyAt = (cells: readonly string[]) => keyOf(def, header, cells);
  const timeAt = (cells: readonly string[]) => (cells[timeIndex] ?? "").trim();
  const bounds: Array<[number, number]> = [];
  {
    const nextMatched = new Array<number>(old.rows.length).fill(latest.rows.length);
    let next = latest.rows.length;
    for (let i = old.rows.length - 1; i >= 0; i--) {
      nextMatched[i] = next;
      if ((map[i] as number) >= 0) next = map[i] as number;
    }
    let prev = -1;
    for (let i = 0; i < old.rows.length; i++) {
      bounds.push([prev, nextMatched[i] as number]);
      if ((map[i] as number) >= 0) prev = map[i] as number;
    }
  }
  const usedB = new Set<number>();
  for (const strict of [true, false]) {
    for (let i = 0; i < old.rows.length; i++) {
      if ((map[i] as number) >= 0 || (pair[i] as number) >= 0) continue;
      const a = oldCells[i] as string[];
      const [lo, hi] = bounds[i] as [number, number];
      for (let j = lo + 1; j < hi; j++) {
        if (matchedB.has(j) || usedB.has(j)) continue;
        const b = latestCells[j] as string[];
        if (keyAt(a) !== keyAt(b) || (strict && timeAt(a) !== timeAt(b))) continue;
        pair[i] = j;
        usedB.add(j);
        break;
      }
    }
  }

  const rowsOut: Array<MasterRow | null> = latest.rows.map((r) => ({ id: r.id, cells: r.cells.slice() }));
  const appended: string[][] = [];
  const conflicts: RebaseConflict[] = [];
  let applied = 0;
  const record = (cells: readonly string[]) => rowRecord(latest, { cells: cells as string[] });
  const diffCols = (x: readonly string[] | null, y: readonly string[] | null) => header.filter((_, i) => (x ? (x[i] ?? "").trim() : "") !== (y ? (y[i] ?? "").trim() : ""));
  const touched = new Map<number, { kind: "changed"; cells: string[] } | { kind: "removed" }>();
  for (const c of f.changed) if (c.baseIndex < old.rows.length) touched.set(c.baseIndex, { kind: "changed", cells: c.cells });
  for (const i of f.removed) if (i < old.rows.length) touched.set(i, { kind: "removed" });
  for (const i of [...touched.keys()].sort((x, y) => x - y)) {
    const t = touched.get(i)!;
    const j = map[i] as number;
    const p = pair[i] as number;
    const id = String(i);
    const base = record(oldCells[i] as string[]);
    if (t.kind === "changed") {
      if (j >= 0) {
        rowsOut[j] = { id: latest.rows[j]!.id, cells: remap(t.cells, latestCells[j]) };
        applied++;
      } else if (p >= 0) {
        const theirs = latestCells[p] as string[];
        const mine = remap(t.cells, theirs);
        if (sig(mine) === sig(theirs)) {
          applied++; // 両方が同じ値に変えた
          continue;
        }
        conflicts.push({ id, kind: "both-changed", base, mine: record(mine), theirs: record(theirs), columns: diffCols(mine, theirs) });
        if (choices[id] === "mine") rowsOut[p] = { id: latest.rows[p]!.id, cells: mine };
      } else {
        const mine = remap(t.cells);
        conflicts.push({ id, kind: "changed-vs-deleted", base, mine: record(mine), theirs: null, columns: diffCols(mine, null) });
        if (choices[id] === "mine") appended.push(mine);
      }
    } else if (j >= 0) {
      rowsOut[j] = null;
      applied++;
    } else if (p >= 0) {
      const theirs = latestCells[p] as string[];
      conflicts.push({ id, kind: "deleted-vs-changed", base, mine: null, theirs: record(theirs), columns: diffCols(null, theirs) });
      if (choices[id] === "mine") rowsOut[p] = null;
    } else {
      applied++; // 両方が削除
    }
  }
  // 追加した行: 下書きで前にあった土台の行（addedAfter。最新で消えていればその前の残っている行）のすぐ後ろに戻す。
  // 位置が分からない（古い下書き）ときと、最新で消えた行を「自分」で残したときは、同じキーの行の後ろ（insertionIndex）
  let nextId = 1;
  const slots = new Map<number, MasterRow[]>();
  const floating: MasterRow[] = [];
  /** 土台の行 a（とその前の行）のうち、最新に残っている最後の行の位置（-1 = 先頭） */
  const latestAt = (a: number): number => {
    for (let b = Math.min(a, old.rows.length - 1); b >= 0; b--) {
      const j = (map[b] as number) >= 0 ? (map[b] as number) : (pair[b] as number);
      if (j >= 0) return j;
    }
    return -1;
  };
  f.added.forEach((c, k) => {
    const row = { id: "", cells: padCells(remap(c), width) };
    const a = f.addedAfter?.[k];
    if (a === undefined) floating.push(row);
    else {
      const at = latestAt(a);
      slots.set(at, [...(slots.get(at) ?? []), row]);
    }
  });
  const rows: MasterRow[] = [];
  const take = (list: MasterRow[] | undefined) => {
    for (const r of list ?? []) rows.push({ id: `n${nextId++}`, cells: r.cells });
  };
  take(slots.get(-1));
  rowsOut.forEach((r, j) => {
    if (r) rows.push(r);
    take(slots.get(j));
  });
  for (const cells of appended) {
    const row = { id: `n${nextId++}`, cells: padCells(cells, width) };
    rows.splice(insertionIndex(def, header, rows, row.cells), 0, row);
  }
  for (const r of floating) {
    const row = { id: `n${nextId++}`, cells: r.cells };
    rows.splice(insertionIndex(def, header, rows, row.cells), 0, row);
  }
  applied += f.added.length;
  return {
    doc: { ...latest, rows, nextId },
    stale: f.baseText !== latestText,
    applied,
    conflicts,
    unresolved: conflicts.filter((c) => choices[c.id] !== "mine" && choices[c.id] !== "theirs").map((c) => c.id),
  };
}

// ---------------------------------------------------------------------------
// リソース計画タブ（§23）の入力: 編集中の文書 → PlanSources
// ---------------------------------------------------------------------------

/**
 * 編集中（保存前）の組織・メンバー・アサイン（・運用保守以外の予定）と、契約の担当組織からリソース計画の計算の入力を作る。
 * worklogMonths は作業時間のある「メンバー|月」（§35 の不在した月の稼働判定。model.json の worklogMonths）
 */
export function planSourcesFromDocs(
  docs: Pick<Record<MasterFileId, MasterDoc>, "teams" | "members" | "assignments"> & Partial<Pick<Record<MasterFileId, MasterDoc>, "outside" | "customerTeams">>,
  contractsText: string,
  worklogMonths: readonly string[] = [],
): PlanSources {
  const teams: TeamRecord[] = docs.teams.rows.map((r) => {
    const v = rowRecord(docs.teams, r);
    return {
      teamId: (v.team_id ?? "").trim(),
      name: (v.name ?? "").trim(),
      parentTeamId: (v.parent_team_id ?? "").trim() || null,
      effectiveFrom: (v.effective_from ?? "").trim(),
      level: (v.level ?? "").trim(),
      leaderMemberId: (v.leader_member_id ?? "").trim() || null,
    };
  });
  const members: MemberRecord[] = docs.members.rows.map((r) => {
    const v = rowRecord(docs.members, r);
    return {
      memberId: (v.member_id ?? "").trim(),
      name: (v.name ?? "").trim(),
      kind: (v.kind ?? "").trim() as MemberRecord["kind"],
      title: (v.title ?? "").trim(),
      ...((v.division ?? "").trim() ? { division: (v.division ?? "").trim() } : {}),
      department: (v.department ?? "").trim(),
      section: (v.section ?? "").trim(),
      teamId: (v.team_id ?? "").trim() || null,
      effectiveFrom: (v.effective_from ?? "").trim(),
      ...memberStatus(v.status ?? ""),
      ...((v.effective_date ?? "").trim() || (v.status_date ?? "").trim() ? { effectiveDate: (v.effective_date ?? "").trim() || (v.status_date ?? "").trim() } : {}),
    };
  });
  const assignments: PlanAssignment[] = docs.assignments.rows.map((r) => {
    const v = rowRecord(docs.assignments, r);
    const raw = (v.allocation ?? "").trim();
    return {
      rowId: r.id,
      memberId: (v.member_id ?? "").trim(),
      contractId: (v.contract_id ?? "").trim(),
      startMonth: (v.start_month ?? "").trim(),
      endMonth: (v.end_month ?? "").trim(),
      ...periodDatesOfRecord(v),
      allocation: raw === "" ? Number.NaN : parseNumberCell(raw),
    };
  });
  // 担当チームが空の案件は顧客の既定の担当チーム（§103.6。読み込み時と同じ）
  const ct = docs.customerTeams;
  const defaults = ct ? customerTeamIndex(ct.rows.map((r) => ({ customerName: cellOf(ct, r, "customer_name"), teamId: cellOf(ct, r, "team_id") }))) : new Map<string, string>();
  const contractTeams = new Map<string, string | null>();
  for (const row of parseCsvTable(contractsText).rows) {
    const id = row.get("contract_id");
    if (id !== "" && !contractTeams.has(id)) contractTeams.set(id, row.get("team_id") || defaults.get(normalizeName(row.get("customer_name"))) || null);
  }
  const outsidePlans = (docs.outside?.rows ?? []).map((r) => {
    const v = rowRecord(docs.outside as MasterDoc, r);
    const raw = (v.person_months ?? "").trim();
    return { memberId: (v.member_id ?? "").trim(), startMonth: (v.start_month ?? "").trim(), endMonth: (v.end_month ?? "").trim(), ...periodDatesOfRecord(v), personMonths: raw === "" ? Number.NaN : parseNumberCell(raw) };
  });
  return { teams, members, assignments, contractTeams, outsidePlans, worklogMonths };
}
