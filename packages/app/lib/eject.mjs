// プロジェクトをパッケージから切り離す（yojitsu-navi eject。SPEC §210）。Node の標準モジュールだけを使う
//
// init・update で作ったプロジェクトを、このパッケージに頼らず自分たちで保守するリポジトリにする:
//   - 配っていなかったテスト一式・変更の決まり（dev/）と、保守の手引き・見本のデータでテストを動かす仕組み（own/・sample/）を足す
//   - パッケージで導入・更新する前提の説明・仕組み・記録（.yojitsu-navi.json・LICENSE・公開の手順など）を外す
//   - 名前（--name）・画面に出す名前（--title）を付け替える
//   - 最後に、パッケージで導入した前提の言い回しが残っていないかを全ファイルで確かめる（findTraces）
// data/・config.json・.npmrc・vendor/ は読まず、変えない。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, sep } from "node:path";
import { BACKUP_DIR, CliError, LOCAL_CI_FILE, LOG_DIR, MANIFEST, readSample, readTemplate } from "./project.mjs";
import { CHANGELOG, parseChangelog, versionsBetween } from "./changelog.mjs";
import { userPackageJson } from "./template-files.mjs";
import { EDITS, GLOBAL_EDITS, REMOVE_FILES, SPEC_DROP_SECTIONS } from "./eject-edits.mjs";

const posix = (p) => p.split(sep).join("/");

/** 切り離した後の、前のバックアップの置き場（git には入れない） */
export const OLD_BACKUP_DIR = ".backup-old";
/** 見本のデータでテストを動かす作業用の写し（scripts/test-sample.mjs。git には入れない） */
export const TEST_WORK_DIR = ".test-work";
/** 見本のデータの置き場（切り離したプロジェクトの中） */
export const SAMPLE_IN_PROJECT = "tests/sample";

/**
 * 切り離した時点（あとで新しい版を取り込んだときはその版）の、プログラムの各ファイルの記録。
 * 新しい版を取り込むとき（eject-update）に、プロジェクトで直したファイルを見分けるのに使う。
 * パッケージの名前は入れない（版・付け替えた名前・ファイルごとの中身の指紋だけ）
 */
export const BASE_RECORD = ".base-files.json";
/** 取り込みでプロジェクトの変更とぶつかったファイルの、新しい版の中身の置き場（git には入れない） */
export const INCOMING_DIR = ".incoming";

/** 取り込みで扱わないファイル（本番のデータと設定・依存のキャッシュ・プロジェクトで書き継ぐ変更履歴） */
export function isProjectOwned(path) {
  return path === "config.json" || path.startsWith("data/") || path === ".npmrc" || path === LOCAL_CI_FILE || path.startsWith("vendor/") || path === CHANGELOG || path === BASE_RECORD;
}

const lf = (buf) => (isBinary(buf) ? buf : Buffer.from(buf.toString("utf-8").replace(/\r\n/g, "\n"), "utf-8"));
/** 中身の指紋（改行の違いは無視する） */
export const fingerprint = (buf) => createHash("sha256").update(lf(buf)).digest("hex").slice(0, 20);

