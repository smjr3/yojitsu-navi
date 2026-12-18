/**
 * 予実ナビ 計算コア — 型定義（入力データ・設定・計算結果）
 *
 * この型が画面・テスト・データ読み込みの共通契約。
 * 計算コアは画面に依存せず、ここで定義した入力から出力を純粋関数で導く。
 */

/** "YYYY-MM" 形式の年月 */
export type YearMonth = string;
/** "YYYY-MM-DD" 形式の日付 */
export type ISODate = string;
/** 原価の種類ID（例: "labor"）。config.costTypes で定義する */
export type CostTypeId = string;

export type ForecastMethod = "recent3" | "recent12" | "all" | "assignment";
export type MoneyUnit = "yen" | "thousandYen" | "millionYen";
export type MonthStatus = "final" | "preliminary" | "future" | "outside";

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

export interface CostTypeDef {
  id: CostTypeId;
  label: string;
}

export interface Config {
  /** 年度開始月（1〜12）。4 = 4月始まり */
  fiscalYearStartMonth: number;
  /** 1.0人月の標準時間（実績の人月（標準）に使う。リソース計画は営業日数 × hoursPerBusinessDay。§114） */
  standardHoursPerMonth: number;
  /** 営業日1日あたりの時間（カレンダー基準の人月換算と、リソース計画の 1 人月の時間 = 営業日数 × この値。§114） */
  hoursPerBusinessDay: number;
  /** 消化率がこの値を超えたら「赤」。1.0 = 100% */
  burnRateDangerThreshold: number;
  /** 翌月の第N営業日に前月分が確定する */
  closingBusinessDay: number;
  forecastMethodDefault: ForecastMethod;
  /** 直近 N か月平均（recent3）方式で平均する月数 */
  forecastRecentMonths: number;
  currency: { code: string; defaultUnit: MoneyUnit };
  labels: { customer: string; project: string; contract: string; team: string; member: string };
  worklogSource: WorklogSourceConfig;
  /** 所属・役職の取り込み元（省略 = none: 手入力） */
  memberSource?: MemberSourceConfig;
  /** 正式な案件の一覧の取り込み元（案件管理システム。§98）。省略 = none: 取り込まない */
  projectSource?: ProjectSourceConfig;
  costTypes: CostTypeDef[];
  /** マスタ編集画面の保存方式（SPEC §19.2）。省略時は download */
  masterEdit?: MasterEditConfig;
  /** 作業コードの点検（§92）。省略 = 点検しない */
  taskCodeCheck?: TaskCodeCheckConfig;
  /** 作業時間を登録するシステムの URL（http・https。確認が必要な実績のベルの入口とコピーの文。§157）。空なら出さない。環境の設定（§175）で上書きできる */
  worklogEntryUrl?: string;
  /** ほかのシステムへのリンク（右上「⋯」に並べる。環境の設定 §175 で入れる） */
  links?: Array<{ name: string; url: string }>;
  /** config.json に書いた金額の単位の既定（環境の設定 §175 で上書きする前。マスタ編集の「config.json のまま」に出す）。読み込みが入れる */
  configDefaultUnit?: MoneyUnit;
  /** config.json に書いた 1 日の実働時間（環境の設定 §183 で上書きする前）。読み込みが入れる */
  configHoursPerBusinessDay?: number;
  /** 確認が必要な実績を通知する月数（今月を含む。1〜12）。環境の設定（§188）で入れる。省略 = NOTICE_MONTHS（3） */
  noticeMonths?: number;
  /** 今月に加えて、前月の確定日までは前月の分も通知する（環境の設定 notice_months = closing。§197。noticeMonths は 1） */
  noticeUntilClosing?: boolean;
  /** config.json に書いた確定日（翌月の第 N 営業日。環境の設定 §189 で上書きする前）。読み込みが入れる */
  configClosingBusinessDay?: number;
  /** config.json に書いた 1.0 人月の標準時間（環境の設定 §189 で上書きする前）。読み込みが入れる */
  configStandardHoursPerMonth?: number;
  /** 計画と実績のずれとみなす比率（§64。環境の設定 §189）。省略 = PLAN_GAP_RATIO（0.3） */
  planGapRatio?: number;
  /** 計画と実績のずれとみなす最小の時間差（§64。環境の設定 §189）。省略 = PLAN_GAP_MIN_HOURS（16 時間） */
  planGapMinHours?: number;
  /** 作業名から案件名を抜き出して紐付ける（§97）。省略 = 使わない */
  projectFromTask?: ProjectFromTaskConfig;
  /** 作業名の括弧内を作業種別（タスク）にする（§101）。省略 = 使わない */
  taskFromName?: TaskFromNameConfig;
}

/** 作業名の括弧内をタスクにする設定（§101） */
export interface TaskFromNameConfig {
  /** 目印（複数可）。目印の直後の括弧内をタスクとする。省略 = projectFromTask.marker */
  markers?: string[];
  /** false で止める（既定 true） */
  enabled?: boolean;
}

/** 作業名から案件名を抜き出す設定（§97） */
export interface ProjectFromTaskConfig {
  /** 運用保守の目印。作業名の最初の目印より前を案件名とする。空 = 使わない */
  marker: string;
  /** false で止める（既定 true） */
  enabled?: boolean;
}

/** 案件名の別名（§97。data/project-aliases.csv の 1 行）。作業名から抜き出した名前 alias を contracts.csv の projectName として扱う */
export interface ProjectAlias {
  alias: string;
  projectName: string;
}

/** 作業コードの点検の設定（§92） */
export interface TaskCodeCheckConfig {
  /** 運用保守の作業名に含むキーワード（どれか 1 つ。空 = 点検しない） */
  include: string[];
  /** 含むと対象外にするキーワード（含むより優先） */
  exclude?: string[];
  /** 未登録の作業コードを見つけたとき。warn = 警告だけ（既定）、stop = 取り込みを失敗にする */
  onUnregistered?: "warn" | "stop";
  /** 作業名の変更・キーワードの一致状況の変化を見つけたとき。warn（既定）/ stop */
  onChange?: "warn" | "stop";
}

