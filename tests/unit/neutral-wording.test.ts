/**
 * 文書・コマンドの表示・画面の文言に、特定の組織へ外から入れる前提の言い回し（「社内」「持ち込む」）を書かない（SPEC §159）。
 * 作業名・顧客名などデータの例（作業「社内会議」など）と、前の版の .gitignore の目印（読むために残す）は対象外。
 * CHANGELOG は「次の版」だけを見る（過去の版は当時の記録として残す）。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "..", "..");
const ROOTS = ["README.md", "CONTRIBUTING.md", "docs", "packages/app/README.md", "packages/app/bin", "packages/app/lib", "scripts", "src", ".gitlab-ci.yml", ".gitlab-ci.local.yml", "observablehq.config.js"];
const SKIP_DIRS = new Set(["node_modules", "dist", "fonts", ".observablehq"]);
/** ダミーデータの説明（作業名・顧客名の例が多い）とダミーデータを作るスクリプトは対象外 */
const SKIP_FILES = new Set(["docs/DUMMY_DATA.md", "scripts/generate-dummy.ts", "scripts/dummy-scale.ts"]);
const EXT = /\.(js|mjs|ts|md|txt|ya?ml)$/;
const WORDING = /社内|持ち込/;
/** データの例（作業名・顧客名）・前の版の目印・この決まりそのものの説明 */
const ALLOWED = /社内(?:会議|業務|作業|勉強会|研修)|"社内"|社内 ?\/|# 社内で足したもの（|「社内」|「持ち込む」/;

function files(): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isDirectory()) {
      for (const f of readdirSync(p).sort()) if (!SKIP_DIRS.has(f)) walk(join(p, f));
    } else if (EXT.test(p) && !SKIP_FILES.has(relative(REPO, p).split("\\").join("/"))) out.push(p);
  };
  for (const r of ROOTS) walk(join(REPO, r));
  return out;
}

/** CHANGELOG の「## 次の版」の節 */
function nextVersionSection(text: string): string {
  const start = text.indexOf("\n## 次の版");
  if (start < 0) return "";
  const end = text.indexOf("\n## ", start + 1);
  return end < 0 ? text.slice(start) : text.slice(start, end);
}

/** この決まりそのものの説明（SPEC §159 の節と、§159 を挙げた行）は除く */
function withoutRuleItself(text: string): string {
  const start = text.indexOf("\n## 159.");
  if (start < 0) return text;
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(0, start) + (end < 0 ? "" : text.slice(end));
}

export function findWording(text: string): string[] {
  return withoutRuleItself(text).split("\n").filter((l) => !l.includes("§159") && WORDING.test(l.replace(new RegExp(ALLOWED, "g"), "")));
}

describe("文書・コマンドの言い回し（SPEC §159）", () => {
  it("「社内」「持ち込む」を書かない", () => {
    const hits: string[] = [];
    for (const f of files()) for (const l of findWording(readFileSync(f, "utf-8"))) hits.push(`${relative(REPO, f)}: ${l.trim().slice(0, 80)}`);
    for (const l of findWording(nextVersionSection(readFileSync(join(REPO, "CHANGELOG.md"), "utf-8")))) hits.push(`CHANGELOG.md（次の版）: ${l.trim().slice(0, 80)}`);
    expect(hits).toEqual([]);
  });

  it("検査の決まり: 言い回しは拾い、データの例は拾わない", () => {
    expect(findWording("社内で変えたファイル")).toHaveLength(1);
    expect(findWording("パッケージで持ち込む")).toHaveLength(1);
    expect(findWording("作業「社内会議」は運用保守以外")).toEqual([]);
    expect(findWording("社内会議と社内 GitLab")).toHaveLength(1);
  });
});