/** 中身を読まない・変えないファイル（本番のデータと設定、依存のキャッシュ、外部のライセンス文） */
export function isUntouched(path) {
  return path === "config.json" || path.startsWith("data/") || path === ".npmrc" || path.startsWith("vendor/") || path.startsWith(`${SAMPLE_IN_PROJECT}/`) || path === "src/fonts/OFL.txt";
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

/**
 * 文書の中の目印を処理する。
 *   <!-- pkg:start --> 〜 <!-- pkg:end -->   パッケージで導入・更新するときだけの説明。切り離すと消す
 *   <!-- own:start 〜 own:end -->            切り離した後だけの説明（コメントの中に書いておく）。切り離すと本文にする。
 *                                            コメントが途中で閉じないよう、中の「-->」（図の矢印）は「--\>」と書いておく
 */
export function applyMarkers(text) {
  return text
    .replace(/[ \t]*<!-- pkg:start -->[\s\S]*?<!-- pkg:end -->[ \t]*\n?/g, "")
    .replace(/[ \t]*<!-- own:start[ \t]*\n([\s\S]*?)[ \t]*own:end -->[ \t]*\n?/g, (_, body) => body.replaceAll("--\\>", "-->"));
}

/** 仕様書の節（## N. 見出し 〜 次の ## の前）を、番号だけ残して中身を外す（ほかの節・コメントからの §N の参照が切れないように） */
export function dropSpecSections(text, numbers) {
  const drop = new Set(numbers);
  const out = [];
  let skipping = false;
  for (const line of text.split("\n")) {
    const m = /^## (\d+)\./.exec(line);
    if (m) {
      skipping = drop.has(Number(m[1]));
      if (skipping) {
        out.push(`## ${m[1]}. （欠番）`, "", "今は使っていない仕組みの節です。番号だけ残しています。", "");
        continue;
      }
    } else if (/^# /.test(line)) skipping = false;
    if (!skipping) out.push(line);
  }
  return out.join("\n");
}

/** どのファイルにも当てる言い換え（パッケージと対になる側の呼び方・レビューの呼び方） */
export function scrubWording(text) {
  return text
    .replaceAll("導入先", "運用環境")
    .replaceAll("利用環境", "運用環境")
    .replace(/Pull Request/g, "MR")
    .replace(/(?<![A-Za-z0-9_])PR(?![A-Za-z0-9_])/g, "MR");
}

/** 名前の付け替え。保存のキー（yojitsu-navi:…）は、ブラウザに覚えた設定・トークンが使えなくなるので変えない */
export function rename(text, o) {
  let out = text.replaceAll("yojitsu-navi-site", o.name ?? "yojitsu-navi");
  if (o.name && o.name !== "yojitsu-navi") out = out.replace(/yojitsu-navi(?!:)/g, o.name);
  if (o.title && o.title !== "予実ナビ") out = out.replaceAll("予実ナビ", o.title);
  return out;
}

/**
 * 1 つのファイルの中身を、切り離した後の形にする
 * @param {string} path プロジェクトからの相対パス（/ 区切り）
 * @param {string} text
 * @param {{ name?: string, title?: string }} o
 * @returns {{ text: string, missed: string[] }} missed は当たらなかった置き換え（プロジェクトで変えていたなど）
 */
export function transformFile(path, text, o = {}) {
  const missed = [];
  let out = text;
  if (path.endsWith(".md")) out = applyMarkers(out);
  if (path === "docs/SPEC.md") out = dropSpecSections(out, SPEC_DROP_SECTIONS);
  for (const [from, to] of EDITS[path] ?? []) {
    if (typeof from === "string") {
      if (!out.includes(from)) missed.push(from);
      else out = out.replaceAll(from, to);
    } else {
      from.lastIndex = 0;
      if (!from.test(out)) missed.push(String(from));
      from.lastIndex = 0;
      out = out.replace(from, to);
    }
  }
  for (const [from, to] of GLOBAL_EDITS) out = out.replaceAll(from, to);
  out = scrubWording(out);
  if (path === ".gitignore") out = ownGitignore(out);
  if (path === "package.json") out = ownPackageJson(out, o);
  else if (path === "package-lock.json") out = ownPackageLock(out, o);
  else out = rename(out, o);
  return { text: out, missed };
}

/** .gitignore: パッケージの組み立て用の行・コマンドの置き場の行を外し、切り離した後の置き場を足す */
export function ownGitignore(text) {
  const lines = text.split("\n").filter((l) => !l.startsWith("packages/") && l !== `${BACKUP_DIR}/` && l !== `${LOG_DIR}/` && l !== `${OLD_BACKUP_DIR}/` && l !== `${TEST_WORK_DIR}/` && l !== `${INCOMING_DIR}/`);
  const mark = lines.findIndex((l) => /^# .*で足したもの（yojitsu-navi update はこの下の行を残します）$/.test(l));
  const own = mark >= 0 ? lines.splice(mark).slice(1) : [];
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.push(...own.filter((l) => l !== "" && l !== `${INCOMING_DIR}/`), `${TEST_WORK_DIR}/`, `${OLD_BACKUP_DIR}/`, `${INCOMING_DIR}/`);
  return `${lines.join("\n")}\n`;
}

/** package.json: 名前・ライセンス・テストのコマンド（アプリ本体のテストは見本のデータの写しで動かす） */
export function ownPackageJson(text, o = {}) {
  // 組み立て・公開のためのコマンドを外す（init・update で入れた package.json ではもう外れている）
  const pkg = JSON.parse(userPackageJson(text));
  pkg.name = o.name ?? "yojitsu-navi";
  pkg.private = true;
  pkg.license = "UNLICENSED";
  if (o.title && typeof pkg.description === "string") pkg.description = pkg.description.replaceAll("予実ナビ", o.title);
  const scripts = {};
  for (const [k, v] of Object.entries(pkg.scripts ?? {})) {
    if (k === "test") {
      scripts.test = "node scripts/test-sample.mjs unit";
      scripts["test:e2e"] = "node scripts/test-sample.mjs e2e";
      scripts["test:e2e:smoke"] = "node scripts/test-sample.mjs e2e --grep @smoke";
      scripts["test:ci"] = "node scripts/test-sample.mjs ci";
      scripts["test:sample"] = "node scripts/test-sample.mjs";
    } else if (!["test:watch", "test:e2e", "test:e2e:smoke", "test:ci", "test:sample"].includes(k)) scripts[k] = v;
  }
  pkg.scripts = scripts;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** package-lock.json: 名前とライセンスを package.json に合わせる（依存の項目は変えない） */
export function ownPackageLock(text, o = {}) {
  const lock = JSON.parse(text);
  lock.name = o.name ?? "yojitsu-navi";
  if (lock.packages?.[""]) {
    lock.packages[""].name = lock.name;
    lock.packages[""].license = "UNLICENSED";
  }
  return `${JSON.stringify(lock, null, 2)}\n`;
}

/** パッケージで導入した前提の言い回し（切り離した後のファイルに残っていたら知らせる） */
export const TRACES = [
  /yojitsu-navi (?:init|update|upgrade|migrate-[a-z]+|reset-data|check|gitlab-setup|eject)\b/,
  /npx yojitsu-navi/,
  /(?<!registry\.)npmjs/,
  /[Gg]it[Hh]ub/,
  /npm パッケージ/,
  /(?<![A-Za-z0-9_])MIT(?![A-Za-z0-9_])/,
  /Codex|Claude|Anthropic/,
  /導入先|開発元|利用環境/,
  /trusted publishing/,
  /\.yojitsu-navi\.json/,
  /yojitsu-navi-site/,
  /packages\/app/,
  /app:(?:build|pack)|version:bump|publish-npm/,
  /Pull Request|(?<![A-Za-z0-9_])PR(?![A-Za-z0-9_])/,
  /パッケージの(?:公開|版)|公開前に済ませ/,
  /<!-- (?:pkg|own):/,
];

/** 確かめの対象にしないファイル（依存の一覧は外部のパッケージの情報そのもの） */
const isTraceExempt = (path) => isUntouched(path) || path === "package-lock.json";

/**
 * 残っている言い回しを探す
 * @returns {{ path: string, line: number, text: string }[]}
 */
export function findTraces(path, text, o = {}) {
  if (isTraceExempt(path)) return [];
  const patterns = [...TRACES];
  if (o.name && o.name !== "yojitsu-navi") patterns.push(/yojitsu-navi(?!:)/);
  if (o.title && o.title !== "予実ナビ") patterns.push(/予実ナビ/);
  const out = [];
  text.split("\n").forEach((l, i) => {
    if (patterns.some((p) => p.test(l))) out.push({ path, line: i + 1, text: l.trim().slice(0, 160) });
  });
  return out;
}

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout ?? "" };
}

function walk(root) {
  const out = [];
  const go = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) go(abs);
      else out.push(abs);
    }
  };
  if (existsSync(root)) go(root);
  return out;
}

