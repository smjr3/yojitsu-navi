/**
 * 契約期間の列を日付に変える移行コマンド（yojitsu-navi migrate-contracts。SPEC §181）
 */
import { describe, expect, it } from "vitest";
import { contractPeriodOfCells } from "../../src/core/periodDates.js";
import { migrateContractsText } from "../../packages/app/lib/contracts-migrate.mjs";

describe("移行コマンド（yojitsu-navi migrate-contracts）", () => {
  it("見出しと 2 つの列だけ変える。引用符・改行コード・BOM・ほかの列はそのまま", () => {
    const text = "﻿contract_id,customer_name,start_month,end_month,total_amount,note\r\nC1,\"A, 社\",2025-04,2026-02,100,\"改行\r\nあり\"\r\nC2,B社,2024-02,2024-02,5,\r\n";
    const r = migrateContractsText(text);
    expect(r.status).toBe("migrated");
    expect(r.rows).toBe(2);
    expect(r.invalid).toEqual([]);
    expect(r.text).toBe("﻿contract_id,customer_name,start_date,end_date,total_amount,note\r\nC1,\"A, 社\",2025-04-01,2026-02-28,100,\"改行\r\nあり\"\r\nC2,B社,2024-02-01,2024-02-29,5,\r\n");
    // 変えた結果は新しい形式として警告なしで読める
    expect(contractPeriodOfCells((c) => ({ start_date: "2024-02-01", end_date: "2024-02-29" })[c] ?? "")).toEqual({ startMonth: "2024-02", endMonth: "2024-02" });
  });

  it("年月でない値は変えずに知らせる。移行済み・列の無いファイルは変えない", () => {
    const r = migrateContractsText("contract_id,start_month,end_month\nC1,2025/04,\n");
    expect(r.invalid).toEqual([
      { row: 2, column: "start_month", value: "2025/04" },
      { row: 2, column: "end_month", value: "" },
    ]);
    expect(r.text).toBe("contract_id,start_date,end_date\nC1,2025/04,\n");
    expect(migrateContractsText("contract_id,start_date,end_date\nC1,2025-04-01,2026-03-31\n").status).toBe("already");
    expect(migrateContractsText("contract_id,total_amount\n").status).toBe("no-columns");
  });
});
