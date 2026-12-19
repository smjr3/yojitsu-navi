/**
 * 名称の正規化（SPEC §4.1）
 *
 * 顧客名・案件名を照合用のキーに変換する。
 * 1. Unicode NFKC
 * 2. 前後の空白除去、連続空白（全角含む）を半角空白1つに
 * 3. 小文字化
 * 4. 法人格を前後から除去（中間は残す）
 * 5. 空になったら空文字
 */

/** 前後から除去する法人格表記（NFKC・小文字化後の表記で照合する） */
const CORPORATE_SUFFIXES: readonly string[] = [
  // 長いものを先に（"co., ltd." が "ltd." より優先される）
  "co., ltd.",
  "co.,ltd.",
  "株式会社",
  "有限会社",
  "合同会社",
  "corp.",
  "inc.",
  "ltd.",
  "(株)",
  "(有)",
  "llc",
];

/** 法人格の除去を最長一致で試みる。除去が起きれば true */
function stripOnce(value: string, atStart: boolean): string | null {
  for (const suffix of CORPORATE_SUFFIXES) {
    if (atStart && value.startsWith(suffix) && hasBoundary(value, suffix, suffix.length)) {
      return value.slice(suffix.length).trim();
    }
    if (!atStart && value.endsWith(suffix) && hasBoundary(value, suffix, value.length - suffix.length - 1)) {
      return value.slice(0, value.length - suffix.length).trim();
    }
  }
  return null;
}

/**
 * 英字の法人格（inc. / llc など）は単語境界が必要（"allc" から "llc" を削らない）。
 * 日本語の法人格は境界不要（"株式会社abc" → "abc"）。
 */
function hasBoundary(value: string, suffix: string, neighborIndex: number): boolean {
  if (!/^[a-z]/.test(suffix)) return true;
  const neighbor = value[neighborIndex];
  return neighbor === undefined || neighbor === " ";
}

/**
 * 覚えておく結果の上限（normalizeName・isValidISODate 共通。SPEC §129）。超えたら全部捨てて作り直す。
 * 名称・日付は同じ値が作業時間の行数ぶん繰り返すので、実際に覚えるのは数百〜数千件
 */
export const MEMO_MAX = 50000;
const nameMemo = new Map<string, string>();

/**
 * 名称を照合用に正規化する。冪等（2回かけても同じ結果）。
 * 結果は入力の文字列だけで決まるので、同じ文字列の 2 回目からは覚えた結果を返す（計算は normalizeNameUncached のまま。SPEC §129）
 */
export function normalizeName(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  // 文字列以外（型の外の値）は覚えない
  if (typeof raw !== "string") return normalizeNameUncached(raw);
  let value = nameMemo.get(raw);
  if (value === undefined) {
    value = normalizeNameUncached(raw);
    if (nameMemo.size >= MEMO_MAX) nameMemo.clear();
    nameMemo.set(raw, value);
  }
  return value;
}

/** normalizeName の計算そのもの（覚えない。テストで覚えた結果と突き合わせるために出している） */
export function normalizeNameUncached(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  // 1. NFKC（全角英数→半角、半角カナ→全角カナ、㈱→(株)、㈲→(有)、全角空白→半角空白）
  let value = String(raw).normalize("NFKC");
  // 2. 空白の整理（NFKC で全角空白は半角になるが、念のため全角空白も対象）
  value = value.replace(/[\s　]+/g, " ").trim();
  // 3. 小文字化
  value = value.toLowerCase();
  // 4. 法人格を前後から繰り返し除去
  let changed = true;
  while (changed && value.length > 0) {
    changed = false;
    const head = stripOnce(value, true);
    if (head !== null) {
      value = head;
      changed = true;
    }
    const tail = stripOnce(value, false);
    if (tail !== null) {
      value = tail;
      changed = true;
    }
  }
  // 5. 空になったら空文字
  return value.trim();
}

/**
 * 作業名とキーワードの部分一致用の正規化（§62）。NFKC・小文字化・空白はすべて取り除く。
 * 法人格は除かない（作業名の一部なので）。
 */
export function normalizeKeyword(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).normalize("NFKC").toLowerCase().replace(/[\s　]+/g, "");
}

/** キーワードのセル（"保守|定例"。全角の ｜ も可）を分ける。空のキーワードは捨てる */
export function splitKeywords(cell: string | null | undefined): string[] {
  if (cell === null || cell === undefined) return [];
  return String(cell)
    .normalize("NFKC")
    .split("|")
    .map((k) => k.trim())
    .filter((k) => normalizeKeyword(k) !== "");
}

/** 作業名（正規化済み）がキーワードのどれかを含むか */
export function includesAnyKeyword(normalizedTask: string, keywords: readonly string[]): boolean {
  return keywords.some((k) => normalizedTask.includes(normalizeKeyword(k)));
}

/** 作業コードの照合用の正規化（§92）。NFKC・前後の空白を除く・英字は大文字。中の記号・空白は残す */
export function normalizeCode(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).normalize("NFKC").trim().toUpperCase();
}

/**
 * 検索の当たり判定（画面の検索欄。§200）。text・query は呼び出し側で同じ正規化（normalizeName か NFKC＋小文字）をしたもの。
 * 空白で区切った語をすべて含めば当たり。姓と名の間の空白の有無は問わない（「中村拓也」でも「中村 拓也」に当たる）
 */
export function searchHit(text: string, query: string): boolean {
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const flat = text.replace(/\s+/g, "");
  return terms.every((t) => text.includes(t) || flat.includes(t));
}
