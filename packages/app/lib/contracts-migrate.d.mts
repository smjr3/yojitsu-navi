// contracts-migrate.mjs の型（テストから読むため）
export interface MigrateContractsResult {
  status: "migrated" | "already" | "no-columns";
  text: string;
  rows: number;
  invalid: Array<{ row: number; column: string; value: string }>;
}
export declare function splitCsvWithRaw(text: string): Array<{ cells: Array<{ raw: string; value: string }>; eol: string }>;
export declare function migrateContractsText(text: string): MigrateContractsResult;
