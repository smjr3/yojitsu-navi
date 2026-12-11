/**
 * リソース計画の「先の作業時間を取り込む」（SPEC §192）。人 × 契約 × 月の登録済みの時間。中身は _outputs.ts
 */
import { emitJson } from "./_shared.js";
import { AGGREGATE_OUTPUTS, createContext } from "./_outputs.js";

emitJson(() => AGGREGATE_OUTPUTS["future-work"](createContext()));
