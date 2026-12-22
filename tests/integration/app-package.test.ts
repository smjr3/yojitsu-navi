/**
 * npm パッケージ yojitsu-navi（SPEC §44・§84。パッケージはこれ 1 つ）
 * - npm run app:build が通り、パッケージに入るのは bin・lib・dist・template・sample・dev・own・README だけ（依存なし）
 * - template はリポジトリのファイル一式（.github/ を除く）。個人・会社の情報と接続先を含まない
 * - init: フォルダ・.gitignore・記録（.yojitsu-navi.json）・接続先（config.json と git remote）・最初のコミット
 * - update: data/ と config.json を変えない・消えたファイルを消す・プロジェクトで変えたファイルがあれば止まる（--dry-run・--overwrite・--keep-local）・
 *   上書き前のファイルをバックアップ・ブランチにコミット
 * - 計算コア（import して使う部分。SPEC §43・§84）: dist/core の公開 API が src/core と同じ・src/core が読むのは src/core と src/i18n だけ・
 *   別プロジェクトから Node で読み込めて NodeNext で型が解決できる
 * （同じパッケージを組み立てるので 1 ファイルにまとめる。ファイルを分けると並行で build-app が走り、template を消し合う）
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { npmCommand } from "../../scripts/lib/npm.mjs";
import { runAsync, runOk, scaled } from "../test-env.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as src from "../../src/core/index.js";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { sjis } from "../unit/sjis-helper.js";

const ROOT = join(__dirname, "..", "..");
const PKG = join(ROOT, "packages", "app");
const pkgJson = JSON.parse(readFileSync(join(PKG, "package.json"), "utf-8"));
const rootJson = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
let app: any;
let tpl: any;
let work = "";
let consumer = "";
const logs: string[] = [];
const log = (s: string) => logs.push(s);
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
/** npm pack --dry-run の中身（重いので beforeAll で 1 回だけ作り、2 つのテストで使う） */
let packed: string[] = [];

beforeAll(async () => {
  // 組み立てと npm pack は重い（Windows では 1 分を超えることがある）ので、待つ間も Vitest のワーカーを止めない形で動かす（tests/test-env.ts）
  await runOk(process.execPath, [join(ROOT, "scripts", "build-app.mjs")], { cwd: ROOT });
  const [npmCmd, npmArgs] = npmCommand(["pack", "--dry-run", "--json", "--ignore-scripts"]);
  packed = JSON.parse(await runOk(npmCmd, npmArgs, { cwd: PKG }))[0].files.map((f: { path: string }) => f.path);
  app = await import(pathToFileURL(join(PKG, "lib", "project.mjs")).href);
  tpl = await import(pathToFileURL(join(PKG, "lib", "template-files.mjs")).href);
  work = mkdtempSync(join(tmpdir(), "yojitsu-app-"));
  // コミットする人の設定が無い環境（CI）でも動くように
  Object.assign(process.env, { GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.local", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.local" });
  // 動かす PC の git の設定に左右されないように（Git for Windows の既定 core.autocrlf=true・長いパス・コミットの署名）
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "core.autocrlf",
    GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.longpaths",
    GIT_CONFIG_VALUE_1: "true",
    GIT_CONFIG_KEY_2: "commit.gpgsign",
    GIT_CONFIG_VALUE_2: "false",
  });
  // 計算コアを import する別プロジェクトを再現する（node_modules/yojitsu-navi → packages/app）
  consumer = join(work, "consumer");
  mkdirSync(join(consumer, "node_modules"), { recursive: true });
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));
  // Windows は管理者権限なしでシンボリックリンクを作れないので、ジャンクションにする
  symlinkSync(PKG, join(consumer, "node_modules", "yojitsu-navi"), process.platform === "win32" ? "junction" : "dir");
}, scaled(180_000));

afterAll(() => {
  // Windows はウイルス対策の検査などでファイルが一時的に使用中になり、消せないことがあるので待って何度か試す
  if (work) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, scaled(60_000));

/** 小さな偽のパッケージ（update の確認用）。files は template に置くファイル */
function fakePackage(name: string, version: string, files: Record<string, string>, withDeps = false, sample: Record<string, string> = {}): string {
  const dir = join(work, name);
  for (const [f, body] of Object.entries(sample)) {
    mkdirSync(join(dir, "sample", f, ".."), { recursive: true });
    writeFileSync(join(dir, "sample", f), body);
  }
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(dir, "template", f, ".."), { recursive: true });
    writeFileSync(join(dir, "template", f), body);
  }
  if (withDeps) {
    mkdirSync(join(dir, "deps", "npm-cache"), { recursive: true });
    writeFileSync(join(dir, "deps", "npm-cache", "index"), version);
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
  return dir;
}

const CONFIG = (extra = "") => `{\n  "a": 1,${extra}\n  "masterEdit": { "gitlab": { "apiBaseUrl": "", "projectId": "" } }\n}\n`;

describe("パッケージの中身", () => {
  it("名前・版・依存なし・個人の情報なし", () => {
    expect(pkgJson.name).toBe("yojitsu-navi");
    expect(pkgJson.version).toBe(rootJson.version);
    expect(pkgJson.dependencies ?? {}).toEqual({});
    expect(pkgJson.bin).toEqual({ "yojitsu-navi": "bin/yojitsu-navi.mjs" });
    for (const k of ["author", "homepage", "bugs", "publishConfig"]) expect(pkgJson[k]).toBeUndefined();
    // repository は npm の trusted publishing の必須条件なので、このリポジトリの URL だけを入れる（SPEC §121）
    expect(pkgJson.repository).toEqual({ type: "git", url: expect.stringMatching(/^git\+https:\/\/github\.com\/[^/]+\/yojitsu-navi\.git$/) });
  });

  it("入るのは bin・lib・dist・template・sample・dev・own・README・LICENSE だけで、利用環境に配るファイルが揃っている", () => {
    const files = packed;
    // dev・own は切り離すとき（eject）に足すもの（SPEC §210）
    expect(files.filter((f) => !/^(bin|lib|dist|template|sample|dev|own)\//.test(f) && !["README.md", "LICENSE", "package.json"].includes(f))).toEqual([]);
    for (const f of ["LICENSE", "bin/yojitsu-navi.mjs", "lib/project.mjs", "dist/gitlab-setup.mjs", "template/package.json", "template/package-lock.json", "template/.gitlab-ci.yml", "template/_gitignore", "template/config.json", "template/src/index.md", "template/data/contracts.csv", "template/docs/DEPLOY_GITLAB.md"]) {
      expect(files).toContain(f);
    }
    expect(files.some((f) => f.startsWith("template/.github/") || f.includes("node_modules/") || f.startsWith("deps/"))).toBe(false);
    // git が管理するファイルのうち利用環境に配るもの（SPEC §93）がすべて入っている。data/ はサンプル（sample/）に、サンプルを除いたものが template に
    const tests = tpl.testClosure(ROOT);
    const tracked = git(ROOT, "ls-files").split("\n").filter((f) => f && existsSync(join(ROOT, f)) && tpl.isShipped(f, tests));
    const inPkg = new Set(files.filter((f) => f.startsWith("template/")).map((f) => f.slice("template/".length).replace(/(^|\/)_gitignore$/, "$1.gitignore")));
    const inSample = new Set(files.filter((f) => f.startsWith("sample/")).map((f) => f.slice("sample/".length)));
    expect(tracked.filter((f) => !f.startsWith("data/") && !inPkg.has(f))).toEqual([]);
    expect(tracked.filter((f) => f.startsWith("data/") && !inSample.has(f))).toEqual([]);
    expect([...inSample].filter((f) => !f.startsWith("data/"))).toEqual([]);
  });

  it("開発元だけで使うファイル・テストは配らない。テストは運用に要るもの（取り込み・データ検証・CI）だけ（SPEC §93）", () => {
    const t = packed.filter((f) => f.startsWith("template/")).map((f) => f.slice("template/".length));
    for (const dev of ["CLAUDE.md", "CONTRIBUTING.md", "scripts/build-app.mjs", "scripts/check-publish.mjs", "scripts/ci/publish-npm.mjs", "tests/integration/app-package.test.ts", "tests/integration/dummy-data.test.ts", "tests/unit/perf.test.ts", "tests/unit/members.perf.test.ts"]) {
      expect(t).not.toContain(dev);
    }
    expect(t.filter((f) => /^(packages|tests\/(e2e|fuzz|property))\//.test(f))).toEqual([]);
    const shippedTests = t.filter((f) => /\.test\.ts$/.test(f)).sort();
    expect(shippedTests).toEqual([...tpl.USER_TESTS].sort());
    expect(t).toContain("tests/test-env.ts");
    expect(t.filter((f) => f.startsWith("tests/fixtures/project/data/")).length).toBeGreaterThan(5);
    // 配るテストは本番の config.json・data/ を読まない（設定はテストの中、データは tests/fixtures/）
    for (const f of shippedTests) {
      const text = readFileSync(join(PKG, "template", f), "utf-8");
      expect(text, f).not.toMatch(/\b(REPO|ROOT)\b\s*,\s*["'](config\.json|data)/);
      expect(text, f).not.toMatch(/["']\.\.\/\.\.\/(config\.json|data\/)/);
    }
    // 開発元だけの npm scripts は外す（中で使うファイルを配らないので）
    const scripts = JSON.parse(readFileSync(join(PKG, "template", "package.json"), "utf-8")).scripts;
    for (const s of tpl.DEV_SCRIPTS) expect(scripts[s]).toBeUndefined();
    // 外した scripts をほかの scripts から呼ばない（npm run check の check:authors は開発元だけ。SPEC §151）
    for (const [k, v] of Object.entries(scripts as Record<string, string>)) for (const s of tpl.DEV_SCRIPTS) expect(v, k).not.toContain(`npm run ${s}`);
    expect(scripts.check).toBe(rootJson.scripts.check.replace("npm run check:authors && ", ""));
    expect(scripts.test).toBe(rootJson.scripts.test);
  });

  it("data/ はサンプルを除いた空のもの（見出しの行だけ。祝日・作業種類はそのまま）。サンプルは sample/ にある", () => {
    const tplData = packed.filter((f) => f.startsWith("template/data/"));
    expect(tplData.some((f) => f.startsWith("template/data/worklogs/"))).toBe(false);
    for (const f of tplData) {
      const path = f.slice("template/".length);
      const body = readFileSync(join(PKG, f), "utf-8");
      if (tpl.STARTER_DATA_KEEP.has(path)) expect(body).toBe(readFileSync(join(ROOT, path), "utf-8"));
      else expect(body.trimEnd().split("\n"), path).toHaveLength(1);
    }
    expect(packed).toContain("template/data/masters/members.csv");
    expect(packed.filter((f) => f.startsWith("sample/data/worklogs/")).length).toBeGreaterThan(10);
  });

  it("利用環境に配るテストと型チェックは、配るファイルだけで通る", async () => {
    const tplDir = join(PKG, "template");
    // 依存はリポジトリの node_modules（template の親をたどって見つかる）を使う
    await runOk(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", join(tplDir, "tsconfig.json"), "--noEmit"], { cwd: tplDir });
    const out = await runOk(process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--root", tplDir], { cwd: tplDir, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VITEST"))), VITEST_MAX_FORKS: "2", NO_COLOR: "1" } });
    // eslint-disable-next-line no-control-regex
    expect(out.replace(/\u001b\[[0-9;]*m/g, "")).toMatch(new RegExp(`Test Files\\s+${tpl.USER_TESTS.length} passed`));
  }, scaled(180_000));

  it("template に個人・会社の情報と接続先が入っていない", () => {
    // 個人名・アカウント名はここにも書けないので、パッケージを作る人が環境変数 YOJITSU_PRIVATE_WORDS（カンマ区切り）で渡す
    const words = (process.env.YOJITSU_PRIVATE_WORDS ?? "").split(",").map((w) => w.trim()).filter(Boolean);
    // grep は Windows に無いので Node で探す（grep -I と同じく、中身に NUL がある＝バイナリのファイルは見ない）
    const textFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        if (e.isDirectory()) return textFiles(p);
        const buf = readFileSync(p);
        return buf.includes(0) ? [] : [p];
      });
    const tpl = textFiles(join(PKG, "template"));
    const grep = (re: RegExp) => tpl.filter((f) => re.test(readFileSync(f, "utf-8")));
    const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (words.length) expect(grep(new RegExp(words.map(escape).join("|"), "i"))).toEqual([]);
    // 環境変数がなくても見つかる形: 英字の名前＋「さん」（依頼者は「依頼者」と書く。CLAUDE.md）
    expect(grep(/[A-Za-z]さん/)).toEqual([]);
    // GitHub のアカウントへのリンク（npm の依存の寄付先 = package-lock.json と、フォントの著作権表示 = src/fonts/OFL.txt は除く。
    // OFL はライセンス本文と著作権表示をそのまま添えることが条件で、書き換えられない。§46）・メールアドレス（例示用のドメインは除く）
    expect(grep(/github\.com\//).filter((f) => !f.endsWith("package-lock.json") && !f.endsWith(join("src", "fonts", "OFL.txt")))).toEqual([]);
    const mailRoots = ["src", "docs", "scripts", "README.md"].map((d) => join(PKG, "template", d));
    const mails = tpl
      .filter((f) => mailRoots.some((r) => f === r || f.startsWith(r + sep)))
      .flatMap((f) => readFileSync(f, "utf-8").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) ?? []);
    expect(mails.filter((m) => !/@(example\.(local|com|jp)|users\.noreply)/.test(m) && !/@[0-9]/.test(m))).toEqual([]);
    const g = JSON.parse(readFileSync(join(PKG, "template", "config.json"), "utf-8")).masterEdit.gitlab;
    expect([g.apiBaseUrl, g.projectId]).toEqual(["", ""]);
  });

  it("gitlab-setup は依存なしの JS になっていて、scripts/gitlab-setup.ts と同じ引数を受け付ける", async () => {
    const setup = await import(pathToFileURL(join(PKG, "dist", "gitlab-setup.mjs")).href);
    expect(setup.parseArgs(["--api", "https://gl.example.local", "--project", "g/p"], { GITLAB_TOKEN: "t" })).toEqual({ api: "https://gl.example.local/api/v4", project: "g/p", branch: "main", token: "t", apply: false });
    expect(readFileSync(join(PKG, "dist", "gitlab-setup.mjs"), "utf-8")).not.toMatch(/^import .* from "(?!node:)/m);
  });

  it("コマンドの使い方と版を出せる", () => {
    const r = spawnSync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "--version"], { encoding: "utf-8" });
    expect(r.stdout.trim()).toBe(pkgJson.version);
    const h = spawnSync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "nope"], { encoding: "utf-8" });
    expect(h.status).toBe(2);
    expect(h.stdout).toContain("yojitsu-navi init");
  });
});

describe("接続先", () => {
  it("URL とプロジェクトを API の URL・remote にする（末尾の / や /api/v4 があってもよい）", () => {
    const want = { webUrl: "https://gl.example.local", apiBaseUrl: "https://gl.example.local/api/v4", projectId: "grp/sub/proj", remoteUrl: "https://gl.example.local/grp/sub/proj.git" };
    expect(app.normalizeGitlab("https://gl.example.local/", "grp/sub/proj")).toEqual(want);
    expect(app.normalizeGitlab("https://gl.example.local/api/v4", "/grp/sub/proj.git")).toEqual(want);
    expect(app.normalizeGitlab("", "")).toBeNull();
    expect(() => app.normalizeGitlab("https://gl.example.local", "")).toThrow(/--project/);
    expect(() => app.normalizeGitlab("", "g/p")).toThrow(/--gitlab/);
    expect(() => app.normalizeGitlab("gl.example.local", "g/p")).toThrow(/http/);
    expect(() => app.normalizeGitlab("https://gl.example.local", "proj")).toThrow(/グループ/);
  });

  it("git remote から読む（認証情報は捨てる。ssh や 1 階層は読まない）", () => {
    expect(app.gitlabFromRemote("https://user:tok@gl.example.local/g/p.git\n")?.apiBaseUrl).toBe("https://gl.example.local/api/v4");
    expect(app.gitlabFromRemote("https://gl.example.local/g/p")?.projectId).toBe("g/p");
    expect(app.gitlabFromRemote("git@gl.example.local:g/p.git")).toBeNull();
    expect(app.gitlabFromRemote("https://gl.example.local/p.git")).toBeNull();
    expect(app.gitlabFromRemote("")).toBeNull();
  });

  it("config.json は接続先の 2 項目だけを書き換え、ほかの書式は変えない", () => {
    const text = readFileSync(join(ROOT, "config.json"), "utf-8");
    const out = app.applyGitlabTarget(text, app.normalizeGitlab("https://gl.example.local", "g/p"));
    const diff = out.split("\n").filter((l: string, i: number) => l !== text.split("\n")[i]);
    expect(diff.map((l: string) => l.trim())).toEqual(['"apiBaseUrl": "https://gl.example.local/api/v4",', '"projectId": "g/p",']);
    expect(() => app.applyGitlabTarget('{"a":1}', app.normalizeGitlab("https://gl.example.local", "g/p"))).toThrow(/apiBaseUrl/);
  });
});

describe("init", () => {
  it("一式を写し、接続先・記録・最初のコミットを作る（コマンドで）", async () => {
    const dir = join(work, "proj");
    // 一式（リポジトリ全体）の写しとコミットは重いので、別プロセスのコマンドで動かして待つ（ワーカーを止めない。tests/test-env.ts）
    const r = await runAsync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "init", dir, "--gitlab", "https://gl.example.local", "--project", "yojitsu-navi/yojitsu-navi"], { cwd: work });
    expect(r.status, r.stderr).toBe(0);
    expect(git(dir, "rev-list", "--count", "HEAD")).toBe("1");
    expect(existsSync(join(dir, app.VENDOR_CACHE))).toBe(false);
    expect(existsSync(join(dir, ".gitignore"))).toBe(true);
    expect(existsSync(join(dir, "_gitignore"))).toBe(false);
    expect(readFileSync(join(dir, "src", "core", "index.ts"), "utf-8")).toBe(readFileSync(join(ROOT, "src", "core", "index.ts"), "utf-8"));
    const g = JSON.parse(readFileSync(join(dir, "config.json"), "utf-8")).masterEdit.gitlab;
    expect([g.apiBaseUrl, g.projectId]).toEqual(["https://gl.example.local/api/v4", "yojitsu-navi/yojitsu-navi"]);
    expect(git(dir, "remote", "get-url", "origin")).toBe("https://gl.example.local/yojitsu-navi/yojitsu-navi.git");
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "status", "--porcelain")).toBe("");
    const manifest = JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8"));
    expect(manifest.version).toBe(pkgJson.version);
    expect(Object.keys(manifest.files)).toContain(".gitignore");
    expect(r.stdout).toContain("git push -u origin main");
    // data/ はサンプルなし（見出しの行だけ・作業時間なし。SPEC §93）
    expect(existsSync(join(dir, "data", "worklogs"))).toBe(false);
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8").trimEnd().split("\n")).toHaveLength(1);
    expect(r.stdout).toContain("data/ は空です");
    expect(app.sampleLeftovers(PKG, dir)).toEqual([]);
  }, scaled(60_000));

  it("--sample でサンプルのデータを入れる（記録にも入る）。知らないオプションは止める", async () => {
    const dir = join(work, "proj-sample");
    const r = await runAsync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "init", dir, "--sample", "--no-git"], { cwd: work });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(dir, "data", "worklogs", "2026-10.csv"), "utf-8")).toBe(readFileSync(join(ROOT, "data", "worklogs", "2026-10.csv"), "utf-8"));
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe(readFileSync(join(ROOT, "data", "contracts.csv"), "utf-8"));
    expect(Object.keys(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).files)).toContain("data/worklogs/2026-10.csv");
    expect(r.stdout).toContain("サンプル");
    const left = app.sampleLeftovers(PKG, dir);
    expect(left).toContain("data/worklogs/2026-10.csv");
    expect(left).not.toContain("data/holidays.csv");
    const bad = await runAsync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "init", join(work, "proj-bad"), "--sampel"], { cwd: work });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("--sampel");
    expect(existsSync(join(work, "proj-bad"))).toBe(false);
  }, scaled(60_000));

  it("空でないフォルダには作らない", () => {
    const dir = join(work, "busy");
    mkdirSync(dir);
    writeFileSync(join(dir, "x"), "");
    expect(() => app.init({ pkgDir: PKG, version: "0.0.1", dir, log })).toThrow(/空ではありません/);
  });

  it("接続先なし・git なしでも作れる（あとで config.json に書ける）", () => {
    const dir = join(work, "nogit");
    logs.length = 0;
    const pkg = fakePackage("pkg-nogit", "1.0.0", { "config.json": CONFIG(), "src/a.js": "a" });
    app.init({ pkgDir: pkg, version: "1.0.0", dir, git: false, log });
    expect(existsSync(join(dir, ".git"))).toBe(false);
    expect(logs.join("\n")).toContain("git remote add origin");
  });
});