/** マスタ編集の保存方式（SPEC §19.2） */
export interface MasterEditConfig {
  /**
   * gitlab = API でブランチにコミットして MR を作る（既定。§24）、download = CSV をダウンロードして GitLab 画面でアップロード、
   * demo = GitLab の代わりにブラウザ内の模擬を使う（試用。§29）
   */
  mode: "gitlab" | "download" | "demo";
  gitlab: {
    /** 例 https://gitlab.example.local/api/v4。空なら download に落とす */
    apiBaseUrl: string;
    /** 数値ID または "group/project"。空なら download に落とす */
    projectId: string;
    targetBranch: string;
    /** mr = 新しいブランチにコミットして MR を作成、direct = targetBranch へ直接コミット */
    commitMode: "mr" | "direct";
    /** 個人アクセストークンの作成画面（空 = GitLab の標準の場所。"/…" = GitLab 上のパス、"https://…" = そのまま。§28） */
    tokenUrl?: string;
  };
}

/** 取得元の列指定。ドット区切りで入れ子（"member.id"）、配列なら複数候補（最初に値があるもの） */
export type ColumnSpec = string | string[];

export type DateFormat = "YYYY-MM-DD" | "YYYY/MM/DD" | "YYYYMMDD" | "ISO8601" | "epochMillis";

/**
 * ページの終わりの判定（page / offset）
 * - short: 設定件数（size / limit）より少ない行が返ったら終わり（既定。従来どおり）
 * - empty: 0 行のページが返ったら終わり（件数を指定できない API 向け）
 */
export type PaginationStopWhen = "short" | "empty";

/**
 * ページング設定。sizeParam / limitParam を省略（または空）にすると件数のパラメータを付けない
 * （ページ番号だけを受け付ける API 向け）。stopWhen が short のときは size / limit が必要（API 側の 1 ページの件数）。
 * maxPages（既定 5000）を超えたらエラーで止め、月ファイルは書き換えない。
 */
export type PaginationConfig =
  | { type: "none" }
  | { type: "page"; pageParam: string; sizeParam?: string; size?: number; startPage?: number; stopWhen?: PaginationStopWhen; maxPages?: number }
  | { type: "offset"; offsetParam: string; limitParam?: string; limit?: number; stopWhen?: PaginationStopWhen; maxPages?: number }
  | { type: "link"; maxPages?: number }
  | { type: "cursor"; cursorPath: string; cursorParam: string; maxPages?: number };

/**
 * 作業時間 API に渡す取得対象の社員番号（§87）。設定すると、メンバーマスタから対象者を作り chunkSize 人ずつ取得する。
 * 社員番号は API 設定に書かない（メンバーマスタだけで管理する）
 */
export interface MemberTargetConfig {
  /** 社員番号を渡すクエリパラメータ名。url / query に {members} を書いた場合は省略可 */
  param?: string;
  /** join = param=A,B（既定）、repeat = param=A&param=B */
  style?: "join" | "repeat";
  /** join のときの区切り（既定 ","） */
  separator?: string;
  /** 1 リクエストにまとめる人数（既定 50） */
  chunkSize?: number;
}

/** 取り込みの失敗の記録（§87。_meta.json の lastFailure。データ確認画面に出す） */
export interface FetchFailure {
  /** worklogs = 作業時間、members = 人事（所属・役職）、projects = 正式な案件の一覧（§98） */
  source: "worklogs" | "members" | "projects";
  /** 失敗した日時（ISO 8601） */
  at: string;
  message: string;
}

/** 取り込まない行の条件。equals / notEquals / in のどれか1つを書く */
export interface SourceFilter {
  column: string;
  equals?: string | number | boolean;
  notEquals?: string | number | boolean;
  in?: Array<string | number | boolean>;
}

/** http 取得元の共通設定（作業時間・メンバーで共有） */
export interface HttpSourceOptions {
  url: string;
  authHeader: string;
  /** 任意: JSON応答で配列がネストしている場合のパス（例 "data.items"） */
  dataPath?: string;
  /** 任意: 認証ヘッダの値の接頭辞（例 "Bearer"） */
  authScheme?: string;
  /** 任意: HTTPメソッド（既定 GET） */
  method?: string;
  /** 任意: ページング（既定 none） */
  pagination?: PaginationConfig;
  /** 任意: 追加のクエリ文字列（固定値）。{from} {to} {fromDate} {toDate} を置換 */
  query?: string;
  /** 任意: 取り込まない行の条件（すべてに合う行だけ取り込む） */
  filters?: SourceFilter[];
  /** 任意: CSV 応答の文字コード（既定 auto） */
  encoding?: "auto" | "utf-8" | "shift_jis";
}

/** 作業時間の列の対応。作業コード（§92）は省略可 */
export type WorklogColumns = Record<Exclude<keyof Worklog, "taskCode">, ColumnSpec> & { taskCode?: ColumnSpec };

export interface WorklogSourceConfig {
  adapter: "csv" | "http" | "dummy";
  csv: { path: string };
  http: HttpSourceOptions & {
    refetchMonths: number;
    /** 取得元の列名 → 予実ナビの項目名（配列は複数候補） */
    columns: WorklogColumns;
    /** 任意: 日付の形式（既定: 自動判定） */
    dateFormat?: DateFormat;
    /** 任意: 作業時間の単位（既定 hours） */
    hoursUnit?: "hours" | "minutes" | "seconds";
    /** 任意: 取得対象の社員番号をメンバーマスタから作って渡す（§87） */
    members?: MemberTargetConfig;
  };
}

/** 所属・役職の取り込み項目（team_id は取り込まない） */
export type MemberImportField = "memberId" | "name" | "kind" | "title" | "division" | "department" | "section";

/** 所属・役職の取り込み元（人事系）。adapter が none の間は手入力 */
export interface MemberSourceConfig {
  adapter: "csv" | "http" | "none";
  /** csv: 人事の CSV を置く運用 */
  csv?: { path: string; encoding?: "auto" | "utf-8" | "shift_jis" };
  http?: HttpSourceOptions;
  /** 取得元の列名。memberId と name は必須、他は省略可（省略した項目は取り込まず、現在の値を引き継ぐ） */
  columns?: Partial<Record<MemberImportField, ColumnSpec>>;
  /** 任意: 区分の値の読み替え（例 {"正社員":"employee","委託":"partner"}） */
  kindMap?: Record<string, MemberKind>;
  /** 任意: 取り込まない行の条件（csv / http 共通。退職者の除外など） */
  filters?: SourceFilter[];
}

