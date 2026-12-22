/**
 * 画面状態（期間・チーム・単位・着地方式）⇄ URL クエリ ⇄ localStorage
 *
 * 優先順位: URL クエリ（共有された表示を再現） > localStorage（前回の表示） > 既定値。ただし次の例外がある。
 * - 単位・着地方式・運用保守以外（見せ方の設定）は、覚えた値があれば URL より優先する（ブックマーク・共有リンクで開いても変えない。SPEC §169）
 * - ブラウザの「戻る・進む」・再読み込み、またはこの画面が前に書いた URL（history.state の印。タブの復元など）で開いたときは、
 *   期間も覚えた値を優先する。前の画面の URL には離れたときの値が残っているので、URL を優先すると別の画面で選び直した値が戻ってしまう（§133・§169）
 * - 画面の間のリンク（store.href）には期間・単位などを付けない（行き先は覚えた値で開く。覚えられないブラウザだけ付ける）。チームは付ける。
 * 変更すると URL（history.replaceState）と localStorage の両方に書き戻す。
 *
 * クエリ:  ?from=2026-04&to=2027-03&team=T111&unit=m&method=assignment
 *   from/to  YYYY-MM（meta.minMonth〜maxMonth に収める）
 *   team     チームID / "" = 全体 / "__unassigned__" = 未設定
 *   unit     m（百万円）| k（千円）| yen
 *   method   assignment | recent3 | recent12 | all
 *   outside  1 = 契約外を含む（メンバー別の計画・実績。§50.4）。0（既定）は URL に書かない
 *   split    1 = 実績を工数と費用に分けて見る（§211）。0（既定）は URL に書かない
 */
import { UNITS, fromCoreUnit } from "./format.js";
import { T, fmt } from "../i18n/index.js";
import { UNASSIGNED_TEAM_ID, addMonths, isValidYearMonth, fiscalYearMonths, fiscalYearOf } from "../core/index.js";

export const STATE_KEYS = ["from", "to", "team", "unit", "method", "outside", "split"];
// v3: 既定の単位を円に戻したとき（§169）、以前の既定（百万円）が保存値として残らないように切り替えた。
// v2 の期間・チーム・着地方式・運用保守以外は引き継ぎ、単位だけ捨てる（v2 は開いただけでも既定の単位を覚えていたので、自分で選んだかを区別できない）
export const STORAGE_KEY = "yojitsu-navi:state:v3";
const OLD_STORAGE_KEY = "yojitsu-navi:state:v2";
const METHODS = ["assignment", "recent3", "recent12", "all"];
const UNIT_IDS = UNITS.map((u) => u.id);

function clampMonth(m, min, max) {
  if (m < min) return min;
  if (m > max) return max;
  return m;
}

/** 既定の期間 = asOf の年度を、データの範囲に収めたもの */
export function defaultPeriod(model) {
  const { meta } = model;
  const fy = meta.fiscalYearMonths;
  const from = clampMonth(fy[0], meta.minMonth, meta.maxMonth);
  const to = clampMonth(fy[fy.length - 1], meta.minMonth, meta.maxMonth);
  return from <= to ? { from, to } : { from: meta.minMonth, to: meta.maxMonth };
}

export function defaultState(model) {
  const p = defaultPeriod(model);
  return {
    from: p.from,
    to: p.to,
    team: "",
    unit: fromCoreUnit(model.config.currency?.defaultUnit),
    method: METHODS.includes(model.config.forecastMethodDefault) ? model.config.forecastMethodDefault : "assignment",
    outside: "0",
    split: "0",
  };
}

/** 期間プリセット（今年度 / 今月 / 先月 / 今後3か月 / 直近12か月 / 前年度）。今月 = 基準日（asOf）の月、先月はその前の月、今後3か月は今月から 2 か月先まで。データ範囲に収めて返す */
export function periodPresets(model) {
  const { meta, config } = model;
  const start = config.fiscalYearStartMonth;
  const fy = meta.fiscalYear;
  const clip = (months) => {
    const from = clampMonth(months[0], meta.minMonth, meta.maxMonth);
    const to = clampMonth(months[months.length - 1], meta.minMonth, meta.maxMonth);
    return { from, to };
  };
  const thisFy = fiscalYearMonths(fy, start);
  const prevFy = fiscalYearMonths(fy - 1, start);
  const recent = (n) => [addMonths(meta.asOfMonth, -(n - 1)), meta.asOfMonth];
  return [
    { id: "fy", label: fmt(T.filters.presets.fy, { fy }), short: T.filters.presets.fyShort, period: clip(thisFy) },
    { id: "thisMonth", label: T.filters.presets.thisMonth, period: clip(recent(1)) },
    { id: "lastMonth", label: T.filters.presets.lastMonth, period: clip([addMonths(meta.asOfMonth, -1), addMonths(meta.asOfMonth, -1)]) },
    { id: "next3", label: T.filters.presets.next3, period: clip([meta.asOfMonth, addMonths(meta.asOfMonth, 2)]) },
    { id: "recent12", label: T.filters.presets.recent12, period: clip(recent(12)) },
    // 前年度は見る頻度が低いので右端に置く
    { id: "prevFy", label: fmt(T.filters.presets.prevFy, { fy: fy - 1 }), short: T.filters.presets.prevFyShort, period: clip(prevFy) },
  ];
}

