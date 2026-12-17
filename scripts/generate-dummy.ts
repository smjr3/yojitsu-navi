/**
 * ダミーデータ生成（決定的）
 *
 *   npx tsx scripts/generate-dummy.ts [--seed 42] [--asOf YYYY-MM-DD] [--out data] [--base-only]
 *
 * --asOf の既定は YOJITSU_AS_OF、無ければ今日（JST）。シナリオの年月はすべて基準日の年度からの相対なので、
 * 来年度に生成すれば来年度のデータになる。リポジトリの data/ は E2E の基準日（tests/e2e/constants.ts）で生成したもの。
 *
 * 既定は基本シナリオ ＋ 実運用規模の部分（scripts/dummy-scale.ts）。--base-only で基本シナリオだけ（小さいデータで試すとき）。
 *
 * 同じ seed・asOf なら毎回バイト単位で同じ出力になる（乱数は mulberry32、日時は asOf から導出）。
 * シナリオの説明と「どの行がどのエッジケースを試すか」は docs/DUMMY_DATA.md を参照。
 *
 * 出力:
 *   data/contracts.csv, data/mapping.csv, data/assignments.csv, data/holidays.csv
 *   data/masters/teams.csv, data/masters/members.csv, data/masters/rates.csv
 *   data/worklogs/YYYY-MM.csv, data/worklogs/_meta.json
 *   data/task-types.csv（作業種別の分類表。SPEC §30）
 *   data/projects.csv（案件管理システムの正式な案件の一覧。SPEC §98）と contracts.csv の project_id
 *   data/customer-teams.csv（顧客の既定の担当チーム。SPEC §103.6）
 *   data/settings.csv（環境の設定。見本の URL は example.com。SPEC §175）
 *   data/expense-budgets.csv・data/expenses.csv（工数以外の費用の予算枠と実績。SPEC §198）
 */