/** 正式な案件の一覧の取り込み項目（§98） */
export type ProjectImportField = "projectId" | "customerName" | "projectName";

/** 正式な案件の一覧の取り込み元（案件管理システム。§98）。adapter が none の間は取り込まない */
export interface ProjectSourceConfig {
  adapter: "csv" | "http" | "none";
  csv?: { path: string; encoding?: "auto" | "utf-8" | "shift_jis" };
  /** pagination を省略するとページングなし（1 回で全件） */
  http?: HttpSourceOptions;
  /** 取得元の列名。3 つとも必須 */
  columns?: Partial<Record<ProjectImportField, ColumnSpec>>;
  /** 任意: 取得した後で取り込む案件を絞る条件（案件の種類・状態など。すべてに合う行だけ） */
  filters?: SourceFilter[];
}

// ---------------------------------------------------------------------------
// 入力データ（data/ 配下のCSVと同じ構造）
// ---------------------------------------------------------------------------

export interface Contract {
  contractId: string;
  customerName: string;
  projectName: string;
  /** 主担当チームID。空 = 未設定 */
  teamId: string | null;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 契約の開始日・終了日（任意の列 start_date / end_date。§181）。月の途中から・途中までのときだけ。省略 = 月の初めから・終わりまで */
  startDate?: string;
  endDate?: string;
  /** contracts.csv の開始日・終了日の列にあった日付でない値（§181。検証で知らせる。そのときの startMonth / endMonth は空） */
  invalidDates?: { start?: string; end?: string };
  /** 契約総額（税抜・円） */
  totalAmount: number;
  note?: string;
  /** 契約書の置き場所（ファイルサーバーのパスまたは URL。任意の列 document_path。§180）。空なら付けない */
  documentPath?: string;
  /** 原価試算表の置き場所（任意の列 cost_estimate_path。§193）。空なら付けない */
  costEstimatePath?: string;
  /** 営業が設定した利益（税抜・円。任意の列 profit_amount。§199）。空なら付けない（利益 0 と同じ） */
  profitAmount?: number;
  /** 正式な案件の ID（案件管理システム。§98）。空 = 未照合 */
  projectId?: string;
  /** true: contracts.csv の team_id が空で、顧客の既定の担当チーム（customer-teams.csv。§103）を使っている */
  teamFromCustomer?: true;
}

/** 顧客の既定の担当チーム（data/customer-teams.csv。§103）。案件の team_id が空のときに使う */
export interface CustomerTeam {
  customerName: string;
  teamId: string;
  note?: string;
}

/** 正式な案件（data/projects.csv。案件管理システムから取り込む。§98） */
export interface Project {
  projectId: string;
  customerName: string;
  projectName: string;
}

export interface MappingRule {
  /** 工数側の顧客名（正規化前） */
  worklogCustomerName: string;
  /** 工数側の案件名。空文字 = その顧客の全工数 */
  worklogProjectName: string;
  contractId: string;
  /** 作業名に含むキーワード（§62。どれか 1 つを含めば対象。省略・空 = 条件なし） */
  taskInclude?: string[];
  /** 作業名に含むと対象外にするキーワード（§62。含むより優先） */
  taskExclude?: string[];
  /** 作業コード（§92）。指定した行は顧客名・案件名でなく作業コードで紐付ける（作業名のキーワードは使わない） */
  taskCode?: string;
  /** この行を使う期間（§92。省略 = 期限なし）。作業時間の日付の月で判定する */
  startMonth?: YearMonth;
  endMonth?: YearMonth;
}

export interface Assignment {
  memberId: string;
  contractId: string;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 開始日・終了日（任意の列 start_date / end_date。§123）。端の月は営業日で日割り。省略 = 月の初めから・終わりまで */
  startDate?: string;
  endDate?: string;
  /** 配分人月（0 以上。1.0 = その月の営業日ぶんの時間。§114。1.0 超も可） */
  allocation: number;
}

/** 契約外予定（§30.5・§36・§50）: 人 × 種別 × 期間 × 人月。契約の計画額・着地見込みには入れない */
export interface OutsidePlan {
  memberId: string;
  /** 契約外の種別（§50.1。task-types.csv の group）。空 = 種別なし */
  type: string;
  startMonth: YearMonth;
  endMonth: YearMonth;
  /** 開始日・終了日（任意。§123。アサインと同じ） */
  startDate?: string;
  endDate?: string;
  /** 人月（0 以上。1.0 超も可） */
  personMonths: number;
  note: string;
}

export interface TeamRecord {
  teamId: string;
  name: string;
  /** 空 = 最上位 */
  parentTeamId: string | null;
  effectiveFrom: YearMonth;
  /** 種別（「課」「チーム」「班」など自由入力。空 = なし）。SPEC §21 */
  level?: string;
  /** リーダーの社員番号。null/省略 = 未設定。SPEC §22 */
  leaderMemberId?: string | null;
}

export type MemberKind = "employee" | "partner";
/** 不在の種類（§155）。temporary = 一時的な不在（戻ってくる）、permanent = 離脱（戻らない） */
export type LeaveKind = "temporary" | "permanent";