/** 値の検証。不正な値は既定に戻す */
export function sanitize(model, raw) {
  const d = defaultState(model);
  const { meta } = model;
  const out = { ...d };
  if (isValidYearMonth(raw.from)) out.from = clampMonth(raw.from, meta.minMonth, meta.maxMonth);
  if (isValidYearMonth(raw.to)) out.to = clampMonth(raw.to, meta.minMonth, meta.maxMonth);
  if (out.from > out.to) [out.from, out.to] = [out.to, out.from];
  if (typeof raw.team === "string") {
    const t = raw.team;
    const known = t === "" || t === UNASSIGNED_TEAM_ID || (model.teamTree && Object.hasOwn(model.teamTree, t)) || model.teams.some((r) => r.teamId === t);
    out.team = known ? t : "";
  }
  if (UNIT_IDS.includes(raw.unit)) out.unit = raw.unit;
  if (METHODS.includes(raw.method)) out.method = raw.method;
  if (raw.outside === "1" || raw.outside === 1 || raw.outside === true) out.outside = "1";
  if (raw.split === "1" || raw.split === 1 || raw.split === true) out.split = "1";
  return out;
}

function readQuery() {
  const q = new URLSearchParams(location.search);
  const raw = {};
  let any = false;
  for (const k of STATE_KEYS) {
    if (q.has(k)) {
      raw[k] = q.get(k);
      any = true;
    }
  }
  return any ? raw : null;
}

function readStorage() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return readOldStorage();
    const obj = JSON.parse(text);
    return obj && typeof obj === "object" ? obj : null;
  } catch {
    return null;
  }
}

/** v2 から引き継いだ印（このときは URL の単位も前の版が書いた古い値として使わない） */
const UNIT_RESET = "__unitReset";
/** v2 の保存値（単位を除く）。v3 が無いときだけ読む */
function readOldStorage() {
  try {
    const obj = JSON.parse(localStorage.getItem(OLD_STORAGE_KEY) ?? "null");
    if (!obj || typeof obj !== "object") return null;
    const { unit: _unit, ...rest } = obj;
    // 前の版は開いた画面の URL にも単位を書いていたので、その URL（unit=m など）で単位が戻らないよう印を付ける（レビューの指摘）
    return { ...rest, [UNIT_RESET]: true };
  } catch {
    return null;
  }
}

function readStorageText() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 最後に書けたか（書けないブラウザではリンクで期間・単位を引き継ぐ） */
let storageWorks = true;
function writeStorage(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.removeItem(OLD_STORAGE_KEY);
    storageWorks = true;
  } catch {
    /* プライベートモード等では無視 */
    storageWorks = false;
  }
}

/** 既定のときは URL に書かない値（契約外を含まない・工数と費用を分けない） */
const isDefaultHidden = (k, v) => (k === "outside" || k === "split") && v !== "1";

function writeQuery(state) {
  const url = new URL(location.href);
  for (const k of STATE_KEYS) {
    if (isDefaultHidden(k, state[k])) url.searchParams.delete(k);
    else url.searchParams.set(k, state[k]);
  }
  // この画面が自分で書いた URL だと印を付ける（再読み込み・戻る・タブの復元でも残る。§169）
  const st = history.state && typeof history.state === "object" ? history.state : {};
  history.replaceState({ ...st, [OWN_URL_MARK]: true }, "", url);
}

/** 期間・単位などを URL に書いた画面の印（history.state）。ブックマーク・貼り付けたリンクで開いた画面には無い */
const OWN_URL_MARK = "ynStateUrl";
function isOwnUrl() {
  try {
    return history.state?.[OWN_URL_MARK] === true;
  } catch {
    return false;
  }
}

/**
 * ストアを作る。
 *   store.get()            現在の状態
 *   store.set({to: "..."}) 一部を更新（URL と localStorage に反映し購読者へ通知。{ save: false } なら localStorage に書かない）
 *   store.subscribe(fn)    変更通知。戻り値で解除
 *   store.href(path, patch) 状態を引き継いだリンク（別ページへの遷移用）
 */
/** 最後に選んだ値を、戻る・再読み込み・別のタブでも使う項目（チームはリンクが行き先ごとに変えるので含めない。§133） */
const LATEST_KEYS = ["from", "to", "unit", "method", "outside", "split"];
/** 見せ方の設定（単位・着地方式・運用保守以外・工数と費用を分ける）。ブックマーク・共有リンクで開いても、このブラウザで最後に選んだ値を使う（§169） */
const PREF_KEYS = ["unit", "method", "outside", "split"];
function latestOf(saved, keys = LATEST_KEYS) {
  const out = {};
  if (saved) for (const k of keys) if (saved[k] !== undefined) out[k] = saved[k];
  return out;
}

