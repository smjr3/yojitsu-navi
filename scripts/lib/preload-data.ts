/**
 * ページが開いてすぐ読むデータ（model.json など）を、HTML の先頭から先に取りに行かせる（SPEC §204）。
 * scripts/build.ts が、画面の部品を束ねた（bundle-modules）直後に呼ぶ。
 *
 * Observable Framework のページは、部品（JavaScript）を読み終えてページのコードが動いてからデータを取りに行く。
 * その間、回線は空いているのにデータは待っている。<link rel="preload" as="fetch"> を head に足すと、
 * ブラウザは HTML を読んだ時点で部品と並行してデータを取り始め、ページのコードの fetch はそれをそのまま使う
 * （crossorigin を付けるのは、fetch() の既定の取り方と同じにして 1 回の通信で済ませるため）。
 *
 * 足すのは「そのページが開いた直後に必ず読むもの」だけ（EAGER_DATA）。押したときに読むもの（daily-history.json など）や
 * 無かったときの代わりに読むもの（メンバー詳細の member-months.json）を足すと、使わない数 MB を毎回取ることになる。
 * 新しいページ・新しいデータは、ここに足すまで先読みされない（＝今までどおり動く）。
 * 足した一覧と実際に読むものが合っていることは tests/e2e/preload-data.spec.ts が全ページで確かめる。
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** どのページでも、登録されていれば開いた直後に読むデータ（src/data/ の名前） */
const ALWAYS = ["model.json", "masters.json", "dataset-issues.json", "daily.json", "future-work.json", "page-meta.json", "member-ids.json"] as const;
/** ページによって読む・読まないが違うデータ → 開いた直後に読むページ（拡張子なしのページ名） */
const BY_PAGE: Readonly<Record<string, readonly string[]>> = {
  // チーム一覧は体制図のときだけ member-months.json を読む（表のときは読まない）ので足さない
  "member-months.json": ["members"],
  "work-hours.json": ["workload", "contract", "customer", "team"],
};

/** そのページで先読みするデータの名前か */
export function isEagerData(page: string, name: string): boolean {
  if ((ALWAYS as readonly string[]).includes(name)) return true;
  return BY_PAGE[name]?.includes(page.replace(/\.html$/, "")) ?? false;
}

/** ページが登録しているファイル（Framework が出す registerFile("./data/x.json", {..., "path": "./_file/data/x.<hash>.json", ...})） */
const REGISTER_RE = /registerFile\("\.\/data\/([^"/]+\.json)",\s*\{[^}]*?"path":"([^"]+)"/g;
const PRELOAD_MARK = 'rel="preload" as="fetch"';
const FIRST_MODULE_RE = /<link rel="modulepreload"/;

/**
 * 1 ページ分の HTML に先読みの指定を足して返す（足すものが無い・足す場所が無いときはそのまま）。
 * すでに足してあれば何もしない（2 回呼んでも同じ）
 */
export function addDataPreloads(html: string, page: string): string {
  if (html.includes(PRELOAD_MARK) || !FIRST_MODULE_RE.test(html)) return html;
  const paths: string[] = [];
  for (const m of html.matchAll(REGISTER_RE)) {
    const [, name, path] = m;
    // 属性に入れるので、記号を含むパスは対象外（Framework の出すパスは英数字と ./-_ だけ）
    if (isEagerData(page, name!) && /^[\w./~-]+$/.test(path!) && !paths.includes(path!)) paths.push(path!);
  }
  if (paths.length === 0) return html;
  const links = paths.map((p) => `<link ${PRELOAD_MARK} crossorigin href="${p}">\n`).join("");
  return html.replace(FIRST_MODULE_RE, (m) => `${links}${m}`);
}

/** dist の直下のページすべてに先読みの指定を足す。戻り値は足したページ数 */
export function preloadData(distDir: string): number {
  let pages = 0;
  for (const e of readdirSync(distDir, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(".html")) continue;
    const file = join(distDir, e.name);
    const html = readFileSync(file, "utf-8");
    const next = addDataPreloads(html, e.name);
    if (next !== html) {
      writeFileSync(file, next);
      pages++;
    }
  }
  return pages;
}