export interface MemberRecord {
  memberId: string;
  name: string;
  kind: MemberKind;
  /** 役職（単価の検索キー） */
  title: string;
  /** 所属の 3 段: 事業本部（省略可の列 division。§60）・部・課 */
  division?: string;
  department: string;
  section: string;
  /** 空 = チーム非所属 */
  teamId: string | null;
  effectiveFrom: YearMonth;
  /**
   * 在籍状態（任意の列 status。SPEC §35）。"left" = この行の effective_from から不在（退職・休職など。理由は問わない）。
   * 省略・空・「在籍」 = 在籍。CSV にそれ以外の値があれば "left"
   */
  status?: string;
  /** 不在の種類（§155。status が "left" のときだけ）。temporary = 一時的な不在（休職・育休など）、permanent = 離脱（退職・契約終了など） */
  leave?: LeaveKind;
  /**
   * この行が効く日（任意の列 effective_date。旧名 status_date も読む。SPEC §119・§186）。effective_from の月の中の日付（YYYY-MM-DD）。
   * 異動・役職の変更はこの日から、不在の行はこの日から不在、在籍の行（入社・復帰）はこの日から在籍。空なら項目を持たない（月の 1 日から）
   */
  effectiveDate?: string;
  /** GitLab のユーザー名（任意の列 gitlab_username。§113）。ヘッダーの「今月の残り」で閲覧者本人を見つけるのに使う。空なら項目を持たない */
  gitlabUsername?: string;
}

export interface RateRecord {
  /** 役職名 または 社員番号 */
  key: string;
  /** 時間単価（円） */
  hourlyRate: number;
  effectiveFrom: YearMonth;
  /** この行が効く日（任意の列 effective_date。§186）。effective_from の月の中の日付。空なら項目を持たない（月の 1 日から） */
  effectiveDate?: string;
  /** true: 動作確認用の仮の値（provisional 列。§103）。計算には使うが、データ確認・マスタ編集で仮と分かるようにする */
  provisional?: true;
}

export interface Holiday {
  date: ISODate;
  name: string;
}

export interface Worklog {
  date: ISODate;
  memberId: string;
  memberName: string;
  customerName: string;
  projectName: string;
  task: string;
  hours: number;
  /** 作業コード（§92。省略可の列 task_code）。同じ作業の名前が変わっても変わらない識別子 */
  taskCode?: string;
}

/** 作業種別の区分（SPEC §30）。contract = 契約内（運用保守）、outside = 契約外（提案・運用設計など） */
export type TaskCategory = "contract" | "outside";

/** data/task-types.csv の 1 行（SPEC §30.1） */
export interface TaskTypeRule {
  task: string;
  category: TaskCategory;
  /** 契約外の種別（計画の単位。§50.1）。空・省略 = task と同じ。契約内では使わない */
  group?: string;
  /** 照合の仕方（§62.2）。contains = 作業名に task を含めば該当。省略 = 完全一致 */
  match?: "contains";
  note?: string;
}

/** 計算コアへの入力一式 */
/** 目標の対象（§63）: チーム・顧客・案件 */
export type TargetKind = "team" | "customer" | "project";

/**
 * 目標（§63）: 対象 × 期間（開始月〜終了月）× 残予算率。targets.csv の 1 行。
 * 残予算率は期間の累計（予算 − 実績（終了月が先なら着地見込み））÷ 予算。月ごとの目標は開始月 = 終了月
 */
export interface Target {
  /** team / customer / project（不正な値は検証でエラー。そのまま持つ） */
  kind: string;
  /** team = チームID、customer = 顧客名、project = 契約ID */
  targetId: string;
  /** 開始月。空 = 終了月を含む年度の最初の月 */
  startMonth: string;
  /** 終了月 */
  endMonth: string;
  /** 目標の残予算率（割合。CSV の 20 = 20% → 0.2）。数値でなければ NaN */
  remainingRate: number;
  note: string;
}

/**
 * 工数以外の費用（外注費・部材費など。§198）の 1 行。予算枠（expense-budgets.csv）と実績（expenses.csv）で同じ形。
 * 終了日が空なら開始日の月に一括、あれば開始日〜終了日の営業日で按分する
 */
export interface Expense {
  contractId: string;
  /** 費用の種類（外注費・部材費など。マスタを持たず既存の値から選ぶ） */
  type: string;
  startDate: string;
  /** 空 = 開始日に一括 */
  endDate: string;
  /** 金額（税抜・円）。数値でなければ NaN */
  amount: number;
  /** 取引先（任意。閲覧者全員が読める） */
  vendor: string;
  note: string;
}

export interface Dataset {
  config: Config;
  contracts: Contract[];
  mappings: MappingRule[];
  assignments: Assignment[];
  teams: TeamRecord[];
  members: MemberRecord[];
  rates: RateRecord[];
  holidays: Holiday[];
  worklogs: Worklog[];
  /** 作業種別の分類表（§30.1）。省略・空 = すべて契約内 */
  taskTypes?: TaskTypeRule[];
  /** 契約外予定（§36）。省略・空 = なし */
  outsidePlans?: OutsidePlan[];
  /** 目標（§63）。省略・空 = なし */
  targets?: Target[];
  /** 案件名の別名（§97）。省略・空 = なし */
  projectAliases?: ProjectAlias[];
  /** 正式な案件の一覧（§98）。省略・空 = 取り込んでいない（照合しない） */
  projects?: Project[];
  /** 顧客の既定の担当チーム（§103）。省略・空 = なし */
  customerTeams?: CustomerTeam[];
  /** 工数以外の費用の予算枠（§198）。省略・空 = なし */
  expenseBudgets?: Expense[];
  /** 工数以外の費用の実績（§198）。省略・空 = なし */
  expenses?: Expense[];
  /** 作業時間の最終取得日時（ISO 8601）。無ければ undefined */
  worklogFetchedAt?: string;
}

// ---------------------------------------------------------------------------
// 計算結果（内訳＝計算根拠を必ず伴う）
// ---------------------------------------------------------------------------

export interface BudgetBreakdown {
  totalAmount: number;
  monthCount: number;
  /** この月の営業日数（§118） */
  businessDays: number;
  /** 契約期間の営業日数の合計 */
  totalBusinessDays: number;
  /** 営業日で按分したか（契約期間の営業日が 0 日なら false = 月数で均等割り） */
  byBusinessDays: boolean;
  /** 端数を乗せる前のこの月の額 = floor(契約総額 × 営業日数 ÷ 契約期間の営業日数) */
  baseAmount: number;
  /** 最終月に乗せる端数 = 契約総額 − 各月の baseAmount の合計 */
  remainder: number;
  isLastMonth: boolean;
  /** true: 契約が月の途中から・途中まで（§181）で、businessDays はこの月の営業日のうち契約期間に入る日 */
  partial?: true;
}