/** パッケージの dev/・own/ のファイル（プロジェクトでのパス → パッケージ内の実パス）。_gitignore は .gitignore に戻す */
function bundle(dir) {
  const files = new Map();
  for (const abs of walk(dir)) files.set(posix(relative(dir, abs)).replace(/(^|\/)_gitignore$/, "$1.gitignore"), abs);
  return files;
}

const NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const TITLE_NG = /["'`\\<>&${}\u0000-\u001f]/;

/**
 * パッケージの中身だけから作る、切り離した後のプログラムのファイル一式（プロジェクトで変えた分は入らない）。
 * 切り離すときは記録（BASE_RECORD）の元に、新しい版を取り込むときは取り込む中身にする
 * @param {{ pkgDir: string, version: string, name?: string, title?: string }} o
 * @returns {{ files: Map<string, Buffer>, missed: { path: string, from: string }[] }}
 */
export function baseline(o) {
  const { pkgDir, version } = o;
  const names = { name: o.name, title: o.title };
  const sample = readSample(pkgDir);
  if (!sample.size || !existsSync(join(pkgDir, "dev"))) throw new CliError("このパッケージには見本のデータ・テスト一式が入っていません（依存込みでないパッケージで実行してください）");
  const template = readTemplate(join(pkgDir, "template"));
  const sources = new Map([...template, ...bundle(join(pkgDir, "dev")), ...bundle(join(pkgDir, "own"))]);
  for (const [f, abs] of sample) sources.set(`${SAMPLE_IN_PROJECT}/${f}`, abs);
  const files = new Map();
  const missed = [];
  for (const [f, abs] of sources) {
    if (REMOVE_FILES.includes(f) || f === MANIFEST || isProjectOwned(f)) continue;
    const r = ejectedContent(f, readFileSync(abs), names, version);
    files.set(f, r.buf);
    for (const m of r.missed) missed.push({ path: f, from: m });
  }
  if (template.has("config.json")) files.set(`${SAMPLE_IN_PROJECT}/config.json`, Buffer.from(rename(readFileSync(template.get("config.json"), "utf-8"), names), "utf-8"));
  return { files: new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1))), missed };
}

