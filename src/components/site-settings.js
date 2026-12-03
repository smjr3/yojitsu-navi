/**
 * 環境の設定（SPEC §175）をビルドの設定（observablehq.config.js）で読む: ヘッダーの「⋯」のリンクと、ベルの作業時間の登録先。
 * 計算コアの src/core/siteSettings.ts と同じ読み方（tests/unit/site-settings.test.ts で同じ結果になることを確かめる）。
 * config.json は TypeScript を読めないので、ここは素の JavaScript で書く。
 */

/** http・https の URL か */
export function isWebUrlJs(v) {
  return /^https?:\/\/[^\s]+$/i.test(String(v ?? "").trim());
}

/** 「ほかのシステムへのリンク」の欄（1 行に「名前 URL」）。読めない行は飛ばす */
export function siteLinksOf(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = /^(.*?)[\s　]+(https?:\/\/\S+)$/i.exec(line.trim());
    if (m && m[1].trim() !== "" && isWebUrlJs(m[2])) out.push({ name: m[1].trim(), url: m[2] });
  }
  return out;
}

/**
 * config.json の値に settings.csv の行（[key, value] の配列）を重ねる
 * @param {{ worklogEntryUrl?: unknown }} config
 * @param {Array<[string, string]>} rows
 * @returns {{ entryUrl: string, links: Array<{ name: string, url: string }> }}
 */
export function siteSettingsOf(config, rows) {
  const m = new Map(rows.map(([k, v]) => [String(k ?? "").trim(), String(v ?? "")]));
  const fromConfig = typeof config?.worklogEntryUrl === "string" && isWebUrlJs(config.worklogEntryUrl) ? config.worklogEntryUrl.trim() : "";
  const url = (m.get("worklog_entry_url") ?? "").trim();
  return { entryUrl: isWebUrlJs(url) ? url : fromConfig, links: siteLinksOf(m.get("links") ?? "") };
}