export interface CostLine {
  costType: CostTypeId;
  memberId: string;
  memberName: string;
  hours: number;
  hourlyRate: number;
  /** 使った単価の出どころ。rateMissing の場合は null */
  rateSource: { key: string; effectiveFrom: YearMonth } | null;
  rateMissing: boolean;
  /** hours × hourlyRate を円に丸めた額 */
  amount: number;
  /** 当時のメンバー所属チーム（空 = 非所属 or 不明） */
  memberTeamId: string | null;
}

export interface WorklogEntry extends Worklog {
  contractId: string;
  hourlyRate: number;
  amount: number;
  /** 作業種別の内訳での表記（分類表の「含む」・作業名からの抜き出しで task と違うときだけ。§187） */
  taskLabel?: string;
}

export interface ContractMonth {
  contractId: string;
  month: YearMonth;
  status: MonthStatus;
  budget: number;
  budgetBreakdown: BudgetBreakdown;
  /** 営業の利益をこの月に割った額（予算と同じ営業日按分。§199）。利益のある案件だけ */
  profit?: number;
  /** 原価の種類別合計 */
  costs: Record<CostTypeId, number>;
  /** 原価合計 */
  cost: number;
  grossProfit: number;
  hours: number;
  costLines: CostLine[];
  /** 元の作業時間（誰が・いつ・何を・何時間） */
  worklogs: WorklogEntry[];
  /** この月に有効な営業日数（カレンダー基準の人月換算用） */
  businessDays: number;
  /** 工数以外の費用（§198）のうち実績に入った額（今日までの分）。無ければ省く */
  otherCost?: number;
  /** 工数以外の費用（§198）の登録済みの額（今日より先の分も含む。着地見込みに使う）。無ければ省く */
  otherScheduled?: number;
  /** 工数以外の費用の実績の行（この月に入る分。§198）。無ければ省く */
  expenseLines?: ExpenseLine[];
  /** 工数以外の費用の予算枠（種類 → この月の額。§198）。無ければ省く */
  expenseBudgets?: Record<string, number>;
}

/** 工数以外の費用の行のうち、ある月に入る分（§198） */
export interface ExpenseLine {
  type: string;
  startDate: string;
  /** 空 = 一括 */
  endDate: string;
  vendor: string;
  note: string;
  /** 行の金額（全体） */
  total: number;
  /** この月に入る額 */
  amount: number;
  /** そのうち今日までの分（実績） */
  actual: number;
}

export interface ForecastBreakdown {
  method: ForecastMethod;
  /** asOf の年度 */
  fiscalYear: number;
  /** 着地を見る対象の月（既定は asOf の年度。画面では選択中の期間、案件詳細では契約の全期間。§54） */
  targetMonths: YearMonth[];
  /** 契約期間と対象の両方に含まれる月 */
  contractMonthsInTarget: YearMonth[];
  actualMonths: YearMonth[];
  remainingMonths: YearMonth[];
  actualCost: number;
  /** 平均の計算に使った月と原価（recent3 / recent12 / all） */
  averageBasisMonths: YearMonth[];
  averageMonthlyCost: number;
  /** assignment 方式での残り月の見積り明細 */
  assignmentLines: AssignmentForecastLine[];
  /** 残り月の見積り（作業時間の見積り ＋ 登録済みの工数以外の費用） */
  remainingCost: number;
  /** remainingCost のうち作業時間の見積り（工数以外の費用が無ければ省く。§198） */
  laborRemainingCost?: number;
  /** remainingCost のうち登録済みの工数以外の費用（月ごと、0 の月は省く。§198） */
  otherRemaining?: Array<{ month: YearMonth; amount: number }>;
  /** 見積りに実績がない（平均の基礎が0か月） */
  noActuals: boolean;
  /** assignment 方式でアサインが1件もない */
  noAssignments: boolean;
}

/** リソース計画（assignment 方式）の 1 か月・1 人ぶんの見積り */
export interface AssignmentForecastLine {
  month: YearMonth;
  memberId: string;
  allocation: number;
  hours: number;
  hourlyRate: number;
  amount: number;
}

/** 契約のリソース計画の明細（asOf 月から契約の終了月まで。対象の月を変えても計算し直せるように Model に持たせる） */
export interface AssignmentPlan {
  /** この契約のアサインが 1 行でもあるか（無ければ assignment 方式は noAssignments） */
  hasAssignments: boolean;
  lines: AssignmentForecastLine[];
}

export interface Forecast {
  contractId: string;
  fiscalYear: number;
  method: ForecastMethod;
  /** 対象の月（契約期間内）の予算の合計 */
  targetBudget: number;
  forecastCost: number;
  forecastGrossProfit: number;
  isDeficit: boolean;
  /** 対象の月の営業の利益（§199。利益のある案件だけ） */
  targetProfit?: number;
  /** 予算 ＋ 利益 を超えて着地する見込み（赤字見込み。§199。予算は工数の見積りで利益を含まない） */
  isLoss?: boolean;
  /** 予算は超えるが 予算 ＋ 利益 は超えない見込み（予実超過。§199） */
  isProfitShort?: boolean;
  breakdown: ForecastBreakdown;
}

export interface ContractResult {
  contract: Contract;
  months: ContractMonth[];
  /** 方式ごとの着地見込み。Model を作った時点は asOf の年度。画面では setForecastPeriod で選択中の期間に置き換える（§54） */
  forecasts: Record<ForecastMethod, Forecast>;
  /** リソース計画の明細（期間を変えて着地を計算し直すための材料） */
  assignmentPlan: AssignmentPlan;
}

export interface TeamNode {
  teamId: string;
  name: string;
  parentTeamId: string | null;
  /** 種別（空文字 = なし）。SPEC §21 */
  level: string;
  /** リーダーの社員番号（null = 未設定）。SPEC §22 */
  leaderMemberId: string | null;
  depth: number;
  children: string[];
  /** 自分と配下すべてのチームID */
  descendantIds: string[];
}

