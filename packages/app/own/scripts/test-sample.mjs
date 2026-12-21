// アプリ本体のテストを、見本のデータ（tests/sample/）で動かす（docs/MAINTENANCE.md「テスト」）。
//
// このリポジトリの data/ と config.json は本番のものなので、テストの期待値（件数・金額）とは合わない。
// そこで作業用の写し（.test-work/。git には入れない）を作り、そこだけ data/ と config.json を見本に入れ替えてテストを動かす。
// 本番の data/・config.json は読むだけで、書き換えない。
//
//   node scripts/test-sample.mjs unit [vitest の引数…]   型チェック ＋ unit / property / integration / fuzz（npm run test）
//   node scripts/test-sample.mjs e2e [playwright の引数…] 画面の E2E（npm run test:e2e。例: -- --grep @smoke）
//   node scripts/test-sample.mjs ci                       CI の test ジョブ用（npm run test:ci。unit と同じで、結果を test-results/junit.xml にも出す）
//   node scripts/test-sample.mjs sync                     写しを作るだけ（中で npm run dev して見本のデータの画面を見るとき）
//
// Windows・Linux のどちらでも動く（Node の標準モジュールだけを使う）。
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORK = join(ROOT, ".test-work");
const SAMPLE = join(ROOT, "tests", "sample");
/** 写しの中に残すもの（依存・ビルドの結果とキャッシュ・テストの結果・写しの git）。ほかは毎回作り直す */
const KEEP = new Set(["node_modules", "dist", ".observablehq", "test-results", ".git"]);

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...options });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

/** git が管理する・これから管理するファイル（除外設定に当たらないもの） */
function projectFiles() {
  const r = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error("git ls-files に失敗しました。git のリポジトリの中で実行してください");
  return r.stdout.split("\0").filter(Boolean);
}

function copyTree(from, to) {
  for (const name of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, name.name);
    const b = join(to, name.name);
    if (name.isDirectory()) copyTree(a, b);
    else {
      mkdirSync(dirname(b), { recursive: true });
      cpSync(a, b);
    }
  }
}

/** 作業用の写しを作る（プログラムは今のフォルダのもの、data/ と config.json は見本） */
function sync() {
  if (!existsSync(join(SAMPLE, "config.json")) || !existsSync(join(SAMPLE, "data"))) throw new Error("tests/sample/ に見本のデータ（config.json・data/）がありません");
  if (!existsSync(join(ROOT, "node_modules"))) throw new Error("node_modules がありません。先に npm ci を実行してください");
  mkdirSync(WORK, { recursive: true });
  for (const name of readdirSync(WORK)) if (!KEEP.has(name)) rmSync(join(WORK, name), { recursive: true, force: true });
  for (const f of projectFiles()) {
    // 本番のデータ・設定・接続の設定は写さない。見本そのもの（tests/sample/）も写しの中には要らない
    if (f === "config.json" || f.startsWith("data/") || f === ".npmrc" || f.startsWith("tests/sample/") || f.startsWith("vendor/")) continue;
    if (f === "node_modules" || f.startsWith("node_modules/") || f.startsWith(".test-work/")) continue;
    const from = join(ROOT, f);
    if (!existsSync(from) || !lstatSync(from).isFile()) continue;
    mkdirSync(dirname(join(WORK, f)), { recursive: true });
    cpSync(from, join(WORK, f));
  }
  cpSync(join(SAMPLE, "config.json"), join(WORK, "config.json"));
  copyTree(join(SAMPLE, "data"), join(WORK, "data"));
  // 依存は今のフォルダのものをそのまま使う（Windows は管理者権限の要らない junction）
  const nm = join(WORK, "node_modules");
  let linked = false;
  try {
    linked = lstatSync(nm).isSymbolicLink() || existsSync(nm);
  } catch {
    linked = false;
  }
  if (!linked) symlinkSync(join(ROOT, "node_modules"), nm, "junction");
  // git が管理するファイルの一覧を読むテストがあるので、写しも git のリポジトリにする（作者の設定は写しの中だけ）
  const git = (args) => spawnSync("git", args, { cwd: WORK, encoding: "utf-8" });
  if (!existsSync(join(WORK, ".git"))) {
    git(["init", "-q"]);
    git(["config", "user.name", "test-sample"]);
    git(["config", "user.email", "test-sample@example.invalid"]);
    git(["config", "core.autocrlf", "false"]);
  }
  git(["add", "-A"]);
  git(["commit", "-q", "--allow-empty", "-m", "test-sample"]);
}

const bin = (name) => join(WORK, "node_modules", name);
const node = (script, args, env = {}) => run(process.execPath, [script, ...args], { cwd: WORK, env: { ...process.env, ...env } });

function unit(args) {
  const tsc = node(bin("typescript/bin/tsc"), ["-p", "tsconfig.json", "--noEmit"]);
  if (tsc !== 0) return tsc;
  return node(bin("vitest/vitest.mjs"), ["run", ...args]);
}

function main(argv) {
  const [mode = "unit", ...rest] = argv;
  const args = rest[0] === "--" ? rest.slice(1) : rest;
  if (!["unit", "e2e", "ci", "sync"].includes(mode)) {
    console.error("使い方: node scripts/test-sample.mjs unit|e2e|ci|sync [引数…]");
    return 2;
  }
  sync();
  console.log(`[test-sample] 見本のデータの写しを ${WORK} に作りました`);
  if (mode === "sync") return 0;
  if (mode === "unit") return unit(args);
  if (mode === "ci") return unit(["--reporter=default", "--reporter=junit", `--outputFile=${join(ROOT, "test-results", "junit.xml")}`, ...args]);
  return node(bin("@playwright/test/cli.js"), ["test", "-c", "tests/e2e/playwright.config.ts", ...args]);
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (e) {
  console.error(`[test-sample] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