/** 1 つのファイルの、切り離した後の中身（読まない・変えないファイルとバイナリはそのまま） */
function ejectedContent(f, buf, names, version) {
  if (isUntouched(f) || isBinary(buf)) return { buf, missed: [] };
  const r = transformFile(f, buf.toString("utf-8").replace(/\r\n/g, "\n"), { ...names, version });
  return { buf: Buffer.from(r.text.replaceAll("{{version}}", version), "utf-8"), missed: r.missed };
}

/** 記録（BASE_RECORD）の中身 */
function recordText(version, names, files) {
  const rec = { version };
  if (names.name && names.name !== "yojitsu-navi") rec.name = names.name;
  if (names.title && names.title !== "予実ナビ") rec.title = names.title;
  rec.files = Object.fromEntries([...files].map(([f, buf]) => [f, fingerprint(buf)]));
  return `${JSON.stringify(rec, null, 1)}\n`;
}

function assertNames(o) {
  if (o.name !== undefined && !NAME_RE.test(o.name)) throw new CliError("--name は英小文字で始まる、英小文字・数字・ハイフンの名前にしてください（例 budget-board）");
  if (o.title !== undefined && !o.title.trim()) throw new CliError("--title のあとに画面に出す名前を書いてください");
  // ソースの文字列・HTML・Markdown にそのまま入るので、区切りになる文字は受け付けない
  if (o.title !== undefined && TITLE_NG.test(o.title)) throw new CliError("--title に使えない文字があります（引用符 \" ' `、\\、< > & $ { }、改行は使えません）");
}

/** コミットしていない変更があれば止める（--log の書き出し先は数えない）。返す: 数えないパス */
function assertClean(dir, o) {
  const repo = git(dir, ["rev-parse", "--is-inside-work-tree"]).out.trim() === "true";
  const skip = (o.exclude ?? []).map((p) => posix(relative(dir, p))).filter((p) => p && !p.startsWith("..") && !/^[A-Za-z]:/.test(p));
  if (repo && !o.force && !o.dryRun) {
    const dirty = git(dir, ["status", "--porcelain", "--untracked-files=all", "--", ".", ...skip.map((p) => `:(exclude,literal)${p}`)]).out.trim();
    if (dirty) throw new CliError("コミットしていない変更があります。コミットするか取り消してから実行してください（--dry-run なら変えずに確かめられます）");
  }
  return { repo, skip };
}

