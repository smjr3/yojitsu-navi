/**
 * 取り込みが既存のファイルを壊さない
 * 見出しの前後に空白がある CSV（画面・検証の parseCsvTable と同じく見出しを trim して読む）
 * - 作業時間: csv アダプタで取り込んでも行がそのまま残る（以前は列が読めず空の行・NaN で書き戻していた）
 * - メンバー: members.csv の見出しが二重に足されない
 * 大文字の拡張子の月ファイル（2026-09.CSV）は同じ名前に書き、別名の 2026-09.csv を作らない（Linux で二重に読まれる）
 */
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { csvParse } from "d3-dsv";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchMembers } from "../../scripts/fetch-members.js";
import { fetchWorklogs } from "../../scripts/fetch-worklogs.js";
import { runValidation } from "../../scripts/validate-data.js";
import { parseWorklogCsv } from "../../scripts/lib/csv.js";
import { createTestProject } from "../fixtures/project.js";

const AS_OF = "2026-10-27";
let root: string;
beforeEach(() => {
  root = createTestProject("yojitsu-hdr-");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const spaced = (text: string) => {
  const [head, ...rest] = text.split("\n");
  return [head!.split(",").join(", "), ...rest].join("\n");
};

describe("作業時間", () => {
  it("parseWorklogCsv は見出しの空白を除いて読む", () => {
    const rows = parseWorklogCsv("date, member_id ,member_name,customer_name,project_name,task, hours\n2026-10-01,M1,a,ABC,基幹,x,1.5\n");
    expect(rows).toEqual([{ date: "2026-10-01", memberId: "M1", memberName: "a", customerName: "ABC", projectName: "基幹", task: "x", hours: 1.5 }]);
  });

  it("csv アダプタで取り込んでも、見出しに空白のある月ファイルの行が壊れない", async () => {
    const path = join(root, "data/worklogs/2026-09.csv");
    const original = readFileSync(path, "utf-8");
    writeFileSync(path, spaced(original));
    await fetchWorklogs({ rootDir: root, asOf: AS_OF, from: "2026-09", to: "2026-09" }, {});
    const after = parseWorklogCsv(readFileSync(path, "utf-8"));
    expect(after).toEqual(parseWorklogCsv(original));
    expect(after.every((w) => Number.isFinite(w.hours) && w.memberId !== "")).toBe(true);
  });
});

describe("月ファイルの名前", () => {
  it("2026-09.CSV があれば、取り込みはその名前に書く", async () => {
    const dir = join(root, "data/worklogs");
    renameSync(join(dir, "2026-09.csv"), join(dir, "2026-09.CSV"));
    writeFileSync(join(dir, "2026-09.CSV"), spaced(readFileSync(join(dir, "2026-09.CSV"), "utf-8")));
    await fetchWorklogs({ rootDir: root, asOf: AS_OF, from: "2026-09", to: "2026-09" }, {});
    expect(readdirSync(dir).filter((f) => f.toLowerCase() === "2026-09.csv")).toEqual(["2026-09.CSV"]);
  });
});

describe("メンバー", () => {
  it("members.csv の見出しに空白があっても、見出しを二重に足さず検証を通る", async () => {
    const path = join(root, "data/masters/members.csv");
    const original = readFileSync(path, "utf-8");
    writeFileSync(path, spaced(original));
    const rows = csvParse(original);
    const first = rows.find((r) => r.status === "" || r.status === undefined)!;
    writeFileSync(join(root, "data/hr.csv"), `member_id,name,kind,title,department,section\n${first.member_id},${first.name},${first.kind},部長,${first.department},${first.section}\n`);
    const c = JSON.parse(readFileSync(join(root, "config.json"), "utf-8"));
    c.memberSource = { adapter: "csv", csv: { path: "data/hr.csv" }, columns: { memberId: "member_id", name: "name", kind: "kind", title: "title", department: "department", section: "section" } };
    writeFileSync(join(root, "config.json"), JSON.stringify(c, null, 2));
    await fetchMembers({ rootDir: root, asOf: AS_OF }, {});
    const head = readFileSync(path, "utf-8").split(/\r?\n/)[0]!.split(",");
    expect(new Set(head).size).toBe(head.length);
    expect(head).toEqual(original.split(/\r?\n/)[0]!.split(","));
    expect(runValidation(root).errors).toEqual([]);
  });
});