import { contractDateCells } from "../src/core/periodDates.js";
import { mkdirSync, writeFileSync, readdirSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { csvFormat } from "d3-dsv";
import type { Worklog, YearMonth } from "../src/core/types.js";
import { allHolidays } from "./lib/holidays.js";
import { formatWorklogCsv, sortWorklogs } from "./lib/csv.js";
import { resolveAsOf } from "./lib/inputs.js";
import { DIVISION_NAME, eachDay, FyCalendar, monthCount, pad2, Rng, splitHours, weekday, ymOf } from "./lib/dummy-util.js";
import { generateScale } from "./dummy-scale.js";

export { mulberry32 } from "./lib/dummy-util.js";

// ---------------------------------------------------------------------------
// シナリオ定義（マスタ）
// ---------------------------------------------------------------------------

export interface TeamRow {
  team_id: string;
  name: string;
  parent_team_id: string;
  effective_from: YearMonth;
  /** 種別（SPEC §21） */
  level: string;
  /** リーダー（SPEC §22） */
  leader_member_id: string;
}

export interface MemberRow {
  member_id: string;
  name: string;
  kind: "employee" | "partner";
  title: string;
  /** 事業本部（§60） */
  division: string;
  department: string;
  section: string;
  team_id: string;
  effective_from: YearMonth;
  /** 在籍状態（空 = 在籍、"退職" = この月から在籍しない。SPEC §35） */
  status: string;
  /** 在籍・不在が切り替わる日（任意。§119）。effective_from の月の中の日付 */
  effective_date?: string;
  /** GitLab のユーザー名（任意。§113）。デモの利用者（gitlab-mock の DEMO_USER）を 1 人に付ける */
  gitlab_username?: string;
}

export interface RateRow {
  key: string;
  hourly_rate: number;
  effective_from: YearMonth;
}

export interface ContractRow {
  contract_id: string;
  customer_name: string;
  project_name: string;
  team_id: string;
  start_month: YearMonth;
  end_month: YearMonth;
  /** 契約の開始日・終了日（§181。月の途中のときだけ。書き出すときは全行 start_date / end_date の列にする） */
  start_date?: string;
  end_date?: string;
  total_amount: number;
  note: string;
}

export interface MappingRow {
  worklog_customer_name: string;
  worklog_project_name: string;
  contract_id: string;
  /** 作業名に含むキーワード（§62.1。| 区切り。省略可） */
  task_include?: string;
  /** 作業コード（§92。省略可。指定した行は名前でなくコードで紐付ける） */
  task_code?: string;
  /** 行の期間（§92。省略可） */
  start_month?: string;
  end_month?: string;
}

export interface AssignmentRow {
  member_id: string;
  contract_id: string;
  start_month: YearMonth;
  end_month: YearMonth;
  allocation: number;
}

/** 契約外予定（SPEC §36.4・§50）: 人 × 種別 × 期間 × 人月 */
export interface OutsidePlanRow {
  member_id: string;
  /** 契約外の種別（task-types.csv の group） */
  type: string;
  start_month: YearMonth;
  end_month: YearMonth;
  person_months: number;
  note: string;
}

/**
 * 年月は基準日の年度を 0 とした相対（c.m(-1, 4) = 前年度の 4 月。FyCalendar）。以下、コメントの「今年度」「前年度」も基準日の年度から数える。
 *
 * 組織: 事業本部 > 事業部 > 課 > チーム（末端6チーム。種別・リーダーは組織ごと）。今年度 10 月にクラウド運用チームが第3課→第4課へ移動
 */
const teamsOf = (c: FyCalendar): TeamRow[] => [
  { team_id: "HQ", name: "ソリューション事業本部", parent_team_id: "", effective_from: c.m(-1, 4), level: "本部", leader_member_id: "M001" },
  { team_id: "D1", name: "第1事業部", parent_team_id: "HQ", effective_from: c.m(-1, 4), level: "事業部", leader_member_id: "M002" },
  { team_id: "D2", name: "第2事業部", parent_team_id: "HQ", effective_from: c.m(-1, 4), level: "事業部", leader_member_id: "M003" },
  { team_id: "S11", name: "第1課", parent_team_id: "D1", effective_from: c.m(-1, 4), level: "課", leader_member_id: "M004" },
  { team_id: "S12", name: "第2課", parent_team_id: "D1", effective_from: c.m(-1, 4), level: "課", leader_member_id: "M005" },
  { team_id: "S21", name: "第3課", parent_team_id: "D2", effective_from: c.m(-1, 4), level: "課", leader_member_id: "M006" },
  { team_id: "S22", name: "第4課", parent_team_id: "D2", effective_from: c.m(-1, 4), level: "課", leader_member_id: "M007" },
  { team_id: "T111", name: "インフラ保守チーム", parent_team_id: "S11", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M010" },
  { team_id: "T112", name: "ネットワーク保守チーム", parent_team_id: "S11", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M013" },
  { team_id: "T121", name: "業務システム保守チーム", parent_team_id: "S12", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M015" },
  { team_id: "T211", name: "Web保守チーム", parent_team_id: "S21", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M018" },
  { team_id: "T212", name: "クラウド運用チーム", parent_team_id: "S21", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M021" },
  { team_id: "T221", name: "データ基盤チーム", parent_team_id: "S22", effective_from: c.m(-1, 4), level: "チーム", leader_member_id: "M023" },
  // 組織変更: クラウド運用チームを第4課の配下へ（今年度 10 月〜）
  { team_id: "T212", name: "クラウド運用チーム", parent_team_id: "S22", effective_from: c.m(0, 10), level: "チーム", leader_member_id: "M021" },
];

const DEPT: Record<string, { department: string; section: string }> = {
  HQ: { department: "", section: "" },
  D1: { department: "第1事業部", section: "" },
  D2: { department: "第2事業部", section: "" },
  S11: { department: "第1事業部", section: "第1課" },
  S12: { department: "第1事業部", section: "第2課" },
  S21: { department: "第2事業部", section: "第3課" },
  S22: { department: "第2事業部", section: "第4課" },
  T111: { department: "第1事業部", section: "第1課" },
  T112: { department: "第1事業部", section: "第1課" },
  T121: { department: "第1事業部", section: "第2課" },
  T211: { department: "第2事業部", section: "第3課" },
  T212: { department: "第2事業部", section: "第3課" },
  T221: { department: "第2事業部", section: "第4課" },
};

function member(
  member_id: string,
  name: string,
  kind: "employee" | "partner",
  title: string,
  team_id: string,
  effective_from: YearMonth,
  deptOverride?: { department: string; section: string },
): MemberRow {
  const d = deptOverride ?? DEPT[team_id] ?? { department: "", section: "" };
  return { member_id, name, kind, title, division: DIVISION_NAME, department: d.department, section: d.section, team_id, effective_from, status: "" };
}

const membersOf = (c: FyCalendar): MemberRow[] => [
  // 本部・事業部長（工数は付けない）
  { ...member("M001", "佐藤 健一", "employee", "本部長", "HQ", c.m(-1, 4)), gitlab_username: "sato.k" },
  { ...member("M002", "鈴木 美咲", "employee", "部長", "D1", c.m(-1, 4)), gitlab_username: "suzuki.a" },
  { ...member("M003", "高橋 大輔", "employee", "部長", "D2", c.m(-1, 4)), gitlab_username: "takahashi.m" },
  // 課長（課に所属。末端チームではない）
  member("M004", "田中 さくら", "employee", "課長", "S11", c.m(-1, 4)),
  member("M005", "伊藤 翔太", "employee", "課長", "S12", c.m(-1, 4)),
  member("M006", "渡辺 直樹", "employee", "課長", "S21", c.m(-1, 4)),
  member("M007", "山本 麻衣", "employee", "課長", "S22", c.m(-1, 4)),
  // T111 インフラ保守チーム
  member("M010", "中村 拓也", "employee", "主任", "T111", c.m(-1, 4)),
  member("M011", "小林 玲奈", "employee", "一般", "T111", c.m(-1, 4)),
  member("M011", "小林 玲奈", "employee", "主任", "T111", c.m(0, 7)), // 昇格（履歴行の追加）
  member("M012", "加藤 悠人", "employee", "一般", "T111", c.m(-1, 4)),
  member("M026", "吉田 結衣", "employee", "一般", "T111", c.m(0, 4)), // 今年度 4 月入社
  // T112 ネットワーク保守チーム
  member("M013", "山田 智也", "employee", "主任", "T112", c.m(-1, 4)),
  member("M014", "佐々木 美月", "employee", "一般", "T112", c.m(-1, 4)),
  member("P001", "岡田 浩二", "partner", "パートナー", "T112", c.m(-1, 4)),
  // T121 業務システム保守チーム
  member("M015", "山口 健太", "employee", "主任", "T121", c.m(-1, 4)),
  { ...member("M016", "松本 彩", "employee", "一般", "T121", c.m(-1, 4)), gitlab_username: "demo-user" }, // デモの「今月の残り」（§113）
  member("M017", "井上 大地", "employee", "一般", "T121", c.m(-1, 10)), // 前年度 10 月入社
  member("P002", "藤井 隆", "partner", "パートナー", "T121", c.m(-1, 10)),
  // T211 Web保守チーム
  member("M018", "木村 陽菜", "employee", "主任", "T211", c.m(-1, 4)),
  member("M019", "林 翔", "employee", "一般", "T211", c.m(-1, 4)),
  member("M020", "斎藤 蒼", "employee", "一般", "T211", c.m(-1, 4)),
  member("M020", "斎藤 蒼", "employee", "一般", "T212", c.m(0, 10)), // 今年度 10 月にチーム異動
  // T212 クラウド運用チーム
  member("M021", "清水 莉子", "employee", "主任", "T212", c.m(-1, 4)),
  member("M022", "森 大翔", "employee", "一般", "T212", c.m(-1, 4)),
  member("P003", "村上 翼", "partner", "パートナー", "T212", c.m(-1, 4)),
  // T221 データ基盤チーム
  member("M023", "池田 奈々", "employee", "主任", "T221", c.m(-1, 4)),
  member("M024", "橋本 海斗", "employee", "一般", "T221", c.m(-1, 4)),
  member("M025", "石井 修", "employee", "技術顧問", "T221", c.m(-1, 4)), // 役職「技術顧問」の単価行なし → RATE_MISSING
  member("M027", "前田 花", "employee", "一般", "T221", c.m(-1, 4)),
  member("P004", "近藤 雅子", "partner", "パートナー", "T221", c.m(-1, 4)),
];

/**
 * 他部署（導入・設計・構築）の人: 運用保守の組織に所属しない（team_id 空）が、スポットで運用保守の案件をヘルプする（§72）。
 * 人事取り込みでメンバーマスタに入り、役職単価で計算される。
 */
const helpMembersOf = (c: FyCalendar): MemberRow[] => [
  member("M301", "大野 誠", "employee", "主任", "", c.m(-1, 4), { department: "システム構築部", section: "基盤構築課" }),
  member("M302", "岡本 舞", "employee", "一般", "", c.m(-1, 4), { department: "システム構築部", section: "アプリ設計課" }),
];

/** 他部署の人のヘルプ（社員番号・案件・期間・1 日に入る確率・時間）。今年度の数か月だけ */
const helpWorkOf = (c: FyCalendar) => [
  { memberId: "M301", contractId: "C002", from: c.m(0, 6), to: c.m(0, 9), p: 0.12, task: "障害対応", hours: [2, 3, 4] },
  { memberId: "M302", contractId: "C005", from: c.m(0, 8), to: c.m(0, 10), p: 0.1, task: "問い合わせ対応", hours: [1.5, 2, 3] },
];

/** members.csv に存在しないが工数には現れるメンバー（UNKNOWN_MEMBER） */
const GHOST_MEMBER = { id: "M099", name: "臨時 太郎" };

const ratesOf = (c: FyCalendar): RateRow[] => [
  { key: "本部長", hourly_rate: 15000, effective_from: c.m(-1, 4) },
  { key: "部長", hourly_rate: 12000, effective_from: c.m(-1, 4) },
  { key: "課長", hourly_rate: 10000, effective_from: c.m(-1, 4) },
  { key: "主任", hourly_rate: 8000, effective_from: c.m(-1, 4) },
  { key: "主任", hourly_rate: 8500, effective_from: c.m(0, 4) }, // 単価改定（前年度の月は 8000 のまま）
  { key: "一般", hourly_rate: 6000, effective_from: c.m(-1, 4) },
  // 「技術顧問」の行は意図的に無い
  // パートナー個人単価
  { key: "P001", hourly_rate: 7000, effective_from: c.m(-1, 4) },
  { key: "P002", hourly_rate: 7500, effective_from: c.m(-1, 10) },
  { key: "P003", hourly_rate: 6800, effective_from: c.m(-1, 4) },
  { key: "P004", hourly_rate: 9000, effective_from: c.m(-1, 4) },
];

/** 契約。金額はチームの原価（単価×時間）に対しておおむね 75〜95% の消化になるように調整してある */
const contractsOf = (c: FyCalendar): ContractRow[] => [
  { contract_id: "C001", customer_name: "青葉物流", project_name: "倉庫管理システム保守", team_id: "T111", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 48000000, note: c.label(-1) },
  { contract_id: "C002", customer_name: "青葉物流", project_name: "倉庫管理システム保守", team_id: "T111", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 60000000, note: `${c.label()} 更新` },
  { contract_id: "C003", customer_name: "みなと銀行", project_name: "勘定系周辺システム保守", team_id: "T121", start_month: c.m(-1, 10), end_month: c.m(0, 9), total_amount: 42000000, note: "期中開始（10月〜9月）" },
  { contract_id: "C004", customer_name: "みなと銀行", project_name: "勘定系周辺システム保守", team_id: "T121", start_month: c.m(0, 10), end_month: c.m(1, 9), total_amount: 45000000, note: "C003 の更新契約" },
  { contract_id: "C005", customer_name: "さくら製菓", project_name: "ECサイト保守", team_id: "T211", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 38000000, note: "12で割り切れない金額（端数は最終月）" },
  { contract_id: "C006", customer_name: "ひまわり食品", project_name: "受発注システム保守", team_id: "T112", start_month: c.m(0, 4), end_month: c.m(0, 9), total_amount: 3600000, note: "6か月契約" },
  { contract_id: "C007", customer_name: "北斗建設", project_name: "クラウド基盤運用", team_id: "T212", start_month: c.m(-1, 4), end_month: c.m(0, 3), total_amount: 96000000, note: "24か月契約（2年度にまたがる）" },
  { contract_id: "C008", customer_name: "こもれび出版", project_name: "会員サイト保守", team_id: "T211", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 6000000, note: "値下げ更新。工数が予算を上回る見込み" },
  { contract_id: "C009", customer_name: "しらかば医療", project_name: "電子カルテ連携保守", team_id: "", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 6000000, note: "主担当チーム未設定" },
  { contract_id: "C010", customer_name: "やまびこ通信", project_name: "ネットワーク監視", team_id: "T112", start_month: c.m(0, 1), end_month: c.m(1, 12), total_amount: 8000000, note: "将来開始" },
  { contract_id: "C011", customer_name: "あかつき商事", project_name: "データ分析基盤運用", team_id: "T221", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 66000000, note: c.label() },
  { contract_id: "C012", customer_name: "つばめ運輸", project_name: "配車システム保守", team_id: "T221", start_month: c.m(0, 7), end_month: c.m(1, 6), start_date: `${c.m(0, 7)}-16`, end_date: `${c.m(1, 6)}-15`, total_amount: 5400000, note: "作業時間がまだ無い・月の途中から月の途中まで" },
  { contract_id: "C013", customer_name: "かえで学園", project_name: "学習管理システム保守", team_id: "T121", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 120000, note: "少額契約（月1万円）" },
  { contract_id: "C014", customer_name: "さくら製菓", project_name: "ECサイト保守", team_id: "T211", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 33600000, note: c.label(-1) },
  { contract_id: "C015", customer_name: "こもれび出版", project_name: "会員サイト保守", team_id: "T211", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 9000000, note: c.label(-1) },
  { contract_id: "C016", customer_name: "あかつき商事", project_name: "データ分析基盤運用", team_id: "T221", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 63000000, note: c.label(-1) },
  { contract_id: "C017", customer_name: "やまびこ通信", project_name: "拠点ネットワーク保守", team_id: "T112", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 44400000, note: c.label(-1) },
  { contract_id: "C018", customer_name: "やまびこ通信", project_name: "拠点ネットワーク保守", team_id: "T112", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 42000000, note: `${c.label()} 更新` },
  { contract_id: "C019", customer_name: "ふじみ生命", project_name: "契約管理システム保守", team_id: "T121", start_month: c.m(-1, 4), end_month: c.m(-1, 3), total_amount: 36000000, note: c.label(-1) },
  { contract_id: "C020", customer_name: "ふじみ生命", project_name: "契約管理システム保守", team_id: "T121", start_month: c.m(0, 4), end_month: c.m(0, 3), total_amount: 18000000, note: `${c.label()} 縮小更新` },
  { contract_id: "C021", customer_name: "北斗建設", project_name: "開発環境運用", team_id: "T212", start_month: c.m(0, 10), end_month: c.m(1, 9), total_amount: 18000000, note: `${c.m(0, 10)} 追加受注` },
];

/**
 * 工数側の表記ゆれ。各契約について、工数に現れる (顧客名, 案件名) の候補を定義する。
 * 正規化（NFKC・空白圧縮・小文字化・法人格除去）で mapping.csv の名称に一致する。
 */
interface NameVariants {
  customers: ReadonlyArray<readonly [string, number]>;
  projects: ReadonlyArray<readonly [string, number]>;
}

const WORKLOG_NAMES: Record<string, NameVariants> = {
  青葉物流: {
    customers: [["株式会社青葉物流", 8], ["青葉物流株式会社", 1], ["青葉物流", 1]],
    projects: [["倉庫管理システム保守", 1]],
  },
  みなと銀行: {
    customers: [["みなと銀行株式会社", 1]],
    // 案件名は自由入力。mapping では案件名空（顧客の全工数）で紐付ける
    projects: [["勘定系周辺システム保守", 6], ["勘定系周辺 障害対応", 2], ["月次報告", 1], ["", 1]],
  },
  さくら製菓: {
    customers: [["さくら製菓株式会社", 6], ["（株）さくら製菓", 2], ["さくら製菓 ", 1], ["㈱さくら製菓", 1]],
    projects: [["ECサイト保守", 5], ["ＥＣサイト保守", 3], ["ecサイト保守", 1], ["ECサイト保守 ", 1]],
  },
  ひまわり食品: {
    customers: [["株式会社ひまわり食品", 5], ["ひまわり食品（株）", 2]],
    projects: [["受発注システム保守", 1]],
  },
  北斗建設: {
    customers: [["北斗建設 株式会社", 5], ["北斗建設  株式会社", 1], ["北斗建設", 2]],
    projects: [["クラウド基盤運用", 1]],
  },
  こもれび出版: {
    customers: [["こもれび出版株式会社", 1]],
    projects: [["会員サイト保守", 1]],
  },
  しらかば医療: {
    customers: [["しらかば医療", 1]],
    projects: [["電子カルテ連携保守", 1]],
  },
  やまびこ通信: {
    customers: [["やまびこ通信株式会社", 1]],
    projects: [["拠点ネットワーク保守", 1]],
  },
  あかつき商事: {
    customers: [["株式会社あかつき商事", 7], ["(株)あかつき商事", 2], ["あかつき商事", 1]],
    projects: [["データ分析基盤運用", 8], ["データ分析基盤運用　", 1], ["ﾃﾞｰﾀ分析基盤運用", 1]],
  },
  つばめ運輸: { customers: [["つばめ運輸株式会社", 1]], projects: [["配車システム保守", 1]] },
  かえで学園: { customers: [["学校法人かえで学園", 1]], projects: [["学習管理システム保守", 1]] },
  ふじみ生命: {
    customers: [["ふじみ生命保険株式会社", 1]],
    projects: [["契約管理システム保守", 1]],
  },
};

/** 工数側の名前を引くキー（契約 → 顧客グループ, 案件バリエーション） */
function worklogNamesFor(c: ContractRow): NameVariants {
  const base = WORKLOG_NAMES[c.customer_name];
  if (!base) throw new Error(`WORKLOG_NAMES に ${c.customer_name} が無い`);
  if (c.contract_id === "C021") {
    return { customers: base.customers, projects: [["開発環境運用", 1]] };
  }
  return base;
}

/** mapping.csv: 顧客の正規名で登録。みなと銀行は案件名空（顧客の全工数）。学校法人かえで学園は法人格が除去されないので正式名で登録 */
const MAPPINGS: MappingRow[] = [
  { worklog_customer_name: "青葉物流", worklog_project_name: "倉庫管理システム保守", contract_id: "C001" },
  { worklog_customer_name: "青葉物流", worklog_project_name: "倉庫管理システム保守", contract_id: "C002" },
  { worklog_customer_name: "みなと銀行", worklog_project_name: "", contract_id: "C003" },
  { worklog_customer_name: "みなと銀行", worklog_project_name: "", contract_id: "C004" },
  { worklog_customer_name: "さくら製菓", worklog_project_name: "ECサイト保守", contract_id: "C014" },
  { worklog_customer_name: "さくら製菓", worklog_project_name: "ECサイト保守", contract_id: "C005" },
  { worklog_customer_name: "ひまわり食品", worklog_project_name: "受発注システム保守", contract_id: "C006" },
  { worklog_customer_name: "北斗建設", worklog_project_name: "クラウド基盤運用", contract_id: "C007" },
  { worklog_customer_name: "北斗建設", worklog_project_name: "開発環境運用", contract_id: "C021" },
  { worklog_customer_name: "こもれび出版", worklog_project_name: "会員サイト保守", contract_id: "C015" },
  { worklog_customer_name: "こもれび出版", worklog_project_name: "会員サイト保守", contract_id: "C008" },
  { worklog_customer_name: "しらかば医療", worklog_project_name: "電子カルテ連携保守", contract_id: "C009" },
  { worklog_customer_name: "やまびこ通信", worklog_project_name: "ネットワーク監視", contract_id: "C010" },
  { worklog_customer_name: "やまびこ通信", worklog_project_name: "拠点ネットワーク保守", contract_id: "C017" },
  { worklog_customer_name: "やまびこ通信", worklog_project_name: "拠点ネットワーク保守", contract_id: "C018" },
  { worklog_customer_name: "あかつき商事", worklog_project_name: "データ分析基盤運用", contract_id: "C016" },
  { worklog_customer_name: "あかつき商事", worklog_project_name: "データ分析基盤運用", contract_id: "C011" },
  { worklog_customer_name: "つばめ運輸", worklog_project_name: "配車システム保守", contract_id: "C012" },
  { worklog_customer_name: "学校法人かえで学園", worklog_project_name: "学習管理システム保守", contract_id: "C013" },
  { worklog_customer_name: "ふじみ生命保険", worklog_project_name: "契約管理システム保守", contract_id: "C019" },
  { worklog_customer_name: "ふじみ生命保険", worklog_project_name: "契約管理システム保守", contract_id: "C020" },
];

/** ルールの無い工数（未紐付け NO_RULE になる） */
const NO_RULE_PAIRS = [
  { customer: "社内", project: "勉強会" },
  { customer: "もみじ不動産", project: "営業支援ツール検討" },
] as const;

/** アサイン（assignment 方式の着地見込み用）。今年度分 */
const assignmentsOf = (c: FyCalendar): AssignmentRow[] => [
  { member_id: "M010", contract_id: "C002", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M011", contract_id: "C002", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M012", contract_id: "C002", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M026", contract_id: "C002", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.8 },
  { member_id: "M004", contract_id: "C002", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.2 },
  { member_id: "M004", contract_id: "C018", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.2 },
  { member_id: "M013", contract_id: "C018", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.8 },
  { member_id: "M013", contract_id: "C006", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.1 },
  { member_id: "M013", contract_id: "C010", start_month: c.m(0, 1), end_month: c.m(0, 3), allocation: 0.1 },
  { member_id: "M014", contract_id: "C018", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.8 },
  { member_id: "M014", contract_id: "C006", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.1 },
  { member_id: "P001", contract_id: "C018", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M015", contract_id: "C004", start_month: c.m(0, 10), end_month: c.m(0, 3), allocation: 0.6 },
  { member_id: "M015", contract_id: "C003", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.6 },
  { member_id: "M015", contract_id: "C020", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.3 },
  { member_id: "M016", contract_id: "C003", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.5 },
  { member_id: "M016", contract_id: "C004", start_month: c.m(0, 10), end_month: c.m(0, 3), allocation: 0.5 },
  { member_id: "M016", contract_id: "C020", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.3 },
  { member_id: "M016", contract_id: "C013", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.05 },
  { member_id: "M017", contract_id: "C003", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.9 },
  { member_id: "M017", contract_id: "C004", start_month: c.m(0, 10), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "P002", contract_id: "C020", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M005", contract_id: "C003", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.3 },
  { member_id: "M005", contract_id: "C004", start_month: c.m(0, 10), end_month: c.m(0, 3), allocation: 0.3 },
  { member_id: "M018", contract_id: "C005", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M019", contract_id: "C008", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.7 },
  { member_id: "M019", contract_id: "C005", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.2 },
  { member_id: "M020", contract_id: "C005", start_month: c.m(0, 4), end_month: c.m(0, 9), allocation: 0.9 },
  { member_id: "M020", contract_id: "C021", start_month: c.m(0, 10), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M006", contract_id: "C005", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.2 },
  { member_id: "M006", contract_id: "C007", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.2 },
  { member_id: "M021", contract_id: "C007", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M022", contract_id: "C007", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "P003", contract_id: "C007", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M023", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M024", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.8 },
  { member_id: "M024", contract_id: "C012", start_month: c.m(0, 7), end_month: c.m(0, 3), allocation: 0.1 },
  { member_id: "M025", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.5 },
  { member_id: "M027", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "P004", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.9 },
  { member_id: "M007", contract_id: "C011", start_month: c.m(0, 4), end_month: c.m(0, 3), allocation: 0.4 },
];

/**
 * 運用保守以外の予定: 保守の配分との合計が 1.0 を超える月がある人（M010・M013・M020）と、期間を変えた例（M013）。
 * 種別（§50）: 提案・設計のほか、本部長（M001）の会社業務と、同じ人・同じ月に 2 種別ある例（M013 の設計 ＋ 会社業務）
 */
const outsidePlansOf = (c: FyCalendar): OutsidePlanRow[] => [
  { member_id: "M010", type: "提案", start_month: c.m(0, 11), end_month: c.m(0, 1), person_months: 0.2, note: "次期更改の提案" },
  { member_id: "M013", type: "設計", start_month: c.m(0, 7), end_month: c.m(0, 9), person_months: 0.1, note: "運用設計の支援" },
  { member_id: "M013", type: "設計", start_month: c.m(0, 10), end_month: c.m(0, 3), person_months: 0.2, note: "運用設計の支援" },
  { member_id: "M020", type: "提案", start_month: c.m(0, 12), end_month: c.m(0, 2), person_months: 0.3, note: "新規顧客の提案" },
  { member_id: "M001", type: "会社業務", start_month: c.m(0, 4), end_month: c.m(0, 3), person_months: 0.3, note: "事業計画・部内会議" },
  { member_id: "M013", type: "会社業務", start_month: c.m(0, 4), end_month: c.m(0, 3), person_months: 0.05, note: "部内会議" },
];

export interface TargetRow {
  target_type: "team" | "customer" | "project";
  target_id: string;
  end_month: YearMonth;
  /** % */
  remaining_rate: number;
  start_month: YearMonth | "";
  note: string;
}

/**
 * 目標（§63）: チーム・顧客・案件それぞれ。年度末の目標のほか、終了月が過ぎた半期の目標（確定）、
 * 年度をまたぐ案件の終了時点の目標（開始月あり）、達成・未達・達成見込み・未達見込みのすべてを含む
 */
const targetsOf = (c: FyCalendar): TargetRow[] => [
  { target_type: "team", target_id: "D1", end_month: c.m(0, 3), remaining_rate: 15, start_month: "", note: "事業部の年度目標" },
  { target_type: "team", target_id: "T111", end_month: c.m(0, 9), remaining_rate: 25, start_month: "", note: "上期" },
  { target_type: "team", target_id: "T111", end_month: c.m(0, 3), remaining_rate: 12, start_month: "", note: "通期" },
  { target_type: "team", target_id: "T211", end_month: c.m(0, 9), remaining_rate: 15, start_month: "", note: "上期" },
  { target_type: "team", target_id: "T211", end_month: c.m(0, 3), remaining_rate: 15, start_month: "", note: "通期" },
  // 月ごとの目標（開始月 = 終了月）
  { target_type: "team", target_id: "T212", end_month: c.m(0, 10), remaining_rate: 20, start_month: c.m(0, 10), note: "月次" },
  { target_type: "team", target_id: "T212", end_month: c.m(0, 11), remaining_rate: 25, start_month: c.m(0, 11), note: "月次" },
  { target_type: "team", target_id: "T212", end_month: c.m(0, 12), remaining_rate: 25, start_month: c.m(0, 12), note: "月次" },
  { target_type: "customer", target_id: "青葉物流", end_month: c.m(0, 3), remaining_rate: 10, start_month: "", note: "" },
  { target_type: "customer", target_id: "こもれび出版", end_month: c.m(0, 3), remaining_rate: 10, start_month: "", note: "値下げ更新後の立て直し" },
  { target_type: "project", target_id: "C007", end_month: c.m(0, 3), remaining_rate: 15, start_month: c.m(-1, 4), note: "2 年契約の終了時点" },
  { target_type: "project", target_id: "C002", end_month: c.m(0, 12), remaining_rate: 25, start_month: "", note: "" },
  // 超過している案件の改善目標（マイナスの残予算率）。C143 は達成見込み、C117 は未達見込み
  { target_type: "project", target_id: "C143", end_month: c.m(0, 3), remaining_rate: -100, start_month: "", note: "超過を -100% までに" },
  { target_type: "project", target_id: "C117", end_month: c.m(0, 3), remaining_rate: -50, start_month: "", note: "超過を半分に" },
];

const TASKS: ReadonlyArray<readonly [string, number]> = [
  ["定例", 3],
  ["問い合わせ対応", 5],
  ["障害対応", 2],
  ["調査", 3],
  ["リリース作業", 1],
  ["監視・運用", 4],
  ["パッチ適用", 1],
  ["ドキュメント更新", 1],
  ["改修", 2],
  ["テスト", 2],
];

/**
 * 作業種別の分類表（SPEC §30.1）。「勉強会」はわざと載せない（未分類の警告 TASK_UNCLASSIFIED の例）。
 * 契約外の行の group は計画の種別（§50.1）。「社内会議」（顧客名が空）は契約外の会社業務として数える（§50.2）。
 * 「構築」は作業時間の無い種別の例（計画だけ入れられる）。
 * match「含む」の行は作業名に含めば該当（§62.2。作業名に識別子の付いた「定例_保守対応」なども「定例」にまとまる）。
 */
const TASK_TYPES: Array<{ task: string; category: string; group?: string; match?: string; note: string }> = [
  { task: "定例", category: "契約内", match: "含む", note: "" },
  { task: "問い合わせ対応", category: "契約内", match: "含む", note: "" },
  { task: "障害対応", category: "契約内", match: "含む", note: "" },
  { task: "調査", category: "契約内", match: "含む", note: "" },
  { task: "リリース作業", category: "契約内", match: "含む", note: "" },
  { task: "監視・運用", category: "契約内", match: "含む", note: "" },
  { task: "パッチ適用", category: "契約内", note: "" },
  { task: "ドキュメント更新", category: "契約内", note: "" },
  { task: "改修", category: "契約内", match: "含む", note: "保守契約の範囲内の軽微な改修" },
  { task: "テスト", category: "契約内", match: "含む", note: "" },
  { task: "データ移行", category: "契約内", note: "" },
  { task: "導入準備", category: "契約内", note: "" },
  { task: "提案", category: "契約外", group: "提案", note: "追加案件・更改の提案" },
  { task: "見積", category: "契約外", group: "提案", note: "" },
  { task: "運用設計", category: "契約外", group: "設計", note: "新規・更改に伴う運用設計" },
  { task: "構築", category: "契約外", group: "構築", note: "新規案件の環境構築" },
  { task: "社内会議", category: "契約外", group: "会社業務", note: "顧客に紐付かない会社の業務" },
];

/**
 * 契約外の作業（提案・運用設計など。SPEC §30）。契約の実績に入らないので、既存の数値を変えないよう
 * 本体とは別の乱数列で、本体の作業に上乗せする（その人の稼働が増える＝稼働上限の確認に使う）。
 */
const outsideWorkOf = (c: FyCalendar): Array<{ memberIds: string[]; contractId: string | null; customer?: string; project?: string; tasks: ReadonlyArray<readonly [string, number]>; from: YearMonth; to: YearMonth; p: number; hours: number[] }> => [
  // 関連契約あり: 青葉物流の更改提案（T111 の主任・メンバー）
  { memberIds: ["M010", "M011"], contractId: "C002", tasks: [["提案", 3], ["見積", 1]], from: c.m(0, 6), to: c.m(0, 10), p: 0.5, hours: [2, 3, 4] },
  // 関連契約あり: みなと銀行の運用設計（T121）
  { memberIds: ["M015", "M017"], contractId: "C004", tasks: [["運用設計", 1]], from: c.m(0, 8), to: c.m(0, 10), p: 0.6, hours: [2, 3, 4] },
  // 関連契約なし: 新規顧客への提案（紐付けルールなし → 契約外なので未紐付け警告は出ない）
  { memberIds: ["M019"], contractId: null, customer: "株式会社さくらんぼ交通", project: "運行管理システム提案", tasks: [["提案", 2], ["見積", 1]], from: c.m(0, 8), to: c.m(0, 10), p: 0.5, hours: [2, 3] },
];

// ---------------------------------------------------------------------------
// 作業時間の生成
// ---------------------------------------------------------------------------

/** 月 m に有効なメンバーレコード（同じキーで effective_from <= m の最大。同値なら後の行） */
function memberAt(members: readonly MemberRow[], memberId: string, month: YearMonth): MemberRow | undefined {
  let best: MemberRow | undefined;
  for (const r of members) {
    if (r.member_id !== memberId || r.effective_from > month) continue;
    if (!best || r.effective_from >= best.effective_from) best = r;
  }
  return best;
}

/** 月 m に有効な契約（期間内） */
function activeContracts(contracts: readonly ContractRow[], month: YearMonth): ContractRow[] {
  return contracts.filter((c) => c.start_month <= month && month <= c.end_month);
}

/** チームの工数対象契約。課長は課配下チームの契約を見る */
function teamContracts(contracts: readonly ContractRow[], teamId: string, month: YearMonth): ContractRow[] {
  const leaf: Record<string, string[]> = {
    S11: ["T111", "T112"],
    S12: ["T121"],
    S21: ["T211", "T212"],
    S22: ["T221"],
  };
  const teams = leaf[teamId] ?? [teamId];
  return activeContracts(contracts, month).filter((c) => teams.includes(c.team_id));
}

interface GenOptions {
  seed: number;
  asOf: string;
  /** "full"（既定）= 基本シナリオ ＋ 実運用規模の部分（scripts/dummy-scale.ts）、"base" = 基本シナリオだけ */
  scale?: "full" | "base";
}

interface Generated {
  teams: TeamRow[];
  members: MemberRow[];
  rates: RateRow[];
  contracts: ContractRow[];
  mappings: MappingRow[];
  assignments: AssignmentRow[];
  outsidePlans: OutsidePlanRow[];
  targets: TargetRow[];
  holidays: Array<{ date: string; name: string }>;
  taskTypes: Array<{ task: string; category: string; group?: string; match?: string; note: string }>;
  /** 月ごとの作業時間 */
  worklogsByMonth: Map<YearMonth, Worklog[]>;
}

/** 契約の工数側表記を1つ選ぶ */
function pickNames(rng: Rng, c: ContractRow): { customer: string; project: string } {
  const v = worklogNamesFor(c);
  return { customer: rng.weighted(v.customers), project: rng.weighted(v.projects) };
}

/** 契約の月額（百万円単位）。工数の配分重みに使う */
function monthlyMillions(c: ContractRow): number {
  const n = monthCount(c.start_month, c.end_month);
  return c.total_amount / n / 1e6;
}

/** 個別に時間を付ける契約（通常の配分からは外す） */
const SPECIAL_CONTRACTS = new Set(["C009", "C010", "C012", "C013"]);

/** メンバーごとの「重点契約」。基本は契約の月額に比例（大きい契約ほど時間を使う） */
function focusWeights(contracts: readonly ContractRow[], m: MemberRow, month: YearMonth): Array<readonly [ContractRow, number]> {
  const cs = teamContracts(contracts, m.team_id, month);
  return cs.map((c) => {
    let w = monthlyMillions(c);
    if (SPECIAL_CONTRACTS.has(c.contract_id)) w = 0;
    // こもれび出版は M019 がほぼ専任。今年度は値下げ更新で予算を超える
    if (c.contract_id === "C008") w = m.member_id === "M019" ? 9 : 0.05;
    if (c.contract_id === "C015") w = m.member_id === "M019" ? 2.5 : 0.05;
    // 北斗建設の追加受注は異動してきた M020 が主担当
    if (c.contract_id === "C021") w = m.member_id === "M020" ? 6 : 0.4;
    return [c, w] as const;
  });
}

export function generate(opts: GenOptions): Generated {
  const rng = new Rng(opts.seed);
  const c = new FyCalendar(opts.asOf);
  const TEAMS = teamsOf(c);
  const MEMBERS = membersOf(c);
  const RATES = ratesOf(c);
  const CONTRACTS = contractsOf(c);
  const ASSIGNMENTS = assignmentsOf(c);
  const OUTSIDE_PLANS = outsidePlansOf(c);
  const OUTSIDE_WORK = outsideWorkOf(c);
  // 祝日は前々年度（3 年契約の開始）の初めから翌年度の終わりまで（将来開始の契約の月を含む）
  const holidays = allHolidays(c.year(-2, 4), c.year(1, 3));
  const holidaySet = new Set(holidays.map((h) => h.date));
  const worklogsByMonth = new Map<YearMonth, Worklog[]>();
  const push = (w: Worklog) => {
    const ym = ymOf(w.date);
    let arr = worklogsByMonth.get(ym);
    if (!arr) worklogsByMonth.set(ym, (arr = []));
    arr.push(w);
  };

  const memberIds = [...new Set(MEMBERS.map((m) => m.member_id))];
  const days = eachDay(c.d(-1, 4, 1), opts.asOf).filter((d) => {
    const wd = weekday(d);
    return wd !== 0 && wd !== 6 && !holidaySet.has(d);
  });

  for (const date of days) {
    const month = ymOf(date);
    for (const id of memberIds) {
      const m = memberAt(MEMBERS, id, month);
      if (!m) continue; // まだ入社していない
      if (m.title === "本部長" || m.title === "部長") continue; // 管理職は工数を付けない
      const isLeader = m.title === "課長";

      // 休暇（たまに丸1日休む）
      if (rng.chance(0.04)) continue;

      // 1日の総時間
      const total = isLeader ? rng.weighted([[2, 2], [3, 3], [4, 2]]) : rng.weighted([[6, 1], [6.5, 2], [7, 3], [7.5, 2], [8, 2]]);
      const own = focusWeights(CONTRACTS, m, month).filter(([, w]) => w > 0);
      if (own.length === 0) continue;

      const nSlots = isLeader ? rng.int(1, 2) : rng.int(1, 3);
      const hoursList = splitHours(rng, total, nSlots);
      for (const hours of hoursList) {
        let contract: ContractRow | undefined;
        // 他チームの契約への応援（約10%）
        if (!isLeader && rng.chance(0.1)) {
          const others = activeContracts(CONTRACTS, month)
            .filter((c) => c.team_id !== "" && c.team_id !== m.team_id && !SPECIAL_CONTRACTS.has(c.contract_id))
            .map((c) => [c, monthlyMillions(c)] as const);
          if (others.length > 0) contract = rng.weighted(others);
        }
        if (!contract) contract = rng.weighted(own);
        const names = pickNames(rng, contract);
        push({
          date,
          memberId: m.member_id,
          memberName: m.name,
          customerName: names.customer,
          projectName: names.project,
          task: rng.weighted(TASKS),
          hours,
        });
      }

      // 顧客名が空の社内作業（除外対象）: 5% の日に 0.5〜1.0h
      if (rng.chance(0.05)) {
        push({ date, memberId: m.member_id, memberName: m.name, customerName: "", projectName: "", task: "社内会議", hours: rng.pick([0.5, 1]) });
      }
      // 社内勉強会（ルール無し → 未紐付け）: 1.5% の日
      if (rng.chance(0.015)) {
        push({ date, memberId: m.member_id, memberName: m.name, customerName: "社内", projectName: "勉強会", task: "勉強会", hours: 1 });
      }
      // 主担当チーム未設定の契約（C009）: T121 の M016 と T221 の M024 が少しずつ
      if ((m.member_id === "M016" || m.member_id === "M024") && month >= c.m(0, 4) && rng.chance(0.5)) {
        const c9 = CONTRACTS.find((c) => c.contract_id === "C009");
        if (c9) {
          const names = pickNames(rng, c9);
          push({ date, memberId: m.member_id, memberName: m.name, customerName: names.customer, projectName: names.project, task: rng.weighted(TASKS), hours: rng.pick([1, 1.5, 2]) });
        }
      }
      // 少額契約（C013）: M016 が月に数回 0.25〜0.5h
      if (m.member_id === "M016" && month >= c.m(0, 4) && rng.chance(0.15)) {
        const c13 = CONTRACTS.find((c) => c.contract_id === "C013");
        if (c13) {
          const names = pickNames(rng, c13);
          push({ date, memberId: m.member_id, memberName: m.name, customerName: names.customer, projectName: names.project, task: "問い合わせ対応", hours: rng.pick([0.25, 0.5]) });
        }
      }
      // ルール無し: 営業支援の検討（M018、今年度 8〜10 月）
      if (m.member_id === "M018" && month >= c.m(0, 8) && month <= c.m(0, 10) && rng.chance(0.2)) {
        push({ date, memberId: m.member_id, memberName: m.name, customerName: NO_RULE_PAIRS[1].customer, projectName: NO_RULE_PAIRS[1].project, task: "調査", hours: rng.pick([1, 1.5, 2]) });
      }
      // 将来契約（C010）の準備作業（M013、今年度 10 月）→ 期間外で未紐付け
      if (m.member_id === "M013" && month === c.m(0, 10) && rng.chance(0.15)) {
        push({ date, memberId: m.member_id, memberName: m.name, customerName: "やまびこ通信株式会社", projectName: "ネットワーク監視", task: "導入準備", hours: 2 });
      }
    }

    // members.csv に無いメンバー（UNKNOWN_MEMBER）: 今年度 6〜8 月に C011 で稼働
    if (month >= c.m(0, 6) && month <= c.m(0, 8) && rng.chance(0.7)) {
      const c11 = CONTRACTS.find((c) => c.contract_id === "C011");
      if (c11) {
        const names = pickNames(rng, c11);
        push({ date, memberId: GHOST_MEMBER.id, memberName: GHOST_MEMBER.name, customerName: names.customer, projectName: names.project, task: "データ移行", hours: 4 });
      }
    }
  }

  // 契約外の作業（別の乱数列。本体の数値を変えない）
  const rngOutside = new Rng(opts.seed + 7919);
  for (const date of days) {
    const month = ymOf(date);
    for (const o of OUTSIDE_WORK) {
      if (month < o.from || month > o.to) continue;
      for (const id of o.memberIds) {
        const m = memberAt(MEMBERS, id, month);
        if (!m || !rngOutside.chance(o.p)) continue;
        const related = o.contractId ? CONTRACTS.find((x) => x.contract_id === o.contractId) : undefined;
        const names = related ? pickNames(rngOutside, related) : { customer: o.customer ?? "", project: o.project ?? "" };
        push({ date, memberId: m.member_id, memberName: m.name, customerName: names.customer, projectName: names.project, task: rngOutside.weighted(o.tasks), hours: rngOutside.pick(o.hours) });
      }
    }
  }

  // 固定のエッジケース行
  // hours = 0 の行（無視される）
  if (opts.asOf >= c.d(0, 5, 12)) {
    push({ date: c.d(0, 5, 12), memberId: "M014", memberName: "佐々木 美月", customerName: "株式会社ひまわり食品", projectName: "受発注システム保守", task: "問い合わせ対応", hours: 0 });
  }
  // 顧客名が空の契約内の作業（除外される。§4.2-1）。顧客名が空でも契約外（社内会議 = 会社業務）は除外しない（§50.2）
  if (opts.asOf >= c.d(0, 5, 13)) {
    push({ date: c.d(0, 5, 13), memberId: "M014", memberName: "佐々木 美月", customerName: "", projectName: "", task: "問い合わせ対応", hours: 1.5 });
  }

  // 先の日付まで登録した作業時間（SPEC §192 の見本。§178 で実績には入らない。乱数は使わない）:
  // M005 が今月の残りの営業日に勘定系周辺システム保守へ 8h ずつ（計画 0.3 より多くなり、リソース計画の「先の作業時間を取り込む」に出る）
  {
    const month = ymOf(opts.asOf);
    const [y, mo] = month.split("-").map(Number) as [number, number];
    const monthEnd = `${month}-${pad2(new Date(Date.UTC(y, mo, 0)).getUTCDate())}`;
    const m005 = memberAt(MEMBERS, "M005", month);
    if (m005 && opts.asOf < monthEnd) {
      for (const date of eachDay(opts.asOf, monthEnd)) {
        const wd = weekday(date);
        if (date === opts.asOf || wd === 0 || wd === 6 || holidaySet.has(date)) continue;
        push({ date, memberId: m005.member_id, memberName: m005.name, customerName: "みなと銀行株式会社", projectName: "勘定系周辺システム保守", task: "監視・運用", hours: 8 });
      }
    }
  }

  // 他部署の人のヘルプ（§72。別の乱数列。基本シナリオの数値は変わらない）
  const HELP_MEMBERS = helpMembersOf(c);
  const rngHelp = new Rng(opts.seed + 104729);
  for (const date of days) {
    const month = ymOf(date);
    for (const h of helpWorkOf(c)) {
      if (month < h.from || month > h.to || !rngHelp.chance(h.p)) continue;
      const m = memberAt(HELP_MEMBERS, h.memberId, month);
      const ct = CONTRACTS.find((x) => x.contract_id === h.contractId);
      if (!m || !ct) continue;
      const names = pickNames(rngHelp, ct);
      push({ date, memberId: m.member_id, memberName: m.name, customerName: names.customer, projectName: names.project, task: h.task, hours: rngHelp.pick(h.hours) });
    }
  }

  // 実運用規模の部分（別の乱数列・別のメンバーと契約。基本シナリオの数値は変わらない）
  const out = { teams: [...TEAMS], members: [...MEMBERS, ...HELP_MEMBERS], rates: [...RATES], contracts: [...CONTRACTS], mappings: [...MAPPINGS], assignments: [...ASSIGNMENTS], outsidePlans: [...OUTSIDE_PLANS], taskTypes: [...TASK_TYPES] };
  if ((opts.scale ?? "full") === "full") {
    const x = generateScale({ seed: opts.seed, asOf: opts.asOf, cal: c, days, baseRates: RATES });
    out.teams.push(...x.teams);
    out.members.push(...x.members);
    out.rates.push(...x.rates);
    out.contracts.push(...x.contracts);
    out.mappings.push(...x.mappings);
    out.assignments.push(...x.assignments);
    out.outsidePlans.push(...x.outsidePlans);
    out.taskTypes.push(...x.taskTypes);
    for (const w of x.worklogs) push(w);
    // 終了した案件への作業（SPEC §157 のベルの見本）: デモの利用者 M016 が、今年度 10 月 14 日以降の最初の営業日に、更新なしで終わった C107 に 1.5h（乱数は使わない）
    const endedDay = days.find((d) => ymOf(d) === c.m(0, 10) && d.slice(8) >= "14");
    const m016 = memberAt(MEMBERS, "M016", c.m(0, 10));
    if (endedDay && m016) push({ date: endedDay, memberId: m016.member_id, memberName: m016.name, customerName: "南ヶ丘県", projectName: "防災情報システム運用", task: "監視・運用", hours: 1.5 });
  }

  // 月内は日付→メンバー→顧客順に並べて安定させる
  for (const [ym, rows] of worklogsByMonth) worklogsByMonth.set(ym, sortWorklogs(rows));

  return { ...out, targets: targetsOf(c), holidays, worklogsByMonth };
}

// ---------------------------------------------------------------------------
// 書き出し
// ---------------------------------------------------------------------------

function csv<T extends object>(rows: T[], columns: Array<keyof T & string>): string {
  return csvFormat(rows as unknown as Array<Record<string, string | number>>, columns) + "\n";
}

/** 変更者・変更日（§56）の例: 今年度に始まる行は開始の前月 25 日（基準日より後なら基準日）に入れた体。前年度以前に始まる行は記録が始まる前に入れた体で空欄 */
/** 変更者は GitLab のユーザー名。M001〜M003 の gitlab_username と同じにして、画面では氏名で出す（§117） */
const STAMP_USERS = ["sato.k", "suzuki.a", "takahashi.m"];
function withStamps<T extends { start_month: YearMonth }>(rows: readonly T[], asOf: string): Array<T & { updated_by: string; updated_at: string }> {
  const fyStart = new FyCalendar(asOf).m(0, 4);
  return rows.map((r, i) => {
    if (r.start_month < fyStart) return { ...r, updated_by: "", updated_at: "" };
    const [y, m] = r.start_month.split("-").map(Number) as [number, number];
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    const at = `${prev}-25` < asOf ? `${prev}-25` : asOf;
    return { ...r, updated_by: STAMP_USERS[i % STAMP_USERS.length] as string, updated_at: at };
  });
}

/** 目標の変更者・変更日（§56・§63）の例: 年度の始まる前月 25 日（基準日より後なら基準日）に入れた体 */
function withTargetStamps<T>(rows: readonly T[], asOf: string): Array<T & { updated_by: string; updated_at: string }> {
  const fyStart = new FyCalendar(asOf).m(0, 4);
  const [y] = fyStart.split("-").map(Number) as [number];
  const at = `${y}-03-25` < asOf ? `${y}-03-25` : asOf;
  return rows.map((r, i) => ({ ...r, updated_by: STAMP_USERS[(i + 1) % STAMP_USERS.length] as string, updated_at: at }));
}

export interface ExpenseRow {
  contract_id: string;
  expense_type: string;
  start_date: string;
  end_date: string;
  amount: number;
  vendor: string;
  note: string;
}

/**
 * 工数以外の費用（§198）の見本。日付は基準日の年度からの相対（C011・C002 は今年度の案件）。
 *  - C011 外注費: 年度の予算枠（期間で按分）に対し、過去の 2 件と今日より先の 1 件（発注済み）
 *  - C011 部材費: 予算枠を超える実績（枠を超える見込み）
 *  - C011 ライセンス費: 予算枠の無い突発の費用（予定外）を期間で按分
 *  - C002 外注費: 予算枠の中の 1 件
 */
export function dummyExpenses(asOf: string): { budgets: ExpenseRow[]; actuals: ExpenseRow[] } {
  const c = new FyCalendar(asOf);
  const fyEnd = c.d(0, 3, 31);
  const row = (contract_id: string, expense_type: string, start_date: string, end_date: string, amount: number, vendor: string, note: string): ExpenseRow => ({ contract_id, expense_type, start_date, end_date, amount, vendor, note });
  return {
    budgets: [
      row("C011", "外注費", c.d(0, 4, 1), fyEnd, 6000000, "", "分析作業の一部を外注"),
      row("C011", "部材費", c.d(0, 7, 10), "", 1200000, "", "検証用機器"),
      row("C002", "外注費", c.d(0, 4, 1), fyEnd, 2400000, "", ""),
    ],
    actuals: [
      row("C011", "外注費", c.d(0, 5, 20), "", 1500000, "みどりデータ工房", ""),
      row("C011", "外注費", c.d(0, 8, 20), "", 1800000, "みどりデータ工房", ""),
      row("C011", "外注費", c.d(0, 1, 20), "", 2000000, "みどりデータ工房", "発注済み"),
      row("C011", "部材費", c.d(0, 7, 10), "", 1450000, "あおぞら電機", "検証用機器（追加分を含む）"),
      row("C011", "ライセンス費", c.d(0, 6, 1), fyEnd, 960000, "", "障害対応で急きょ追加"),
      row("C002", "外注費", c.d(0, 9, 15), "", 800000, "", ""),
    ],
  };
}

/** 正式な案件ID を入れない（未照合のまま保留する）案件の例（§98）。C009 は同じ案件名の候補あり、C021 は候補なし */
export const DUMMY_UNLINKED_CONTRACTS: ReadonlySet<string> = new Set(["C009", "C021"]);

/** 正式な案件の一覧にだけある案件の例（契約マスタに未登録。§98） */
const DUMMY_EXTRA_PROJECTS = [
  { customer_name: "やまびこ通信", project_name: "監視基盤更改" },
  { customer_name: "つばめ運輸", project_name: "倉庫連携システム保守" },
];

/**
 * 正式な案件の一覧（§98）。同じ顧客名・案件名の案件（更新の前後）は同じ正式な案件ID（PJ-0001 から出てきた順）。
 * DUMMY_UNLINKED_CONTRACTS の案件には ID を入れない（C009 の案件は一覧にあるので候補として出る）
 */
export function dummyProjects(contracts: readonly ContractRow[]): { contracts: Array<ContractRow & { project_id: string }>; projects: Array<{ project_id: string; customer_name: string; project_name: string }> } {
  const ids = new Map<string, string>();
  const projects: Array<{ project_id: string; customer_name: string; project_name: string }> = [];
  const idOf = (customer: string, project: string): string => {
    const key = `${customer}\u0000${project}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = `PJ-${String(ids.size + 1).padStart(4, "0")}`;
      ids.set(key, id);
      projects.push({ project_id: id, customer_name: customer, project_name: project });
    }
    return id;
  };
  const out = contracts.map((c) => {
    if (c.contract_id === "C021") return { ...c, project_id: "" };
    const id = idOf(c.customer_name, c.project_name);
    return { ...c, project_id: DUMMY_UNLINKED_CONTRACTS.has(c.contract_id) ? "" : id };
  });
  for (const p of DUMMY_EXTRA_PROJECTS) idOf(p.customer_name, p.project_name);
  return { contracts: out, projects };
}

/**
 * 契約書の場所（§180。contracts.csv の document_path）の見本。架空のファイルサーバー（円記号・日本語・空白入りのパス）と、
 * 予約されたドメイン（example.com）の URL。ほかの案件は空（未登録）
 */
const DUMMY_DOCUMENT_PATHS: Readonly<Record<string, string>> = {
  C001: "\\\\fileserver\\contracts\\青葉物流\\倉庫管理システム保守 契約書.pdf",
  C002: "\\\\fileserver\\contracts\\青葉物流",
  C011: "https://example.com/contracts/data-platform",
};

/** 原価試算表の場所（§193。contracts.csv の cost_estimate_path）の見本。ファイル・フォルダ・URL の 3 通り。ほかの案件は空 */
const DUMMY_COST_ESTIMATE_PATHS: Readonly<Record<string, string>> = {
  C001: "\\\\fileserver\\estimates\\青葉物流\\倉庫管理システム保守 原価試算表.xlsx",
  C003: "\\\\fileserver\\estimates\\みなと銀行",
  C011: "https://example.com/estimates/data-platform",
};

/** 案件の行に契約書の場所（§180）と原価試算表の場所（§193）を足す。見本の無い案件は空 */
export function withDocumentPaths<T extends ContractRow>(contracts: readonly T[]): Array<T & { document_path: string; cost_estimate_path: string }> {
  return contracts.map((c) => ({ ...c, document_path: DUMMY_DOCUMENT_PATHS[c.contract_id] ?? "", cost_estimate_path: DUMMY_COST_ESTIMATE_PATHS[c.contract_id] ?? "" }));
}

/**
 * 営業の利益（§199。contracts.csv の profit_amount）の見本。契約総額の 10・20・30% を千円単位で切り捨て、
 * 4 件に 1 件は空（未登録＝0）にする。予実超過（予算 − 利益 を超える）と赤字見込みの両方が出るように率を回す
 */
export function withProfitAmounts<T extends ContractRow>(contracts: readonly T[]): Array<T & { profit_amount: string }> {
  const rates = [0.2, 0.1, 0.3, 0];
  return contracts.map((c, i) => {
    const rate = rates[i % rates.length] as number;
    return { ...c, profit_amount: rate > 0 ? String(Math.floor((c.total_amount * rate) / 1000) * 1000) : "" };
  });
}

/** 担当チームを空にして顧客の既定（§103.6）を使う案件の例。顧客の既定は元の担当チームと同じなので数字は変わらない */
const DUMMY_TEAM_FROM_CUSTOMER = new Set(["C114"]);

/**
 * 顧客の既定の担当チーム（§103.6。data/customer-teams.csv）。顧客ごとに、いちばん後に始まる案件の担当チーム。
 * 担当チーム未設定の例（C009 など。DUMMY_TEAM_FROM_CUSTOMER 以外で team_id が空の案件）の顧客は入れない（未設定のまま残す）。
 * 並びは顧客名の符号位置順（ロケールに依らない）
 */
export function dummyCustomerTeams<T extends ContractRow>(contracts: readonly T[]): { contracts: T[]; customerTeams: Array<{ customer_name: string; team_id: string; note: string }> } {
  const unset = new Set(contracts.filter((c) => c.team_id === "").map((c) => c.customer_name));
  const latest = new Map<string, T>();
  const teams = new Map<string, Set<string>>();
  for (const c of contracts) {
    if (c.team_id === "" || unset.has(c.customer_name)) continue;
    const cur = latest.get(c.customer_name);
    if (cur === undefined || c.start_month > cur.start_month || (c.start_month === cur.start_month && c.contract_id > cur.contract_id)) latest.set(c.customer_name, c);
    const set = teams.get(c.customer_name) ?? new Set<string>();
    set.add(c.team_id);
    teams.set(c.customer_name, set);
  }
  const customerTeams = [...latest.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => ({ customer_name: name, team_id: latest.get(name)!.team_id, note: (teams.get(name)?.size ?? 0) > 1 ? "案件により他のチームも担当" : "" }));
  const def = new Map(customerTeams.map((r) => [r.customer_name, r.team_id]));
  const out = contracts.map((c) => (DUMMY_TEAM_FROM_CUSTOMER.has(c.contract_id) && def.get(c.customer_name) === c.team_id ? { ...c, team_id: "" } : c));
  return { contracts: out, customerTeams };
}

export interface WriteOptions extends GenOptions {
  outDir: string;
}

/** 生成して outDir 以下に書き出す。戻り値は件数の要約 */
export function writeDummy(opts: WriteOptions): { members: number; contracts: number; worklogRows: number; months: number } {
  const g = generate(opts);
  const out = opts.outDir;
  mkdirSync(join(out, "masters"), { recursive: true });
  mkdirSync(join(out, "worklogs"), { recursive: true });

  const pj = dummyProjects(g.contracts);
  const ct = dummyCustomerTeams(pj.contracts);
  writeFileSync(join(out, "contracts.csv"), csv(
      withProfitAmounts(withDocumentPaths(ct.contracts)).map((r) => ({ ...r, ...contractDateCells({ startMonth: r.start_month, endMonth: r.end_month, ...(r.start_date ? { startDate: r.start_date } : {}), ...(r.end_date ? { endDate: r.end_date } : {}) }) })),
      // 契約期間は開始日・終了日（§181）
      ["contract_id", "project_id", "customer_name", "project_name", "team_id", "start_date", "end_date", "total_amount", "profit_amount", "note", "document_path", "cost_estimate_path"],
    ));
  writeFileSync(join(out, "projects.csv"), csv(pj.projects, ["project_id", "customer_name", "project_name"]));
  writeFileSync(join(out, "customer-teams.csv"), csv(ct.customerTeams, ["customer_name", "team_id", "note"]));
  // 環境の設定（§175）: 作業時間の登録先と、ほかのシステムへのリンクの見本（予約された example.com）
  writeFileSync(join(out, "settings.csv"), csv([{ key: "worklog_entry_url", value: "https://example.com/worktime" }, { key: "links", value: "勤怠 https://example.com/attendance\n案件管理 https://example.com/projects" }], ["key", "value"]));
  // 工数以外の費用（§198）: 予算枠のある種類・枠を超える種類・予定外の種類・今日より先の日付の実績・期間で按分する行
  const ex = dummyExpenses(opts.asOf);
  const expenseColumns = ["contract_id", "expense_type", "start_date", "end_date", "amount", "vendor", "note", "updated_by", "updated_at"] as Array<keyof ExpenseRow | "updated_by" | "updated_at">;
  writeFileSync(join(out, "expense-budgets.csv"), csv(withTargetStamps(ex.budgets, opts.asOf), expenseColumns));
  // 実績は日付の日（今日より先の日付は今日）に入れた体
  writeFileSync(join(out, "expenses.csv"), csv(ex.actuals.map((r, i) => ({ ...r, updated_by: STAMP_USERS[i % STAMP_USERS.length] as string, updated_at: r.start_date < opts.asOf ? r.start_date : opts.asOf })), expenseColumns));
  writeFileSync(join(out, "mapping.csv"), csv(g.mappings, ["worklog_customer_name", "worklog_project_name", "contract_id", "task_include", "task_code", "start_month", "end_month"]));
  writeFileSync(join(out, "assignments.csv"), csv(withStamps(g.assignments, opts.asOf), ["member_id", "contract_id", "start_month", "end_month", "allocation", "updated_by", "updated_at"]));
  writeFileSync(join(out, "outside-plans.csv"), csv(withStamps(g.outsidePlans, opts.asOf), ["member_id", "type", "start_month", "end_month", "person_months", "note", "updated_by", "updated_at"]));
  writeFileSync(join(out, "targets.csv"), csv(withTargetStamps(g.targets, opts.asOf), ["target_type", "target_id", "end_month", "remaining_rate", "start_month", "note", "updated_by", "updated_at"]));
  // holidays.csv は Excel で保存した体で BOM 付き
  writeFileSync(join(out, "holidays.csv"), "﻿" + csv(g.holidays, ["date", "name"]));
  writeFileSync(join(out, "masters", "teams.csv"), csv(g.teams, ["team_id", "name", "parent_team_id", "effective_from", "level", "leader_member_id"]));
  writeFileSync(join(out, "masters", "members.csv"), csv(g.members, ["member_id", "name", "kind", "title", "division", "department", "section", "team_id", "effective_from", "status", "effective_date", "gitlab_username"]));
  writeFileSync(join(out, "masters", "rates.csv"), csv(g.rates, ["key", "hourly_rate", "effective_from"]));
  writeFileSync(join(out, "task-types.csv"), csv(g.taskTypes, ["task", "category", "group", "match", "note"]));

  // 既存の月次ファイルを消してから書く（asOf を戻したときに古い月が残らないように）
  const wlDir = join(out, "worklogs");
  for (const f of readdirSync(wlDir)) {
    if (/^\d{4}-\d{2}\.csv$/.test(f)) unlinkSync(join(wlDir, f));
  }
  let rows = 0;
  const months = [...g.worklogsByMonth.keys()].sort();
  for (const ym of months) {
    const list = g.worklogsByMonth.get(ym) ?? [];
    rows += list.length;
    writeFileSync(join(wlDir, `${ym}.csv`), formatWorklogCsv(list));
  }
  const meta = { fetchedAt: `${opts.asOf}T09:00:00+09:00`, adapter: "dummy", seed: opts.seed, asOf: opts.asOf };
  writeFileSync(join(wlDir, "_meta.json"), JSON.stringify(meta, null, 2) + "\n");

  return { members: new Set(g.members.map((m) => m.member_id)).size, contracts: g.contracts.length, worklogRows: rows, months: months.length };
}

/** 月範囲の作業時間だけ返す（dummy アダプタ用） */
export function generateWorklogs(opts: GenOptions & { from: YearMonth; to: YearMonth }): Worklog[] {
  const g = generate(opts);
  const out: Worklog[] = [];
  for (const ym of [...g.worklogsByMonth.keys()].sort()) {
    if (ym < opts.from || ym > opts.to) continue;
    out.push(...(g.worklogsByMonth.get(ym) ?? []));
  }
  return out;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseArgs(argv: string[]): WriteOptions {
  const opts: WriteOptions = { seed: 42, asOf: resolveAsOf(), outDir: "data" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if ((a === "--seed" || a === "-s") && v !== undefined) {
      opts.seed = Number(v);
      i++;
    } else if (a === "--asOf" && v !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`--asOf は YYYY-MM-DD 形式で指定してください: ${v}`);
      opts.asOf = v;
      i++;
    } else if (a === "--base-only") {
      opts.scale = "base";
    } else if (a === "--out" && v !== undefined) {
      opts.outDir = v;
      i++;
    } else if (a !== undefined && /^\d+$/.test(a) && opts.seed === 42) {
      opts.seed = Number(a); // 位置引数の seed
    }
  }
  if (!Number.isFinite(opts.seed)) throw new Error("--seed は整数で指定してください");
  return opts;
}

const isMain = process.argv[1] !== undefined && existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const summary = writeDummy(opts);
  console.log(`ダミーデータを ${opts.outDir}/ に生成しました (seed=${opts.seed}, asOf=${opts.asOf})`);
  console.log(`  メンバー ${summary.members} 人 / 契約 ${summary.contracts} 件 / 作業時間 ${summary.worklogRows} 行 (${summary.months} か月)`);
}
