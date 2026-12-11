/**
 * 文書・使い方・計算ルールの図（Mermaid。SPEC §170）
 * - 使い方・計算ルールの ```mermaid は <pre class="yn-mermaid"> になり（記法はエスケープ）、差し込み口は置き換わる
 * - 図の色はテーマの値をそのまま使う（Mermaid の base テーマ）
 * - npm のページに出る README には図を入れない（npm は Mermaid を描かない）
 * - 図の部品は使い方・計算ルールだけが読む（ほかの画面・部品から読まない）
 * 図が描けるか（記法の誤り）は tests/e2e/diagrams.spec.ts がブラウザで確かめる
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error 型定義の無い .js（ページローダの部品）
import { diagramHtml, readProse } from "../../src/prose-page.js";
// @ts-expect-error 型定義の無い .js（画面の部品）
import { mermaidConfig } from "../../src/components/diagram-theme.js";

const ROOT = join(import.meta.dirname, "..", "..");

describe("使い方・計算ルールの図", () => {
  it("```mermaid を pre.yn-mermaid にし、記法をエスケープする", () => {
    const html = diagramHtml('前\n```mermaid\nflowchart LR\n  a["<b>&"] --> b\n```\n後');
    expect(html).toBe('前\n<pre class="yn-mermaid">flowchart LR\n  a[&quot;&lt;b&gt;&amp;&quot;] --&gt; b</pre>\n後');
  });

  it("ほかのコードブロックは変えない", () => {
    const text = "```\n按分額 = floor(…)\n```";
    expect(diagramHtml(text)).toBe(text);
  });

  // 使い方は図が要る所だけに入れる（中身の薄い図は入れない。SPEC §195）ので、ページごとの数は決めない
  const guideFiles = readdirSync(join(ROOT, "src", "i18n", "guide")).map((f) => `guide/${f}`);
  it.each(["rules.txt", ...guideFiles])("%s の図はすべて pre.yn-mermaid になり、差し込み口が置き換わる", (file) => {
    const raw = readFileSync(join(ROOT, "src", "i18n", file), "utf-8");
    const count = raw.match(/^```mermaid$/gm)?.length ?? 0;
    if (file === "rules.txt") expect(count).toBeGreaterThanOrEqual(5);
    const body = readProse(file) as string;
    expect(body).not.toMatch(/```mermaid/);
    expect(body.match(/<pre class="yn-mermaid">/g)?.length ?? 0).toBe(count);
    const pres = [...body.matchAll(/<pre class="yn-mermaid">([\s\S]*?)<\/pre>/g)].map((m) => m[1]!).join("\n");
    expect(pres).not.toMatch(/(?<!\$)\{(project|contract|customer|team|member)\}/);
    if (file === "rules.txt") expect(pres).toContain("${contract}");
  });

  it("Mermaid の設定はテーマの色・文字をそのまま使う", () => {
    const t = { dark: true, card: "#1e2533", text: "#eceff4", text2: "#bfc6d2", accent: "#5cc98f", accentBg: "#223a33", wash: "#2a3140", washLight: "#232a37", line: "#3a4252", font: "BIZ UDPGothic", fontSize: "18px" };
    const c = mermaidConfig(t);
    expect(c.theme).toBe("base");
    expect(c.securityLevel).toBe("strict");
    expect(c.startOnLoad).toBe(false);
    expect(c.themeVariables).toMatchObject({ darkMode: true, background: t.card, primaryColor: t.accentBg, primaryBorderColor: t.accent, primaryTextColor: t.text, lineColor: t.text2, fontFamily: t.font, fontSize: t.fontSize, clusterBkg: t.washLight });
    // 色はすべて #rrggbb（Mermaid は color-mix などを読めない）
    for (const [k, v] of Object.entries(c.themeVariables)) if (typeof v === "string" && /color|bkg|background|border/i.test(k)) expect(v, k).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("文書の図", () => {
  const docs = ["README.md", "CONTRIBUTING.md", "tests/e2e/README.md", ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

  it("README・CONTRIBUTING・docs のどの文書にも図がある", () => {
    const missing = docs.filter((f) => !/^```mermaid$/m.test(readFileSync(join(ROOT, f), "utf-8")));
    expect(missing).toEqual([]);
  });

  it("npm のページに出る README には図を入れない（npm は Mermaid を描かない）", () => {
    expect(readFileSync(join(ROOT, "packages", "app", "README.md"), "utf-8")).not.toMatch(/```mermaid/);
  });
});

describe("図の部品を読む場所", () => {
  it("図の部品（mermaid-tiny）を読むのは diagrams.js だけ、diagrams.js を読むのは prose-page.js だけ", () => {
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (![".observablehq", "fonts", "vendor"].includes(e.name)) walk(p);
        } else if (/\.(js|ts|md)$/.test(e.name)) {
          const text = readFileSync(p, "utf-8");
          if (/mermaid-tiny|@mermaid-js\/tiny/.test(text)) users.push(`tiny:${p.slice(ROOT.length + 1).replace(/\\/g, "/")}`);
          if (/components\/diagrams\.js/.test(text)) users.push(`diagrams:${p.slice(ROOT.length + 1).replace(/\\/g, "/")}`);
        }
      }
    };
    walk(join(ROOT, "src"));
    expect(users.sort()).toEqual(["diagrams:src/prose-page.js", "tiny:src/components/diagrams.js"]);
  });
});
