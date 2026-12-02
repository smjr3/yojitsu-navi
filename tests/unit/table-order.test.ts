/**
 * 表の基本の順（SPEC §168）。
 * - 一覧表（dataTable）はどれも基本の順（order）を渡す（木構造の表は木の順なので不要）。渡し忘れると同じ値の行がデータの行順になる
 * - 人・案件・組織の比べ方
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { compareContracts, compareText, personComparator, sortedBy, teamComparator } from "../../src/core/order.js";
import { teamTreeAt } from "../../src/core/masters.js";
import { member, team } from "./fixtures.js";

const REPO = join(import.meta.dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(js|md)$/.test(f)) out.push(p);
  }
  return out;
}

/** dataTable( の引数（括弧の対応で切り出す） */
function dataTableCalls(text: string): Array<{ line: number; args: string }> {
  const out: Array<{ line: number; args: string }> = [];
  const re = /\bdataTable\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    out.push({ line: text.slice(0, m.index).split("\n").length, args: text.slice(m.index + m[0].length, i - 1) });
  }
  return out;
}

describe("一覧表は基本の順を渡す（§168）", () => {
  it("src の dataTable 呼び出しはすべて order か tree: true を持つ", () => {
    const missing: string[] = [];
    let count = 0;
    for (const file of sourceFiles(join(REPO, "src"))) {
      if (file.endsWith(join("components", "table.js"))) continue;
      for (const call of dataTableCalls(readFileSync(file, "utf8"))) {
        count++;
        if (/\border\s*[:,}]/.test(call.args) || /\btree\s*:\s*true\b/.test(call.args)) continue;
        missing.push(`${relative(REPO, file)}:${call.line}`);
      }
    }
    expect(count).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });
});

describe("人の基本の順", () => {
  const ds = {
    teams: [team("T1", null), { ...team("T2", "T1"), leaderMemberId: "M9" }, team("T3", "T1")],
    members: [
      member({ memberId: "M1", teamId: "T3" }),
      member({ memberId: "M2", teamId: "T2", kind: "partner" }),
      member({ memberId: "M3", teamId: "T2" }),
      member({ memberId: "M9", teamId: "T2" }),
      member({ memberId: "M0", teamId: "T1" }),
      member({ memberId: "M4", teamId: null }),
    ],
  };
  it("組織の木の順 → リーダー → 社員 → パートナー → 社員番号、マスタに無い人は最後", () => {
    const cmp = personComparator(ds, "2026-01" as never);
    const ids = ["X1", "M4", "M2", "M1", "M3", "M9", "M0"];
    expect([...ids].sort(cmp)).toEqual(["M0", "M9", "M3", "M2", "M1", "M4", "X1"]);
  });
});

describe("案件・組織・文字の順", () => {
  it("案件は 顧客名 → 案件名 → 開始月 → 案件ID", () => {
    const rows = [
      { contractId: "C3", customerName: "B社", projectName: "保守", startMonth: "2025-04" },
      { contractId: "C2", customerName: "A社", projectName: "保守", startMonth: "2026-04" },
      { contractId: "C1", customerName: "A社", projectName: "保守", startMonth: "2025-04" },
      { contractId: "C0", customerName: "A社", projectName: "保守2", startMonth: "2025-04" },
    ];
    expect(sortedBy(rows, compareContracts).map((r) => r.contractId)).toEqual(["C1", "C2", "C0", "C3"]);
  });
  it("組織は木の順（ファイルの順・子は親の直後）", () => {
    const tree = teamTreeAt({ teams: [team("A", null), team("B", null), team("A1", "A")] }, "2026-01" as never).tree;
    expect(["B", "A1", "A", "Z"].sort(teamComparator(tree))).toEqual(["A", "A1", "B", "Z"]);
  });
  it("最上位の組織が数字だけの ID でも組織マスタの順（オブジェクトの列挙の数の順にしない）", () => {
    const { tree, rootTeamIds } = teamTreeAt({ teams: [team("20", null), team("3", null), team("5", "20")] }, "2026-01" as never);
    expect(["3", "5", "20"].sort(teamComparator(tree, rootTeamIds))).toEqual(["20", "5", "3"]);
    const ds = { teams: [team("20", null), team("3", null)], members: [member({ memberId: "A", teamId: "3" }), member({ memberId: "B", teamId: "20" })] };
    expect(["A", "B"].sort(personComparator(ds, "2026-01" as never))).toEqual(["B", "A"]);
  });
  it("文字は数字を数の大きさで比べ、空は後ろ", () => {
    expect(["案件10", "", "案件2"].sort(compareText)).toEqual(["案件2", "案件10", ""]);
  });
  it("sortedBy は同じ値なら元の順", () => {
    expect(sortedBy([{ k: 1, n: "a" }, { k: 0, n: "b" }, { k: 1, n: "c" }], (a, b) => a.k - b.k).map((r) => r.n)).toEqual(["b", "a", "c"]);
  });
});