describe("update", () => {
  const v1 = { "config.json": CONFIG(), "data/contracts.csv": "sample1", "src/a.js": "a1", "src/old.js": "old", "src/keep.js": "k", "_gitignore": "node_modules/\n" };
  const v2 = { "config.json": CONFIG('\n  "b": { "c": 2 },'), "data/contracts.csv": "sample2", "data/new.csv": "n", "data/worklogs/2027-01.csv": "w", "src/a.js": "a2", "src/new.js": "new", "src/keep.js": "k", "_gitignore": "node_modules/\n" };

  function project(name: string, withDeps = false) {
    const dir = join(work, name);
    app.init({ pkgDir: fakePackage(`${name}-v1`, "1.0.0", v1, withDeps), version: "1.0.0", dir, log });
    return dir;
  }

  it("data/ にサンプルのまま残っているファイルを知らせる（消さない。空の data/ と同じもの＝祝日などは除く。SPEC §93）", () => {
    const dir = project("upd-sample");
    mkdirSync(join(dir, "data", "worklogs"), { recursive: true });
    writeFileSync(join(dir, "data", "worklogs", "2026-01.csv"), "w-sample\n");
    writeFileSync(join(dir, "data", "worklogs", "2026-02.csv"), "本番\n");
    writeFileSync(join(dir, "data", "holidays.csv"), "h\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトのデータ");
    const sample = { "data/worklogs/2026-01.csv": "w-sample\r\n", "data/worklogs/2026-02.csv": "w2", "data/holidays.csv": "h\n", "data/contracts.csv": "sample1" };
    const pkg = fakePackage("upd-sample-v2", "1.1.0", { ...v2, "data/holidays.csv": "h\n" }, false, sample);
    logs.length = 0;
    const dry = app.update({ pkgDir: pkg, version: "1.1.0", dir, log, dryRun: true });
    // data/contracts.csv は v1 の init で入った "sample1"（サンプルと同じ）
    expect(dry.sampleLeft).toEqual(["data/contracts.csv", "data/worklogs/2026-01.csv"]);
    expect(logs.join("\n")).toContain("サンプルのまま残っているデータ");
    const r = app.update({ pkgDir: pkg, version: "1.1.0", dir, log });
    expect(r.sampleLeft).toEqual(dry.sampleLeft);
    expect(readFileSync(join(dir, "data", "worklogs", "2026-01.csv"), "utf-8")).toBe("w-sample\n");
  });

  it("data/ と config.json はそのまま、ほかは新しい版にし、消えたファイルを消してブランチにコミットする", () => {
    const dir = project("upd");
    writeFileSync(join(dir, "data", "contracts.csv"), "real data");
    writeFileSync(join(dir, "config.json"), CONFIG().replace('"a": 1', '"a": 9'));
    writeFileSync(join(dir, "src", "local.js"), "プロジェクトで足したファイル");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトの変更");
    logs.length = 0;
    const r = app.update({ pkgDir: fakePackage("upd-v2", "1.1.0", v2), version: "1.1.0", dir, log, now: new Date(2030, 0, 2, 3, 4, 5) });
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe("real data");
    expect(readFileSync(join(dir, "config.json"), "utf-8")).toContain('"a": 9');
    expect(readFileSync(join(dir, "src", "a.js"), "utf-8")).toBe("a2");
    expect(readFileSync(join(dir, "src", "local.js"), "utf-8")).toBe("プロジェクトで足したファイル");
    expect(existsSync(join(dir, "src", "old.js"))).toBe(false);
    expect(existsSync(join(dir, "data", "new.csv"))).toBe(false);
    expect(existsSync(join(dir, "data", "worklogs", "2027-01.csv"))).toBe(false);
    expect(r.conflicts).toEqual([]);
    expect(r.changed).toEqual(["src/a.js"]);
    expect(r.removed).toEqual(["src/old.js"]);
    expect(r.added).toEqual(["src/new.js"]);
    expect(r.missing).toEqual(["b"]);
    expect(r.newData).toEqual(["data/new.csv"]);
    // プロジェクトで足したファイルは触らずに知らせる（SPEC §94）
    expect(r.extras).toEqual(["src/local.js"]);
    expect(logs.join("\n")).toMatch(/パッケージに無いファイル[^\n]*src\/ 1[\s\S]*src\/local\.js/);
    // 上書き・削除する前のファイルを日時のフォルダに写し、git には入れない
    expect(r.backup).toBe(".yojitsu-navi-backup/20300102-030405");
    expect(readFileSync(join(dir, r.backup, "src", "a.js"), "utf-8")).toBe("a1");
    expect(readFileSync(join(dir, r.backup, "src", "old.js"), "utf-8")).toBe("old");
    expect(JSON.parse(readFileSync(join(dir, r.backup, app.MANIFEST), "utf-8")).version).toBe("1.0.0");
    expect(existsSync(join(dir, r.backup, "src", "keep.js"))).toBe(false);
    expect(git(dir, "ls-files", ".yojitsu-navi-backup")).toBe("");
    expect(r.branch).toBe("update-1.1.0");
    expect(git(dir, "branch", "--show-current")).toBe("update-1.1.0");
    expect(git(dir, "status", "--porcelain", "--", ".", ":(exclude).yojitsu-navi-backup")).toBe("");
    expect(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).version).toBe("1.1.0");
    expect(logs.join("\n")).toContain("git push -u origin update-1.1.0");
    // もう一度実行しても何も変わらない（バックアップのフォルダがあっても「コミットしていない変更」にしない）
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.1.0");
    logs.length = 0;
    const again = app.update({ pkgDir: join(work, "upd-v2"), version: "1.1.0", dir, log });
    expect([again.changed, again.added, again.removed, again.branch, again.backup]).toEqual([[], [], [], "", ""]);
  }, scaled(60_000));

  it("上書き・削除するファイルをプロジェクトで変えていたら、何も変えずに止まる", () => {
    const dir = project("upd-conflict");
    writeFileSync(join(dir, "src", "keep.js"), "local edit");
    writeFileSync(join(dir, "src", "old.js"), "local old");
    rmSync(join(dir, "src", "a.js"));
    writeFileSync(join(dir, "src", "new.js"), "local new");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトの変更");
    const head = git(dir, "rev-parse", "HEAD");
    const manifest = readFileSync(join(dir, app.MANIFEST), "utf-8");
    let err: any;
    try {
      app.update({ pkgDir: fakePackage("upd-conflict-v2", "1.1.0", { ...v2, "src/keep.js": "k2" }), version: "1.1.0", dir, log });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(app.CliError);
    expect(err.message).toMatch(/プロジェクトで変えたファイル/);
    expect(err.message).toContain("--dry-run");
    expect(err.conflicts).toEqual([
      { path: "src/keep.js", type: "modified" },
      { path: "src/new.js", type: "created" },
      { path: "src/old.js", type: "removedModified" },
    ]);
    // 何も変えていない
    expect(readFileSync(join(dir, "src", "keep.js"), "utf-8")).toBe("local edit");
    expect(readFileSync(join(dir, app.MANIFEST), "utf-8")).toBe(manifest);
    expect(existsSync(join(dir, ".yojitsu-navi-backup"))).toBe(false);
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(existsSync(join(dir, "src", "a.js"))).toBe(false);
  }, scaled(60_000));

  it("無くなっていたファイル（git の除外設定でコミットされなかったものなど）は止まらずに入れ直す", () => {
    const dir = project("upd-missing");
    rmSync(join(dir, "src", "keep.js"));
    git(dir, "commit", "-qam", "無くなった");
    const r = app.update({ pkgDir: fakePackage("upd-missing-v2", "1.1.0", v2), version: "1.1.0", dir, log });
    expect(r.conflicts).toEqual([]);
    expect(r.added).toContain("src/keep.js");
    expect(readFileSync(join(dir, "src", "keep.js"), "utf-8")).toBe("k");
  }, scaled(60_000));

  it("--dry-run は何も変えずに一覧と差分（プロジェクトの今 → 新しい版）を出す", () => {
    const dir = project("upd-dry");
    writeFileSync(join(dir, "src", "keep.js"), "local edit\n");
    git(dir, "commit", "-qam", "プロジェクトの変更");
    writeFileSync(join(dir, "src", "dirty.txt"), "コミットしていない変更があっても確かめられる");
    logs.length = 0;
    const r = app.update({ pkgDir: fakePackage("upd-dry-v2", "1.1.0", { ...v2, "src/keep.js": "k2\n" }), version: "1.1.0", dir, log, dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(r.conflicts).toEqual([{ path: "src/keep.js", type: "modified" }]);
    expect(r.changed).toEqual(["src/a.js"]);
    const out = logs.join("\n");
    expect(out).toContain("何も変えていません");
    expect(out).toContain("src/keep.js（プロジェクトで変更）");
    expect(out).toContain("--- a/src/keep.js");
    expect(out).toContain("+++ b/src/keep.js");
    expect(out).toContain("-local edit");
    expect(out).toContain("+k2");
    expect(out).not.toContain(tmpdir());
    expect(readFileSync(join(dir, "src", "a.js"), "utf-8")).toBe("a1");
    expect(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).version).toBe("1.0.0");
    expect(existsSync(join(dir, ".yojitsu-navi-backup"))).toBe(false);
    expect(git(dir, "branch", "--show-current")).toBe("main");
  }, scaled(60_000));

  it("--overwrite はプロジェクトの変更も新しい版にし、前のものをバックアップに残す", () => {
    const dir = project("upd-over");
    writeFileSync(join(dir, "src", "keep.js"), "local edit");
    writeFileSync(join(dir, "src", "old.js"), "local old");
    git(dir, "commit", "-qam", "プロジェクトの変更");
    const r = app.update({ pkgDir: fakePackage("upd-over-v2", "1.1.0", v2), version: "1.1.0", dir, log, overwrite: true });
    expect(r.overwritten).toEqual(["src/keep.js", "src/old.js"]);
    expect(readFileSync(join(dir, "src", "keep.js"), "utf-8")).toBe("k");
    expect(existsSync(join(dir, "src", "old.js"))).toBe(false);
    expect(readFileSync(join(dir, r.backup, "src", "keep.js"), "utf-8")).toBe("local edit");
    expect(readFileSync(join(dir, r.backup, "src", "old.js"), "utf-8")).toBe("local old");
    expect(r.branch).toBe("update-1.1.0");
  }, scaled(60_000));

  it("--keep-local はプロジェクトの版を残し、次の update でも止まらずに残す（--overwrite で新しい版に戻せる）", () => {
    const dir = project("upd-keep");
    writeFileSync(join(dir, ".gitlab-ci.yml"), "独自:\n  script: [a]\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトの変更");
    // 記録に無いファイルを同じ名前で作っていた → プロジェクトで作成
    const r = app.update({ pkgDir: fakePackage("upd-keep-v2", "1.1.0", { ...v2, ".gitlab-ci.yml": "ci2:\n  script: [a]\n" }), version: "1.1.0", dir, log, keepLocal: true });
    expect(r.kept).toEqual([".gitlab-ci.yml"]);
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe("独自:\n  script: [a]\n");
    expect(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).kept).toEqual([".gitlab-ci.yml"]);
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.1.0");
    logs.length = 0;
    const r2 = app.update({ pkgDir: fakePackage("upd-keep-v3", "1.2.0", { ...v2, ".gitlab-ci.yml": "ci3:\n  script: [a]\n" }), version: "1.2.0", dir, log });
    expect(r2.kept).toEqual([".gitlab-ci.yml"]);
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe("独自:\n  script: [a]\n");
    expect(logs.join("\n")).toContain("プロジェクトの版のまま残したファイル");
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.2.0");
    const r3 = app.update({ pkgDir: join(work, "upd-keep-v3"), version: "1.2.0", dir, log, overwrite: true });
    expect(r3.overwritten).toEqual([".gitlab-ci.yml"]);
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe("ci3:\n  script: [a]\n");
    expect(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).kept).toBeUndefined();
    expect(() => app.update({ pkgDir: join(work, "upd-keep-v3"), version: "1.2.0", dir, log, overwrite: true, keepLocal: true })).toThrow(/どちらか/);
  }, scaled(60_000));

  it("--keep-local で残したファイルは、新しい版と中身が同じになった版を挟んでも、その次の版で上書きしない", () => {
    const dir = project("upd-keep-same");
    writeFileSync(join(dir, "src", "keep.js"), "プロジェクトの版");
    git(dir, "commit", "-qam", "プロジェクトの変更");
    app.update({ pkgDir: fakePackage("upd-keep-same-v2", "1.1.0", { ...v2, "src/keep.js": "k2" }), version: "1.1.0", dir, log, keepLocal: true, git: false });
    const r2 = app.update({ pkgDir: fakePackage("upd-keep-same-v3", "1.2.0", { ...v2, "src/keep.js": "プロジェクトの版" }), version: "1.2.0", dir, log, git: false });
    expect(r2.kept).toEqual(["src/keep.js"]);
    const r3 = app.update({ pkgDir: fakePackage("upd-keep-same-v4", "1.3.0", { ...v2, "src/keep.js": "k4" }), version: "1.3.0", dir, log, git: false });
    expect(r3.kept).toEqual(["src/keep.js"]);
    expect(readFileSync(join(dir, "src", "keep.js"), "utf-8")).toBe("プロジェクトの版");
  }, scaled(60_000));

  it.skipIf(process.platform === "win32")("シンボリックリンクは指す先の中身をバックアップし、指す先を書き換えない", () => {
    const dir = project("upd-link");
    const outside = join(work, "upd-link-outside.js");
    writeFileSync(outside, "プロジェクトの中身");
    rmSync(join(dir, "src", "keep.js"));
    symlinkSync(outside, join(dir, "src", "keep.js"));
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトの変更");
    const r = app.update({ pkgDir: fakePackage("upd-link-v2", "1.1.0", v2), version: "1.1.0", dir, log, overwrite: true });
    expect(r.overwritten).toEqual(["src/keep.js"]);
    expect(readFileSync(outside, "utf-8")).toBe("プロジェクトの中身");
    expect(readFileSync(join(dir, r.backup, "src", "keep.js"), "utf-8")).toBe("プロジェクトの中身");
    expect(readFileSync(join(dir, "src", "keep.js"), "utf-8")).toBe("k");
  }, scaled(60_000));

  it("改行が CRLF になっただけ（Windows の autocrlf）はプロジェクトの変更にしない", () => {
    const dir = project("upd-crlf");
    writeFileSync(join(dir, ".gitignore"), "node_modules/\r\n");
    const r = app.update({ pkgDir: fakePackage("upd-crlf-v2", "1.1.0", v2), version: "1.1.0", dir, log, git: false });
    expect(r.conflicts).toEqual([]);
    expect(r.changed).not.toContain(".gitignore");
  }, scaled(60_000));

  it("コマンド: プロジェクトの変更で止まると終了コード 2、知らないオプションも止まる", () => {
    // 本物のパッケージで作ったプロジェクトの CI 定義をプロジェクトで変えた
    const dir = join(work, "upd-cli");
    app.init({ pkgDir: PKG, version: pkgJson.version, dir, log });
    writeFileSync(join(dir, ".gitlab-ci.yml"), "プロジェクトで変えた");
    git(dir, "commit", "-qam", "プロジェクトの変更");
    const bin = join(PKG, "bin", "yojitsu-navi.mjs");
    const r = spawnSync(process.execPath, [bin, "update", dir], { encoding: "utf-8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(".gitlab-ci.yml（プロジェクトで変更）");
    const d = spawnSync(process.execPath, [bin, "update", dir, "--dry-run"], { encoding: "utf-8" });
    expect(d.status).toBe(0);
    expect(d.stdout).toContain("何も変えていません");
    const u = spawnSync(process.execPath, [bin, "update", dir, "--dryrun"], { encoding: "utf-8" });
    expect(u.status).toBe(2);
    expect(u.stderr).toContain("知らないオプション");
    expect(d.stdout).toContain("-プロジェクトで変えた");
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe("プロジェクトで変えた");
    // CI 定義で止まったときは、独自の設定の置き場を案内する（SPEC §91.1）
    expect(r.stderr).toContain(".gitlab-ci.local.yml");
  }, scaled(60_000));

  it("プロジェクト独自の CI・npm の設定（.gitlab-ci.local.yml・.npmrc）は上書き・削除せず、.gitlab-ci.local.yml が無ければひな形を足す（SPEC §91.1）", () => {
    // 前の版（.gitlab-ci.local.yml が無い）で作ったプロジェクトに、プロジェクトで .npmrc と証明書を足した
    const dir = project("upd-local");
    writeFileSync(join(dir, ".npmrc"), "registry=https://npm.example.local/\n");
    mkdirSync(join(dir, "certs"));
    writeFileSync(join(dir, "certs", "ca.pem"), "pem");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "独自の設定");
    const local = "# ひな形\n.yojitsu-navi-local: {}\n";
    const v2l = { ...v2, ".gitlab-ci.local.yml": local, ".npmrc": "registry=https://registry.npmjs.org/\n" };
    const r = app.update({ pkgDir: fakePackage("upd-local-v2", "1.1.0", v2l), version: "1.1.0", dir, log });
    expect(r.conflicts).toEqual([]);
    expect(r.added).toContain(".gitlab-ci.local.yml");
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe(local);
    expect(readFileSync(join(dir, ".npmrc"), "utf-8")).toBe("registry=https://npm.example.local/\n");
    expect(readFileSync(join(dir, "certs", "ca.pem"), "utf-8")).toBe("pem");
    expect(git(dir, "ls-files", ".gitlab-ci.local.yml")).toBe(".gitlab-ci.local.yml");
    expect(Object.keys(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).files)).not.toContain(".gitlab-ci.local.yml");
    // プロジェクトで書き足した .gitlab-ci.local.yml は、ひな形が変わった版でも、消えた版でも残す（止まらない）
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.1.0");
    writeFileSync(join(dir, ".gitlab-ci.local.yml"), "default:\n  tags: [windows]\n");
    git(dir, "commit", "-qam", "ランナーのタグ");
    const r3 = app.update({ pkgDir: fakePackage("upd-local-v3", "1.2.0", { ...v2l, ".gitlab-ci.local.yml": "# 新しいひな形\n.yojitsu-navi-local: {}\n" }), version: "1.2.0", dir, log });
    expect([r3.conflicts, r3.removed]).toEqual([[], []]);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe("default:\n  tags: [windows]\n");
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.2.0");
    const { ".gitlab-ci.local.yml": _gone, ...v4 } = v2l;
    const r4 = app.update({ pkgDir: fakePackage("upd-local-v4", "1.3.0", v4), version: "1.3.0", dir, log });
    expect([r4.conflicts, r4.removed]).toEqual([[], []]);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe("default:\n  tags: [windows]\n");
  }, scaled(60_000));

  it("update は 0.2.0〜0.2.1 のひな形の中身の無い項目（GitLab の config can't be blank）を直し、check はそれを見つける（SPEC §91.3）", () => {
    const placeholder = '.yojitsu-navi-local:\n  variables:\n    YOJITSU_NAVI_LOCAL: "1"';
    const ci = "include:\n  - local: .gitlab-ci.local.yml\nbuild:\n  script:\n    - echo build\n";
    const w = { ...v1, ".gitlab-ci.yml": ci, ".gitlab-ci.local.yml": `# ひな形\n${placeholder}\n` };
    const dir = join(work, "upd-blank");
    app.init({ pkgDir: fakePackage("upd-blank-v1", "1.0.0", w), version: "1.0.0", dir, log });
    // 前の版のひな形のまま、プロジェクトでタグを書き足した
    writeFileSync(join(dir, ".gitlab-ci.local.yml"), "# ひな形\n.yojitsu-navi-local: {}\ndefault:\n  tags: [windows]\n");
    git(dir, "commit", "-qam", "ランナーのタグ");
    expect(() => app.check({ dir, log })).toThrow(/jobs:\.yojitsu-navi-local config can't be blank/);
    const r = app.update({ pkgDir: fakePackage("upd-blank-v2", "1.1.0", { ...v2, ".gitlab-ci.yml": ci, ".gitlab-ci.local.yml": w[".gitlab-ci.local.yml"] }), version: "1.1.0", dir, log });
    expect([r.conflicts, r.repairedLocal]).toEqual([[], true]);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe(`# ひな形\n${placeholder}\ndefault:\n  tags: [windows]\n`);
    expect(readFileSync(join(dir, r.backup, ".gitlab-ci.local.yml"), "utf-8")).toContain(".yojitsu-navi-local: {}");
    expect(() => app.check({ dir, log })).not.toThrow();
  }, scaled(60_000));

  it("migrate-ci はプロジェクトで .gitlab-ci.yml に書いたタグ・変数・ジョブを .gitlab-ci.local.yml に移し、次の update は .gitlab-ci.yml を止めずに新しい版にする（SPEC §91.4）", () => {
    const placeholder = '.yojitsu-navi-local:\n  variables:\n    YOJITSU_NAVI_LOCAL: "1"';
    const ci1 = 'include:\n  - local: .gitlab-ci.local.yml\nvariables:\n  A: "1"\ndefault:\n  before_script:\n    - echo a\nbuild:\n  script:\n    - echo build\n';
    const ci2 = `${ci1}pages:\n  script:\n    - echo pages\n`;
    const local = `# ひな形\n${placeholder}\n`;
    const dir = join(work, "mig");
    const pkg1 = fakePackage("mig-v1", "1.0.0", { ...v1, ".gitlab-ci.yml": ci1, ".gitlab-ci.local.yml": local });
    app.init({ pkgDir: pkg1, version: "1.0.0", dir, log });
    // 前の版のひな形（中身の無い項目）のまま、.gitlab-ci.yml にタグ・変数・独自のジョブを書いた
    writeFileSync(join(dir, ".gitlab-ci.local.yml"), "# ひな形\n.yojitsu-navi-local: {}\n");
    const custom = ci1.replace("default:\n", "default:\n  tags: [windows]\n").replace('  A: "1"\n', '  A: "1"\n  B: "2"\n').concat("internal:\n  script:\n    - echo internal\n");
    writeFileSync(join(dir, ".gitlab-ci.yml"), custom);
    git(dir, "commit", "-qam", "プロジェクト独自の CI 設定");
    // 新しい版（パッケージが新しくなったあと）: もとの版は git の履歴から探す
    const pkg2 = fakePackage("mig-v2", "1.1.0", { ...v2, ".gitlab-ci.yml": ci2, ".gitlab-ci.local.yml": local });
    expect(() => app.update({ pkgDir: pkg2, version: "1.1.0", dir, log })).toThrow(/migrate-ci/);

    logs.length = 0;
    const dry = app.migrateCiCommand({ pkgDir: pkg2, dir, dryRun: true, log });
    expect([dry.written, dry.base, dry.moved, dry.manual]).toEqual([false, "original", ["変数 B", "default のタグ", "ジョブ internal"], []]);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe("# ひな形\n.yojitsu-navi-local: {}\n");

    const r = app.migrateCiCommand({ pkgDir: pkg2, dir, log });
    expect(r.written).toBe(true);
    const moved = readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8");
    expect(moved).toContain(placeholder);
    expect(moved).toContain("default:\n  tags: [windows]");
    expect(moved).toContain('variables:\n  B: "2"');
    expect(moved).toContain("internal:\n  script:\n    - echo internal");
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe(custom);
    git(dir, "commit", "-qam", "プロジェクト独自の CI 設定を移す");

    // 移したあとに .gitlab-ci.yml をまた変えたら、印と合わないので止まる
    writeFileSync(join(dir, ".gitlab-ci.yml"), `${custom}# また変えた\n`);
    git(dir, "commit", "-qam", "また変えた");
    expect(() => app.update({ pkgDir: pkg2, version: "1.1.0", dir, log })).toThrow(/プロジェクトで変えたファイル/);
    git(dir, "revert", "--no-edit", "HEAD");

    const u = app.update({ pkgDir: pkg2, version: "1.1.0", dir, log });
    expect([u.conflicts, u.migratedCi, u.changed]).toEqual([[], true, expect.arrayContaining([".gitlab-ci.yml"])]);
    expect(readFileSync(join(dir, ".gitlab-ci.yml"), "utf-8")).toBe(ci2);
    expect(readFileSync(join(dir, u.backup, ".gitlab-ci.yml"), "utf-8")).toBe(custom);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe(moved);
    expect(() => app.check({ dir, log })).not.toThrow();
    // プロジェクトで変えていなければ移すものは無い。古いひな形だけは直す
    expect(app.migrateCiCommand({ pkgDir: pkg2, dir, log }).moved).toEqual([]);
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.1.0");
    writeFileSync(join(dir, ".gitlab-ci.local.yml"), "# ひな形\n.yojitsu-navi-local: {}\n");
    git(dir, "commit", "-qam", "古いひな形に戻す");
    expect(app.migrateCiCommand({ pkgDir: pkg2, dir, dryRun: true, log }).written).toBe(false);
    expect(app.migrateCiCommand({ pkgDir: pkg2, dir, log }).written).toBe(true);
    expect(readFileSync(join(dir, ".gitlab-ci.local.yml"), "utf-8")).toBe(`# ひな形\n${placeholder}\n`);
  }, scaled(60_000));

  it("更新後に、今の版から新しい版までの変更履歴の「更新後に行うこと」などを今の設定の値つきで出す（SPEC §91.2）", () => {
    const dir = project("upd-notes");
    writeFileSync(join(dir, "config.json"), CONFIG('\n  "p": { "stopWhen": "empty" },'));
    git(dir, "commit", "-qam", "独自の設定");
    const changelog = [
      "# 変更履歴",
      "## 次の版",
      "### 更新後に行うこと",
      "- まだ出さない",
      "## 1.2.0",
      "### 更新後に行うこと",
      "- `x` を書く",
      "### テスト・CI の前提",
      "- test は既定で動かない",
      "### 変更",
      "- 出さない変更",
      "## 1.1.0（例）",
      "### 新しい設定と推奨値",
      "| 項目 | 書かないとき | 推奨 | 理由・いつ |",
      "|---|---|---|---|",
      "| `p.stopWhen` | `short` | `empty` | ページ番号だけの API |",
      "| `q.r` | なし | 列名 | |",
      "## 1.0.0",
      "### 更新後に行うこと",
      "- 前の版のこと",
      "",
    ].join("\n");
    const pkg = fakePackage("upd-notes-v2", "1.2.0", { ...v2, "CHANGELOG.md": changelog });
    logs.length = 0;
    const dry = app.update({ pkgDir: pkg, version: "1.2.0", dir, log, dryRun: true });
    expect(dry.notes).toEqual([
      "1.1.0:",
      "  [新しい設定と推奨値]",
      '    - p.stopWhen  今: "empty" / 推奨: empty（ページ番号だけの API）',
      "    - q.r  今: 未設定（書かないとき: なし） / 推奨: 列名",
      "1.2.0:",
      "  [更新後に行うこと]",
      "    - x を書く",
      "  [テスト・CI の前提]",
      "    - test は既定で動かない",
    ]);
    expect(logs.join("\n")).toContain("1.0.0 → 1.2.0 で導入先が行うこと");
    logs.length = 0;
    const r = app.update({ pkgDir: pkg, version: "1.2.0", dir, log });
    expect(r.notes).toEqual(dry.notes);
    const out = logs.join("\n");
    expect(out).toContain("x を書く");
    expect(out).not.toMatch(/まだ出さない|出さない変更|前の版のこと/);
    // 同じ版での実行は何も出さない
    expect(app.update({ pkgDir: pkg, version: "1.2.0", dir, log, dryRun: true }).notes).toEqual([]);
  }, scaled(60_000));

  it("ファイルの扱いの区分", () => {
    expect(["config.json", "data/mapping.csv", "data/masters/members.csv", "data/worklogs/x.csv"].map(app.fileKind)).toEqual(["keep", "keep", "keep", "keep"]);
    expect([".gitlab-ci.local.yml", ".npmrc"].map(app.fileKind)).toEqual(["keep", "keep"]);
    expect(["vendor/npm-cache/index", ".yojitsu-navi.json", ".yojitsu-navi-backup/1/a", ".yojitsu-navi-log/upgrade.log"].map(app.fileKind)).toEqual(["vendor", "tool", "tool", "tool"]);
    expect([".gitlab-ci.yml", "package.json", "src/index.md", "scripts/ci/install.mjs", ".gitignore"].map(app.fileKind)).toEqual(["package", "package", "package", "package", "package"]);
    expect(app.backupStamp(new Date(2031, 11, 31, 23, 59, 8))).toBe("20311231-235908");
    expect(readFileSync(join(ROOT, ".gitignore"), "utf-8")).toContain(".yojitsu-navi-backup/");
    expect(readFileSync(join(ROOT, ".gitignore"), "utf-8")).toContain(".yojitsu-navi-log/");
  });

  it("コミットしていない変更・古い版・記録の無いフォルダでは止まる", () => {
    const dir = project("upd-stop");
    writeFileSync(join(dir, "src", "a.js"), "dirty");
    const pkg = fakePackage("upd-stop-v2", "1.1.0", v2);
    expect(() => app.update({ pkgDir: pkg, version: "1.1.0", dir, log })).toThrow(/コミットしていない変更/);
    git(dir, "checkout", "--", ".");
    expect(() => app.update({ pkgDir: pkg, version: "0.9.0", dir, log })).toThrow(/古い版/);
    expect(() => app.update({ pkgDir: pkg, version: "1.1.0", dir: join(work, "nogit"), log })).not.toThrow();
    expect(() => app.update({ pkgDir: pkg, version: "1.1.0", dir: work, log })).toThrow(/\.yojitsu-navi\.json/);
  }, scaled(60_000));

  it("依存込みのプロジェクトは依存込みのパッケージでだけ更新し、キャッシュを入れ替える", () => {
    const dir = project("upd-deps", true);
    expect(readFileSync(join(dir, app.VENDOR_CACHE, "index"), "utf-8")).toBe("1.0.0");
    expect(() => app.update({ pkgDir: fakePackage("upd-deps-v2", "1.1.0", v2), version: "1.1.0", dir, log })).toThrow(/依存込み/);
    const r = app.update({ pkgDir: fakePackage("upd-deps-v2d", "1.1.0", v2, true), version: "1.1.0", dir, log });
    expect(r.vendorUpdated).toBe(true);
    expect(readFileSync(join(dir, app.VENDOR_CACHE, "index"), "utf-8")).toBe("1.1.0");
  }, scaled(60_000));

  it(".gitignore にプロジェクトで足した行は残して新しい版にする（止めない。次の版でも残る。SPEC §104）", () => {
    const dir = project("upd-gitignore");
    writeFileSync(join(dir, ".gitignore"), "node_modules/\ncerts/*.key\n");
    git(dir, "commit", "-qam", "プロジェクトの除外");
    const v2i = { ...v2, _gitignore: "node_modules/\ndist/\n" };
    logs.length = 0;
    const r = app.update({ pkgDir: fakePackage("upd-gitignore-v2", "1.1.0", v2i), version: "1.1.0", dir, log });
    expect(r.conflicts).toEqual([]);
    expect(r.mergedIgnore).toBe(1);
    expect(readFileSync(join(dir, ".gitignore"), "utf-8")).toBe(`node_modules/\ndist/\n\n${app.GITIGNORE_MARK}\ncerts/*.key\n`);
    expect(logs.join("\n")).toContain("プロジェクトで足した 1 行");
    // 目印の下に足した行も、次の版で残る。パッケージの行（目印より上）を直していなければ、新しい版で消えた行は戻さない
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "update-1.1.0");
    writeFileSync(join(dir, ".gitignore"), `${readFileSync(join(dir, ".gitignore"), "utf-8")}*.pem\n`);
    git(dir, "commit", "-qam", "プロジェクトの除外を足す");
    const v3 = { ...v2, _gitignore: "node_modules/\nbuild/\n" };
    const r3 = app.update({ pkgDir: fakePackage("upd-gitignore-v3", "1.2.0", v3), version: "1.2.0", dir, log });
    expect(r3.conflicts).toEqual([]);
    expect(readFileSync(join(dir, ".gitignore"), "utf-8")).toBe(`node_modules/\nbuild/\n\n${app.GITIGNORE_MARK}\ncerts/*.key\n*.pem\n`);
    // 何も変えずにもう一度: 変わらない
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", r3.branch);
    expect(app.update({ pkgDir: join(work, "upd-gitignore-v3"), version: "1.2.0", dir, log }).changed).toEqual([]);
  }, scaled(60_000));

  it(".gitignore のプロジェクトの行は書いた順・重なりのまま残す（! で外す規則の意味を変えない）", () => {
    const m = app.mergeGitignore(`*.log\n\n${app.GITIGNORE_MARK}\n!*.log\n*.log\n`, "*.log\n", true);
    expect(m.local).toEqual(["!*.log", "*.log"]);
    expect(m.text).toBe(`*.log\n\n${app.GITIGNORE_MARK}\n!*.log\n*.log\n`);
    // 行の前後の空白は規則の一部なので変えない
    expect(app.mergeGitignore(`*.log\n\n${app.GITIGNORE_MARK}\n private.pem\nsecret\\ \n`, "*.log\n", true).local).toEqual([" private.pem", "secret\\ "]);
    expect(app.mergeGitignore("*.log\n private.pem\n", "*.log\n", false).local).toEqual([" private.pem"]);
  });

  it(".gitignore の前の版の目印も読み、今の目印に置き換える", () => {
    const old = app.GITIGNORE_MARKS_OLD[0];
    const m = app.mergeGitignore(`*.log\n\n${old}\ncerts/*.key\n`, "*.log\n", true);
    expect(m.local).toEqual(["certs/*.key"]);
    expect(m.text).toBe(`*.log\n\n${app.GITIGNORE_MARK}\ncerts/*.key\n`);
    expect(app.gitignoreAbove(`*.log\n\n${old}\ncerts/*.key\n`)).toBe("*.log\n");
  });

  it("migrate-config: 無い新しい設定・名前が変わった項目を出す。--apply --add で選んだものだけ書き足し、バックアップする（SPEC §104）", () => {
    const dir = project("upd-migrate-config");
    const pkg = fakePackage("upd-migrate-config-v2", "1.1.0", v2);
    const before = readFileSync(join(dir, "config.json"), "utf-8");
    logs.length = 0;
    const r = app.migrateConfigCommand({ pkgDir: pkg, dir, log });
    expect(r.missing.map((m: { path: string }) => m.path)).toEqual(["b"]);
    expect(readFileSync(join(dir, "config.json"), "utf-8")).toBe(before);
    expect(logs.join("\n")).toContain("b  ひな形の値: { \"c\": 2 }");
    const done = app.migrateConfigCommand({ pkgDir: pkg, dir, log, apply: true, add: ["b"], now: new Date(2030, 0, 2, 3, 4, 5) });
    expect(done.added).toEqual(["b"]);
    expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf-8")).b).toEqual({ c: 2 });
    expect(readFileSync(join(dir, done.backup, "config.json"), "utf-8")).toBe(before);
    // コミットはしない
    expect(git(dir, "status", "--porcelain", "--", "config.json")).toBe("M config.json");
    expect(app.migrateConfigCommand({ pkgDir: pkg, dir, log, apply: true, add: ["b"] }).changed).toBe(false);
  }, scaled(60_000));

  it("migrate-contracts: data/contracts.csv の開始月・終了月を開始日・終了日の列に変え、前のものはバックアップに残す。--dry-run は変えない（SPEC §181）", () => {
    const dir = mkdtempSync(join(tmpdir(), "yn-mc-"));
    mkdirSync(join(dir, "data"));
    const before = "contract_id,start_month,end_month\nC1,2025-04,2026-03\n";
    writeFileSync(join(dir, "data", "contracts.csv"), before);
    logs.length = 0;
    expect(app.migrateContractsCommand({ dir, dryRun: true, log }).changed).toBe(false);
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe(before);
    const done = app.migrateContractsCommand({ dir, log, now: new Date(2030, 0, 2, 3, 4, 5) });
    expect(done.changed).toBe(true);
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe("contract_id,start_date,end_date\nC1,2025-04-01,2026-03-31\n");
    expect(readFileSync(join(dir, done.backup, "data", "contracts.csv"), "utf-8")).toBe(before);
    expect(app.migrateContractsCommand({ dir, log }).changed).toBe(false);
    expect(readdirSync(join(dir, ".yojitsu-navi-backup"))).toHaveLength(1);
  });

  it("migrate-contracts: Shift_JIS の contracts.csv は文字化けさせず UTF-8（BOM 付き）で保存する。UTF-8 の BOM はそのまま", () => {
    const dir = mkdtempSync(join(tmpdir(), "yn-mcs-"));
    mkdirSync(join(dir, "data"));
    writeFileSync(join(dir, "data", "contracts.csv"), sjis("contract_id,customer_name,start_month,end_month\r\nC1,株式会社テスト,2025-04,2026-03\r\n"));
    logs.length = 0;
    expect(app.migrateContractsCommand({ dir, log, now: new Date(2030, 0, 2, 3, 4, 5) }).changed).toBe(true);
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe("\uFEFFcontract_id,customer_name,start_date,end_date\r\nC1,株式会社テスト,2025-04-01,2026-03-31\r\n");
    const bom = mkdtempSync(join(tmpdir(), "yn-mcb-"));
    mkdirSync(join(bom, "data"));
    writeFileSync(join(bom, "data", "contracts.csv"), "\uFEFFcontract_id,start_month,end_month\nC1,2025-04,2026-03\n");
    app.migrateContractsCommand({ dir: bom, log, now: new Date(2030, 0, 2, 3, 4, 5) });
    expect(readFileSync(join(bom, "data", "contracts.csv"), "utf-8")).toBe("\uFEFFcontract_id,start_date,end_date\nC1,2025-04-01,2026-03-31\n");
  });

  it("版の比較", () => {
    expect(app.compareVersion("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(app.compareVersion("1.0.0", "1.0.0")).toBe(0);
    expect(app.compareVersion("0.9.0", "1.0.0")).toBeLessThan(0);
  });
});

describe("upgrade・reset-data・update の出力（SPEC §94）", () => {
  const v1 = { "config.json": CONFIG(), "data/contracts.csv": "id\nC1\n", "src/a.js": "a1", "_gitignore": "node_modules/\n" };
  const v2 = { ...v1, "src/a.js": "a2", "src/b.js": "b", ".gitlab-ci.local.yml": ".yojitsu-navi-local:\n  script: []\n" };
  function project(name: string) {
    const dir = join(work, name);
    app.init({ pkgDir: fakePackage(`${name}-v1`, "1.0.0", v1), version: "1.0.0", dir, log });
    return dir;
  }
  let out: any;
  beforeAll(async () => {
    out = await import(pathToFileURL(join(PKG, "lib", "output.mjs")).href);
  });

  it("自動でコミットしたことをはっきり出す。同じ名前のブランチがあれば番号を付ける", () => {
    const dir = project("v94-commit");
    git(dir, "branch", "update-1.1.0");
    logs.length = 0;
    const r = app.update({ pkgDir: fakePackage("v94-commit-v2", "1.1.0", v2), version: "1.1.0", dir, log });
    expect(r.commit.branch).toBe("update-1.1.0-2");
    expect(r.commit.from).toBe("main");
    expect(r.commit.hash).toBe(git(dir, "rev-parse", "--short", "HEAD"));
    expect(logs.join("\n")).toContain(`【自動でコミットしました】ブランチ update-1.1.0-2（main から作成）`);
    expect(logs.join("\n")).toContain("--no-commit");
  }, scaled(60_000));

  it("--no-commit はブランチを作らずコミットもしない（git add まで）", () => {
    const dir = project("v94-nocommit");
    const head = git(dir, "rev-parse", "HEAD");
    logs.length = 0;
    const r = app.update({ pkgDir: fakePackage("v94-nocommit-v2", "1.1.0", v2), version: "1.1.0", dir, log, commit: false });
    expect([r.commit, r.branch]).toEqual([null, ""]);
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "diff", "--cached", "--name-only")).toContain("src/a.js");
    expect(logs.join("\n")).toContain("【コミットしていません】");
  }, scaled(60_000));

  it("update の前に作った .gitlab-ci.local.yml では止まらずにコミットに入れる。.npmrc は止まる（トークンをコミットしない）", () => {
    const dir = project("v94-local");
    writeFileSync(join(dir, ".gitlab-ci.local.yml"), "default:\n  tags: [windows]\n");
    writeFileSync(join(dir, ".npmrc"), "registry=https://npm.example.local/\n");
    const pkg = fakePackage("v94-local-v2", "1.1.0", v2);
    expect(() => app.update({ pkgDir: pkg, version: "1.1.0", dir, log })).toThrow(/コミットしていない変更[\s\S]*\.npmrc/);
    rmSync(join(dir, ".npmrc"));
    const r = app.update({ pkgDir: pkg, version: "1.1.0", dir, log });
    expect(r.commit.branch).toBe("update-1.1.0");
    expect(git(dir, "show", "HEAD:.gitlab-ci.local.yml")).toContain("tags: [windows]");
  }, scaled(60_000));

  it("--summary は画面に件数と要るものだけを出し、一覧と差分はログのファイル（UTF-8・BOM 付き）に書く", () => {
    const dir = project("v94-summary");
    writeFileSync(join(dir, "src", "a.js"), "プロジェクトで変えた");
    mkdirSync(join(dir, "tests", "fixtures"), { recursive: true });
    writeFileSync(join(dir, "tests", "fixtures", "プロジェクトのテスト用.csv"), "x\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "プロジェクトの変更");
    const screen: string[] = [];
    const file = join(work, "v94-summary.log");
    const o = out.createOutput({ file, summary: true, screen: (s: string) => screen.push(s) });
    const r = app.update({ pkgDir: fakePackage("v94-summary-v2", "1.1.0", v2), version: "1.1.0", dir, dryRun: true, log: o.log, detail: o.detail });
    expect(r.extras).toEqual(["tests/fixtures/プロジェクトのテスト用.csv"]);
    const shown = screen.join("\n");
    expect(shown).toContain("プロジェクトで変えたファイル");
    expect(shown).toContain("src/a.js（プロジェクトで変更）");
    expect(shown).toMatch(/パッケージに無いファイル[^\n]*: 1 ファイル/);
    expect(shown).not.toContain("tests/fixtures/プロジェクトのテスト用.csv");
    expect(shown).not.toContain("+a2");
    const buf = readFileSync(file);
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = buf.toString("utf-8");
    expect(text).toContain("  tests/fixtures/プロジェクトのテスト用.csv");
    expect(text).toContain("+a2");
    expect(text).toContain("-プロジェクトで変えた");
  }, scaled(60_000));

  it("コマンド: update --dry-run --summary --log、check --log、知らないオプション・値の無い --log は止まる", () => {
    const dir = join(work, "v94-cli");
    app.init({ pkgDir: PKG, version: pkgJson.version, dir, log });
    const bin = join(PKG, "bin", "yojitsu-navi.mjs");
    const file = join(work, "v94-cli.log");
    const r = spawnSync(process.execPath, [bin, "update", dir, "--dry-run", "--summary", "--log", file], { encoding: "utf-8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("何も変えていません");
    expect(r.stdout).toContain(file);
    expect(readFileSync(file, "utf-8")).toContain("何も変えていません");
    const c = spawnSync(process.execPath, [bin, "check", dir, "--log", file], { encoding: "utf-8" });
    expect(c.status).toBe(0);
    expect(readFileSync(file, "utf-8")).toContain("揃っています");
    expect(spawnSync(process.execPath, [bin, "update", dir, "--log"], { encoding: "utf-8" }).stderr).toContain("--log のあとに");
    expect(spawnSync(process.execPath, [bin, "upgrade", dir, "--summary"], { encoding: "utf-8" }).stderr).toContain("知らないオプション");
    // 止まったときもログのファイルに残す
    const bad = spawnSync(process.execPath, [bin, "update", work, "--log", file], { encoding: "utf-8" });
    expect(bad.status).toBe(2);
    expect(readFileSync(file, "utf-8")).toContain(".yojitsu-navi.json がありません");
  }, scaled(60_000));

  it("reset-data: サンプルと同じファイルだけを空にする（作業時間の月は消し、CSV は見出しの行だけ）。--dry-run は何も変えない", () => {
    const sample = { "data/contracts.csv": "id\nC1\n", "data/mapping.csv": "code,id\nX,C1\n", "data/worklogs/2026-01.csv": "d,h\n1,2\n", "data/worklogs/_meta.json": "{}\n" };
    const pkg = fakePackage("v94-reset-pkg", "1.0.0", { ...v1, "data/contracts.csv": "id\n", "data/mapping.csv": "code,id\n" }, false, sample);
    const dir = join(work, "v94-reset");
    app.init({ pkgDir: pkg, version: "1.0.0", dir, log, sample: true });
    // 本番のものに置き換えたファイルは触らない
    writeFileSync(join(dir, "data", "mapping.csv"), "code,id\n本番,C9\n");
    const dry = app.resetData({ pkgDir: pkg, dir, log, dryRun: true });
    expect([dry.removed, dry.emptied]).toEqual([["data/worklogs/2026-01.csv", "data/worklogs/_meta.json"], ["data/contracts.csv"]]);
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe("id\nC1\n");
    const r = app.resetData({ pkgDir: pkg, dir, log, now: new Date(2030, 0, 2, 3, 4, 5) });
    expect(readFileSync(join(dir, "data", "contracts.csv"), "utf-8")).toBe("id\n");
    expect(readFileSync(join(dir, "data", "mapping.csv"), "utf-8")).toBe("code,id\n本番,C9\n");
    expect(existsSync(join(dir, "data", "worklogs", "2026-01.csv"))).toBe(false);
    expect(readFileSync(join(dir, r.backup, "data", "worklogs", "2026-01.csv"), "utf-8")).toBe("d,h\n1,2\n");
    expect(readFileSync(join(dir, "config.json"), "utf-8")).toBe(CONFIG());
    logs.length = 0;
    expect(app.resetData({ pkgDir: pkg, dir, log }).emptied).toEqual([]);
    expect(logs.join("\n")).toContain("ありません");
  }, scaled(60_000));

  describe("upgrade", () => {
    // npm run で動くスクリプトだけの小さなパッケージ（本物の npm ci・ビルドは重いので、CI と同じ順に呼ばれるかを確かめる）
    const pkgJsonFor = (v: string) =>
      JSON.stringify({
        name: "p",
        version: v,
        private: true,
        scripts: {
          validate: "node -e \"console.log('検証した'); process.exit(process.env.FAIL_VALIDATE ? 1 : 0)\"",
          typecheck: "node -e \"console.log('型チェックした')\"",
          test: "node -e \"console.log('テストした')\"",
          build: "node -e \"console.log('ビルドした')\"",
        },
      });
    const files = (v: string) => ({
      ...v1,
      // 設定の互換確認（§96）が通る本物の config.json
      "config.json": readFileSync(join(ROOT, "config.json"), "utf-8"),
      "src/a.js": `a${v}`,
      "package.json": pkgJsonFor(v),
      "package-lock.json": "{}\n",
      ".gitlab-ci.yml": "build:\n  script:\n    - node scripts/ci/install.mjs\n    - npm run validate\n    - npm run build\n",
      "scripts/ci/install.mjs": "console.log('依存を入れた')\n",
    });
    async function setup(name: string) {
      const dir = join(work, name);
      app.init({ pkgDir: fakePackage(`${name}-v1`, "1.0.0", files("1.0.0")), version: "1.0.0", dir, log });
      const up = await import(pathToFileURL(join(PKG, "lib", "upgrade.mjs")).href);
      return { dir, up, pkg: fakePackage(`${name}-v2`, "1.1.0", files("1.1.0")) };
    }

    it("update → npm ci → check → データ検証 → テスト（既定は飛ばす）→ ビルドを順に行い、要約を出してログに残す", async () => {
      const { dir, up, pkg } = await setup("v94-up");
      const screen: string[] = [];
      const file = join(dir, app.LOG_DIR, "upgrade-test.log");
      const o = out.createOutput({ file, summary: true, screen: (s: string) => screen.push(s), errScreen: (s: string) => screen.push(s) });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(r.steps.map((s: { status: string }) => s.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "skipped", "ok"]);
      expect(r.code).toBe(0);
      expect(screen.join("\n")).toContain("結果: すべて済みました");
      expect(screen.join("\n")).toContain("git push -u origin update-1.1.0");
      expect(screen.join("\n")).not.toContain("ビルドした");
      const text = readFileSync(file, "utf-8");
      for (const s of ["依存を入れた", "検証した", "ビルドした", "src/a.js"]) expect(text).toContain(s);
      expect(text).not.toContain("テストした");
      // ログは git に入れない（.gitignore が古い版でも、先に書いたログで update を止めず、コミットにも入れない）
      expect(git(dir, "ls-files", app.LOG_DIR)).toBe("");
      expect(git(dir, "status", "--porcelain", "--", ".", ":(exclude).yojitsu-navi-backup", ":(exclude).yojitsu-navi-log")).toBe("");
    }, scaled(120_000));

    it("失敗したところで止まり、残りは動かさない。テストは --test で動く", async () => {
      const { dir, up, pkg } = await setup("v94-up-fail");
      const screen: string[] = [];
      const o = out.createOutput({ screen: (s: string) => screen.push(s), errScreen: (s: string) => screen.push(s), summary: true });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, test: true, env: { ...process.env, FAIL_VALIDATE: "1" } });
      expect(r.code).toBe(1);
      expect(r.steps.map((s: { status: string }) => s.status)).toEqual(["ok", "ok", "ok", "ok", "failed", "notRun", "notRun"]);
      expect(screen.join("\n")).toContain("検証した");
      expect(screen.join("\n")).toContain("データ検証（npm run validate） で止まりました");
      const again = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, test: true, env: { ...process.env, FAIL_VALIDATE: "" } });
      expect(again.steps.map((s: { status: string }) => s.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "ok"]);
    }, scaled(120_000));

    it("自動のコミットに失敗したら（フックに断られたなど）update の手順で止まる。--no-commit なら進む", async () => {
      const { dir, up, pkg } = await setup("v94-up-hook");
      writeFileSync(join(dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const o = out.createOutput({ screen: () => {}, errScreen: () => {} });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(r.steps.map((s: { status: string }) => s.status)).toEqual(["failed", "notRun", "notRun", "notRun", "notRun", "notRun", "notRun"]);
      expect(r.code).toBe(1);
    }, scaled(60_000));

    it("--log でプロジェクトの中のファイルを選んでも、update を止めずコミットにも入れない。子の出力は区切りの途中で分かれても化けない", async () => {
      const { dir, up } = await setup("v94-up-log");
      // 「日本語の診断」を 1 文字の途中で 2 回に分けて出す
      const split = "const b = Buffer.from('日本語の診断\\n'); process.stdout.write(b.subarray(0, 4)); setTimeout(() => process.stdout.write(b.subarray(4)), 50);\n";
      const pkg = fakePackage("v94-up-log-v2", "1.1.0", { ...files("1.1.0"), "scripts/ci/install.mjs": split });
      const file = join(dir, "output.txt");
      const o = out.createOutput({ file, summary: true, screen: () => {}, errScreen: () => {} });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(r.code).toBe(0);
      expect(git(dir, "ls-files", "output.txt")).toBe("");
      const text = readFileSync(file, "utf-8");
      expect(text).toContain("日本語の診断");
      expect(text).not.toContain("\uFFFD");
      expect(r.steps[0].note).not.toContain("パッケージに無いファイル");
    }, scaled(120_000));

    it("config.json が新しい版で動かなければ（必須の項目が無い・値が違う）設定の互換確認で止まる。直せば進む（§96）", async () => {
      const { dir, up, pkg } = await setup("v96-up-config");
      const cfg = JSON.parse(readFileSync(join(dir, "config.json"), "utf-8"));
      cfg.taskCodeCheck.onChange = "halt";
      delete cfg.forecastRecentMonths;
      cfg.oldSetting = 1;
      writeFileSync(join(dir, "config.json"), JSON.stringify(cfg, null, 2));
      git(dir, "commit", "-qam", "本番の設定");
      const screen: string[] = [];
      const o = out.createOutput({ screen: (s: string) => screen.push(s), errScreen: (s: string) => screen.push(s), summary: true });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(r.code).toBe(1);
      expect(r.steps.map((s: { status: string }) => s.status)).toEqual(["ok", "failed", "notRun", "notRun", "notRun", "notRun", "notRun"]);
      const text = screen.join("\n");
      expect(text).toContain("taskCodeCheck.onChange");
      expect(text).toContain("forecastRecentMonths: 必須の項目がありません");
      expect(text).toContain("設定の互換確認（config.json） で止まりました");
      // 直してコミットすれば、注意（使わない項目）だけでは止まらない
      cfg.taskCodeCheck.onChange = "warn";
      cfg.forecastRecentMonths = 3;
      writeFileSync(join(dir, "config.json"), JSON.stringify(cfg, null, 2));
      git(dir, "commit", "-qam", "設定を直す");
      const again = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(again.code).toBe(0);
      expect(again.steps[1].note).toContain("注意 1");
    }, scaled(120_000));

    it("依存は package-lock.json が前と同じなら入れ直さない。テストはプロジェクトで手を加えたコードがあるときだけ動かす（SPEC §104）", async () => {
      const { dir, up, pkg } = await setup("v100-up-auto");
      // 本物の npm ci と同じく node_modules を作る
      const withModules = fakePackage("v100-up-auto-v2", "1.1.0", { ...files("1.1.0"), "scripts/ci/install.mjs": "(await import('node:fs')).mkdirSync('node_modules', { recursive: true });\nconsole.log('依存を入れた')\n" });
      const o = out.createOutput({ screen: () => {}, errScreen: () => {}, summary: true });
      const env = { ...process.env, YOJITSU_RUN_TESTS: "" };
      const r = await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env });
      expect(r.steps.map((s: { status: string }) => s.status)).toEqual(["ok", "ok", "ok", "ok", "ok", "skipped", "ok"]);
      expect(r.steps[5].note).toContain("プロジェクトで手を加えたコードが無い");
      expect(existsSync(join(dir, up.INSTALL_STAMP))).toBe(true);
      // 2 回目: lock ファイルが同じなので依存は入れ直さない（--install なら入れる）
      const again = await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env });
      expect(again.steps[2]).toMatchObject({ status: "skipped" });
      expect((await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env, install: true })).steps[2].status).toBe("ok");
      // プロジェクトで足したスクリプトがあればテストを動かす。--no-test（test: false）なら動かさない
      writeFileSync(join(dir, "scripts", "local-tool.mjs"), "console.log('独自')\n");
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", "プロジェクトのスクリプト");
      const withLocal = await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env });
      expect(withLocal.steps[5]).toMatchObject({ status: "ok" });
      expect(withLocal.steps[5].note).toContain("プロジェクトで手を加えたコード 1 ファイル");
      expect((await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env, test: false })).steps[5].status).toBe("skipped");
      expect((await up.upgrade({ pkgDir: withModules, version: "1.1.0", dir, out: o, env: { ...env, YOJITSU_RUN_TESTS: "0" } })).steps[5].status).toBe("skipped");
      expect(up.localCodeChanges(["package.json"], ["docs/memo.md", "certs/ca.pem", "vitest.config.ts", "src/x.md"])).toEqual(["package.json", "src/x.md", "vitest.config.ts"]);
    }, scaled(180_000));

    it("新しい版で無くなるファイルをプロジェクトの版のまま残したら、テストを動かす", async () => {
      const { dir, up } = await setup("v100-up-keptremoved");
      writeFileSync(join(dir, "src", "a.js"), "社内");
      git(dir, "commit", "-qam", "プロジェクトの変更");
      const { "src/a.js": _drop, ...rest } = files("1.1.0");
      const pkg = fakePackage("v100-up-keptremoved-v2", "1.1.0", rest);
      const o = out.createOutput({ screen: () => {}, errScreen: () => {}, summary: true });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, update: { keepLocal: true }, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(r.steps[5]).toMatchObject({ status: "ok" });
      expect(readFileSync(join(dir, "src", "a.js"), "utf-8")).toBe("社内");
    }, scaled(120_000));

    it("--dry-run は何も変えずに、止まらずに進めるか・依存とテストを動かすかを出す。止まる理由があれば終了コード 2（SPEC §104）", async () => {
      const { dir, up, pkg } = await setup("v100-up-dry");
      const head = git(dir, "rev-parse", "HEAD");
      const screen: string[] = [];
      const o = out.createOutput({ screen: (s: string) => screen.push(s), errScreen: (s: string) => screen.push(s), summary: true });
      const ok = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, dryRun: true, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(ok.code).toBe(0);
      expect(screen.join("\n")).toContain("止まらずに進めます");
      expect(screen.join("\n")).toContain("テスト: 動かさない");
      expect(git(dir, "rev-parse", "HEAD")).toBe(head);
      expect(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).version).toBe("1.0.0");
      // コミットしていない変更があれば、本番の upgrade と同じく止まると出す
      writeFileSync(join(dir, "config.json"), `${readFileSync(join(dir, "config.json"), "utf-8")}\n`);
      screen.length = 0;
      expect((await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, dryRun: true })).code).toBe(2);
      expect(screen.join("\n")).toMatch(/止まります[\s\S]*コミットしていない変更[\s\S]*config\.json/);
      git(dir, "checkout", "--", "config.json");
      writeFileSync(join(dir, "src", "a.js"), "社内");
      git(dir, "commit", "-qam", "プロジェクトの変更");
      screen.length = 0;
      const stop = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, dryRun: true });
      expect(stop.code).toBe(2);
      expect(screen.join("\n")).toMatch(/止まります[\s\S]*src\/a\.js/);
      // --keep-local を付ければ止まらず、残すファイルがあるのでテストを動かす
      screen.length = 0;
      const kept = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o, dryRun: true, update: { keepLocal: true }, env: { ...process.env, YOJITSU_RUN_TESTS: "" } });
      expect(kept.code).toBe(0);
      expect(screen.join("\n")).toContain("テスト: 動かす（プロジェクトで手を加えたコード 1 ファイル）");
    }, scaled(120_000));

    it("プロジェクトで変えたファイルで update が止まれば、終了コード 2 で止まる", async () => {
      const { dir, up, pkg } = await setup("v94-up-conflict");
      writeFileSync(join(dir, "src", "a.js"), "社内");
      git(dir, "commit", "-qam", "プロジェクトの変更");
      const o = out.createOutput({ screen: () => {}, errScreen: () => {} });
      const r = await up.upgrade({ pkgDir: pkg, version: "1.1.0", dir, out: o });
      expect(r.code).toBe(2);
      expect(r.steps[0].status).toBe("failed");
    }, scaled(60_000));
  });
});

