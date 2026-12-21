/**
 * プロジェクト独自の CI 設定（.gitlab-ci.local.yml）の点検（SPEC §91.3）。
 * - GitLab の CI Lint の代わり: .gitlab-ci.yml と .gitlab-ci.local.yml を YAML として読み、GitLab と同じく合わせて、
 *   GitLab が失敗にする形（空のファイル・中身の無いジョブ「config can't be blank」・script の無いジョブ）が無いことを確かめる。
 *   中身の無い項目を失敗にするのは、GitLab のどの版でもジョブ（. で始まる隠しジョブも）の設定が空でないことを求めるため
 * - 中身の無い項目（.yojitsu-navi-local: {}）を見つけて直す
 * （.gitlab-ci.yml からの移し替えは ci-migrate.test.ts）
 */
import { describe, expect, it } from "vitest";
import { PLACEHOLDER, filledKeys, lintCiYaml, repairLocalPlaceholder } from "../../scripts/lib/ci-local.mjs";
import { CI, LOCAL, gitlabLint } from "./ci-lint-helper.js";

describe("GitLab が受け付ける CI 定義か（CI Lint の代わり）", () => {
  it("開発元の .gitlab-ci.yml と .gitlab-ci.local.yml のひな形は、合わせても GitLab が失敗にしない", () => {
    expect(gitlabLint(CI, { ".gitlab-ci.local.yml": LOCAL })).toEqual([]);
    expect(lintCiYaml(CI, ".gitlab-ci.yml")).toEqual([]);
    expect(lintCiYaml(LOCAL, ".gitlab-ci.local.yml")).toEqual([]);
    // ひな形は何もしない項目を持つ（中身が空のファイルは include できない）
    expect(LOCAL).toContain(PLACEHOLDER);
  });

  it("0.2.0〜0.2.1 のひな形（.yojitsu-navi-local: {}）は GitLab が失敗にし、点検も見つける", () => {
    const old = "# 独自の設定\n.yojitsu-navi-local: {}\n";
    expect(gitlabLint(CI, { ".gitlab-ci.local.yml": old })).toEqual(["jobs:.yojitsu-navi-local config can't be blank"]);
    expect(lintCiYaml(old, ".gitlab-ci.local.yml")).toEqual([expect.stringContaining("config can't be blank")]);
  });

  it("点検は空のファイル・中身の無いジョブ・中身の無い全体の設定を見つけ、書き方のよいものは通す", () => {
    expect(lintCiYaml("# コメントだけ\n", "a.yml")).toEqual([expect.stringContaining("1 つもありません")]);
    expect(lintCiYaml("", "a.yml")).toHaveLength(1);
    expect(lintCiYaml("job:\n  # 中はコメントだけ\nother:\n  script: [a]\n", "a.yml")).toEqual([expect.stringContaining("ジョブ job")]);
    expect(lintCiYaml(".hidden: null\n.h2: ~\n.h3:\n", "a.yml")).toHaveLength(3);
    expect(lintCiYaml("variables:\n", "a.yml")).toEqual([expect.stringContaining("variables:")]);
    expect(lintCiYaml("default:\n  tags: [windows]\nbuild:\n  tags:\n    - large\nvariables: {}\n", "a.yml")).toEqual([]);
    expect(lintCiYaml("job: { script: [a] }\n", "a.yml")).toEqual([]);
    // GitLab の判定と点検が合う
    for (const text of ["job:\n", "job: {}\n", ".x: {}\n", "default:\n  tags: [w]\n"]) {
      expect(lintCiYaml(text, "a.yml").length > 0).toBe(gitlabLint(CI, { a: text }).length > 0);
    }
  });
});

describe("合わせた結果で見る（SPEC §91.3）", () => {
  it("ほかの定義が中身つきで書いたジョブは、include 先で空でも失敗にしない（GitLab は合わせてから確かめる）", () => {
    const local = "build: {}\n.yojitsu-navi-local: {}\n";
    expect(gitlabLint(CI, { ".gitlab-ci.local.yml": local })).toEqual(["jobs:.yojitsu-navi-local config can't be blank"]);
    expect(lintCiYaml(local, ".gitlab-ci.local.yml", new Set(filledKeys(CI)))).toEqual([expect.stringContaining(".yojitsu-navi-local")]);
    // .gitlab-ci.yml（合わせるとき勝つ）の null・空は include の中身を消すので知らせる。{} は合わさるので知らせない
    const job = "build:\n  script: [a]\n";
    for (const [main, bad] of [["build: null\n", true], ["build:\n", true], ["build: {}\n", false]] as const) {
      expect(lintCiYaml(main, ".gitlab-ci.yml", new Set(filledKeys(job)), true).length > 0).toBe(bad);
    }
  });
});

describe("ひな形の直し（SPEC §91.3）", () => {
  it("0.2.0〜0.2.1 のひな形の行だけを直し、ほかの行・改行（CRLF）は変えない", () => {
    const fixed = repairLocalPlaceholder("# 独自\r\n.yojitsu-navi-local: {}\r\ndefault:\r\n  tags: [windows]\r\n");
    expect(fixed).toBe(`# 独自\r\n${PLACEHOLDER.replace(/\n/g, "\r\n")}\r\ndefault:\r\n  tags: [windows]\r\n`);
    expect(lintCiYaml(fixed, "a.yml")).toEqual([]);
    expect(gitlabLint(CI, { ".gitlab-ci.local.yml": fixed })).toEqual([]);
    for (const ok of [LOCAL, "default:\n  tags: [w]\n", ".yojitsu-navi-local:\n  variables:\n    X: \"1\"\n"]) expect(repairLocalPlaceholder(ok)).toBe(ok);
  });
});
