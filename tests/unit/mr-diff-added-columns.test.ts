/**
 * 申請の「内容を見る」（SPEC §26）: 申請で見出しに足した列（§123 の開始日・終了日、§103 の provisional など）があっても
 * 行の中身を比べて出す（読めずに「変更あり」だけにならない）。CSV で編集に貼った CSV も同じ列を受け入れる
 */
import { describe, expect, it } from "vitest";
import { fileDiff } from "../../src/components/mr-list.js";
import { docFromCsvText } from "../../src/core/csvEdit.js";
import { MASTER_FILES, parseMasterDoc } from "../../src/core/masterEdit.js";

const ASSIGN = "member_id,contract_id,start_month,end_month,allocation,updated_by,updated_at\nM010,C002,2026-04,2027-03,0.9,sato.k,2026-03-25\n";

describe("fileDiff: 申請で足した列", () => {
  it("アサインに月の途中の開始日を入れた申請（start_date・end_date の列が増える）も行の追加として出す", () => {
    const after = "member_id,contract_id,start_month,end_month,allocation,updated_by,updated_at,start_date,end_date\nM010,C002,2026-04,2027-03,0.9,sato.k,2026-03-25,,\nM011,C002,2026-11,2027-03,0.1,demo-user,2026-12-03,2026-11-16,\n";
    const d = fileDiff("assignments", ASSIGN, after);
    expect(d).not.toBeNull();
    expect(d!.added).toHaveLength(1);
    expect(d!.added[0]!.after).toMatchObject({ member_id: "M011", start_date: "2026-11-16" });
    expect(d!.changed).toHaveLength(0);
    expect(d!.removed).toHaveLength(0);
  });

  it("ほかのタブも同じ: 値を入れたときだけ足す列（addOnInput）をすべて確かめる", () => {
    for (const [id, def] of Object.entries(MASTER_FILES)) {
      const extra = def.columns.filter((c) => c.addOnInput).map((c) => c.name);
      if (!extra.length) continue;
      const base = def.columns.filter((c) => !c.addOnInput).map((c) => c.name);
      const before = `${base.join(",")}\n`;
      const header = [...base, ...extra];
      const row = header.map((c) => (c === extra[0] ? "2026-11-16" : `${c}-v`));
      const d = fileDiff(id, before, `${header.join(",")}\n${row.join(",")}\n`);
      expect(d, id).not.toBeNull();
      expect(d!.added, id).toHaveLength(1);
    }
  });
});

describe("CSV で編集: 定義にあってファイルにまだ無い列", () => {
  it("値があれば見出しに足して受け入れる", () => {
    const r = docFromCsvText(parseMasterDoc("assignments", ASSIGN), "member_id,contract_id,start_month,end_month,allocation,start_date\nM010,C002,2026-04,2027-03,0.9,2026-04-15\n");
    expect(r.errors).toEqual([]);
    expect(r.doc!.header).toContain("start_date");
    expect(r.stats.changed).toBe(1);
  });

  it("全部空なら見出しは変えずに読み飛ばす", () => {
    const r = docFromCsvText(parseMasterDoc("assignments", ASSIGN), "member_id,contract_id,start_month,end_month,allocation,start_date\nM010,C002,2026-04,2027-03,0.9,\n");
    expect(r.errors).toEqual([]);
    expect(r.doc!.header).not.toContain("start_date");
    expect(r.stats.unchanged).toBe(1);
  });

  it("定義に無い列は今までどおり知らない列として止める", () => {
    const r = docFromCsvText(parseMasterDoc("assignments", ASSIGN), "member_id,contract_id,start_month,end_month,allocation,foo\nM010,C002,2026-04,2027-03,0.9,x\n");
    expect(r.doc).toBeNull();
  });
});