export type WarningCode =
  | "UNMAPPED_WORKLOG"
  | "WORKLOG_OUT_OF_CONTRACT_PERIOD"
  | "RATE_MISSING"
  | "UNKNOWN_MEMBER"
  | "UNKNOWN_TEAM"
  | "ALLOCATION_OVER_1"
  | "CONTRACT_INVALID"
  | "DUPLICATE_CONTRACT_ID"
  | "MAPPING_UNKNOWN_CONTRACT"
  | "MAPPING_EXCLUDED_CONTRACT"
  | "MAPPING_AMBIGUOUS"
  | "TASK_CODE_UNREGISTERED"
  | "TASK_CODE_RENAMED"
  | "TASK_CODE_MATCH_CHANGED"
  | "EXCLUDED_NO_CUSTOMER"
  | "TASK_UNCLASSIFIED"
  | "HOLIDAYS_AUTO";

export interface Warning {
  code: WarningCode;
  message: string;
  /** 関係する識別子（契約ID・社員番号・顧客名など） */
  ref?: Record<string, string | number>;
  /** 件数や時間など、まとめる単位 */
  hours?: number;
  count?: number;
}

/** 作業時間のまとまりに作業を付けた人（データ確認で「誰の作業か」を出す。時間の多い順） */
export interface WorklogMemberHours {
  memberId: string;
  /** 作業時間の氏名（最初の行の表記） */
  memberName: string;
  hours: number;
  count: number;
  /** その人のこのまとまりでの最後の日 */
  lastDate: ISODate;
}

export interface UnmappedWorklogGroup {
  customerName: string;
  projectName: string;
  hours: number;
  count: number;
  firstDate: ISODate;
  lastDate: ISODate;
  /** 作業を付けた人 */
  members: WorklogMemberHours[];
  reason: "NO_RULE" | "OUT_OF_PERIOD" | "RULE_OUT_OF_PERIOD" | "UNKNOWN_CONTRACT" | "EXCLUDED_CONTRACT" | "UNREGISTERED_PROJECT";
  /** 作業コードの行（§92）で探した未紐付け。顧客名・案件名ではなくこのコードでまとめる */
  taskCode?: string;
  /** 作業名から抜き出した案件名（§97）で探した未紐付け。projectName はこの名前（作業時間の案件名ではない） */
  fromTask?: true;
  /** 契約期間外（OUT_OF_PERIOD）のとき: 名前が合った案件の契約（契約ID 昇順。§103） */
  contracts?: Array<{ contractId: string; projectName: string; startMonth: YearMonth; endMonth: YearMonth; startDate?: ISODate; endDate?: ISODate }>;
  /** 契約期間外（OUT_OF_PERIOD）のとき: 実績のあった月ごとの時間（月の昇順。§103） */
  months?: Array<{ month: YearMonth; hours: number }>;
}

/** 未紐付けの作業時間を人・月に分けたもの（§157 確認が必要な実績の通知）。group は Model.unmapped の添字 */
export interface UnmappedMemberMonth {
  group: number;
  memberId: string;
  month: YearMonth;
  hours: number;
  count: number;
  lastDate: ISODate;
  /** 作業コードでまとめたまとまり（taskCode あり）だけ: その人が作業時間に書いた顧客名・案件名（まとまりの名前は最初の行のもの） */
  customerName?: string;
  projectName?: string;
  /** 日・作業名ごとの時間（日付の昇順。§157 の通知でどの日のどの作業かを出す） */
  days: Array<{ date: ISODate; task: string; hours: number }>;
}

/** 作業名のキーワードに合致せず運用保守以外にした作業（§62.3）。(顧客名, 案件名, 作業名) を正規化してまとめる（表記は最初の行） */
export interface KeywordUnmatchedGroup {
  customerName: string;
  projectName: string;
  task: string;
  /** 運用保守以外の種別 */
  type: string;
  hours: number;
  count: number;
  firstDate: ISODate;
  lastDate: ISODate;
  /** 作業を付けた人 */
  members: WorklogMemberHours[];
}

/** 運用保守のキーワードに合う作業コードのうち、mapping.csv で紐付けていないもの（§92） */
export interface UnregisteredTaskCode {
  taskCode: string;
  /** 最後の日付の作業名 */
  task: string;
  customerName: string;
  projectName: string;
  hours: number;
  count: number;
  firstDate: ISODate;
  lastDate: ISODate;
  /** none = mapping.csv に無い、period = 行はあるが期間外の実績がある */
  status: "none" | "period";
  /** 作業を付けた人 */
  members: WorklogMemberHours[];
}

/** メンバーマスタに無い社員番号の作業（データ確認）。時間は集計に含め、単価が無ければ 0 円 */
export interface UnknownMemberWork {
  memberId: string;
  /** 作業時間の氏名（最初の行の表記） */
  memberName: string;
  /** すべての作業時間 */
  hours: number;
  /** うち案件の実績に入った時間（運用保守） */
  contractHours: number;
  count: number;
  firstDate: ISODate;
  lastDate: ISODate;
  /** 作業した顧客（案件に紐付けばその顧客名、他は作業時間の顧客名。時間の多い順） */
  customers: { name: string; hours: number }[];
}

/** 同じ作業コードの作業名の変更（§92）。名前が変わった回ごとに 1 件 */
export interface TaskCodeChange {
  taskCode: string;
  before: string;
  after: string;
  /** 新しい名前の最初の日付 */
  changedOn: ISODate;
  /** 運用保守キーワードの一致（点検の設定が無ければ null） */
  matchBefore: boolean | null;
  matchAfter: boolean | null;
}

export interface ModelMeta {
  /**
   * 計算基準日（＝今日）。ビルド時はビルドした日（日本時間）。画面では rebaseModel で
   * 開いた人の今日（日本時間）に置き換える（asOfFixed のときを除く。§75）
   */
  asOf: ISODate;
  /** 計算基準日を YOJITSU_AS_OF で固定したビルドか（テスト・試用版。画面でも今日に置き換えない。§75） */
  asOfFixed?: boolean;
  asOfMonth: YearMonth;
  /** 確定済みの最新月（asOf が前月分の確定日以降なら前月、そうでなければ前々月） */
  lastFinalMonth: YearMonth;
  fiscalYear: number;
  fiscalYearMonths: YearMonth[];
  /** データ全体で扱う月の範囲（契約の最小開始月〜最大終了月） */
  minMonth: YearMonth;
  maxMonth: YearMonth;
  worklogFetchedAt: string | null;
  /** 前年同期比に使えるデータが存在するか（1年分の実績がたまったら true） */
  hasPriorYearData: boolean;
  generatedAt: string;
}

