/**
 * migrate-ci: プロジェクトで直した .gitlab-ci.yml から、タグ・変数・独自のジョブを .gitlab-ci.local.yml に移す（SPEC §91.4）
 */
import { describe, expect, it } from "vitest";
import { PLACEHOLDER, ciHash, filledKeys, lintCiYaml, migrateCi, migratedHash, repairLocalPlaceholder } from "../../scripts/lib/ci-local.mjs";
import { CI, LOCAL, deepMerge, gitlabLint, load, type Obj } from "./ci-lint-helper.js";

describe("migrate-ci（SPEC §91.4）", () => {
  // プロジェクトで .gitlab-ci.yml に書き足したもの: 全ジョブのタグ・新しい変数・既存の変数の値の変更・build の変数・独自のジョブ
  const custom = CI.replace("default:\n  before_script:", "default:\n  tags: [windows, yojitsu]\n  before_script:")
    .replace('  GIT_DEPTH: "20"\n', '  GIT_DEPTH: "20"\n  NODE_OPTIONS: "--use-system-ca"\n')
    .replace("build:\n  stage: build\n", 'build:\n  stage: build\n  tags:\n    - large\n')
    .replace('    GIT_DEPTH: "0"\n', '    GIT_DEPTH: "0"\n    VITEST_MAX_FORKS: "1"\n')
    .concat("\ninternal-job:\n  stage: build\n  script:\n    - node -v\n");

  it("タグ・変数・独自のジョブを移し、合わせた結果がプロジェクトで直した .gitlab-ci.yml と同じ設定になる", () => {
    expect(custom).not.toBe(CI);
    const r = migrateCi({ current: custom, base: CI, local: "# 独自\n.yojitsu-navi-local: {}\n" });
    expect(r.manual).toEqual([]);
    expect(r.moved).toEqual(["変数 NODE_OPTIONS", "default のタグ", "build のタグ", "build の変数 VITEST_MAX_FORKS", "ジョブ internal-job"]);
    expect(lintCiYaml(r.local, ".gitlab-ci.local.yml")).toEqual([]);
    expect(gitlabLint(CI, { ".gitlab-ci.local.yml": r.local })).toEqual([]);
    // 新しい版の .gitlab-ci.yml + 移した .gitlab-ci.local.yml = プロジェクトで直した .gitlab-ci.yml
    const merged = deepMerge(load(r.local), load(CI)) as Obj;
    const want = load(custom) as Obj;
    for (const k of Object.keys(want)) expect([k, merged[k]]).toEqual([k, want[k]]);
    expect(migratedHash(r.local)).toBe(ciHash(custom));
    expect(ciHash(custom.replace(/\n/g, "\r\n"))).toBe(ciHash(custom));
    // もう一度動かしても変わらない
    const again = migrateCi({ current: custom, base: CI, local: r.local });
    expect([again.changed, again.moved, again.same.length]).toEqual([false, [], 5]);
  });

  it(".gitlab-ci.local.yml の既存の項目に足し、同じ名前で違う中身・.gitlab-ci.local.yml では変えられないものは手で移すものに出して印を書かない", () => {
    const local = 'default:\n  interruptible: true\nvariables:\n  NODE_OPTIONS: "--other"\n# 最後のコメント\n';
    const cur = custom.replace('  GIT_DEPTH: "20"', '  GIT_DEPTH: "5"');
    const r = migrateCi({ current: cur, base: CI, local });
    expect(r.manual).toEqual([
      "変数 GIT_DEPTH の値（.gitlab-ci.local.yml では変えられない。CI/CD 変数に GIT_DEPTH を登録する）",
      "変数 NODE_OPTIONS（.gitlab-ci.local.yml に同じ名前で違う中身があります。どちらにするか決めて手で直す）",
    ]);
    expect(load(r.local)).toMatchObject({ default: { interruptible: true, tags: ["windows", "yojitsu"] }, variables: { NODE_OPTIONS: "--other" } });
    expect(migratedHash(r.local)).toBe("");
    expect(r.local).toContain("# 最後のコメント");
    // --force なら印を書く
    expect(migratedHash(migrateCi({ current: cur, base: CI, local, force: true }).local)).toBe(ciHash(cur));
  });

  it("値の中の「 #」・複数行の文字列はそのまま写す", () => {
    const cur = CI.replace('  GIT_DEPTH: "20"\n', '  GIT_DEPTH: "20"\n  CUSTOM: "hello # world"\n').concat("\ninternal:\n  script:\n    - |\n      echo a\n\n      # 文字列の中\n      echo b\n");
    const r = migrateCi({ current: cur, base: CI, local: "" });
    expect(r.manual).toEqual([]);
    const merged = deepMerge(load(r.local), load(CI)) as Obj;
    const want = load(cur) as Obj;
    expect(merged.variables).toEqual(want.variables);
    expect(merged.internal).toEqual(want.internal);
  });

  it("消した変数・1 行で書いた variables は自動で移さず、手で移すものに出す（印を書かない）", () => {
    const removed = CI.replace('  GIT_DEPTH: "20"\n', "").replace('    YOJITSU_GITLAB_PROJECT: $CI_PROJECT_PATH\n', "");
    const r = migrateCi({ current: removed, base: CI, local: "" });
    expect(r.manual).toEqual([expect.stringContaining("変数 GIT_DEPTH を消した"), expect.stringContaining("build の変数 YOJITSU_GITLAB_PROJECT を消した")]);
    expect(migratedHash(r.local)).toBe("");
    const flow = CI.replace(/\nvariables:\n(?:  .*\n|\s*#.*\n)+/, '\nvariables: { NODE_IMAGE: "node:22", CUSTOM: "3" }\n');
    expect(flow).not.toBe(CI);
    const f = migrateCi({ current: flow, base: CI, local: "" });
    expect(f.manual).toEqual([expect.stringContaining("1 行の書き方")]);
    expect(migratedHash(f.local)).toBe("");
    const jobFlow = CI.replace(/(\nbuild:\n[\s\S]*?)  variables:\n(?:    .*\n|\s*#.*\n)+/, '$1  variables: { GIT_DEPTH: "0", X: "1" }\n');
    expect(jobFlow).not.toBe(CI);
    expect(migrateCi({ current: jobFlow, base: CI, local: "" }).manual).toEqual([expect.stringContaining("build の variables: の変更")]);
  });

  it("ほかで定義したアンカーを使うジョブ・<<: で受け継ぐ項目の追加は自動で移さない", () => {
    const alias = CI.concat('\ninternal:\n  rules:\n    - changes: *app-changes\n  script: ["node -v"]\n');
    const a = migrateCi({ current: alias, base: CI, local: "" });
    expect(a.manual).toEqual([expect.stringContaining("アンカー *app-changes")]);
    expect(migratedHash(a.local)).toBe("");
    const ownAnchor = CI.concat('\n.mine: &mine\n  tags: [x]\n');
    expect(migrateCi({ current: ownAnchor, base: CI, local: "" }).manual).toEqual([]);
    // <<: で受け継いだ項目を足したもの（今のひな形のジョブは <<: を使わないので、受け継ぐジョブを足して確かめる）
    const base = CI.concat('\n.shared: &shared\n  rules:\n    - when: always\n\ninternal:\n  <<: *shared\n  script: ["node -v"]\n');
    const inherit = base.replace('internal:\n  <<: *shared\n', 'internal:\n  <<: *shared\n  rules:\n    - when: manual\n');
    expect(inherit).not.toBe(base);
    const r = migrateCi({ current: inherit, base, local: "" });
    expect([r.moved, r.manual]).toEqual([[], [expect.stringContaining("internal の rules: の追加")]]);
    // ジョブが自分で持つ rules: を変えたもの
    const rules = CI.replace("build:\n  stage: build\n  rules:\n", "build:\n  stage: build\n  rules:\n    - when: manual\n");
    expect(rules).not.toBe(CI);
    expect(migrateCi({ current: rules, base: CI, local: "" }).manual).toEqual([expect.stringContaining("build の rules: の変更")]);
  });

  it("ジョブの script の変更・ジョブを消したことは手で移すものに出す。.gitlab-ci.local.yml が無くても何もしない項目を入れて空にしない", () => {
    const cur = CI.replace("    - npm run validate\n    - npm run build\n", "    - npm run validate -- --strict\n    - npm run build\n").replace(/\nfetch-members:[\s\S]*?(?=\n# -{10}|$)/, "\n");
    const r = migrateCi({ current: cur, base: CI, local: "" });
    expect(r.manual).toEqual(["build の script: の変更（.gitlab-ci.local.yml では変えられない。差分は yojitsu-navi update --dry-run）", "ジョブ fetch-members を消したこと（.gitlab-ci.local.yml では消せない）"]);
    expect(lintCiYaml(r.local, ".gitlab-ci.local.yml")).toEqual([]);
    expect(r.local).toContain(PLACEHOLDER);
  });
});
