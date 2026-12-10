/**
 * メンバーごとのファイル（data/members/<key>.json）がある社員番号（SPEC §191）。中身は _outputs.ts
 */
import { emitJson } from "./_shared.js";
import { AGGREGATE_OUTPUTS, createContext } from "./_outputs.js";

emitJson(() => AGGREGATE_OUTPUTS["member-ids"](createContext()));