/** 計算コアの出力。画面はこれだけを読む */
export interface Model {
  meta: ModelMeta;
  config: Config;
  contracts: ContractResult[];
  /** asOf 月時点のチーム階層（過去月の階層は teamTreeByMonth で引く） */
  teamTree: Record<string, TeamNode>;
  /** 木構造の最上位チームID一覧（表示順） */
  rootTeamIds: string[];
  members: MemberRecord[];
  /** 作業時間のある「メンバー|月」（"memberId|YYYY-MM"。§35。リソース計画で不在になった月を稼働とみなすかの判定に使う） */
  worklogMonths: string[];
  /** 運用保守以外の実績がある「メンバー|月|種別」（"memberId|YYYY-MM|種別"。§50.3。リソース計画で、その人に出す種別の行を決める） */
  outsideWorkMonths: string[];
  /** 画面側で過去月の組織（teamTreeAt）を引くための履歴 */
  teams: TeamRecord[];
  /** 画面側で月の状態・営業日を再計算するための祝日 */
  holidays: Holiday[];
  warnings: Warning[];
  unmapped: UnmappedWorklogGroup[];
  /**
   * 未紐付けを人・月に分けたもの（§157）。data/my-month.json の通知を作るのに使う。
   * 画面用の model.json には入れない
   */
  unmappedByMember?: UnmappedMemberMonth[];
  /** 作業名のキーワードに合致せず運用保守以外にした作業（§62.3） */
  keywordUnmatched: KeywordUnmatchedGroup[];
  /** 未登録の作業コード（§92。点検の設定が無ければ空） */
  unregisteredTaskCodes?: UnregisteredTaskCode[];
  /** 作業コードの作業名の変更（§92） */
  taskCodeChanges?: TaskCodeChange[];
  /** メンバーマスタに無い社員番号の作業（§100） */
  unknownMembers?: UnknownMemberWork[];
  /** 先の日付まで登録された作業時間（人 × 契約 × 月。§192）。リソース計画に取り込む材料。model.json には入れず data/future-work.json で配る */
  futureWork?: FutureWork[];
  /** 顧客なし等で除外した工数の合計 */
  excludedHours: number;
  /**
   * メンバー×月の計画と実績（§18.1）。memberId 昇順 → month 昇順。
   * 画面用の model.json では空にし、data/member-months.json で別に配る（メンバー別の画面だけが読む）
   */
  memberMonths: MemberMonth[];
  /**
   * 運用保守以外の作業の日ごとの時間（§130。outsideDays[社員番号][日付] = 時間）。data/member-days.json を作るのに使う。
   * 画面用の model.json には入れない
   */
  outsideDays?: Record<string, Record<ISODate, number>>;
  /**
   * 工数の明細（§30.2）。month → memberId → contractId → task の順。
   * 画面用の model.json では空にし、data/work-hours.json で別に配る
   */
  workRows: WorkRow[];
  /** 計画に使える運用保守以外の種別（§50.6 の planOutsideTypes。task-types.csv の種別 ＋ 受け皿の「その他」） */
  outsideTypes: string[];
  /** 目標（§63）。targets.csv の行（検証エラーの行も含む。評価は targets.ts） */
  targets: Target[];
}

/** 工数の明細 1 行（SPEC §30.2）。（月, メンバー, 契約, 顧客, 作業種別, 区分）ごとの合計 */
export interface WorkRow {
  month: YearMonth;
  memberId: string;
  /** その月のマスタの名前（無ければ作業時間の名前） */
  memberName: string;
  /** その月の所属チーム（null = 非所属・不明） */
  teamId: string | null;
  /** 契約内 = 紐付いた契約、契約外 = 関連契約（紐付かなければ null） */
  contractId: string | null;
  /** customerKey（§17） */
  customerKey: string;
  /** 顧客の表示名（契約に紐付けば契約の顧客名、無ければ作業時間の顧客名） */
  customerName: string;
  /** 作業種別（作業時間の表記のまま。空 = 空文字） */
  task: string;
  category: TaskCategory;
  /** 分類表に無い作業種別（契約内として数えた） */
  unclassified: boolean;
  hours: number;
  /** 契約内: 実績額の按分（円）。契約外: null */
  amount: number | null;
}

// ---------------------------------------------------------------------------
// メンバー別（SPEC §18）
// ---------------------------------------------------------------------------

/** メンバー x・月 m・契約 c の計画と実績（MemberMonth.byContract の 1 行） */
export interface MemberContractMonth {
  /** 契約ID。契約外の行は outsideRowId(正規化した種別)（§50.3。表記ゆれは 1 行にまとめる） */
  contractId: string;
  /** 契約外の行だけ: 種別（空 = 種別なし） */
  outsideType?: string;
  /** その月に掛かるアサインの配分の合計（契約期間外の月・除外された契約は 0） */
  allocation: number;
  /** 掛かったアサイン（契約外は契約外予定）の件数。0 = 計画なし（この行の実績は unplanned に入る） */
  assignmentCount: number;
  /** allocation × 月の稼働時間（営業日数 × 1 日の時間。§114） */
  plannedHours: number;
  /** round(plannedHours × hourlyRate)。行（x, c, m）ごとに丸める */
  plannedCost: number;
  /** 契約 c・月 m の CostLine のうち memberId = x の時間 */
  actualHours: number;
  /** 同 CostLine の金額 */
  actualCost: number;
}

