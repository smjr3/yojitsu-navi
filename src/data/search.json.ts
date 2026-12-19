/**
 * ヘッダーの全体検索（SPEC §201）が読む、案件・顧客・メンバー・チームの名前の一覧。中身は _outputs.ts
 */
import { emitJson } from "./_shared.js";
import { AGGREGATE_OUTPUTS, createContext } from "./_outputs.js";

emitJson(() => AGGREGATE_OUTPUTS.search(createContext()));
