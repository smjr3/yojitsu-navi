/**
 * 画面の部品（JavaScript のモジュール）をページごとに束ねる（SPEC §190）。scripts/build.ts が observable build の直後に呼ぶ。
 *
 * Observable Framework は src/components・src/core・依存ライブラリ（d3 など）を 1 ファイルずつ別々に出し、
 * ページは 1 画面で 60〜120 個ほどのファイルを読む。ファイルごとに通信（再訪問ではサーバーへの更新確認）と
 * ブラウザ側の読み込み処理がかかり、遅い回線・遅い PC ほど待ちが延びる。
 * ここでは各ページが読むモジュールを esbuild でまとめ直し、ページから読むファイルを十数個に減らす:
 *   - ページごとの入口 dist/_import/bundle/<ページ>.<hash>.js と、ページ間で共通の部分 c.<hash>.js（ブラウザのキャッシュはページ間で共有）
 *   - 中身は元のモジュールそのまま（使われない部分を落とし、空白を詰めるだけ）。変数名は変えない
 *   - ページの動的 import（./_import/… と ./_node/…）を入口の名前空間に置き換え、modulepreload も入口と共通部分だけにする
 *   - Framework 本体（_observablehq/）はまとめない（ページの FileAttachment などと同じものを使う必要がある）
 *   - 元のファイルは消さない（ほかから読まれることがあっても動くように）
 * 出力先は元のモジュールと同じ深さ（dist/_import/<dir>/）にする。部品が import.meta.url から相対で
 * データ（../../data/worklogs/…、../../_file/…）を指しているので、深さが変わると読めなくなる。
 */
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** 束ねたファイルを置く場所（dist からの相対。元のモジュールと同じ深さ） */
export const BUNDLE_DIR = "_import/bundle";
const ENTRY_DIR = "_import/.bundle-entries";

/** ページの中の、束ねる対象のモジュールの読み込み（Framework が出す形） */
const importRe = () => /import\("\.\/((?:_import\/(?!bundle\/)|_node\/)[^"]+\.js)"\)/g;
const PRELOAD_RE = /<link rel="modulepreload" href="\.\/(?:_import|_node)\/[^"]+">\n?/g;

export interface BundleStats {
  pages: number;
  /** 束ねる前のページあたりのモジュール数（最大） */
  modulesBefore: number;
  /** 束ねた後のページあたりのファイル数（最大） */
  filesAfter: number;
}

const posix = (p: string) => p.split(sep).join("/");
/** 入口の 1 行（m<i> にモジュールの名前空間を出す）。scripts/lib/ci-files.mjs が import 文と読み違えないよう文字列をつないで作る */
const reexport = (i: number, spec: string) => ["export * as m", String(i), " fr", "om ", JSON.stringify(`../../${spec}`), ";\n"].join("");
/** ページに書く、入口の名前空間からモジュールを取り出す式 */
const importFrom = (href: string, i: number) => ["imp", "ort(", JSON.stringify(href), `).then((m) => m.m${i})`].join("");

function listHtml(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!e.name.startsWith("_")) out.push(...listHtml(p, base));
    } else if (e.name.endsWith(".html")) out.push(posix(relative(base, p)));
  }
  return out.sort();
}

/** 入口の名前（ページのパスから。a/b.html → a~b） */
const entryName = (page: string) => page.replace(/\.html$/, "").replaceAll("/", "~");

export async function bundleModules(distDir: string): Promise<BundleStats> {
  // esbuild は Framework も使っている（package.json の dependencies にも入れてある）
  const esbuild = createRequire(import.meta.url)("esbuild") as typeof import("esbuild");
  const plan = new Map<string, { name: string; specs: string[]; html: string }>();
  let modulesBefore = 0;
  for (const page of listHtml(distDir)) {
    const html = readFileSync(join(distDir, page), "utf-8");
    const specs = [...new Set([...html.matchAll(importRe())].map((m) => m[1]!))];
    if (specs.length === 0) continue;
    modulesBefore = Math.max(modulesBefore, (html.match(PRELOAD_RE) ?? []).length);
    plan.set(page, { name: entryName(page), specs, html });
  }
  if (plan.size === 0) return { pages: 0, modulesBefore: 0, filesAfter: 0 };

  const entryDir = join(distDir, ENTRY_DIR);
  rmSync(entryDir, { recursive: true, force: true });
  mkdirSync(entryDir, { recursive: true });
  for (const { name, specs } of plan.values()) {
    // 入口は dist/_import/<dir>/ にあるので、dist の直下からのパスは ../../ から
    writeFileSync(join(entryDir, `${name}.js`), specs.map((s, i) => reexport(i, s)).join(""));
  }
  try {
    const result = await esbuild.build({
      absWorkingDir: distDir,
      entryPoints: [...plan.values()].map(({ name }) => `${ENTRY_DIR}/${name}.js`),
      outdir: BUNDLE_DIR,
      bundle: true,
      splitting: true,
      format: "esm",
      target: "esnext",
      charset: "utf8",
      minifyWhitespace: true,
      minifySyntax: true,
      entryNames: "[name].[hash]",
      chunkNames: "c.[hash]",
      metafile: true,
      logLevel: "silent",
      plugins: [
        {
          name: "keep-framework-runtime",
          setup(b) {
            // Framework 本体はページと同じものを使う（相対パスは出力先が元と同じ深さなのでそのまま通る）
            b.onResolve({ filter: /\/_observablehq\// }, (a) => ({ path: a.path, external: true }));
          },
        },
      ],
    });
    const outputs = result.metafile.outputs;
    const entryOut = new Map<string, string>();
    for (const [file, info] of Object.entries(outputs)) {
      if (info.entryPoint) entryOut.set(info.entryPoint.replace(/^.*\//, "").replace(/\.js$/, ""), file);
    }
    const staticDeps = (file: string, seen = new Set<string>()): Set<string> => {
      for (const im of outputs[file]?.imports ?? []) {
        if (im.kind === "import-statement" && !im.external && !seen.has(im.path)) {
          seen.add(im.path);
          staticDeps(im.path, seen);
        }
      }
      return seen;
    };
    let filesAfter = 0;
    for (const [page, { name, specs, html }] of plan) {
      const out = entryOut.get(name);
      if (!out) throw new Error(`束ねた入口が見つかりません: ${page}`);
      const up = "../".repeat(page.split("/").length - 1);
      const href = (f: string) => `./${up}${posix(f)}`;
      const files = [out, ...staticDeps(out)];
      filesAfter = Math.max(filesAfter, files.length);
      let next = html.replace(importRe(), (_m, spec: string) => importFrom(href(out), specs.indexOf(spec)));
      next = next.replace(PRELOAD_RE, "");
      const preloads = files.map((f) => `<link rel="modulepreload" href="${href(f)}">\n`).join("");
      const client = /<link rel="modulepreload" href="[^"]*_observablehq\/client\.[^"]+">\n?/;
      if (!client.test(next)) throw new Error(`modulepreload の位置が見つかりません: ${page}`);
      next = next.replace(client, (m) => `${m.endsWith("\n") ? m : `${m}\n`}${preloads}`);
      if (importRe().test(next)) throw new Error(`置き換えていないモジュールの読み込みがあります: ${page}`);
      writeFileSync(join(distDir, page), next);
    }
    return { pages: plan.size, modulesBefore, filesAfter };
  } finally {
    rmSync(entryDir, { recursive: true, force: true });
  }
}
