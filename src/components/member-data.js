// メンバー詳細（/member）が読むその人の分だけのデータ（SPEC §191）。
// ビルドで dist/data/members/<社員番号>.json に置く（observablehq.config.js の dynamicPaths、中身は src/data/_outputs.ts の memberDetailOf）。
// 中身は data/member-months.json と data/work-hours.json からその人の行を取り出したものと同じ。
import { fetchRetry } from "./retry.js";
import { worklogKey } from "./worklog-key.js";

/**
 * その人の分を読む。無い（マスタに無い ID）・読めないときは null（画面は全員分から取り出す）
 * @param {string} memberId
 */
export async function fetchMemberDetail(memberId) {
  if (!memberId) return null;
  const file = `data/members/${worklogKey(memberId)}.json`;
  // ビルド済みサイトでは /data/members/<id>.json、開発プレビュー（npm run dev）では /_file/data/members/<id>.json（作業時間の明細と同じ）
  const candidates = [new URL(`../../${file}`, import.meta.url), new URL(`../../_file/${file}`, import.meta.url)];
  for (const url of candidates) {
    try {
      // 再公開のたびに中身が変わるがファイル名は同じなので、ブラウザのキャッシュを使う前に必ずサーバーに確認する（変わっていなければ 304）
      const res = await fetchRetry(url, { cache: "no-cache" });
      if (res.ok) {
        const v = await res.json();
        return v && v.memberId === memberId && Array.isArray(v.memberMonths) ? v : null;
      }
      if (res.status !== 404) return null;
    } catch {
      return null;
    }
  }
  return null;
}