function writeFiles(dir, plan) {
  for (const [f, buf] of plan) {
    const to = join(dir, f);
    if (buf === null) rmSync(to, { force: true });
    else {
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, buf);
    }
  }
  // 空になったフォルダを消す
  for (const [f, buf] of plan) {
    if (buf !== null) continue;
    let d = dirname(join(dir, f));
    while (d.startsWith(dir) && d !== dir && existsSync(d) && statSync(d).isDirectory() && readdirSync(d).length === 0) {
      rmSync(d, { recursive: true, force: true });
      d = dirname(d);
    }
  }
}

/**
 * 切り離す
 * @param {{ pkgDir: string, version: string, dir: string, name?: string, title?: string, dryRun?: boolean, force?: boolean, exclude?: string[], log: (s: string) => void, detail?: (s: string) => void }} o
 */
export function eject(o) {
  const { pkgDir, version, dir, log } = o;
  const detail = o.detail ?? log;
  const manifestPath = join(dir, MANIFEST);
  if (!existsSync(manifestPath)) throw new CliError(`${dir} に ${MANIFEST} がありません。yojitsu-navi init で作ったプロジェクトのフォルダで実行してください（切り離した後のプロジェクトでは、もう実行する必要はありません）`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8").replace(/^\uFEFF/, ""));
  if (manifest.version !== version && !o.force) throw new CliError(`プロジェクトは ${manifest.version}、このコマンドは ${version} です。先に yojitsu-navi upgrade でこの版にしてから実行してください`);
  assertNames(o);
  const { repo, skip } = assertClean(dir, o);
  const names = { name: o.name, title: o.title?.trim() };

  // 1. 今のプロジェクトのファイル ＋ 足すファイル → 切り離した後の中身（メモリの中で作り、確かめてから書く）
  const listed = repo ? git(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).out.split("\0").filter(Boolean) : walk(dir).map((abs) => posix(relative(dir, abs)));
  const current = listed.filter((f) => f !== MANIFEST && !skip.includes(f) && !f.startsWith(".git/") && !f.startsWith("node_modules/") && existsSync(join(dir, f)));
  /** @type {Map<string, Buffer | null>} null は消す */
  const plan = new Map();
  const added = [];
  const sources = new Map(current.map((f) => [f, join(dir, f)]));
  for (const [f, abs] of [...bundle(join(pkgDir, "dev")), ...bundle(join(pkgDir, "own"))]) {
    if (!sources.has(f)) added.push(f);
    sources.set(f, abs);
  }
  // 見本のデータと設定（アプリ本体のテストはこれで動かす）
  const sample = readSample(pkgDir);
  if (!sample.size) throw new CliError("このパッケージには見本のデータが入っていません（依存込みでないパッケージで実行してください）");
  for (const [f, abs] of sample) {
    const to = `${SAMPLE_IN_PROJECT}/${f}`;
    if (!sources.has(to)) added.push(to);
    sources.set(to, abs);
  }
  const sampleConfig = readTemplate(join(pkgDir, "template")).get("config.json");
  if (sampleConfig) {
    if (!sources.has(`${SAMPLE_IN_PROJECT}/config.json`)) added.push(`${SAMPLE_IN_PROJECT}/config.json`);
    sources.set(`${SAMPLE_IN_PROJECT}/config.json`, sampleConfig);
  }

  const missed = [];
  const changed = [];
  const removed = [];
  for (const [f, abs] of sources) {
    if (REMOVE_FILES.includes(f)) {
      if (current.includes(f)) {
        plan.set(f, null);
        removed.push(f);
      }
      continue;
    }
    const buf = readFileSync(abs);
    const isNew = !current.includes(f) || abs !== join(dir, f);
    if (f === `${SAMPLE_IN_PROJECT}/config.json`) {
      // 見本の設定は名前だけ付け替える（テストの期待値と合わせる）
      plan.set(f, Buffer.from(rename(buf.toString("utf-8"), names), "utf-8"));
      continue;
    }
    if (isUntouched(f) || isBinary(buf)) {
      if (isNew) plan.set(f, buf);
      continue;
    }
    const before = buf.toString("utf-8");
    const r = transformFile(f, before.replace(/\r\n/g, "\n"), { ...names, version });
    const after = r.text.replaceAll("{{version}}", version);
    for (const m of r.missed) missed.push({ path: f, from: m });
    if (isNew || after !== before.replace(/\r\n/g, "\n")) {
      plan.set(f, Buffer.from(after, "utf-8"));
      if (!isNew) changed.push(f);
    }
  }

  // あとで新しい版を取り込むときのための記録（パッケージの中身だけから作る。プロジェクトで変えていた分は「変えたファイル」として残る）
  plan.set(BASE_RECORD, Buffer.from(recordText(version, names, baseline({ pkgDir, version, ...names }).files), "utf-8"));

  // 2. 残っている言い回しを確かめる（変えなかったファイルも見る）
  const traces = [];
  for (const [f, abs] of sources) {
    if (plan.get(f) === null || REMOVE_FILES.includes(f)) continue;
    const buf = plan.get(f) ?? readFileSync(abs);
    if (isBinary(buf)) continue;
    traces.push(...findTraces(f, buf.toString("utf-8"), names));
  }

  log(`切り離し${o.dryRun ? "の確かめ（何も変えていません）" : ""}: 足す ${added.length} ファイル・書き換える ${changed.length} ファイル・消す ${removed.length} ファイル`);
  for (const f of removed) detail(`  消す: ${f}`);
  for (const f of changed) detail(`  書き換える: ${f}`);
  if (missed.length) {
    log(`置き換える元の文が見つからなかった箇所が ${missed.length} 件あります（プロジェクトで変えたファイルなど。下の「残っている言い回し」に出ていなければ問題ありません）`);
    for (const m of missed) detail(`  ${m.path}: ${m.from.slice(0, 80)}`);
  }
  if (traces.length) {
    log(`パッケージで導入した前提の言い回しが ${traces.length} 行に残っています（手で直してください）:`);
    for (const t of traces) log(`  ${t.path}:${t.line}: ${t.text}`);
  } else log("パッケージで導入した前提の言い回しは残っていません（data/・config.json・依存の一覧は見ていません）");

  if (o.dryRun) return { added, changed, removed, missed, traces, applied: false };

  // 3. 書く
  writeFiles(dir, plan);
  rmSync(manifestPath, { force: true });
  rmSync(join(dir, LOG_DIR), { recursive: true, force: true });
  if (existsSync(join(dir, BACKUP_DIR)) && !existsSync(join(dir, OLD_BACKUP_DIR))) renameSync(join(dir, BACKUP_DIR), join(dir, OLD_BACKUP_DIR));

  log("");
  log("次に行うこと（詳しくは docs/MAINTENANCE.md）:");
  log("  1. npm ci");
  log("  2. npm run check        （型・本番のデータの検証・見本のデータでのテスト）");
  log("  3. git add -A してコミットし、いつもの手順（マージリクエスト）で既定ブランチに入れる");
  log("  4. このコマンドはもう要りません（npm uninstall -g yojitsu-navi）。以後の変更はこのリポジトリの中で行います");
  log(`     あとでパッケージの新しい版の変更を入れたくなったら、その版の yojitsu-navi eject-update で取り込めます（${BASE_RECORD} を消さないでください）`);
  if (existsSync(join(dir, OLD_BACKUP_DIR))) log(`  前のバックアップは ${OLD_BACKUP_DIR}/ に移しました（git には入りません。要らなければ消してください）`);
  log(`  ${LOCAL_CI_FILE}・.npmrc・config.json・data/ は変えていません`);
  return { added, changed, removed, missed, traces, applied: true };
}

/** 新しい版までの変更履歴（切り離した後の言い回しにしたもの。プロジェクトの変更履歴に写す元） */
function notesBetween(pkgDir, from, to, names) {
  const path = readTemplate(join(pkgDir, "template")).get(CHANGELOG);
  if (!path) return "";
  const out = [];
  for (const e of versionsBetween(parseChangelog(readFileSync(path, "utf-8")), from, to).reverse()) {
    out.push(`## ${e.version}`, "");
    for (const [h, lines] of e.sections) if (lines.length) out.push(`### ${h}`, "", ...lines, "");
  }
  if (!out.length) return "";
  let text = out.join("\n");
  for (const [a, b] of GLOBAL_EDITS) text = text.replaceAll(a, b);
  return `${rename(scrubWording(text), names)}\n`;
}

/**
 * 切り離したプロジェクトに、パッケージの新しい版の変更を取り込む（yojitsu-navi eject-update。SPEC §212）
 *
 * 記録（BASE_RECORD）の指紋と比べて、プロジェクトで変えていないファイルだけを新しい版の中身にする。
 * プロジェクトで変えたファイルは変えず、新しい版の中身を INCOMING_DIR/ に置いて知らせる（人が見て写す）。
 * 本番のデータと設定・プロジェクトで書き継ぐ変更履歴は扱わない。コミットしない。
 * @param {{ pkgDir: string, version: string, dir: string, dryRun?: boolean, force?: boolean, exclude?: string[], log: (s: string) => void, detail?: (s: string) => void }} o
 */
export function ejectUpdate(o) {
  const { pkgDir, version, dir, log } = o;
  const detail = o.detail ?? log;
  const recordPath = join(dir, BASE_RECORD);
  if (existsSync(join(dir, MANIFEST))) throw new CliError(`${dir} はまだ切り離していないプロジェクトです。新しい版にするには yojitsu-navi upgrade を使ってください`);
  if (!existsSync(recordPath)) throw new CliError(`${dir} に ${BASE_RECORD} がありません。yojitsu-navi eject で切り離したプロジェクトのフォルダで実行してください`);
  let record;
  try {
    record = JSON.parse(readFileSync(recordPath, "utf-8").replace(/^\uFEFF/, ""));
  } catch {
    throw new CliError(`${BASE_RECORD} を読めません（JSON の形になっていません）`);
  }
  if (typeof record?.version !== "string" || typeof record.files !== "object" || record.files === null) throw new CliError(`${BASE_RECORD} の形が違います（version と files が要ります）`);
  const names = { name: record.name, title: record.title };
  assertNames(names);
  if (record.version === version && !o.force) {
    log(`このプロジェクトはもう ${version} の中身です。取り込むものはありません`);
    return { updated: [], added: [], removed: [], kept: [], traces: [], applied: false };
  }
  // 前の取り込みで見比べ終えていない中身を消さない（記録は進んでいるので、消すと作り直せない）
  const left = walk(join(dir, INCOMING_DIR));
  if (left.length && !o.dryRun) throw new CliError(`前の取り込みの ${INCOMING_DIR}/ が残っています（${left.length} ファイル）。要る変更を写し終えてから ${INCOMING_DIR}/ を消し、もう一度実行してください`);
  const { skip } = assertClean(dir, o);
  const next = baseline({ pkgDir, version, ...names }).files;

  /** @type {Map<string, Buffer | null>} null は消す */
  const plan = new Map();
  /** @type {Map<string, Buffer>} プロジェクトの変更とぶつかったファイルの、新しい版の中身 */
  const incoming = new Map();
  const updated = [];
  const added = [];
  const removed = [];
  /** @type {{ path: string, why: string }[]} */
  const kept = [];
  // 同じ場所がフォルダになっていたら、プロジェクトで変えたものとして扱う（読まない・上書きしない）
  const isDir = (f) => existsSync(join(dir, f)) && !statSync(join(dir, f)).isFile();
  const read = (f) => (existsSync(join(dir, f)) && !isDir(f) ? readFileSync(join(dir, f)) : null);
  for (const f of new Set([...Object.keys(record.files), ...next.keys()])) {
    if (isProjectOwned(f) || skip.includes(f)) continue;
    const was = record.files[f];
    const buf = next.get(f);
    const dirHere = isDir(f);
    const cur = read(f);
    const curPrint = dirHere ? "(フォルダ)" : cur && fingerprint(cur);
    if (!buf) {
      // 新しい版で無くなったファイル
      if (!cur) continue;
      if (curPrint === was) {
        plan.set(f, null);
        removed.push(f);
      } else kept.push({ path: f, why: "新しい版では無くなったファイル（プロジェクトで変えてあるので消していません）" });
      continue;
    }
    const now = fingerprint(buf);
    if (curPrint === now || now === was) continue; // もう同じ中身・新しい版で変わっていない（プロジェクトの今の中身のまま）
    if (dirHere) {
      incoming.set(f, buf);
      kept.push({ path: f, why: "プロジェクトで同じ場所をフォルダにしてあります（新しい版ではファイルです）" });
    } else if (!cur && !was) {
      plan.set(f, buf);
      added.push(f);
    } else if (cur && curPrint === was) {
      plan.set(f, buf);
      updated.push(f);
    } else {
      incoming.set(f, buf);
      kept.push({ path: f, why: !cur ? "プロジェクトで消したファイル（新しい版で変わりました）" : !was ? "プロジェクトで足したファイルと同じ名前のファイルが新しい版に入りました" : "プロジェクトで変えたファイル（新しい版でも変わりました）" });
    }
  }
  plan.set(BASE_RECORD, Buffer.from(recordText(version, names, next), "utf-8"));
  const notes = notesBetween(pkgDir, record.version, version, names);

  const traces = [];
  for (const [f, buf] of [...plan, ...incoming]) if (buf && f !== BASE_RECORD && !isBinary(buf)) traces.push(...findTraces(f, buf.toString("utf-8"), names));
  traces.push(...findTraces(CHANGELOG, notes, names));

  log(`${record.version} → ${version} の取り込み${o.dryRun ? "の確かめ（何も変えていません）" : ""}: 書き換える ${updated.length} ファイル・足す ${added.length} ファイル・消す ${removed.length} ファイル・そのままにする ${kept.length} ファイル`);
  for (const f of removed) detail(`  消す: ${f}`);
  for (const f of added) detail(`  足す: ${f}`);
  for (const f of updated) detail(`  書き換える: ${f}`);
  if (kept.length) {
    log(`プロジェクトで変えてあるので、そのままにしたファイル（新しい版の中身は ${INCOMING_DIR}/ の同じ場所に置きます。見比べて、要る変更を手で写してください）:`);
    for (const k of kept) log(`  ${k.path}: ${k.why}`);
  }
  if (traces.length) {
    log(`パッケージで導入した前提の言い回しが ${traces.length} 行に入っています（手で直してください）:`);
    for (const t of traces) log(`  ${t.path}:${t.line}: ${t.text}`);
  }
  const result = { updated, added, removed, kept, traces };
  if (o.dryRun) return { ...result, applied: false };

  writeFiles(dir, plan);
  writeFiles(join(dir, INCOMING_DIR), incoming);
  if (notes) writeFiles(join(dir, INCOMING_DIR), new Map([[CHANGELOG, Buffer.from(notes, "utf-8")]]));

  log("");
  log("次に行うこと:");
  let n = 1;
  if (kept.length) log(`  ${n++}. そのままにしたファイルを ${INCOMING_DIR}/ の中身と見比べ、要る変更を写す（package.json・package-lock.json がぶつかったら、依存の版を写してから npm install）`);
  if (notes) log(`  ${n++}. ${INCOMING_DIR}/${CHANGELOG}（この取り込みで入る変更）を読み、要る行を ${CHANGELOG} に写す（パッケージで導入したプロジェクト向けの行は写さない）`);
  log(`  ${n++}. npm ci`);
  log(`  ${n++}. npm run check        （型・本番のデータの検証・見本のデータでのテスト）`);
  log(`  ${n++}. ${INCOMING_DIR}/ を消し（git には入りません）、git add -A してコミットし、いつもの手順（マージリクエスト）で既定ブランチに入れる`);
  return { ...result, applied: true };
}
