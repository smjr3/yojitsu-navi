/**
 * パッケージから切り離す（yojitsu-navi eject。SPEC §210）の書き換え
 *   - 文書の目印（pkg / own）・仕様書の節・.gitignore・package.json・名前の付け替え
 *   - 個別の置き換え（eject-edits.mjs）の元の文が、今のファイルにある（文を直したのに置き換えを直し忘れると、切り離した後に古い言い回しが残る）
 *   - 配るファイルを全部書き換えたあと、パッケージで導入した前提の言い回しが 1 つも残らない
 * 組み立てたパッケージでの init → eject は tests/integration/app-package.test.ts
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error 型定義の無い .mjs（Node の標準モジュールだけで動くコマンドの部品）
import { fingerprint, isProjectOwned, applyMarkers, dropSpecSections, findTraces, isUntouched, ownGitignore, ownPackageJson, ownPackageLock, rename, scrubWording, transformFile } from "../../packages/app/lib/eject.mjs";
// @ts-expect-error 同上
import { EDITS, REMOVE_FILES, SPEC_DROP_SECTIONS } from "../../packages/app/lib/eject-edits.mjs";
// @ts-expect-error 同上
import { isDevExtra, isShipped, testClosure } from "../../packages/app/lib/template-files.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OWN = join(ROOT, "packages", "app", "own");
const read = (f: string) => readFileSync(join(ROOT, f), "utf-8");

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((n) => {
    const abs = join(dir, n);
    return statSync(abs).isDirectory() ? walk(abs, base) : [abs.slice(base.length + 1).split("\\").join("/")];
  });
}

/** 切り離したプロジェクトに入るファイル（パス → 元の中身）。配るもの・切り離すときに足すもの・own/ */
function ejectedSources(): Map<string, string> {
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  const tests = testClosure(ROOT);
  const out = new Map<string, string>();
  for (const f of listed) {
    if (!(isShipped(f, tests) || isDevExtra(f, tests)) || !existsSync(join(ROOT, f))) continue;
    const buf = readFileSync(join(ROOT, f));
    if (!buf.subarray(0, 8000).includes(0)) out.set(f, buf.toString("utf-8"));
  }
  for (const f of walk(OWN)) out.set(f, readFileSync(join(OWN, f), "utf-8"));
  return out;
}

describe("文書の目印", () => {
  it("pkg の間は消し、own のコメントは本文にする（図の矢印は戻す）", () => {
    const text = ["# 見出し", "<!-- pkg:start -->", "パッケージの説明", "<!-- pkg:end -->", "<!-- own:start", "切り離した後の説明", "a --\\> b", "own:end -->", "共通の説明", ""].join("\n");
    expect(applyMarkers(text)).toBe("# 見出し\n切り離した後の説明\na --> b\n共通の説明\n");
    expect(applyMarkers("目印なし\n")).toBe("目印なし\n");
  });

  it("文書の目印は対になっていて、own のコメントの中に「-->」が無い（途中でコメントが閉じると、公開する文書に中身が出る）", () => {
    const bad: string[] = [];
    for (const [f, text] of ejectedSources()) {
      if (!f.endsWith(".md")) continue;
      const count = (re: RegExp) => (text.match(re) ?? []).length;
      if (count(/<!-- pkg:start -->/g) !== count(/<!-- pkg:end -->/g)) bad.push(`${f}: pkg の数が合わない`);
      if (count(/<!-- own:start$/gm) !== count(/^own:end -->$/gm)) bad.push(`${f}: own の数が合わない`);
      for (const m of text.matchAll(/<!-- own:start\n([\s\S]*?)own:end -->/g)) if (m[1]!.includes("-->") || m[1]!.includes("<!--")) bad.push(`${f}: own の中に --> か <!-- がある`);
      // pkg の中に own を入れない（消える）
      for (const m of text.matchAll(/<!-- pkg:start -->([\s\S]*?)<!-- pkg:end -->/g)) if (/<!-- (?:own|pkg):start/.test(m[1]!)) bad.push(`${f}: pkg の中に目印がある`);
      if (/<!-- (?:pkg|own):|own:end -->/.test(applyMarkers(text))) bad.push(`${f}: 処理しても目印が残る`);
    }
    expect(bad).toEqual([]);
  });
});

