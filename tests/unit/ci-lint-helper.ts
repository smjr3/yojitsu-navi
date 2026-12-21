/**
 * CI 定義のテストで共通に使うもの: GitLab の CI Lint の代わり（.gitlab-ci.yml と include 先を YAML として読み、GitLab と同じく合わせて確かめる）
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const yaml: any = createRequire(import.meta.url)("js-yaml");
export const load = (text: string): unknown => (yaml.safeLoad ?? yaml.load)(text);
export const CI = readFileSync(join(ROOT, ".gitlab-ci.yml"), "utf-8");
export const LOCAL = readFileSync(join(ROOT, ".gitlab-ci.local.yml"), "utf-8");

export type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const GLOBAL = new Set(["default", "include", "stages", "variables", "workflow", "image", "services", "cache", "before_script", "after_script", "spec"]);

/** GitLab の include の合わせ方（ハッシュは深くマージし、同じ項目は後から＝.gitlab-ci.yml が勝つ） */
export function deepMerge(a: unknown, b: unknown): unknown {
  if (!isObj(a) || !isObj(b)) return b;
  const out: Obj = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out;
}

/** GitLab の CI Lint が失敗にする形（ここで見るものだけ）を探す */
export function gitlabLint(main: string, includes: Record<string, string>): string[] {
  const problems: string[] = [];
  let merged: unknown = {};
  for (const [file, text] of Object.entries(includes)) {
    const doc = load(text);
    // GitLab: 空の include は「Local file `…` is empty」・ハッシュでないものは「does not have valid YAML syntax」
    if (!isObj(doc) || !Object.keys(doc).length) problems.push(`${file}: 空・ハッシュでない`);
    else merged = deepMerge(merged, doc);
  }
  const doc = load(main);
  if (!isObj(doc)) return [...problems, ".gitlab-ci.yml: ハッシュでない"];
  merged = deepMerge(merged, doc);
  for (const [k, v] of Object.entries(merged as Obj)) {
    if (GLOBAL.has(k)) continue;
    // GitLab: jobs:<名前> config can't be blank（隠しジョブも同じ）
    if (v === null || v === undefined || (isObj(v) && !Object.keys(v).length)) problems.push(`jobs:${k} config can't be blank`);
    else if (!isObj(v)) problems.push(`jobs:${k} config should be a hash`);
    else if (!k.startsWith(".") && !("script" in v) && !("trigger" in v) && !("extends" in v)) problems.push(`jobs:${k} config should implement a script: or a trigger: keyword`);
  }
  return problems;
}
