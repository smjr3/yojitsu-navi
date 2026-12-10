/**
 * 画面の部品をページごとに束ねる処理（scripts/lib/bundle-modules.ts、SPEC §190）と、
 * 束ねるときに見つかる書き損じ（同じ名前のキーを 2 回書いた・後の値だけが効く）が src/ に無いこと
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { dirname, join, relative } from "node:path";
import { transformSync } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import { BUNDLE_DIR, bundleModules } from "../../scripts/lib/bundle-modules.js";

const REPO = join(import.meta.dirname, "..", "..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "vendor" && name !== ".observablehq") out.push(...sources(p));
    } else if (/\.(js|ts)$/.test(name) && !name.endsWith(".d.ts") && !name.includes(".json.") && !name.includes(".md.")) out.push(p);
  }
  return out;
}

describe("src/ の書き損じ", () => {
  it("同じオブジェクトに同じ名前のキーを 2 回書いていない（先の値は効かない）", () => {
    const found: string[] = [];
    for (const f of sources(join(REPO, "src"))) {
      const r = transformSync(readFileSync(f, "utf-8"), { loader: f.endsWith(".ts") ? "ts" : "js", format: "esm", logLevel: "silent" });
      for (const w of r.warnings) if (/Duplicate key/.test(w.text)) found.push(`${relative(REPO, f)}:${w.location?.line} ${w.text}`);
    }
    expect(found).toEqual([]);
  });
});

describe("bundleModules", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };

  /** Framework が出す形の小さな dist */
  function fixture() {
    dir = mkdtempSync(join(tmpdir(), "yn-bundle-"));
    put("_observablehq/client.abc.js", "export function define() {}\n");
    put("_observablehq/stdlib.abc.js", "export function registerFile() {}\nexport const FileAttachment = (n) => n;\n");
    put("_node/lib@1.0.0/index.aaa.js", "export const lib = (x) => `lib:${x}`;\nexport const unused = () => 'unused';\n");
    put("_import/core/index.bbb.js", 'import { lib } from "../../_node/lib@1.0.0/index.aaa.js";\nexport const core = (x) => lib(x);\n');
    put(
      "_import/components/a.ccc.js",
      'import { core } from "../core/index.bbb.js";\nimport { FileAttachment } from "../../_observablehq/stdlib.abc.js";\nexport const a = () => core("a");\nexport const fa = FileAttachment;\nexport const here = () => new URL("../../data/x.json", import.meta.url).href;\n',
    );
    put("_import/components/b.ddd.js", 'import { core } from "../core/index.bbb.js";\nexport const b = () => core("b");\n');
    const page = (mods: string[]) =>
      [
        "<!DOCTYPE html>",
        '<link rel="modulepreload" href="./_observablehq/client.abc.js">',
        ...mods.map((m) => `<link rel="modulepreload" href="./${m}">`),
        '<script type="module">',
        'import {define} from "./_observablehq/client.abc.js";',
        `define({id: "1", body: async () => { const [${mods.map((_, i) => `x${i}`).join(", ")}] = await Promise.all([${mods.map((m) => `import("./${m}")`).join(", ")}]); }});`,
        "</script>",
      ].join("\n");
    put("one.html", page(["_import/components/a.ccc.js", "_node/lib@1.0.0/index.aaa.js"]));
    put("two.html", page(["_import/components/a.ccc.js", "_import/components/b.ddd.js"]));
    put("plain.html", "<!DOCTYPE html><p>no modules</p>");
  }

  it("ページの import() を束ねた入口に置き換え、modulepreload も束ねたファイルだけにする", async () => {
    fixture();
    const stats = await bundleModules(dir);
    expect(stats.pages).toBe(2);
    expect(stats.modulesBefore).toBe(2);
    const one = readFileSync(join(dir, "one.html"), "utf-8");
    expect(one).not.toMatch(/import\("\.\/_import\/components|import\("\.\/_node/);
    expect(one).toMatch(new RegExp(`import\\("\\./${BUNDLE_DIR}/one\\.[A-Z0-9]+\\.js"\\)\\.then\\(\\(m\\) => m\\.m0\\)`));
    expect(one).toMatch(/\.then\(\(m\) => m\.m1\)/);
    expect(one).toContain('<link rel="modulepreload" href="./_observablehq/client.abc.js">');
    expect(one).not.toMatch(/modulepreload" href="\.\/(_import\/components|_node)/);
    expect(one).toMatch(new RegExp(`modulepreload" href="\\./${BUNDLE_DIR}/one\\.`));
    expect(readFileSync(join(dir, "plain.html"), "utf-8")).toBe("<!DOCTYPE html><p>no modules</p>");
    // 入口の作業用ファイルは残さない。元のモジュールは残す
    expect(readdirSync(join(dir, "_import")).sort()).toEqual(["bundle", "components", "core"]);
  });

  it("束ねた入口は元と同じ値を返し、Framework 本体は束ねずに同じファイルを読む・import.meta.url の深さも同じ", async () => {
    fixture();
    await bundleModules(dir);
    const files = readdirSync(join(dir, BUNDLE_DIR));
    const entry = files.find((f) => f.startsWith("two."))!;
    const text = readFileSync(join(dir, BUNDLE_DIR, entry), "utf-8");
    expect(text).not.toContain("unused");
    const all = files.map((f) => readFileSync(join(dir, BUNDLE_DIR, f), "utf-8")).join("\n");
    expect(all).toContain("../../_observablehq/stdlib.abc.js");
    const mod = await import(pathToFileURL(join(dir, BUNDLE_DIR, entry)).href);
    expect(mod.m0.a()).toBe("lib:a");
    expect(mod.m1.b()).toBe("lib:b");
    expect(mod.m0.here()).toBe(pathToFileURL(join(dir, "data", "x.json")).href);
  });
});
