// contracts.csv の契約期間を開始月・終了月（start_month / end_month）から開始日・終了日（start_date / end_date）の列に変える（SPEC §181）。
// 変えるのは見出しの 2 つの名前と、その 2 つの列の値だけ（開始月 → その月の 1 日、終了月 → その月の末日）。
// ほかの列・行の順・引用符・改行コード・先頭の BOM はそのまま。外部の依存なし

/** 1 行（レコード）ずつ、セルの元の文字（引用符を含む）と値・行の終わりの改行を返す。引用符の中の改行・カンマはセルの中身 */
export function splitCsvWithRaw(text) {
  const records = [];
  let cells = [];
  let raw = "";
  let value = "";
  let quoted = false;
  let i = 0;
  const endCell = () => {
    cells.push({ raw, value });
    raw = "";
    value = "";
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      raw += ch;
      if (ch === '"') {
        if (text[i + 1] === '"') {
          raw += '"';
          value += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else value += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      raw += ch;
      i++;
      continue;
    }
    if (ch === ",") {
      endCell();
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      const eol = ch === "\r" && text[i + 1] === "\n" ? "\r\n" : ch;
      endCell();
      records.push({ cells, eol });
      cells = [];
      i += eol.length;
      continue;
    }
    raw += ch;
    value += ch;
    i++;
  }
  if (raw !== "" || cells.length > 0) {
    endCell();
    records.push({ cells, eol: "" });
  }
  return records;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function lastDay(month) {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/**
 * contracts.csv の中身を開始日・終了日の列に変える。
 * 戻り値: { status: "migrated" | "already" | "no-columns", text, rows, invalid: [{ row, column, value }] }
 *  - already: もう start_date / end_date の列がある（何も変えない）
 *  - no-columns: start_month / end_month の列が無い（何も変えない）
 *  - invalid: 年月（YYYY-MM）でない値（空を含む）。値は変えずに残す（画面のデータ確認で「形式が不正」と出る）
 */
export function migrateContractsText(text) {
  const bom = text.startsWith("﻿") ? "﻿" : "";
  const records = splitCsvWithRaw(bom ? text.slice(1) : text);
  const header = records[0]?.cells.map((c) => c.value.trim()) ?? [];
  if (header.includes("start_date") || header.includes("end_date")) return { status: "already", text, rows: 0, invalid: [] };
  const si = header.indexOf("start_month");
  const ei = header.indexOf("end_month");
  if (si < 0 || ei < 0) return { status: "no-columns", text, rows: 0, invalid: [] };
  const invalid = [];
  let rows = 0;
  const out = records.map((rec, r) => {
    const cells = rec.cells.map((c) => c.raw);
    if (r === 0) {
      cells[si] = "start_date";
      cells[ei] = "end_date";
    } else if (!(rec.cells.length === 1 && rec.cells[0].value.trim() === "")) {
      rows++;
      for (const [idx, column, edge] of [
        [si, "start_month", "start"],
        [ei, "end_month", "end"],
      ]) {
        const v = (rec.cells[idx]?.value ?? "").trim();
        if (MONTH_RE.test(v)) cells[idx] = edge === "start" ? `${v}-01` : lastDay(v);
        else invalid.push({ row: r + 1, column, value: v });
      }
    }
    return cells.join(",") + rec.eol;
  });
  return { status: "migrated", text: bom + out.join(""), rows, invalid };
}
