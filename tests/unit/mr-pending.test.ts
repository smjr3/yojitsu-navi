/** マージ待ちの変更がある対象（SPEC §126.3） */
import { describe, expect, it } from "vitest";
import { newErrorsAfterMerge, pendingAddedOf, pendingFor, pendingKeysOf, withPendingDuplicates } from "../../src/core/mrPending.js";
import { MASTER_FILE_IDS, addRow, parseMasterDoc } from "../../src/core/masterEdit.js";
import type { EditValidation } from "../../src/core/masterEdit.js";

const mr = (iid: number) => ({ iid, title: `t${iid}`, author: `a${iid}` });

describe("pendingKeysOf", () => {
  it("追加・変更（前後）・削除の行のキー（1 列目）を集め、同じ MR は 1 回", () => {
    const p = pendingKeysOf([
      {
        mr: mr(1),
        files: [
          { id: "assignments", diff: { added: [{ after: { member_id: "M1", contract_id: "C1" } }, { after: { member_id: "M1", contract_id: "C2" } }], changed: [{ before: { member_id: "M2" }, after: { member_id: "M3" } }], removed: [{ before: { member_id: "M4" } }] } },
          { id: "other", diff: null },
        ],
      },
      { mr: mr(2), files: [{ id: "assignments", diff: { added: [{ after: { member_id: "M1" } }], changed: [], removed: [] } }] },
    ]);
    expect([...p.assignments!.keys()].sort()).toEqual(["M1", "M2", "M3", "M4"]);
    expect(p.assignments!.get("M1")!.map((m) => m.iid)).toEqual([1, 2]);
    expect(pendingFor(p, ["assignments", "outside"], "M1").map((m) => m.iid)).toEqual([1, 2]);
    expect(pendingFor(p, ["outside"], "M1")).toEqual([]);
  });

  it("目標は種類と対象の 2 列で見分ける。空のキーは無視", () => {
    const p = pendingKeysOf([{ mr: mr(3), files: [{ id: "targets", diff: { added: [{ after: { target_type: "team", target_id: "T1" } }, { after: {} }], changed: [], removed: [] } }] }]);
    expect([...p.targets!.keys()]).toEqual(["team\u0001T1"]);
  });
});

describe("申請中の変更と同じ値の行（§160）", () => {
  const contracts = (rows: Array<Record<string, string>>) => ({ id: "contracts" as const, diff: { added: rows.map((after) => ({ after })), changed: [], removed: [] } });

  it("pendingAddedOf: uniqueColumns の組で集める。履歴のファイルは適用開始月まで見る。組の無いファイル（アサイン）は集めない", () => {
    const p = pendingAddedOf([
      { mr: mr(1), files: [contracts([{ contract_id: "C900" }, { contract_id: " " }])] },
      { mr: mr(2), files: [{ id: "rates", diff: { added: [{ after: { key: "部長", effective_from: "2026-11" } }], changed: [{ before: { key: "課長", effective_from: "2026-04" }, after: { key: "課長", effective_from: "2026-05" } }, { before: { key: "主任", effective_from: "2026-04", rate: "1" }, after: { key: "主任", effective_from: "2026-04", rate: "2" } }], removed: [] } }] },
      { mr: mr(3), files: [{ id: "assignments", diff: { added: [{ after: { member_id: "M1", contract_id: "C1" } }], changed: [], removed: [] } }] },
    ]);
    expect([...p.contracts!.keys()]).toEqual(["C900"]);
    // 値だけ変えた行（組が同じ）は足したことにしない
    // 組 = key・適用開始月・適用開始日（§186。列の無いファイルは空）
    expect([...p.rates!.keys()]).toEqual(["部長\u00012026-11\u00012026-11-01", "課長\u00012026-05\u00012026-05-01"]);
    expect(p.assignments).toBeUndefined();
  });

  it("withPendingDuplicates: 足した行が申請中の行と同じ組なら、その行に error を足す。別の値・既存の行は対象外", () => {
    let doc = parseMasterDoc("contracts", "contract_id,customer_name,project_name,start_month,end_month,total_amount\nC001,A,P,2026-04,2027-03,100\n");
    doc = addRow(doc, { contract_id: "C900", customer_name: "B", project_name: "Q", start_month: "2026-04", end_month: "2027-03", total_amount: "1" }).doc;
    doc = addRow(doc, { contract_id: "C901", customer_name: "B", project_name: "R", start_month: "2026-04", end_month: "2027-03", total_amount: "1" }).doc;
    const base: EditValidation = { issues: [], errors: 0, warnings: 0, byRow: Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, {}])) as EditValidation["byRow"], general: [], texts: {} as EditValidation["texts"], dataset: {} as EditValidation["dataset"] };
    const added = pendingAddedOf([{ mr: { iid: 5, title: "マスタ更新: 案件", author: "佐藤" }, files: [contracts([{ contract_id: "C900" }, { contract_id: "C001" }])] }]);
    const v = withPendingDuplicates(base, { contracts: doc }, added);
    expect(v.errors).toBe(1);
    const rowId = doc.rows[1]!.id;
    expect(v.byRow.contracts[rowId]![0]!.message).toBe("案件ID C900 は申請中の変更（佐藤 さん: マスタ更新: 案件）でも追加されています。両方を承認すると重複するので、別の値にしてください");
    expect(v.byRow.contracts[doc.rows[2]!.id]).toBeUndefined();
    // 申請中の変更が無ければそのまま
    expect(withPendingDuplicates(base, { contracts: doc }, {})).toBe(base);
  });

  it("newErrorsAfterMerge: 承認で増える error だけ。行番号の違い・本体に前からある error・警告は数えない", () => {
    const e = (code: string, message: string, severity: "error" | "warning" = "error") => ({ severity, code, message, file: "contracts.csv" });
    const before = [e("X", "contracts.csv 3 行目: 前からある"), e("W", "contracts.csv 4 行目: 警告", "warning")];
    const after = [e("X", "contracts.csv 4 行目: 前からある"), e("W", "contracts.csv 5 行目: 警告", "warning"), e("W", "contracts.csv 6 行目: 新しい警告", "warning"), e("DUPLICATE_CONTRACT_ID", "contracts.csv 9 行目: 契約ID C900 が重複しています")];
    expect(newErrorsAfterMerge(before, after).map((i) => i.code)).toEqual(["DUPLICATE_CONTRACT_ID"]);
    // 同じ文の error が増えたときも分かる（数で比べる）
    expect(newErrorsAfterMerge([before[0]!], [before[0]!, after[0]!])).toHaveLength(1);
  });
});