describe("仕様書の節", () => {
  it("外す節は番号だけ残し、次の節からは残す", () => {
    const text = "# 仕様\n\n## 1. 用語\n本文 1\n\n## 2. 外す節（説明）\n本文 2\n### 2.1 小見出し\n本文 2.1\n\n## 3. 残す節\n本文 3\n";
    const out = dropSpecSections(text, [2]);
    expect(out).toContain("## 1. 用語\n本文 1");
    expect(out).toContain("## 2. （欠番）");
    expect(out).not.toMatch(/本文 2|外す節|2\.1/);
    expect(out).toContain("## 3. 残す節\n本文 3");
  });

  it("外す節の番号が仕様書にある", () => {
    const spec = read("docs/SPEC.md");
    expect(SPEC_DROP_SECTIONS.filter((n: number) => !new RegExp(`^## ${n}\\. `, "m").test(spec))).toEqual([]);
  });
});

describe("名前・設定ファイル", () => {
  it("指紋: 改行の違いは無視する。取り込みで扱わないのは本番のデータと設定・変更履歴・記録", () => {
    expect(fingerprint(Buffer.from("a\r\nb\r\n"))).toBe(fingerprint(Buffer.from("a\nb\n")));
    expect(fingerprint(Buffer.from("a\nb\n"))).not.toBe(fingerprint(Buffer.from("a\nc\n")));
    expect(fingerprint(Buffer.from("a"))).toMatch(/^[0-9a-f]{20}$/);
    expect(["config.json", "data/members.csv", ".npmrc", ".gitlab-ci.local.yml", "CHANGELOG.md", ".base-files.json", "vendor/npm-cache/x"].filter((f) => !isProjectOwned(f))).toEqual([]);
    expect(["README.md", "src/index.md", "tests/sample/data/members.csv", "package.json"].filter((f) => isProjectOwned(f))).toEqual([]);
  });

  it("名前の付け替え: 保存のキー（yojitsu-navi:…）は変えない", () => {
    const text = 'const KEY = "yojitsu-navi:state:v3";\n// yojitsu-navi の設定（予実ナビ）。group/yojitsu-navi・yojitsu-navi-site\n';
    expect(rename(text, {})).toBe('const KEY = "yojitsu-navi:state:v3";\n// yojitsu-navi の設定（予実ナビ）。group/yojitsu-navi・yojitsu-navi\n');
    expect(rename(text, { name: "budget-board", title: "予算ボード" })).toBe('const KEY = "yojitsu-navi:state:v3";\n// budget-board の設定（予算ボード）。group/budget-board・budget-board\n');
  });

  it("言い換え: 導入先・利用環境 → 運用環境、PR → MR（英字の途中は変えない）", () => {
    expect(scrubWording("導入先の PR と Pull Request。利用環境。PROJECT・SPRINT・pr")).toBe("運用環境の MR と MR。運用環境。PROJECT・SPRINT・pr");
  });

  it(".gitignore: 組み立て用の行・コマンドの置き場を外し、プロジェクトで足した行を残す", () => {
    const text = "node_modules/\npackages/app/template/\n.yojitsu-navi-backup/\n.yojitsu-navi-log/\n\n# プロジェクトで足したもの（yojitsu-navi update はこの下の行を残します）\ncerts/\n";
    expect(ownGitignore(text)).toBe("node_modules/\ncerts/\n.test-work/\n.backup-old/\n.incoming/\n");
    // 2 回当てても同じ
    expect(ownGitignore(ownGitignore(text))).toBe(ownGitignore(text));
  });

  it("package.json・package-lock.json: 名前・ライセンス・テストのコマンドだけ変える", () => {
    const pkg = JSON.parse(ownPackageJson(read("package.json"), { name: "budget-board" }));
    const src = JSON.parse(read("package.json"));
    expect(pkg).toMatchObject({ name: "budget-board", private: true, license: "UNLICENSED", version: src.version });
    expect(pkg.scripts.test).toBe("node scripts/test-sample.mjs unit");
    expect(pkg.scripts["test:watch"]).toBeUndefined();
    expect(pkg.scripts.build).toBe(src.scripts.build);
    expect(pkg.dependencies).toEqual(src.dependencies);
    expect(pkg.overrides).toEqual(src.overrides);
    const lock = JSON.parse(ownPackageLock(read("package-lock.json"), {}));
    expect(lock.name).toBe("yojitsu-navi");
    expect(lock.packages[""].license).toBe("UNLICENSED");
  });
});

