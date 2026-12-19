/**
 * data/ 配下の CSV と config.json を読み、計算コアの parseDataset に渡す（Node 側専用）
 *
 * - 文字コードは自動判定（UTF-8 / UTF-8 BOM / Shift_JIS）
 * - data/worklogs/ が無い・空でも落とさず、作業時間 0 件として扱う
 * - data/worklogs/_meta.json の fetchedAt を worklogFetchedAt に入れる
 * - 取り込みの失敗の記録（_meta.json・_members-meta.json・_projects-meta.json の lastFailure。§87・§98）を fetchFailures に入れる
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDataset, type DatasetFiles, type ParsedDataset } from "../../src/core/csv.js";
import type { Config } from "../../src/core/types.js";
import { readTextAuto } from "./encoding.js";
import { readFetchFailures } from "./fetch-status.js";
import { resolveAsOf } from "./inputs.js";

/**
 * data/ 配下のファイル配置（docs/DATA.md）。キーは parseDataset に渡す DatasetFiles の項目名。
 * 新しいデータのファイルはここと DatasetFiles（src/core/csv.ts）に足せば、ビルド・検証で読み込まれる（docs/EXTENDING.md）
 */
export const DATA_FILES = {
  contracts: "data/contracts.csv",
  mapping: "data/mapping.csv",
  assignments: "data/assignments.csv",
  teams: "data/masters/teams.csv",
  members: "data/masters/members.csv",
  rates: "data/masters/rates.csv",
  holidays: "data/holidays.csv",
  taskTypes: "data/task-types.csv",
  outsidePlans: "data/outside-plans.csv",
  targets: "data/targets.csv",
  projectAliases: "data/project-aliases.csv",
  projects: "data/projects.csv",
  customerTeams: "data/customer-teams.csv",
  settings: "data/settings.csv",
  expenseBudgets: "data/expense-budgets.csv",
  expenses: "data/expenses.csv",
} as const satisfies Partial<Record<keyof DatasetFiles, string>>;
export type DataFileKey = keyof typeof DATA_FILES;

export interface WorklogMeta {
  fetchedAt?: string;
  adapter?: string;
  [k: string]: unknown;
}

/** config.json を読む */
export function loadConfig(rootDir: string): Config {
  const text = readTextAuto(join(rootDir, "config.json"));
  return JSON.parse(text) as Config;
}

/** 作業時間ディレクトリ（config.worklogSource.csv.path、既定 data/worklogs） */
export function worklogDir(rootDir: string, config: Config): string {
  return join(rootDir, config.worklogSource.csv?.path || "data/worklogs");
}

/** data/worklogs/YYYY-MM.csv を月順に列挙する（ディレクトリが無ければ空）。拡張子の大文字小文字は問わない */
export function listWorklogFiles(dir: string): Array<{ month: string; path: string; name: string }> {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.csv$/i.test(f))
    .sort()
    .map((f) => ({ month: f.slice(0, 7), path: join(dir, f), name: f }));
}

/** 作業時間のフォルダの CSV のうち、名前が YYYY-MM.csv でないため読まないもの（「2026-10 (1).csv」など） */
export function skippedWorklogFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.csv$/i.test(f) && !/^\d{4}-\d{2}\.csv$/i.test(f))
    .sort();
}

/** _meta.json を読む（無ければ空オブジェクト） */
export function readWorklogMeta(dir: string): WorklogMeta {
  const p = join(dir, "_meta.json");
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf-8").replace(/^\uFEFF/, "")) as WorklogMeta;
  } catch {
    return {};
  }
}

/** 1ファイルを読む。無ければ空文字（parseDataset 側で列欠落エラーになる） */
function readOrEmpty(path: string): string {
  return existsSync(path) ? readTextAuto(path) : "";
}

/** data/ 一式を読み込んで DatasetFiles にする（parseDataset の入力） */
export function readDatasetFiles(rootDir: string): DatasetFiles {
  const config = loadConfig(rootDir);
  const dir = worklogDir(rootDir, config);
  const listed = listWorklogFiles(dir);
  const worklogs = listed.map((f) => readTextAuto(f.path));
  const meta = readWorklogMeta(dir);
  // data/ の CSV（DATA_FILES の全部）。無いファイルは空文字: 必須のファイルは parseDataset が列の欠落で知らせ、
  // 省略可のファイル（task-types §30.1・outside-plans §36・targets §63・project-aliases §97・projects §98・customer-teams §103・expense-budgets / expenses §198）は「なし」になる
  const csvTexts = Object.fromEntries(Object.entries(DATA_FILES).map(([key, path]) => [key, readOrEmpty(join(rootDir, path))])) as Record<DataFileKey, string>;
  const files: DatasetFiles = {
    config,
    ...csvTexts,
    worklogs,
    worklogNames: listed.map((f) => f.name),
    skippedWorklogFiles: skippedWorklogFiles(dir),
  };
  if (typeof meta.fetchedAt === "string" && meta.fetchedAt !== "") files.worklogFetchedAt = meta.fetchedAt;
  // 前回の取り込みの失敗（§87）。データ確認画面の検証結果に警告として出す
  const failures = readFetchFailures(rootDir, join(dir, "_meta.json"));
  if (failures.length > 0) files.fetchFailures = failures;
  return files;
}

/** data/ 一式を読み込み、計算コアで Dataset に変換する（作業時間の中身の点検は計算基準日まで。§178） */
export function loadDataset(rootDir: string): ParsedDataset {
  return parseDataset(readDatasetFiles(rootDir), { asOf: resolveAsOf() });
}
