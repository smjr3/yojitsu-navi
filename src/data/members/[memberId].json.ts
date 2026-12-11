/**
 * メンバー詳細（/member）が読むその人の分だけのデータ（SPEC §191）。observablehq.config.js の dynamicPaths で列挙する。中身は _outputs.ts
 *
 *   npx tsx 'src/data/members/[memberId].json.ts' --memberId=M001
 *
 * `npm run build` では前処理（scripts/lib/prebuild.ts）が全員分をまとめて作るので、このローダは開発中（npm run dev）にだけ動く
 */
import { contractIdFromWorklogKey } from "../../components/worklog-key.js";
import { emitJson } from "../_shared.js";
import { createContext, memberDetailOf } from "../_outputs.js";

const prefix = "--memberId=";
const raw = process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
// dynamicPaths は worklogKey(id) でパスを作る（日本語・記号の ID も 404 にならない名前）
const memberId = raw === undefined ? "" : contractIdFromWorklogKey(raw);
if (!memberId) {
  console.error("--memberId=... が必要です");
  process.exit(1);
}
emitJson(() => memberDetailOf(createContext(), memberId));