/** メンバー x・月 m の計画と実績（計画 = 配分人月 × 1人月の時間 × 単価、実績 = 工数原価） */
export interface MemberMonth {
  memberId: string;
  month: YearMonth;
  /** 当月のメンバーマスタの名前。無ければ作業時間の名前、それも無ければ ID */
  memberName: string;
  /** members.csv に（どの月にも）存在しない */
  memberUnknown: boolean;
  /** 当月の有効レコードの値（無ければ null） */
  kind: MemberKind | null;
  title: string | null;
  teamId: string | null;
  /** §6 の単価（当月） */
  hourlyRate: number;
  rateSource: { key: string; effectiveFrom: YearMonth } | null;
  rateMissing: boolean;
  /** 計算に使った月の稼働時間（1.0 人月の時間 = 営業日数 × 1 日の時間。§114） */
  monthHours: number;
  plannedHours: number;
  /** Σ_c plannedCost(x, c, m)（行ごとに丸めた額の合計） */
  plannedCost: number;
  actualHours: number;
  actualCost: number;
  /** アサインの無い契約に付けた工数（actual のうちの内数） */
  unplannedHours: number;
  unplannedCost: number;
  /** plannedCost − actualCost（正 = 計画より原価が少ない） */
  variance: number;
  /** 契約別の内訳（contractId 昇順。契約外の行は末尾。上の合計には契約外を含めない） */
  byContract: MemberContractMonth[];
}

/** aggregateMembers の契約別の行（期間内の合計） */
export interface MemberContractTotals {
  contractId: string;
  /** 契約外の行だけ: 種別（§50.3） */
  outsideType?: string;
  plannedHours: number;
  plannedCost: number;
  actualHours: number;
  actualCost: number;
  variance: number;
  utilization: number | null;
  unplannedHours: number;
  unplannedCost: number;
  /** アサインが掛かった月の数（0 = 期間内にアサインなし） */
  assignedMonths: number;
  /** 期間内で計画か実績のある月 */
  months: YearMonth[];
}

/** aggregateMembers のメンバー 1 人分（期間内の合計） */
export interface MemberTotals {
  memberId: string;
  memberName: string;
  memberUnknown: boolean;
  /** 所属・役職・区分は基準月（期間の終了月。未来は asOf 月）の値。基準月に有効レコードが無ければ期間内の最後の値 */
  teamId: string | null;
  title: string | null;
  kind: MemberKind | null;
  /** 基準月の時点で不在なら不在になった月（§35）、在籍なら null */
  leftFrom: YearMonth | null;
  /** 不在になった日（§119。leftFrom の月の不在の行の effective_date。無ければその月の 1 日 §185） */
  leftDate: string | null;
  /** 不在の種類（§155。基準月の不在の行）。在籍なら null */
  leftKind: LeaveKind | null;
  plannedHours: number;
  plannedCost: number;
  actualHours: number;
  actualCost: number;
  variance: number;
  /** actualHours ÷ plannedHours（plannedHours 0 → null） */
  utilization: number | null;
  unplannedHours: number;
  unplannedCost: number;
  /** 単価が見つからない月を含む */
  rateMissing: boolean;
  /** 実績に速報月を含む */
  includesPreliminary: boolean;
  /** 期間内で計画か実績のある月（昇順） */
  months: YearMonth[];
  byContract: MemberContractTotals[];
}

export interface MemberAggregate {
  period: Period;
  /** 所属チームを決めた月 = min(period.to, asOfMonth) */
  baseMonth: YearMonth;
  /** memberId 昇順 */
  members: MemberTotals[];
  total: {
    memberCount: number;
    plannedHours: number;
    plannedCost: number;
    actualHours: number;
    actualCost: number;
    variance: number;
    utilization: number | null;
    unplannedHours: number;
    unplannedCost: number;
  };
}

/** memberMonthlySeries の 1 点（期間の全月。データの無い月は 0） */
export interface MemberMonthlyPoint {
  month: YearMonth;
  status: MonthStatus;
  plannedHours: number;
  plannedCost: number;
  actualHours: number;
  actualCost: number;
  variance: number;
  utilization: number | null;
  unplannedHours: number;
  unplannedCost: number;
}

// ---------------------------------------------------------------------------
// 集計（画面側で期間・範囲を選んで使う）
// ---------------------------------------------------------------------------

export interface Period {
  from: YearMonth;
  to: YearMonth;
}

export interface Totals {
  budget: number;
  cost: number;
  costs: Record<CostTypeId, number>;
  grossProfit: number;
  /** 粗利率（budget が 0 のとき null） */
  grossMargin: number | null;
  hours: number;
  /** 消化率 = 経過月の累計原価 ÷ 経過月の累計予算（累計予算 0 のとき null） */
  burnRate: number | null;
  /** 消化率の根拠 */
  burnRateBreakdown: { elapsedMonths: YearMonth[]; cumulativeCost: number; cumulativeBudget: number };
  isOverBudget: boolean;
  /** 人月換算（標準時間ベース）*/
  personMonthsStandard: number;
  /** 人月換算（営業日×時間ベース）*/
  personMonthsCalendar: number;
  /** 速報月を含むか */
  includesPreliminary: boolean;
  contractCount: number;
}

export interface MonthlyPoint {
  month: YearMonth;
  status: MonthStatus;
  budget: number;
  cost: number;
  costs: Record<CostTypeId, number>;
  grossProfit: number;
  hours: number;
}

export interface ForecastTotals {
  method: ForecastMethod;
  fiscalYear: number;
  /** 着地を見ている対象の期間（setForecastPeriod で選んだもの。null = asOf の年度） */
  period: Period | null;
  targetBudget: number;
  forecastCost: number;
  forecastGrossProfit: number;
  deficitContractIds: string[];
  /** 対象の月の営業の利益の合計（§199） */
  targetProfit: number;
  /** 赤字見込み（利益を登録した案件が 予算 ＋ 利益 を超える）の案件（§199） */
  lossContractIds: string[];
  /** 予実超過（予算は超えるが 予算 ＋ 利益 は超えない。利益の無い案件は予算を超えれば予実超過）の案件（§199） */
  profitShortContractIds: string[];
  contractCount: number;
}

/** 先の日付まで登録された作業時間（人 × 契約 × 月。§192）。今月は今日までの分も含む */
export interface FutureWork {
  memberId: string;
  contractId: string;
  month: YearMonth;
  hours: number;
  /** この契約に先の日付の分があるか（false = 同じ人 × 月のほかの契約にだけある。案件ごとに合わせて数えるため出す） */
  future: boolean;
}