describe("個別の置き換え", () => {
  it("置き換える元の文が、今のファイルにある", () => {
    const sources = ejectedSources();
    const missed: string[] = [];
    for (const path of Object.keys(EDITS)) {
      const text = sources.get(path);
      if (text === undefined) missed.push(`${path}: ファイルが無い`);
      else for (const m of transformFile(path, text.replace(/\r\n/g, "\n")).missed) missed.push(`${path}: ${m.slice(0, 60)}`);
    }
    expect(missed).toEqual([]);
  });

  it("消すファイルのうち配っているものは、ほかのファイルから読み込まれていない", () => {
    const sources = ejectedSources();
    const users: string[] = [];
    for (const f of REMOVE_FILES.filter((x: string) => /\.(?:mjs|ts|js)$/.test(x))) {
      const base = f.split("/").pop()!.replace(/\.\w+$/, "");
      for (const [path, text] of sources) if (path !== f && !REMOVE_FILES.includes(path) && new RegExp(`from ["'][^"']*/${base}\\.(?:mjs|js)["']`).test(transformFile(path, text).text)) users.push(`${path} → ${f}`);
    }
    expect(users).toEqual([]);
  });
});

describe("残っている言い回しの確かめ", () => {
  it("見つけるもの・見逃すもの", () => {
    const hit = (s: string) => findTraces("docs/x.md", s).length;
    for (const s of ["yojitsu-navi update で直す", "npx yojitsu-navi init", "npmjs.com に公開", "GitHub Actions", "npm パッケージ", "MIT ライセンス", "導入先の Runner", "開発元だけ", "packages/app/lib", "npm run app:pack", "同じ PR で直す", "<!-- pkg:start -->"]) expect(hit(s), s).toBe(1);
    for (const s of ["registry.npmjs.org に接続できない", "CI_COMMIT_BRANCH", "LIMIT", "SPRINT", "yojitsu-navi:state:v3", "予実ナビ"]) expect(hit(s), s).toBe(0);
    // 名前を付け替えたときは、前の名前も見る
    expect(findTraces("a.md", "group/yojitsu-navi と 予実ナビ", { name: "budget-board", title: "予算ボード" })).toHaveLength(1);
    expect(findTraces("a.js", 'const K = "yojitsu-navi:fold";', { name: "budget-board" })).toEqual([]);
    // 本番のデータ・設定・依存の一覧・外部のライセンス文は見ない
    for (const f of ["data/contracts.csv", "config.json", ".npmrc", "package-lock.json", "src/fonts/OFL.txt", "vendor/npm-cache/x"]) expect(findTraces(f, "github MIT")).toEqual([]);
    expect(isUntouched("data/worklogs/2026-04.csv")).toBe(true);
    expect(isUntouched("src/core/model.ts")).toBe(false);
  });

  it("配るファイル・足すファイルを全部書き換えると、1 つも残らない（名前を付け替えても）", () => {
    for (const names of [{}, { name: "budget-board", title: "予算ボード" }]) {
      const left: string[] = [];
      for (const [path, text] of ejectedSources()) {
        if (REMOVE_FILES.includes(path) || path === "CHANGELOG.md") continue;
        const after = transformFile(path, text.replace(/\r\n/g, "\n"), names).text;
        for (const t of findTraces(path, after, names)) left.push(`${t.path}:${t.line}: ${t.text.slice(0, 80)}`);
      }
      expect(left).toEqual([]);
    }
  });
});
