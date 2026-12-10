/**
 * 使い方・計算ルールの画面が読む小さな Model（SPEC §190。基準日・年度・設定値だけ）。中身は _outputs.ts
 */
import { emitJson } from "./_shared.js";
import { AGGREGATE_OUTPUTS, createContext } from "./_outputs.js";

emitJson(() => AGGREGATE_OUTPUTS["page-meta"](createContext()));