describe("CI 定義", () => {
  it("依存込みのプロジェクトは vendor/npm-cache から外に出ずに入れる", () => {
    const ci = readFileSync(join(ROOT, ".gitlab-ci.yml"), "utf-8");
    expect(ci).toContain("node scripts/ci/install.mjs");
    const install = readFileSync(join(ROOT, "scripts", "ci", "install.mjs"), "utf-8");
    // 依存込みかどうかは印のキー（installKey の vendor = vendor/npm-cache があるか）で見る（SPEC §128）
    expect(install).toContain("key.vendor");
    expect(readFileSync(join(ROOT, "scripts", "lib", "install-stamp.mjs"), "utf-8")).toContain('VENDOR_CACHE = "vendor/npm-cache"');
    expect(install).toContain('["ci", "--offline", "--cache", "vendor/npm-cache"');
    expect(readFileSync(join(ROOT, ".gitignore"), "utf-8")).toContain("vendor/npm-cache/_logs/");
  });
});

describe("CI 定義とファイルの整合（SPEC §85）", () => {
  let ci: any;
  beforeAll(async () => {
    ci = await import(pathToFileURL(join(PKG, "lib", "ci-files.mjs")).href);
  });

  /** 一時的に PC 全体の git 設定（core.excludesFile）を差し替える。導入先の PC で *.mjs などを除外していても CI のファイルが入ることの確認用 */
  function withGlobalIgnore<T>(patterns: string, fn: () => T): T {
    const dir = mkdtempSync(join(work, "gitglobal-"));
    writeFileSync(join(dir, "ignore"), patterns);
    writeFileSync(join(dir, "config"), `[core]\n\texcludesFile = ${join(dir, "ignore").split(sep).join("/")}\n`);
    const prev = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = join(dir, "config");
    try {
      return fn();
    } finally {
      if (prev === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = prev;
    }
  }

  it("CI 定義のコマンド・npm run の中身・読み込み先を辿って、要るファイルを洗い出す", () => {
    const r = ci.checkCiFiles(ROOT, { git: false });
    for (const f of [".gitlab-ci.yml", "package.json", "package-lock.json", "scripts/ci/install.mjs", "scripts/lib/npm.mjs", "scripts/ci/fetch-data.mjs", "scripts/ci/push-data-mr.mjs", "scripts/ci/pages.mjs", "scripts/validate-data.ts", "scripts/build.ts", "scripts/seed-npm-cache.mjs", "scripts/fetch-worklogs.ts", "scripts/fetch-members.ts", "tests/test-env.ts", "tsconfig.json", "vitest.config.ts", "src/core/index.ts"].filter((f) => f !== "src/core/index.ts" || r.required.includes(f))) {
      expect(r.required).toContain(f);
    }
    expect([r.missing, r.missingScripts]).toEqual([[], []]);
  });

  it("参照の取り出し: script の 1 行・配列の形・npm run の pre/post・無いスクリプト・CI 用スクリプトの中の npm run", () => {
    const dir = mkdtempSync(join(work, "refs-"));
    const put = (f: string, body: string) => {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), body);
    };
    put(".gitlab-ci.yml", ["default:", "  before_script:", "    - node scripts/ci/a.mjs", "job:", "  script:", "    # node scripts/ci/comment.mjs", '    - "npm run build"', "    - npm run nope", "other:", '  script: ["node ./scripts/ci/b.mjs x"]', "  artifacts:", "    paths:", "      - dist/", ""].join("\n"));
    put("package.json", JSON.stringify({ scripts: { prebuild: "node scripts/pre.mjs", build: "tsx scripts/build.ts --out dist", inner: "node scripts/inner.mjs" } }));
    put("package-lock.json", "{}");
    put("scripts/ci/a.mjs", 'import { x } from "../lib/x.mjs";\nnpm(["run", "inner"]);\n');
    put("scripts/lib/x.mjs", 'export * from "./y.js";\n');
    put("scripts/lib/y.ts", "export const y = 1;\n");
    put("scripts/ci/b.mjs", 'await import("./c.mjs");\n');
    put("scripts/pre.mjs", "");
    put("scripts/build.ts", 'import "../src/z.js";\n');
    const r = ci.checkCiFiles(dir, { git: false });
    expect(r.required).toEqual([".gitlab-ci.yml", "package-lock.json", "package.json", "scripts/build.ts", "scripts/ci/a.mjs", "scripts/ci/b.mjs", "scripts/ci/c.mjs", "scripts/inner.mjs", "scripts/lib/x.mjs", "scripts/lib/y.ts", "scripts/pre.mjs", "src/z.js"]);
    expect(r.missing).toEqual(["scripts/ci/c.mjs", "scripts/inner.mjs", "src/z.js"]);
    expect(r.missingScripts).toEqual(["nope"]);
    expect(ci.describeCiProblems(r)).toMatch(/scripts\/ci\/c\.mjs[\s\S]*nope/);
  });

  it("include: の local のファイル（.gitlab-ci.local.yml）も要るファイルにし、その中のコマンドも辿る（SPEC §91.1）", () => {
    const dir = mkdtempSync(join(work, "incl-"));
    const put = (f: string, body: string) => {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), body);
    };
    expect(ci.ciLocalIncludes(["include:", "  - local: .gitlab-ci.local.yml", '  - local: "/ci/extra.yml"', "  - project: g/p", "    file: x.yml", ""].join("\n"))).toEqual([".gitlab-ci.local.yml", "ci/extra.yml"]);
    put(".gitlab-ci.yml", ["include:", "  - local: .gitlab-ci.local.yml", "job:", "  script:", "    - node scripts/ci/a.mjs", ""].join("\n"));
    put("scripts/ci/a.mjs", "");
    const missing = ci.checkCiFiles(dir, { git: false });
    expect(missing.missing).toEqual([".gitlab-ci.local.yml"]);
    put(".gitlab-ci.local.yml", ["local-job:", "  script:", "    - node scripts/local.mjs", ""].join("\n"));
    const r = ci.checkCiFiles(dir, { git: false });
    expect(r.required).toEqual([".gitlab-ci.local.yml", ".gitlab-ci.yml", "scripts/ci/a.mjs", "scripts/local.mjs"]);
    expect(r.missing).toEqual(["scripts/local.mjs"]);
    // include 先がさらに include するファイルも辿る（循環しても止まる）
    put(".gitlab-ci.local.yml", ["include:", "  - local: ci/nested.yml", "  - local: .gitlab-ci.yml", ""].join("\n"));
    put("ci/nested.yml", ["include:", "  - local: .gitlab-ci.local.yml", "  - local: missing-ci.yml", ""].join("\n"));
    const n = ci.checkCiFiles(dir, { git: false });
    expect(n.required).toEqual([".gitlab-ci.local.yml", ".gitlab-ci.yml", "ci/nested.yml", "missing-ci.yml", "scripts/ci/a.mjs"]);
    expect(n.missing).toEqual(["missing-ci.yml"]);
  });

  it("git: 追加しただけ（未コミット）のファイルは未コミットと出す。リポジトリのサブフォルダにあるプロジェクトも正しく見る", () => {
    const repo = mkdtempSync(join(work, "nested-"));
    const dir = join(repo, "src");
    mkdirSync(dir);
    writeFileSync(join(dir, ".gitlab-ci.yml"), "job:\n  script:\n    - node src/run.mjs\n    - node staged.mjs\n");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "run.mjs"), "");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "1");
    writeFileSync(join(dir, "staged.mjs"), "");
    git(repo, "add", "-A");
    const r = ci.checkCiFiles(dir);
    expect([r.missing, r.untracked]).toEqual([[], ["staged.mjs"]]);
  });

  it("init 直後のプロジェクト: CI が使うファイルがすべてあり、最初のコミットに入っている（PC 全体の git 除外設定に当たっても）", () => {
    const dir = join(work, "ci-init");
    withGlobalIgnore("*.mjs\nscripts/ci/\nlib/\n", () => app.init({ pkgDir: PKG, version: pkgJson.version, dir, log }));
    const r = ci.checkCiFiles(dir);
    expect(r.required).toContain("scripts/ci/install.mjs");
    expect(r.required).toContain("scripts/lib/npm.mjs");
    expect([r.missing, r.untracked, r.missingScripts]).toEqual([[], [], []]);
    // パッケージのファイルは全部コミットされている
    const tracked = new Set(git(dir, "ls-files").split("\n"));
    expect(Object.keys(JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8")).files).filter((f) => !tracked.has(f))).toEqual([]);
    const cli = spawnSync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "check", dir], { encoding: "utf-8" });
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain("揃っています");
  }, 120_000);

  it("update: 前の版で欠けていた・コミットされていなかった CI のファイルを入れ直してコミットする", () => {
    const dir = join(work, "ci-update");
    app.init({ pkgDir: PKG, version: pkgJson.version, dir, log });
    // 前の版を再現: CI が使うファイルが無い／フォルダにはあるがコミットされていない（git の除外設定に当たった）
    git(dir, "rm", "-q", "scripts/ci/install.mjs");
    git(dir, "rm", "-q", "--cached", "scripts/lib/npm.mjs");
    const manifest = JSON.parse(readFileSync(join(dir, app.MANIFEST), "utf-8"));
    writeFileSync(join(dir, app.MANIFEST), JSON.stringify({ ...manifest, version: "0.0.1" }));
    git(dir, "add", app.MANIFEST);
    git(dir, "commit", "-qm", "前の版");
    expect(spawnSync(process.execPath, [join(PKG, "bin", "yojitsu-navi.mjs"), "check", dir], { encoding: "utf-8" }).status).toBe(2);
    const r = withGlobalIgnore("scripts/lib/npm.mjs\n", () => app.update({ pkgDir: PKG, version: pkgJson.version, dir, log }));
    expect(r.added).toContain("scripts/ci/install.mjs");
    expect(r.branch).toBe(`update-${pkgJson.version}`);
    expect(git(dir, "status", "--porcelain")).toBe("");
    const c = ci.checkCiFiles(dir);
    expect([c.missing, c.untracked, c.missingScripts]).toEqual([[], [], []]);
  }, 120_000);

  it("CI が使うファイルが揃わないパッケージでは init・update が止まる（知らせて CI の失敗を防ぐ）", () => {
    const files = { ".gitlab-ci.yml": "job:\n  script:\n    - node scripts/ci/run.mjs\n", "package.json": "{}", "package-lock.json": "{}", "config.json": CONFIG(), "scripts/ci/run.mjs": 'import "../lib/gone.mjs";\n' };
    const pkg = fakePackage("ci-broken", "1.0.0", files);
    expect(() => app.init({ pkgDir: pkg, version: "1.0.0", dir: join(work, "ci-broken-proj"), log })).toThrow(/scripts\/lib\/gone\.mjs/);
    const ok = fakePackage("ci-ok", "1.0.0", { ...files, "scripts/lib/gone.mjs": "" });
    const dir = join(work, "ci-ok-proj");
    app.init({ pkgDir: ok, version: "1.0.0", dir, log });
    expect(() => app.update({ pkgDir: fakePackage("ci-broken2", "1.1.0", files), version: "1.1.0", dir, log })).toThrow(/scripts\/lib\/gone\.mjs/);
  }, scaled(60_000));
});

