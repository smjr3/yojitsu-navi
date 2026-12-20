/**
 * 決まり: 条件付きでしか display しないセルは、先に display(nothing()) で前の表示を消す（SPEC §206）
 *
 * ページのセルの表示は、数え直しのときに display を呼んで初めて消える。条件付きの display だけのセルは、
 * 条件が外れると前の注意書き・表が画面に残る（期間を変えても「選択したチーム…は存在しません」が消えない、など）。
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../../src");

/** ページの ```js セル（開始行つき） */
function cells(text: string): Array<{ line: number; body: string[] }> {
  const lines = text.split("\n");
  const out: Array<{ line: number; body: string[] }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith("```js")) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j]!.startsWith("```")) j++;
    out.push({ line: i + 1, body: lines.slice(i + 1, j) });
    i = j;
  }
  return out;
}

/** 行頭（条件の外）で必ず表示する行 */
const UNCONDITIONAL = /^(display\(|view\(|const .*= view\()/;

describe("決まり: 条件付きの表示だけのセルは前の表示を消す", () => {
  const pages = readdirSync(SRC).filter((f) => f.endsWith(".md"));

  it("ページがある", () => {
    expect(pages.length).toBeGreaterThan(5);
  });

  it("src/*.md の display を呼ぶセルは、条件の外に display がある（無ければ display(nothing()) を先に呼ぶ）", () => {
    const bad: string[] = [];
    for (const f of pages) {
      for (const c of cells(readFileSync(join(SRC, f), "utf-8"))) {
        const first = c.body.findIndex((l) => l.includes("display("));
        if (first < 0) continue;
        const top = c.body.findIndex((l) => UNCONDITIONAL.test(l));
        // 条件の外の display が、最初の display より後ろにしか無いセルも、その前の条件付きの表示が残る
        if (top < 0 || top > first) bad.push(`${f}:${c.line}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