/** ブラウザの「戻る・進む」または再読み込みで開いた画面か（URL はその画面を前に開いたときのもの） */
function isHistoryNavigation() {
  try {
    const type = performance.getEntriesByType("navigation")[0]?.type;
    return type === "back_forward" || type === "reload";
  } catch {
    return false;
  }
}

export function createStore(model, options = {}) {
  const fromStorage = readStorage();
  const fromQuery = readQuery();
  if (fromQuery && fromStorage?.[UNIT_RESET]) delete fromQuery.unit;
  // 戻る・進む・再読み込みでは、期間・単位など（LATEST_KEYS）は保存してある値を URL より優先する。
  // チームは URL のまま（「このチームの案件一覧へ」などのリンクが行き先だけで切り替えるので、戻ったら元のチームに戻す）
  // 前にこの画面が書いた URL（タブの復元・アプリの開き直しなど、種類が「戻る・再読み込み」にならない開き方を含む）も同じ（§169）
  // ブックマーク・共有リンクで開いたときは、期間は URL のまま（共有した期間を再現）、単位などの見せ方は覚えた値（§169）
  const latest = latestOf(fromStorage, isHistoryNavigation() || isOwnUrl() ? LATEST_KEYS : PREF_KEYS);
  let state = sanitize(model, { ...(fromStorage ?? {}), ...(fromQuery ?? {}), ...latest, ...(options.initial ?? {}) });
  const listeners = new Set();
  // 初回も URL を正規化しておく（共有しやすい）
  if (options.syncUrl !== false) writeQuery(state);
  // 先読み（SPEC §108）で裏で作っている間は保存先に書かない。表示されたときに、その間に元の画面で変わっていなければ書く
  // （変わっていれば作り直すので書かない。元の画面の状態を古い値で上書きしない）
  if (typeof document !== "undefined" && document.prerendering) {
    const seen = readStorageText();
    document.addEventListener("prerenderingchange", () => readStorageText() === seen && writeStorage(state), { once: true });
  } else writeStorage(state);

  const notify = () => {
    for (const fn of [...listeners]) fn(state);
  };

  const store = {
    model,
    get: () => state,
    set(patch, { save = true } = {}) {
      const next = sanitize(model, { ...state, ...patch });
      if (STATE_KEYS.every((k) => next[k] === state[k])) return;
      state = next;
      if (options.syncUrl !== false) writeQuery(state);
      if (save) writeStorage(state);
      notify();
    },
    setPeriod(period) {
      this.set({ from: period.from, to: period.to });
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    href(path, patch = {}, extra = {}) {
      // 覚えられないブラウザ（保存できない設定など）では、これまでどおりリンクで引き継ぐ
      return buildHref(path, { ...state, ...patch }, extra, storageWorks ? Object.keys(patch) : STATE_KEYS);
    },
  };
  // 戻る・進むで、ブラウザが残しておいた画面をそのまま出したとき（bfcache）も、離れていた間に選び直した値に合わせる
  if (typeof addEventListener === "function") {
    addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      const s = readStorage();
      if (s) store.set(latestOf(s));
    });
    // 別のタブ・ウィンドウで選び直したら、開いたままのこの画面も合わせる（古い値のリンクから戻さない）
    addEventListener("storage", (e) => {
      if (e.key !== STORAGE_KEY || !e.newValue || (typeof document !== "undefined" && document.prerendering)) return;
      const s = readStorage();
      // 保存し直さない（このタブのチームで、操作したタブの保存を上書きしない。レビューの指摘）
      if (s) store.set(latestOf(s), { save: false });
    });
  }
  return store;
}

/** 保存してある表示条件（URL・保存先は書き換えない。リソース計画の変更の影響 §65 で期間・単位を引き継ぐ） */
export function savedState(model) {
  return sanitize(model, readStorage() ?? {});
}

/**
 * 状態を引き継いだ相対リンク。path は "./contracts" のようにページ名。
 * 期間・単位など（LATEST_KEYS）は付けない（行き先は覚えた値で開く）。リンクに残った古い値で、後から選び直した値を戻さないため（§169）。
 * carry に挙げた項目（行き先だけ変えたい値）は付ける。チームは行き先ごとに変えるので常に付ける。
 */
export function buildHref(path, state, extra = {}, carry = []) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  for (const k of STATE_KEYS) {
    if (LATEST_KEYS.includes(k) && !carry.includes(k)) continue;
    if (state && state[k] !== undefined && !isDefaultHidden(k, state[k])) q.set(k, state[k]);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** 現在の期間 */
export function periodOf(state) {
  return { from: state.from, to: state.to };
}

/** 状態からその期間の年度ラベル（期間が年度と一致するときのみ） */
export function periodFiscalYear(model, period) {
  const start = model.config.fiscalYearStartMonth;
  const fy = fiscalYearOf(period.from, start);
  const months = fiscalYearMonths(fy, start);
  return months[0] === period.from && months[months.length - 1] === period.to ? fy : null;
}