describe("yojitsu-navi の計算コア", () => {
  it("パッケージは 1 つ（yojitsu-navi）で、import の入口が計算コア", () => {
    expect(pkgJson.name).toBe("yojitsu-navi");
    expect(pkgJson.exports["."]).toEqual({ types: "./dist/core/index.d.ts", import: "./dist/core/index.js" });
    expect(pkgJson.dependencies ?? {}).toEqual({});
  });

  it("src/core が読むのは src/core と src/i18n（パッケージに入るもの）だけ", () => {
    const dir = join(ROOT, "src", "core");
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      for (const m of readFileSync(join(dir, f), "utf-8").matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm)) {
        const spec = (m[1] ?? m[2] ?? m[3])!;
        if (spec.startsWith("./") || spec === "../i18n/index.js") continue;
        bad.push(`${f}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("dist の公開 API が src/core/index.ts と同じ", async () => {
    const dist = await import(pathToFileURL(join(PKG, "dist", "core", "index.js")).href);
    expect(Object.keys(dist).sort()).toEqual(Object.keys(src).sort());
  });

  it("パッケージに計算コア（dist/core・dist/i18n）が入り、.ts のソースは入らない", () => {
    const files = packed;
    for (const f of ["dist/core/index.js", "dist/core/index.d.ts", "dist/i18n/ja.js"]) expect(files).toContain(f);
    expect(files.filter((f) => f.startsWith("dist/") && f.endsWith(".ts") && !f.endsWith(".d.ts"))).toEqual([]);
  });

  it("別プロジェクトから Node で読み込める（ルートと個別のモジュール）", () => {
    const script = [
      'import { monthRange, formatYen, buildModel } from "yojitsu-navi";',
      'import { effectiveSaveMode } from "yojitsu-navi/gitlab";',
      'console.log(JSON.stringify([monthRange("2026-03", "2026-05"), formatYen(1234567, "millionYen"), typeof buildModel, typeof effectiveSaveMode]));',
    ].join("\n");
    writeFileSync(join(consumer, "run.mjs"), script);
    const r = spawnSync(process.execPath, ["run.mjs"], { cwd: consumer, encoding: "utf-8" });
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual([["2026-03", "2026-04", "2026-05"], src.formatYen(1234567, "millionYen"), "function", "function"]);
  });

  it("別プロジェクトの TypeScript で型が解決できる（型の誤りは誤りとして出る）", async () => {
    const ok = [
      'import { monthRange, type Contract, type MoneyUnit } from "yojitsu-navi";',
      'import type { MasterEditConfig } from "yojitsu-navi/types";',
      'const m: string[] = monthRange("2026-04", "2026-06");',
      'const u: MoneyUnit = "thousandYen";',
      "const c: Contract | undefined = undefined;",
      "const e: MasterEditConfig | undefined = undefined;",
      "export { m, u, c, e };",
    ].join("\n");
    writeFileSync(join(consumer, "ok.ts"), ok);
    writeFileSync(join(consumer, "ng.ts"), 'import { monthRange } from "yojitsu-navi";\nexport const n: number = monthRange("2026-04", "2026-06");\n');
    const tsc = (file: string) =>
      runAsync(process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "--strict", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--target", "ES2022", file], { cwd: consumer });
    const [good, bad] = await Promise.all([tsc("ok.ts"), tsc("ng.ts")]);
    expect(good.stdout + good.stderr).toBe("");
    expect(good.status).toBe(0);
    expect(bad.status).not.toBe(0);
    expect(bad.stdout).toMatch(/TS2322/);
  }, scaled(60_000));
});

describe("eject: パッケージから切り離す（SPEC §210）", () => {
  let ej: any;
  const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf-8");
  /** 本物のパッケージで作ったプロジェクト（本番のデータと設定に見立てた変更つき） */
  function project(name: string): string {
    const dir = join(work, name);
    app.init({ pkgDir: PKG, version: pkgJson.version, dir, log });
    writeFileSync(join(dir, "config.json"), read(dir, "config.json").replace(/\n$/, "\n\n"));
    writeFileSync(join(dir, "data", "contracts.csv"), `${read(dir, "data/contracts.csv")}C900,本番の顧客 yojitsu-navi 予実ナビ,,,,,,\n`);
    writeFileSync(join(dir, "local-note.md"), "プロジェクトで足したファイル。yojitsu-navi update で更新する\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "本番のデータ");
    return dir;
  }
  beforeAll(async () => {
    ej = await import(pathToFileURL(join(PKG, "lib", "eject.mjs")).href);
  });

  it("パッケージに、切り離すときに足すもの（テスト一式・変更の決まり・保守の手引き・テストを動かす仕組み）が入っている", () => {
    for (const f of ["dev/CONTRIBUTING.md", "dev/tests/e2e/playwright.config.ts", "dev/tests/unit/budget.test.ts", "own/docs/MAINTENANCE.md", "own/scripts/test-sample.mjs", "own/CHANGELOG.md", "lib/eject.mjs", "lib/eject-edits.mjs"]) expect(packed, f).toContain(f);
    // 組み立て・公開のためのもの、開発の経緯の記録は入れない
    expect(packed.filter((f) => /^dev\/(?:packages|\.github)\/|CLAUDE\.md|PROJECT_HANDOVER|RELEASE\.md|check-publish|bump-version|app-package\.test/.test(f))).toEqual([]);
    expect(packed.filter((f) => /PROJECT_HANDOVER|RELEASE\.md/.test(f))).toEqual([]);
  });

  it("--dry-run は何も変えずに、足す・書き換える・消すファイルを出す。残る言い回しはプロジェクトで足したファイルの分だけ", () => {
    const dir = project("eject-dry");
    const out: string[] = [];
    const r = ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, dryRun: true, log: (s: string) => out.push(s) });
    expect(r.applied).toBe(false);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(r.missed).toEqual([]);
    expect(r.added).toEqual(expect.arrayContaining(["CONTRIBUTING.md", "docs/MAINTENANCE.md", "scripts/test-sample.mjs", "tests/sample/config.json", "tests/sample/data/contracts.csv", "tests/e2e/smoke.spec.ts"]));
    expect(r.removed).toEqual(expect.arrayContaining(["LICENSE", "scripts/lib/config-migrate.mjs"]));
    // プロジェクトで足したファイルは書き換えず、残っている場所を知らせる。本番のデータ・設定は見ない
    expect(r.traces.map((t: { path: string }) => t.path)).toEqual(["local-note.md"]);
    expect(out.join("\n")).toMatch(/何も変えていません/);
  }, scaled(60_000));

  it("切り離す: 記録・LICENSE を消し、テスト一式と手引きを足し、言い回しを直す。data/・config.json は変えない", () => {
    const dir = project("eject-run");
    rmSync(join(dir, "local-note.md"));
    git(dir, "commit", "-q", "-am", "足したファイルを消す");
    mkdirSync(join(dir, ".yojitsu-navi-backup", "x"), { recursive: true });
    mkdirSync(join(dir, ".yojitsu-navi-log"), { recursive: true });
    const before = { config: read(dir, "config.json"), contracts: read(dir, "data/contracts.csv"), local: read(dir, ".gitlab-ci.local.yml") };
    const out: string[] = [];
    const r = ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, log: (s: string) => out.push(s) });
    expect(r.traces).toEqual([]);
    expect(r.missed).toEqual([]);
    expect(read(dir, "config.json")).toBe(before.config);
    expect(read(dir, "data/contracts.csv")).toBe(before.contracts);
    for (const f of [".yojitsu-navi.json", "LICENSE", ".yojitsu-navi-log", ".yojitsu-navi-backup", "docs/RELEASE.md", "docs/PROJECT_HANDOVER.md", "CLAUDE.md", "packages"]) expect(existsSync(join(dir, f)), f).toBe(false);
    expect(existsSync(join(dir, ".backup-old", "x"))).toBe(true);
    const pkg = JSON.parse(read(dir, "package.json"));
    expect(pkg).toMatchObject({ name: "yojitsu-navi", private: true, license: "UNLICENSED", version: pkgJson.version });
    expect(pkg.scripts).toMatchObject({ test: "node scripts/test-sample.mjs unit", "test:e2e": "node scripts/test-sample.mjs e2e", "test:ci": "node scripts/test-sample.mjs ci", check: "npm run typecheck && npm run validate && npm run test" });
    // 依存は変えない（package-lock.json は名前とライセンスの表記だけ）
    expect(pkg.dependencies).toEqual(rootJson.dependencies);
    expect(pkg.devDependencies).toEqual(rootJson.devDependencies);
    const lock = JSON.parse(read(dir, "package-lock.json"));
    const rootLock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf-8"));
    expect(lock.packages[""].license).toBe("UNLICENSED");
    expect(Object.keys(lock.packages)).toEqual(Object.keys(rootLock.packages));
    expect(lock.packages["node_modules/xlsx"]).toEqual(rootLock.packages["node_modules/xlsx"]);
    // 外部のライセンスの表記は残す
    expect(read(dir, "src/fonts/OFL.txt")).toBe(readFileSync(join(ROOT, "src/fonts/OFL.txt"), "utf-8"));
    // CI の test ジョブは見本のデータの写しで動かす。CI が使うファイルは揃っている
    expect(read(dir, ".gitlab-ci.yml")).toContain("    - npm run test:ci\n");
    expect(read(dir, ".gitlab-ci.yml")).not.toMatch(/npx vitest/);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "切り離す");
    expect(() => app.check({ dir, log })).not.toThrow();
    // 文書: 目印が残らず、手引きへのリンクがある。変更履歴は切り離した版から
    expect(read(dir, "README.md")).toContain("docs/MAINTENANCE.md");
    expect(read(dir, "CHANGELOG.md")).toContain(`## ${pkgJson.version}`);
    expect(read(dir, "CHANGELOG.md")).not.toMatch(/## 0\.1\.0/);
    expect(read(dir, "docs/SPEC.md")).toMatch(/^## 44\. （欠番）$/m);
    expect(read(dir, ".gitignore")).toMatch(/^\.test-work\/$/m);
    expect(read(dir, ".gitignore")).not.toMatch(/packages\/|yojitsu-navi/);
    // .gitlab-ci.local.yml は先頭の説明だけ変わる（項目はそのまま）
    const strip = (t: string) => t.split("\n").filter((l) => !l.startsWith("#")).join("\n");
    expect(strip(read(dir, ".gitlab-ci.local.yml"))).toBe(strip(before.local));
    // もう一度は実行できない（記録が無い）
    expect(() => ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, log })).toThrow(/\.yojitsu-navi\.json がありません/);
    expect(out.join("\n")).toMatch(/次に行うこと/);
  }, scaled(120_000));

  it("--name・--title で名前を付け替える（保存のキーは変えない）。見本のデータの写しを作れる", async () => {
    const dir = project("eject-name");
    rmSync(join(dir, "local-note.md"));
    git(dir, "commit", "-q", "-am", "足したファイルを消す");
    const r = ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, name: "budget-board", title: "予算ボード", log });
    expect(r.traces).toEqual([]);
    expect(JSON.parse(read(dir, "package.json")).name).toBe("budget-board");
    expect(JSON.parse(read(dir, "package-lock.json")).name).toBe("budget-board");
    expect(read(dir, "README.md")).toMatch(/^# 予算ボード$/m);
    expect(read(dir, "src/components/state.js")).toContain('"yojitsu-navi:state:v3"');
    expect(read(dir, "src/i18n/ja.js")).not.toContain("予実ナビ");
    // 保存のキーを見ている所（先読みしたページの作り直しの判定）は、名前を付け替えても前のまま
    expect(read(dir, "observablehq.config.js")).toContain('k.startsWith("yojitsu-navi:")');
    // 本番のデータは名前が入っていても変えない
    expect(read(dir, "data/contracts.csv")).toContain("本番の顧客 yojitsu-navi 予実ナビ");
    // 見本のデータの写し: プログラムは今のもの、data/ と config.json は見本。本番の data/ は写さない
    // 依存は開発元のものをつなぐ（テストの実行中に空の node_modules/ ができていることがあるので、あれば消す）
    rmSync(join(dir, "node_modules"), { recursive: true, force: true });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    const s = await runAsync(process.execPath, ["scripts/test-sample.mjs", "sync"], { cwd: dir });
    expect(s.stderr).toBe("");
    expect(s.status).toBe(0);
    const w = join(dir, ".test-work");
    expect(read(w, "data/contracts.csv")).toBe(readFileSync(join(ROOT, "data/contracts.csv"), "utf-8"));
    expect(read(w, "data/contracts.csv")).not.toContain("本番の顧客");
    expect(read(w, "package.json")).toBe(read(dir, "package.json"));
    expect(existsSync(join(w, "tests", "sample"))).toBe(false);
    expect(git(dir, "status", "--porcelain", "--", ".test-work")).toBe("");
  }, scaled(180_000));

  it("版が違う・コミットしていない変更がある・名前の形が違うときは止まる", () => {
    const dir = project("eject-guard");
    expect(() => ej.eject({ pkgDir: PKG, version: "99.0.0", dir, log })).toThrow(/先に yojitsu-navi upgrade/);
    expect(() => ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, name: "Budget Board", log })).toThrow(/--name/);
    // 画面に出す名前はソースの文字列にそのまま入るので、区切りになる文字は受け付けない
    for (const title of ['Budget "Board"', "a\\b", "a`b", "a<b", "a\nb", "a${b}"]) expect(() => ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, title, log }), title).toThrow(/--title に使えない文字/);
    // --log の書き出し先（このコマンドが先に作る）は、コミットしていない変更に数えない
    writeFileSync(join(dir, "eject.log"), "");
    writeFileSync(join(dir, "README.md"), "x\n");
    expect(() => ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, exclude: [join(dir, "eject.log")], log })).toThrow(/コミットしていない変更/);
    expect(existsSync(join(dir, ".yojitsu-navi.json"))).toBe(true);
    git(dir, "checkout", "--", "README.md");
    ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, exclude: [join(dir, "eject.log")], log });
    expect(existsSync(join(dir, ".yojitsu-navi.json"))).toBe(false);
    expect(read(dir, "eject.log")).toBe("");
  }, scaled(60_000));

  describe("eject-update: 切り離したあとで新しい版の変更を取り込む（SPEC §212）", () => {
    /** 版を上げたパッケージの写し（1 つ変える・1 つ足す・1 つ消す・README を変える） */
    function nextPackage(name: string): string {
      const pkg = join(work, name);
      cpSync(PKG, pkg, { recursive: true });
      writeFileSync(join(pkg, "template", "src", "components", "dom.js"), `${read(pkg, "template/src/components/dom.js")}// 新しい版の変更\n`);
      writeFileSync(join(pkg, "template", "README.md"), `${read(pkg, "template/README.md")}\n新しい版で足した文\n`);
      writeFileSync(join(pkg, "template", "src", "components", "new-part.js"), "export const added = 1;\n");
      rmSync(join(pkg, "template", "docs", "UI_NOTES.md"));
      rmSync(join(pkg, "template", "docs", "CORE_NOTES.md"));
      return pkg;
    }

    it("切り離した直後は、記録の指紋がプログラムの全ファイルと合う（パッケージの名前は入らない）", () => {
      const dir = project("eu-record");
      rmSync(join(dir, "local-note.md"));
      git(dir, "commit", "-q", "-am", "足したファイルを消す");
      ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, name: "budget-board", title: "予算ボード", log });
      const text = read(dir, ".base-files.json");
      expect(text).not.toMatch(/yojitsu-navi|予実ナビ/);
      const rec = JSON.parse(text);
      expect(rec).toMatchObject({ version: pkgJson.version, name: "budget-board", title: "予算ボード" });
      const files = Object.entries(rec.files) as [string, string][];
      expect(files.length).toBeGreaterThan(400);
      expect(files.filter(([f, h]) => !existsSync(join(dir, f)) || ej.fingerprint(readFileSync(join(dir, f))) !== h).map(([f]) => f)).toEqual([]);
      for (const f of ["config.json", "data/contracts.csv", "CHANGELOG.md", ".base-files.json", ".gitlab-ci.local.yml"]) expect(rec.files[f], f).toBeUndefined();
      expect(read(dir, ".gitignore")).toContain(".incoming/\n");
    }, scaled(120_000));

    it("変えていないファイルだけを新しい中身にし、プロジェクトで変えたファイルはそのままにして .incoming/ に置く", () => {
      const dir = project("eu-run");
      rmSync(join(dir, "local-note.md"));
      git(dir, "commit", "-q", "-am", "足したファイルを消す");
      ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, name: "budget-board", title: "予算ボード", log });
      // 切り離したあとのプロジェクトの変更: README と state.js を直し、UI_NOTES を直す（新しい版では無くなる）
      writeFileSync(join(dir, "README.md"), `${read(dir, "README.md")}プロジェクトで直した\n`);
      writeFileSync(join(dir, "src", "components", "state.js"), `${read(dir, "src/components/state.js")}// プロジェクトで直した\n`);
      writeFileSync(join(dir, "docs", "UI_NOTES.md"), `${read(dir, "docs/UI_NOTES.md")}プロジェクトで直した\n`);
      writeFileSync(join(dir, "CHANGELOG.md"), `${read(dir, "CHANGELOG.md")}プロジェクトの変更履歴\n`);
      // 新しい版で足されるファイルと同じ場所を、プロジェクトでフォルダにしてある
      mkdirSync(join(dir, "src", "components", "new-part.js"));
      writeFileSync(join(dir, "src", "components", "new-part.js", "index.js"), "export const mine = 1;\n");
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "切り離して、直す");
      const pkg = nextPackage("eu-pkg");
      const before = { readme: read(dir, "README.md"), state: read(dir, "src/components/state.js"), data: read(dir, "data/contracts.csv"), config: read(dir, "config.json"), changelog: read(dir, "CHANGELOG.md") };

      // 同じ版なら何もしない
      expect(ej.ejectUpdate({ pkgDir: pkg, version: pkgJson.version, dir, log }).applied).toBe(false);
      // --dry-run は何も変えない
      const dry = ej.ejectUpdate({ pkgDir: pkg, version: "99.0.0", dir, dryRun: true, log });
      expect(dry.applied).toBe(false);
      expect(git(dir, "status", "--porcelain")).toBe("");

      const r = ej.ejectUpdate({ pkgDir: pkg, version: "99.0.0", dir, log });
      expect(r.applied).toBe(true);
      expect(r.traces).toEqual([]);
      expect(r.updated).toEqual(["src/components/dom.js"]);
      expect(r.added).toEqual([]);
      expect(r.removed).toEqual(["docs/CORE_NOTES.md"]);
      expect(r.kept.map((k: { path: string }) => k.path).sort()).toEqual(["README.md", "docs/UI_NOTES.md", "src/components/new-part.js"]);
      expect(read(dir, "src/components/new-part.js/index.js")).toBe("export const mine = 1;\n");
      expect(read(dir, ".incoming/src/components/new-part.js")).toBe("export const added = 1;\n");
      expect(dry).toMatchObject({ updated: r.updated, added: r.added, removed: r.removed });
      expect(read(dir, "src/components/dom.js")).toContain("// 新しい版の変更");
      expect(existsSync(join(dir, "docs", "CORE_NOTES.md"))).toBe(false);
      expect(read(dir, "docs/UI_NOTES.md")).toContain("プロジェクトで直した");
      expect(read(dir, "README.md")).toBe(before.readme);
      // 新しい版の中身は、切り離したときの名前で .incoming/ に置く（git には入らない）
      expect(read(dir, ".incoming/README.md")).toContain("新しい版で足した文");
      expect(read(dir, ".incoming/README.md")).toMatch(/^# 予算ボード$/m);
      expect(read(dir, ".incoming/README.md")).not.toMatch(/yojitsu-navi|予実ナビ/);
      expect(git(dir, "status", "--porcelain", "--", ".incoming")).toBe("");
      // プロジェクトだけで変えたファイル・本番のデータと設定・変更履歴は変えない
      expect(read(dir, "src/components/state.js")).toBe(before.state);
      expect(read(dir, "data/contracts.csv")).toBe(before.data);
      expect(read(dir, "config.json")).toBe(before.config);
      expect(read(dir, "CHANGELOG.md")).toBe(before.changelog);
      expect(existsSync(join(dir, ".yojitsu-navi.json"))).toBe(false);
      // 記録は新しい版の指紋になり、そのままにしたファイルは次も「変えたファイル」のまま
      const rec = JSON.parse(read(dir, ".base-files.json"));
      expect(rec).toMatchObject({ version: "99.0.0", name: "budget-board", title: "予算ボード" });
      expect(rec.files["docs/CORE_NOTES.md"]).toBeUndefined();
      expect(rec.files["src/components/new-part.js"]).toBe(ej.fingerprint(Buffer.from("export const added = 1;\n")));
      expect(rec.files["README.md"]).not.toBe(ej.fingerprint(readFileSync(join(dir, "README.md"))));
      // 見比べ終えていない .incoming/ が残っているあいだは、取り込み直さない（消すと作り直せない）
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "取り込む");
      expect(() => ej.ejectUpdate({ pkgDir: pkg, version: "99.0.0", dir, force: true, log })).toThrow(/\.incoming\/ が残っています/);
      expect(read(dir, ".incoming/README.md")).toContain("新しい版で足した文");
      rmSync(join(dir, ".incoming"), { recursive: true });
      // もう一度取り込んでも、変わるものは無い
      const again = ej.ejectUpdate({ pkgDir: pkg, version: "99.0.0", dir, force: true, log });
      expect([again.updated, again.added, again.removed]).toEqual([[], [], []]);
    }, scaled(180_000));

    it("記録が無い・まだ切り離していない・コミットしていない変更があるときは止まる", () => {
      const dir = project("eu-guard");
      expect(() => ej.ejectUpdate({ pkgDir: PKG, version: "99.0.0", dir, log })).toThrow(/まだ切り離していない/);
      ej.eject({ pkgDir: PKG, version: pkgJson.version, dir, force: true, log });
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "切り離す");
      writeFileSync(join(dir, "README.md"), "x\n");
      expect(() => ej.ejectUpdate({ pkgDir: PKG, version: "99.0.0", dir, log })).toThrow(/コミットしていない変更/);
      git(dir, "checkout", "--", "README.md");
      rmSync(join(dir, ".base-files.json"));
      expect(() => ej.ejectUpdate({ pkgDir: PKG, version: "99.0.0", dir, force: true, log })).toThrow(/\.base-files\.json がありません/);
    }, scaled(120_000));
  });
});
