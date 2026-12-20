/**
 * マスタ編集画面（SPEC §19）の部品: タブ・表・行の追加／修正／削除ダイアログ・検証・差分・保存（GitLab / CSV ダウンロード）・下書き
 *
 * 純粋ロジック（CSV の書き出し・差分・影響月・検証・下書きの当て直し・GitLab API）は src/core/masterEdit.ts と src/core/gitlab.ts。
 * ここは状態を持って DOM を描くだけ。状態が変わるたびに該当部分を描き直し、data-fk でフォーカスを戻す。
 *
 *   mastersEditor({ data, asOfMonth, minMonth, storage, fetchImpl, now }) → HTMLElement
 */
import { bindColResizer } from "./col-resize.js";
import { arrangeColumns, closeColumnPop, columnsButton, loadColumnPrefs } from "./column-prefs.js";
import { createFilterPopover, matchesFilter, isActiveFilter, parseDateFilterInput, FILTER_ICON } from "./table.js";
import { html } from "htl";
import { h, onDialogClose } from "./dom.js";
import { T, fmt, rich } from "../i18n/index.js";
import { revertPlanChange, normalizeKeyword, addMonths, createMasterIndex, createMonthHours, HolidaySet, customerTeamIndex, isProvisionalCell, memberStatus, nextContractId, normalizeGitlabUsername, planChangeSummary, normalizeName, searchHit, monthRange, planOutsideTypes, parseCsvTable, parseDayHours, parseClosingDay, parseGapHours, parseGapPercent, parseStandardHours, CLOSING_DAY_MIN, CLOSING_DAY_MAX, PLAN_GAP_PERCENTS, PLAN_GAP_RATIO, PLAN_GAP_MIN_HOURS, parseNoticeMonths, isNoticeUntilClosing, NOTICE_MONTHS, NOTICE_MONTHS_MIN, NOTICE_MONTHS_MAX, NOTICE_UNTIL_CLOSING, parseNumberCell, parsePercentCell, parseTaskCategory, splitExpenseByContracts, planBudgetChart, planImpact, planRoomAt, planTargetAlerts, rateFor } from "../core/index.js";
import {
  DRAFT_STORAGE_KEY,
  DRAFT_SESSION_KEY,
  MASTER_FILES,
  MASTER_FILE_IDS,
  MEMBER_FIXED_COLUMNS,
  addRow,
  cellOf,
  deleteRow,
  describeImpactEffects,
  describeImpactMonths,
  diffMasterDoc,
  draftFileCount,
  impactBetween,
  contractPeriodsOf,
  emptyMasterText,
  issueText,
  makeDraft,
  parseDraft,
  parseMasterDoc,
  restoreRow,
  revertRow,
  serializeMasterDoc,
  stampChangedRows,
  STAMPED_FILES,
  STAMP_COLUMNS,
  rebaseDraftFile,
  rowRecord,
  rowState,
  staleDraftFiles,
  updateRow,
  withColumn,
  planSourcesFromDocs,
  validateEdited,
} from "../core/masterEdit.js";
import { FILE_HELP, LEDGER_VIEWS } from "./master-views.js";
import {
  allocationFromInput,
  contractSegments,
  contractsCover,
  editMonthAllocation,
  fitAllocation,
  flattenTeamTree,
  hoursFromAllocation,
  memberTeamAt,
  mergeAdjacent,
  parsePlanRange,
  planRangeIncluding,
  planRangeOptions,
  planView,
  projectKey,
  serializePlanRange,
  setPlanRangeFrom,
  setPlanRangeTo,
  shiftPlanRange,
} from "../core/plan.js";
import { teamTreeAt } from "../core/masters.js";
import { raisedAllocation } from "../core/futureWork.js";
import { todayJst } from "../core/calendar.js";
import { compareContracts, compareId, compareText, personComparator, sortedBy, teamComparator } from "../core/order.js";
import { effectiveSaveMode, fetchCurrentUser, gitlabConfigured, saveToGitLab, webFileUrl } from "../core/gitlab.js";
import { fetchLatestMasters } from "../core/latestMasters.js";
import { DEMO_BASE_SHA } from "../core/gitlab-mock.js";
import { docFromCsvText } from "../core/csvEdit.js";
import { memberHref, teamHref, contractHref } from "./links.js";
import { contractPeriodJa, dateJa, groupDigits, dateTimeJst, decimal, monthDayJa, formatPercent, integer, leaveLabel, maxFractionFormat, money, moneySigned, monthJa, periodJa, pointsSigned } from "./format.js";
import { buildHref, savedState } from "./state.js";
import { targetChip, targetPct, targetSpec } from "./targets.js";
import { numberButton } from "./breakdown.js";
import { infoTip } from "./layout.js";
import { dialogGuideKey, guideHref } from "./guide-links.js";
import { TOKEN_STORAGE_KEY, clearToken, getToken, gitlabFetch } from "./gitlab-client.js";
import { fileDiff, mergeRequestsPanel } from "./mr-list.js";
import { newErrorsAfterMerge, pendingFor, pendingKeysOf, withPendingDuplicates } from "../core/mrPending.js";
import { combobox } from "./combobox.js";
import { onTextInput } from "./text-input.js";
import { planCellActions, planCellEditor, planCellTooltip } from "./plan-cell.js";
import { chartFigure } from "./chart-zoom.js";
import { planAmountChart, planAmountLegend, planLoadChart, planLoadLegend } from "./work.js";
import { ledgerGroups, nextChangeOf, periodHistory, replaceRange, valueAt } from "../core/ledger.js";
import { contractCoversDate, contractPeriodOfCells, endDateOf, firstDayOf, lastDayOf, periodPresenceAt, periodShareAt, periodText, splitPeriodDate, startDateOf } from "../core/periodDates.js";

/** アサインの案件欄の name（値は案件のキー。保存時に contract_id へ割り当てる） */
const PROJECT_FIELD = "__project";
/** セルの「作業を追加」で運用保守以外の種別を表す候補の値の頭（案件のキーと重ならない） */
const OUTSIDE_OPTION = "\u0002o:";


/** 環境の設定（§175）の欄を離れたのがマウス・指で押した操作の途中か（押している間 true） */
const settingsPointer = { down: false };
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (settingsPointer.down = true), true);
  const up = () => setTimeout(() => (settingsPointer.down = false), 0);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", up, true);
}

export { TOKEN_STORAGE_KEY };
export { FILE_HELP, LEDGER_VIEWS };


/**
 * 画面ごとの見せ方（§36）
 *  - マスタ編集（台帳）: メンバー・単価・組織。対象ごとに 1 行、行の中に変更の履歴
 *  - リソース計画: 人 × 案件 × 月の配分（アサイン）と契約外予定。人ごとに 1 行、案件ごとの行と変更の履歴
 * 下書き・検証・変更内容・保存は 2 つの画面で共通（どちらで保存しても、両方の変更が 1 つのマージリクエストになる）
 */
export const PLAN_VIEW_ID = "plan";
export const PLAN_VIEWS = Object.freeze([PLAN_VIEW_ID]);
/** 計画の明細（着地見込みの計画値）に効くファイル（§65）。祝日は 1 人月の時間を変える（§114） */
const IMPACT_FILES = Object.freeze(["assignments", "members", "rates", "holidays"]);
/** 画面 → その画面で編集するファイル（MASTER_FILES の page から作る。台帳はタブ 1 つにファイル 1 つ、リソース計画は page が plan のファイル全部） */
// 自分のタブを持たないファイル（view。§201 の作業時間の紐付け）は、そのタブで一緒に編集する
const ledgerViewOf = (id) => MASTER_FILES[id].view ?? id;
const VIEW_FILES = Object.fromEntries([
  ...MASTER_FILE_IDS.filter((id) => MASTER_FILES[id].page === "ledger" && !MASTER_FILES[id].view).map((id) => [id, MASTER_FILE_IDS.filter((f) => MASTER_FILES[f].page === "ledger" && ledgerViewOf(f) === id)]),
  [PLAN_VIEW_ID, MASTER_FILE_IDS.filter((id) => MASTER_FILES[id].page === "plan")],
]);
/** 人ごとの検証（案件の行ではなく人の行で見せる） */
const PERSON_ISSUES = new Set(["ALLOCATION_OVER_1", "ASSIGNMENT_AFTER_LEFT"]);
/** ファイル → それを編集する画面のパス（他の画面の変更・エラーへの案内） */
const FILE_PAGE = Object.fromEntries(
  MASTER_FILE_IDS.map((id) => [id, MASTER_FILES[id].page === "plan" ? "./plan" : ledgerViewOf(id) === LEDGER_VIEWS[0] ? "./masters" : `./masters?view=${ledgerViewOf(id)}`]),
);
/**
 * 未設定・仮の値の絞り込み（§103）: ファイル → キー → 対象の今の行（列名 → 値）を出すか。
 * ctx.inheritedTeam(rec) は顧客の既定の担当チーム（無ければ ""）
 */
const UNSET_FILTERS = {
  contracts: {
    team: (rec, ctx) => (rec.team_id ?? "").trim() === "" && ctx.inheritedTeam(rec) === "",
    amount: (rec) => {
      const v = (rec.total_amount ?? "").trim();
      return v === "" || parseNumberCell(v) === 0;
    },
  },
  rates: { provisional: (rec) => isProvisionalCell(rec.provisional ?? "") },
};
/** 目標（§63）の対象の欄: 値は「種類:ID」（保存時に target_type と target_id に分ける） */
const TARGET_FIELD = "__target";

/** 人月の表示（小数 2 桁）。保存・表示は人月に統一（§23.2） */
function pm(v) {
  return (Math.round(v * 100) / 100).toFixed(2);
}

const KIND_LABELS = { employee: T.members.kindEmployee, partner: T.members.kindPartner };
/** メンバーの行の段（§156）: 在籍 0 → 一時不在 1 → 終了 2 */
function memberEndRank(rec) {
  const st = memberStatus(rec.status ?? "");
  return st.status !== "left" ? 0 : st.leave === "temporary" ? 1 : 2;
}
/**
 * 終わった対象を表の最下部へ回す段（§156）。rank が大きいほど後ろ。max の行（終了した人）は既定で隠し、出したときは名前を薄く。
 * column: この列で並べ替えたときは段を外す（その列の並びをそのまま見せる）
 * rank(rec, ctx): ctx.memberRank(社員番号) = その人のメンバーの段（メンバー一覧と同じ基準月の値。直している途中の値を含む）
 */
const ENDED_RANK = {
  members: { column: "status", max: 2, rank: (rec) => memberEndRank(rec) },
  // 単価（§182）: 終了した人の個人単価を隠す。役職の単価・一時不在の人の個人単価はいつも出す
  rates: { column: null, max: 1, rank: (rec, ctx) => (ctx.memberRank(rec.key ?? "") === 2 ? 1 : 0) },
};
const STATE_LABELS = { added: T.masters.added, changed: T.masters.changed };

/**
 * 表の見出し: 並べ替えのボタン＋絞り込みの漏斗（一覧表と同じ見た目。マスタ編集 §73.1・リソース計画 §99 で共通）。
 * dir = 並べ替え中の向き（"asc" | "desc"）か null。onFilter(漏斗のボタン)
 */
function sortFilterHead({ key, label, sub = null, dir = null, filterOn = false, sortFk, onSort, onFilter, filterLabel = label }) {
  const sortBtn = html`<button type="button" class="yn-sort" title=${fmt(T.table.sortBy, { label: filterLabel })}><span class="yn-sort-main"><span class="yn-me-th">${label}</span><span class="yn-sort-icon" aria-hidden="true">${dir ? (dir === "asc" ? "▲" : "▼") : "⇅"}</span></span>${sub ? html`<span class="yn-th-sub">${sub}</span>` : null}</button>`;
  sortBtn.dataset.fk = sortFk;
  sortBtn.addEventListener("click", onSort);
  const fl = fmt(filterOn ? T.table.filterActive : T.table.filterBy, { label: filterLabel });
  const fb = html`<button type="button" class=${`yn-filter-btn${filterOn ? " is-active" : ""}`} aria-haspopup="dialog" aria-expanded="false" aria-label=${fl} title=${fl}></button>`;
  fb.innerHTML = FILTER_ICON;
  fb.dataset.fcol = key;
  fb.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onFilter(fb);
  });
  return html`<div class="yn-th-inner"><span class="yn-th-main">${sortBtn}</span>${fb}</div>`;
}

/** 安全な localStorage / sessionStorage（使えない環境では何もしない） */
function safeStorage(kind) {
  try {
    const s = kind === "session" ? window.sessionStorage : window.localStorage;
    const probe = "__yn_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return {
      get: (k) => {
        try {
          return s.getItem(k);
        } catch {
          return null;
        }
      },
      set: (k, v) => {
        try {
          s.setItem(k, v);
        } catch {
          /* 容量超過などは無視 */
        }
      },
      remove: (k) => {
        try {
          s.removeItem(k);
        } catch {
          /* 無視 */
        }
      },
    };
  } catch {
    return { get: () => null, set: () => {}, remove: () => {} };
  }
}

// リソース計画の名前列の幅（境目をドラッグして変える。このブラウザだけに覚える）
const PLAN_NAME_W_KEY = "yojitsu-navi:plan-name-width";
/** リソース計画のグラフの単位（§122）: 人月（既定。保存しない）／金額 */
const PLAN_CHART_KEY = "yojitsu-navi:plan-chart";
/** リソース計画の列ごとの絞り込み・並べ替え（§99。タブ単位） */
const PLAN_LIST_KEY = "yojitsu-navi:plan-list";
// リソース計画で表示する月の範囲（§71。基準月からのずれと月数で覚える）
const PLAN_RANGE_KEY = "yojitsu-navi:plan-range";
const PLAN_NAME_W_MIN = 100;
/** 目標の警告（§110）を最初に出す件数（多いときは「ほか n件」で開く） */
const PLAN_ALERTS_SHOWN = 3;
const PLAN_NAME_W_MAX = 480;
function clampPlanNameW(w) {
  if (w == null || !Number.isFinite(w)) return null;
  return Math.round(Math.min(PLAN_NAME_W_MAX, Math.max(PLAN_NAME_W_MIN, w)));
}

// マスタ編集の表の列幅（列見出しの右端をドラッグして変える。ファイルごとに、このブラウザだけに覚える）
const LEDGER_COL_W_KEY = "yojitsu-navi:masters-col-width:";
const LEDGER_COL_W_MIN = 40;
const LEDGER_COL_W_MAX = 640;
const LEDGER_LEAD_VW = 60;
function clampLedgerColW(w) {
  if (w == null || !Number.isFinite(w)) return null;
  return Math.round(Math.min(LEDGER_COL_W_MAX, Math.max(LEDGER_COL_W_MIN, w)));
}

/** CSV のファイル名 → 画面のタブ名（検証の文中のファイル名を置き換える。§115） */
const FILE_LABEL_BY_NAME = new Map(Object.values(MASTER_FILES).map((d) => [d.path.split("/").pop(), fmt(T.masters.issueFileTab, { label: d.label })]));

function fileName(path) {
  return path.split("/").pop();
}

/** 行の最新（適用開始月が最大、同じなら後の行）を返す */
function latestByKey(doc, keyColumn) {
  const out = new Map();
  for (const r of doc.rows) {
    const k = cellOf(doc, r, keyColumn);
    if (k === "") continue;
    const from = cellOf(doc, r, "effective_from");
    const cur = out.get(k);
    if (!cur || from >= cur.from) out.set(k, { from, row: r });
  }
  return out;
}

/**
 * マスタ編集の画面全体
 * @param {object} opts
 * @param {object} opts.data masters.json（src/data/_masters.ts の MastersPayload）
 * @param {object} opts.config 検証に渡す Config（model.config）
 * @param {string} opts.asOfMonth 計算基準月（これ以前 = 実績が表示されている「過去」）
 * @param {string} opts.minMonth データの最小月（影響月を数える最初の月）
 */
/** 誰がいつ変えたか（保存時に書いた変更者・変更日。§56）。記録が無ければ出さない。変更者は GitLab のユーザー名なので、nameOf で氏名にする（§117） */
function stampEl(doc, row, nameOf = (u) => u) {
  if (!row || (!doc.header.includes(STAMP_COLUMNS.by) && !doc.header.includes(STAMP_COLUMNS.at))) return null;
  const by = nameOf(cellOf(doc, row, STAMP_COLUMNS.by));
  const at = cellOf(doc, row, STAMP_COLUMNS.at);
  if (!by && !at) return null;
  return html`<span class="yn-me-hint yn-me-plan-stamp" data-role="stamp">${by && at ? fmt(T.planEdit.stamp, { by, at }) : fmt(T.planEdit.stampOne, { v: by || at })}</span>`;
}

/** h() は属性しか付けないので、押したときの動作（onclick）は要素に直接つなぐボタン */
function hb(attrs, ...children) {
  const { onclick, ...rest } = attrs;
  const el = h("button", rest, ...children);
  if (onclick) el.addEventListener("click", onclick);
  return el;
}

/** メンバーの所属組織の列（上の段から。§60） */
const ORG_COLUMNS = ["division", "department", "section"];

export function mastersEditor({ data, config, asOfMonth, minMonth, model = null, views = LEDGER_VIEWS, initialView = null, initialTeam = null, initialMember = null, initialContract = null, initialJump = null, initialQuery = null, initialUnset = null, initialAdd = null, initialLink = null, futureWork = null, fetchImpl = null, now = () => new Date() }) {
  const VIEW_IDS = [...views];
  /** この画面で編集するファイル */
  const pageFiles = VIEW_IDS.flatMap((v) => VIEW_FILES[v] ?? []);
  const local = safeStorage("local");
  const session = safeStorage("session");
  // GitLab（demo のときはブラウザ内の模擬。本体のファイル = このビルドの元データ）
  const gitlab = fetchImpl ?? gitlabFetch(data.masterEdit, Object.fromEntries(MASTER_FILE_IDS.map((id) => [data.files[id].repoPath ?? MASTER_FILES[id].path, { text: data.files[id].text, lastCommitId: data.files[id].lastCommitId }])), data.headCommit ?? null);
  /** マージ待ちの変更がある対象（§126.3） */
  let pendingMrs = {};
  let pendingSig = "";
  /** 申請中の変更が足す行（uniqueColumns の組 → MR。§160）。同じ組の行を足す保存を止める */
  let pendingAdded = {};
  let pendingAddedSig = "";
  // マージ待ちの内容も ID ではなく氏名・組織名・「顧客 / 案件名」で出す（§26）
  const mrPanel = mergeRequestsPanel({ cfg: data.masterEdit, fetchImpl: gitlab, now, paths: Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, data.files[id].repoPath ?? MASTER_FILES[id].path])), describe: { value: (fileId, column, value) => displayValue(fileId, column, value), target: (kind, id) => goalTargetName(kind, id) }, onMerged: () => void checkLatest(), checkMerge, onPending: (p, added = {}) => {
    const sigOf = (x) => JSON.stringify(Object.entries(x).map(([id, m]) => [id, [...m].map(([k, list]) => [k, list.map((y) => y.iid)])]));
    // 申請中の変更と同じ値の行を足していないか（§160）。変わったときだけ検証し直す
    const addedSig = sigOf(added);
    if (addedSig !== pendingAddedSig) {
      pendingAddedSig = addedSig;
      pendingAdded = added;
      validation = validateDocs(docs);
      renderSave();
    }
    // マージ待ちの変更がある対象に印（§126.3）。変わったときだけ描き直す
    const sig = sigOf(p);
    if (sig === pendingSig) return;
    pendingSig = sig;
    pendingMrs = p;
    // 操作と関係なく描き直すので、表の中のフォーカス（data-fk）と入力中の欄を保つ
    const panelSlot = parts.panel;
    const focused = panelSlot.contains(document.activeElement) ? document.activeElement : null;
    if (focused && focused.matches("input, textarea, select")) return; // 入力中は描き直さない（次の描き直しで印が出る）
    const key = focused?.closest?.("[data-fk]")?.dataset.fk;
    renderPanel();
    if (key && !panelSlot.contains(document.activeElement)) focusKey(key);
  } });
  const range = { fromMonth: minMonth, toMonth: asOfMonth };
  const importMode = (data.memberSourceAdapter ?? "none") !== "none";
  // 取り込みで入る列（config の memberSource.columns に書いた列。所属は既定では取り込まない。§20.2・§81）
  const memberImported = importMode ? (data.memberImportedColumns ?? ["name"]) : [];
  // 計画に使える運用保守以外の種別（§50.1・§50.6。task-types.csv の種別 ＋ 受け皿の「その他」。どちらも無ければ種別なしの 1 行だけ）
  // 受け皿を足すかは model と同じ（作業を運用保守以外に分ける仕組みがあれば model.outsideTypes が空でない）
  const outsideTypeList = planOutsideTypes(
    parseCsvTable(data.context.taskTypes ?? "")
      .rows.map((r) => ({ task: r.get("task"), category: parseTaskCategory(r.get("category")), group: r.get("group") }))
      .filter((r) => r.category !== null),
    (model?.outsideTypes ?? []).length > 0,
  );
  /** 「作業を追加」・計画の追加の候補にする運用保守以外の種別（案件より先。種別は数が少なく、案件の候補に埋もれないように。§50.6） */
  const outsideOptions = (exclude = []) =>
    (outsideTypeList.length ? outsideTypeList : [""]).filter((t) => !exclude.some((x) => sameType(x, t))).map((t) => ({ value: `${OUTSIDE_OPTION}${t}`, label: outsideLabel(t), sub: T.planEdit.outsideTypeSub }));
  // 運用保守以外の実績がある種別（メンバー → [月, 種別]。model.outsideWorkMonths。リソース計画で種別の行を出すかの判定）
  const outsideActuals = new Map();
  for (const k of model?.outsideWorkMonths ?? []) {
    const [memberId, month, ...rest] = k.split("|");
    if (!outsideActuals.has(memberId)) outsideActuals.set(memberId, []);
    outsideActuals.get(memberId).push([month, rest.join("|")]);
  }
  /**
   * 案件（contracts.csv）の索引。マスタ編集の「案件」タブで編集できるので、編集中の内容から作り直す（文書が変わったときだけ）
   * projects: 案件（顧客 × 案件名）→ その契約。アサインは案件で選び、保存時に契約へ割り当てる（§31.3）
   */
  let contractCache = { doc: null, list: [], byId: new Map(), projects: new Map(), text: "" };
  function cIndex() {
    if (contractCache.doc === docs.contracts) return contractCache;
    const text = serializeMasterDoc(docs.contracts).text;
    const list = parseCsvTable(text)
      .rows.map((r) => ({ id: r.get("contract_id"), customer: r.get("customer_name"), project: r.get("project_name"), ...contractPeriodOfCells((c) => r.get(c)) }))
      .filter((c) => c.id !== "");
    const byId = new Map(list.map((c) => [c.id, c]));
    const projects = new Map();
    for (const c of list) {
      const key = projectKey(c.customer, c.project);
      const p = projects.get(key);
      const period = { contractId: c.id, startMonth: c.startMonth, endMonth: c.endMonth, startDate: c.startDate, endDate: c.endDate };
      if (p) p.contracts.push(period);
      else projects.set(key, { key, customer: c.customer, project: c.project, contracts: [period] });
    }
    contractCache = { doc: docs.contracts, list, byId, projects, text };
    return contractCache;
  }
  /** 編集中の contracts.csv のテキスト（リソース計画の担当組織の判定に使う） */
  const contractsText = () => cIndex().text;
  /** 契約 → 「顧客 / 案件名」（ID は出さない。§31.1） */
  const contractText = (id) => {
    const c = cIndex().byId.get(id);
    return c ? `${c.customer} / ${c.project}` : fmt(T.masters.unknownContractValue, { id });
  };

  /** 顧客名（正規化）→ 既定の担当チーム（編集中の customer-teams.csv。§103） */
  let customerTeamCache = { doc: null, index: new Map() };
  function customerDefaults() {
    if (customerTeamCache.doc === docs.customerTeams) return customerTeamCache.index;
    const d = docs.customerTeams;
    const rows = d.rows.map((r) => ({ customerName: cellOf(d, r, "customer_name"), teamId: cellOf(d, r, "team_id") }));
    customerTeamCache = { doc: d, index: customerTeamIndex(rows) };
    return customerTeamCache.index;
  }
  /** 案件の行の既定の担当チーム（team_id が空で、顧客の既定があるとき。無ければ ""） */
  function inheritedTeam(record) {
    if ((record.team_id ?? "").trim() !== "") return "";
    return customerDefaults().get(normalizeName(record.customer_name ?? "")) ?? "";
  }
  /** 顧客名の候補（案件の顧客名。§103） */
  function customerOptions() {
    // 案件・顧客（既定の担当チーム）・正式な案件の一覧にある顧客名（§137）
    const names = [...cIndex().list.map((c) => c.customer), ...docs.customerTeams.rows.map((r) => cellOf(docs.customerTeams, r, "customer_name")), ...officialProjects().map((p) => p.customerName)];
    return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  }

  /** 正式な案件の一覧（§98。data/projects.csv）。案件の結び付け（§137）の候補 */
  let officialCache = null;
  function officialProjects() {
    officialCache ??= parseCsvTable(data.context.projects ?? "")
      .rows.map((r) => ({ projectId: r.get("project_id"), customerName: r.get("customer_name"), projectName: r.get("project_name") }))
      .filter((p) => p.projectId !== "");
    return officialCache;
  }

  // ---- 状態 ---------------------------------------------------------------
  // 編集の土台はこのビルドの元データ（古い下書きは復元時にこの土台へ当て直す。§19.2）。
  // 承認済みでまだ公開されていない変更があれば、既定ブランチの今の中身に差し替える（§149。adoptLatest）
  const built = Object.freeze(Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, Object.freeze({ text: data.files[id].text, lastCommitId: data.files[id].lastCommitId })])));
  let bases = built;
  /** 承認済みで公開待ちの対象（ビルドと土台の差。ファイル → キー → 印。§149） */
  let publishWait = {};
  /** 編集中のファイルのため、まだ土台にしていない既定ブランチの中身（id → {text, lastCommitId}）。やり直すときに使う */
  let deferredLatest = {};
  let docs = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, parseMasterDoc(id, bases[id].text)]));
  // 影響の計算に使う周りのデータ（祝日の変更は案件の期間の月すべての予算を変える。§118）
  const impactContext = () => ({ contractPeriods: contractPeriodsOf(docs.contracts), configHoursPerBusinessDay: config.configHoursPerBusinessDay ?? config.hoursPerBusinessDay });
  /** 環境の設定の 1 日の実働時間（§183）で、過去の月が変わる確かめ中の値（{ value, next, impact }）。null = 確かめていない */
  let dayHoursPending = null;
  /** 古い土台の下書きを当て直して復元したファイル → { applied, resolved }（表の上に注記する） */
  let rebasedInfo = {};
  let active = VIEW_IDS.includes(initialView) ? initialView : VIEW_IDS[0];
  // 月の稼働時間（1.0 人月の時間 = 営業日 × 1 日の時間。§114）。祝日タブを編集中なら編集中の祝日で数える
  let monthHoursCache = { doc: null, fn: null, set: null };
  function holidayCache() {
    if (monthHoursCache.doc !== docs.holidays) {
      const rows = parseCsvTable(serializeMasterDoc(docs.holidays).text)
        .rows.map((r) => ({ date: r.get("date"), name: r.get("name") }))
        .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date));
      const set = new HolidaySet(rows);
      monthHoursCache = { doc: docs.holidays, fn: createMonthHours(set, config.hoursPerBusinessDay), set };
    }
    return monthHoursCache;
  }
  function hoursOfMonth(m) {
    return holidayCache().fn(m);
  }
  /** リソース計画の材料（編集中のデータ）。在籍・不在が切り替わる月の営業日（§119）は編集中の祝日で数える */
  const planSources = () => ({ ...planSourcesFromDocs(docs, contractsText(), model?.worklogMonths ?? []), holidays: holidayCache().set });
  /** 時間で入れた計画を人月に直す基準の月 = フォームの開始月（無ければ表示中の最初の月）（§114） */
  function hoursBaseMonth(root) {
    const f = root?.closest?.("form");
    const v = monthOfField(f?.elements?.namedItem?.("start_month")?.value ?? f?.querySelector?.("#yn-me-chg-from")?.value ?? "");
    return v || plan.months[0];
  }
  // リソース計画タブの状態: 組織（null = すべて）・表示する月の範囲（§71）・強調するメンバー・開いているメンバー
  const initialRange = parsePlanRange(local.get(PLAN_RANGE_KEY), asOfMonth);
  const plan = {
    teamId: initialTeam ?? (initialMember ? memberTeamAt(planSourcesFromDocs(docs, contractsText(), model?.worklogMonths ?? []).members, initialMember, asOfMonth) : null),
    range: initialRange,
    months: monthRange(initialRange.from, initialRange.to),
    focusMember: initialMember,
    /** 開いている（作業ごとの行を出している）メンバー。タブ単位で覚える（再読み込みしても開いたまま） */
    open: new Set(),
    /** 変更の履歴を開いている「メンバー|対象」 */
    hist: new Set(),
    /** 名前・所属・案件での絞り込み（数百人の組織で人を探す） */
    q: "",
    /** 目標の警告（§110）をすべて出すか */
    alertsAll: false,
    /** 名前列の幅（px。null = 既定）。境目のドラッグ・矢印キーで変え、このブラウザに覚える */
    nameW: clampPlanNameW(Number(local.get(PLAN_NAME_W_KEY)) || null),
    /** グラフの単位（§122）。このブラウザに覚える */
    chartMode: local.get(PLAN_CHART_KEY) === "amount" ? "amount" : "pm",
    /** 列ごとの絞り込み（列 key → 絞り込み。月の列は "m:YYYY-MM"）と並べ替え（§99）。タブ単位で覚える */
    ...loadPlanList(),
  };
  function loadPlanList() {
    try {
      const v = JSON.parse(session.get(PLAN_LIST_KEY) ?? "null");
      const cols = v && typeof v.cols === "object" && v.cols ? Object.fromEntries(Object.entries(v.cols).filter(([, f]) => isActiveFilter(f))) : {};
      const sort = v?.sort && typeof v.sort.key === "string" && (v.sort.dir === "asc" || v.sort.dir === "desc") ? { key: v.sort.key, dir: v.sort.dir } : null;
      const open = new Set(Array.isArray(v?.open) ? v.open.filter((x) => typeof x === "string") : []);
      if (initialMember) open.add(initialMember);
      return { cols, sort, open, emptyOnly: v?.emptyOnly === true && !initialMember };
    } catch {
      return { cols: {}, sort: null, open: new Set(initialMember ? [initialMember] : []), emptyOnly: false };
    }
  }
  // メンバーを指定して開いたとき（他の画面から）は、その人が隠れないように列の絞り込みを外す
  if (initialMember) plan.cols = {};
  // 案件を指定して開いたとき（案件詳細の「この案件のリソース計画」。§187）: すべての組織から、その案件の名前で絞り、入っている人を開く
  if (initialContract && cIndex().byId.has(initialContract)) {
    plan.q = contractText(initialContract);
    plan.teamId = null;
    plan.cols = {};
    plan.emptyOnly = false;
    const d = docs.assignments;
    // 同じ案件（更新前後の契約も）に計画のある人を開く。前年度の契約から来ても今の計画が見える
    const key = projectOfContract(initialContract).key;
    for (const r of d.rows) if (projectOfContract(cellOf(d, r, "contract_id")).key === key) plan.open.add(cellOf(d, r, "member_id"));
  }
  const savePlanList = () => session.set(PLAN_LIST_KEY, JSON.stringify({ cols: plan.cols, sort: plan.sort, open: [...plan.open], emptyOnly: plan.emptyOnly }));
  /** 表示する月の範囲を変える。save = 人が選んだ範囲（このブラウザに覚える。問題への移動などで動かしたときは覚えない） */
  function applyPlanRange(r, save = false) {
    plan.range = r;
    plan.months = monthRange(r.from, r.to);
    if (save) local.set(PLAN_RANGE_KEY, serializePlanRange(r, asOfMonth));
  }
  // 表の絞り込み: 検索語・変更とエラーの行だけ・列ごとの絞り込み（cols。一覧表と同じ部品 §70）・並べ替え（sort）
  // unset: 未設定・仮の値の行だけ（§103。UNSET_FILTERS のキー。null = すべて）
  const listFilter = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, { q: "", changedOnly: false, showLeft: false, cols: {}, sort: null, unset: null }]));
  if (initialQuery && VIEW_IDS.includes(active)) listFilter[active].q = initialQuery;
  if (initialUnset && VIEW_IDS.includes(active) && UNSET_FILTERS[active]?.[initialUnset]) listFilter[active].unset = initialUnset;
  /** 列の絞り込みの吹き出し（ファイルごと） */
  const ledgerPops = {};
  /** リソース計画の列の絞り込みの値の一覧に使う人の行（描くたびに作り直す） */
  let planPeople = [];
  /** CSV で直接編集（§25）: on = CSV 表示、text = 反映していない書き換え（null = 今の内容）、result = 直前の反映の結果 */
  const csvEdit = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, { on: false, text: null, result: null }]));
  let mode = effectiveSaveMode(data.masterEdit);
  const configuredMode = mode;
  let saving = false;
  /** {kind: "ok"|"error", ...} */
  let outcome = null;
  let locked = false;
  let downloaded = new Set();
  let validation = validateDocs(docs);

  /** 検証（§21）＋ 申請中の変更と同じ値の行を足していないか（§160） */
  function validateDocs(d) {
    return withPendingDuplicates(validateEdited(d, data.context, config), d, pendingAdded);
  }

  /**
   * 承認の直前の確かめ（§160。mr-list から呼ぶ）: 本体の今の内容と、申請の変更を当てた内容を検証して比べ、承認すると新しく起きる error の文を返す。
   * 申請で変わらないファイルは本体の今の中身（others。読めなかったものはこの画面が読んだ内容）を両方に使う
   */
  function checkMerge(files, others = {}) {
    const docsWith = (pick) =>
      Object.fromEntries(
        MASTER_FILE_IDS.map((id) => {
          const f = files.find((x) => x.fileId === id);
          const other = id in others ? (others[id] ?? emptyMasterText(id)) : bases[id].text;
          return [id, parseMasterDoc(id, f ? (pick(f) ?? emptyMasterText(id)) : other)];
        }),
      );
    const before = validateEdited(docsWith((f) => f.latest), data.context, config).issues;
    const after = validateEdited(docsWith((f) => f.merged), data.context, config).issues;
    return newErrorsAfterMerge(before, after).map((i) => issueText(i));
  }

  // 下書き（復元か破棄を選ぶまで自動保存しない）
  let pendingDraft = parseDraft(local.get(DRAFT_STORAGE_KEY));
  /** 下書きを戻す・捨てるのを決めたあとに行うこと（データ確認から開いた紐付けのダイアログ） */
  let afterDraft = null;
  const runAfterDraft = () => {
    const f = afterDraft;
    afterDraft = null;
    if (f) requestAnimationFrame(f);
  };
  if (pendingDraft && Object.keys(pendingDraft.files).length === 0) {
    local.remove(DRAFT_STORAGE_KEY);
    pendingDraft = null;
  }
  let draftSavedAt = null;
  /** 別のタブが書いた下書きで、まだこの画面に合わせていないもの（§203） */
  let heldForeign = null;
  let foreignTimer = 0;
  /**
   * このタブで（マスタ編集 ⇔ リソース計画を行き来して）書いた下書きは、土台が変わっていなければ黙って続きから。
   * 別のタブ・前の日の下書きだけ「復元 / 破棄」を聞く（§36.1）
   */
  if (pendingDraft && pendingDraft.savedAt && session.get(DRAFT_SESSION_KEY) === pendingDraft.savedAt && staleDraftFiles(pendingDraft, bases).length === 0) {
    const d = pendingDraft;
    for (const id of MASTER_FILE_IDS.filter((x) => d.files[x])) docs = { ...docs, [id]: rebaseDraftFile(id, d.files[id], bases[id].text, {}).doc };
    draftSavedAt = d.savedAt;
    pendingDraft = null;
    validation = validateDocs(docs);
    // 設定画面などから戻ったときは、変更のあるタブを開く（URL でタブを指定したときを除く）
    if (!VIEW_IDS.includes(initialView) && docs[active] && diffMasterDoc(docs[active]).count === 0) active = VIEW_IDS.find((id) => docs[id] && diffMasterDoc(docs[id]).count > 0) ?? active;
  }
  /** 下書きの衝突の選択: fileId → 衝突 id → "mine" | "theirs" */
  let draftChoices = {};
  /** 復元を押したが選んでいない衝突があるときの案内 */
  let draftMsg = "";

  const root = html`<div class="yn-me" data-mode=${mode}></div>`;
  /** 月別の合計グラフ（§58）を今の値で作り直す関数（リソース計画の表を描くたびに入れ替わる） */
  let planChartBuild = null;
  /** 表示中のリソース計画の組織の木（グラフと編集欄の余力で同じ木の目標を使う。§122） */
  let planTree = null;
  const parts = {
    draft: html`<div class="yn-me-draft-slot"></div>`,
    tabs: html`<div class="yn-me-tabs-slot"></div>`,
    panel: html`<div class="yn-me-panel-slot"></div>`,
    check: html`<div class="yn-me-check-slot"></div>`,
    diff: html`<div class="yn-me-diff-slot"></div>`,
    impact: html`<div class="yn-me-impact-slot"></div>`,
    save: html`<div class="yn-me-save-slot"></div>`,
    // 未申請の変更があるあいだ画面の下に出す帯（§201）
    bar: html`<div class="yn-me-bar-slot"></div>`,
  };
  const dialog = html`<dialog class="yn-dialog yn-me-dialog" aria-labelledby="yn-me-dialog-title"></dialog>`;
  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) dialog.close();
  });
  let returnFocusKey = null;
  const tooltip = planCellTooltip();
  const cellActions = planCellActions();
  const cellEditor = planCellEditor();
  onDialogClose(dialog, () => {
    dialog.replaceChildren();
    if (returnFocusKey) focusKey(returnFocusKey);
  });

  // ---- 補助 ---------------------------------------------------------------
  function focusKey(key) {
    const q = (k) => root.querySelector(`[data-fk="${CSS.escape(k)}"]`);
    // 履歴が 0 件になると「履歴」ボタンは消えるので、同じ行の「＋ 変更」へ（§115）
    const el = q(key) ?? (key.startsWith("plan:hist:") ? q(`plan:change:${key.slice("plan:hist:".length)}`) : null) ?? root.querySelector(`[data-fk="add:${active}"]`);
    if (el && typeof el.focus === "function") el.focus();
  }

  function teamOptions() {
    const latest = latestByKey(docs.teams, "team_id");
    return [...latest.entries()].map(([id, v]) => {
      const level = cellOf(docs.teams, v.row, "level");
      return { id, label: `${cellOf(docs.teams, v.row, "name") || id}${level ? `（${level}）` : ""}` };
    });
  }
  /**
   * 組織の候補を木の順に（§194。親の下に子を字下げ。絞り込み中は上位の名前を補足に出す §117）。
   * 同じ段の並びは組織のファイルの順。親が見つからない組織と、親子が輪になった組織は一番上の段に出す
   */
  function teamTreeOptions() {
    const latest = latestByKey(docs.teams, "team_id");
    const info = [...latest.entries()].map(([id, v]) => ({ id, name: cellOf(docs.teams, v.row, "name") || id, level: cellOf(docs.teams, v.row, "level"), parent: cellOf(docs.teams, v.row, "parent_team_id") }));
    const children = new Map();
    for (const t of info) {
      const p = t.parent && t.parent !== t.id && latest.has(t.parent) ? t.parent : "";
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(t);
    }
    const out = [];
    const seen = new Set();
    const walk = (t, depth, path) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      out.push({ value: t.id, label: t.name, sub: t.level, depth, path: path.join(" / "), search: path.join(" ") });
      for (const c of children.get(t.id) ?? []) walk(c, depth + 1, [...path, t.name]);
    };
    for (const t of children.get("") ?? []) walk(t, 0, []);
    // 輪になって上の段から辿れない組織も、選べるように残す
    for (const t of info) walk(t, 0, []);
    return out;
  }
  /**
   * 組織の上から順の名前（いちばん上の組織 → … → その組織）。メンバーの事業本部・部・課（ORG_COLUMNS）に先頭から入れる（§201）。
   * 組織が無い・空のときは null。親が輪になっていたらそこで止める
   */
  function teamPathNames(teamId) {
    if (!teamId) return null;
    const latest = latestByKey(docs.teams, "team_id");
    if (!latest.has(teamId)) return null;
    const out = [];
    const seen = new Set();
    for (let id = teamId; id && latest.has(id) && !seen.has(id); ) {
      seen.add(id);
      const row = latest.get(id).row;
      out.unshift(cellOf(docs.teams, row, "name") || id);
      id = cellOf(docs.teams, row, "parent_team_id");
    }
    return out;
  }
  /** メンバーの候補（名前で選ぶ。補足に所属・役職。ID は一致にだけ使う） */
  function memberOptions() {
    const latest = latestByKey(docs.members, "member_id");
    const tNames = teamNames();
    return [...latest.entries()].map(([id, v]) => {
      const get = (c) => cellOf(docs.members, v.row, c);
      const team = get("team_id") ? (tNames.get(get("team_id")) ?? "") : "";
      const st = memberStatus(get("status"));
      const left = st.status === "left";
      const sub = [left ? leaveLabel(st.leave) : "", team || get("section") || get("department") || get("division"), get("title"), get("kind") === "partner" && get("title") !== T.members.kindPartner ? T.members.kindPartner : ""].filter(Boolean).join(" ・ ");
      return { value: id, label: get("name") || id, sub, search: `${id} ${get("division")} ${get("department")} ${get("section")}`, left, muted: left };
    })
      // 不在の人は候補の後ろへ（過去の行の修正では選べるように残す。§35）
      .sort((a, b) => Number(a.left) - Number(b.left));
  }
  /**
   * 案件の候補。期間 period（{ from, to }）を渡すと、その期間に契約が無い案件に「契約期間外」の印を付けて後ろへ回す（選べる。§31.6）
   */
  function projectOptions(period = null) {
    const opts = [...cIndex().projects.values()].map((p) => {
      const outside = !!period && !contractsCover(p.contracts, period.from, period.to);
      const sub = [p.project ? p.customer : "", outside ? T.masters.projectOutOfPeriod : ""].filter(Boolean).join(" ・ ");
      return { value: p.key, label: p.project || p.customer, sub, search: p.contracts.map((c) => c.contractId).join(" "), muted: outside };
    });
    return opts.sort((a, b) => Number(a.muted) - Number(b.muted));
  }
  /** ID の列を画面に出す文字（名前）にする。名前が無いものは ID のまま（§31.1） */
  function displayValue(fileId, column, value) {
    // 在籍の列が空 = 在籍（「—」だと未入力に見える。§115）
    if (value === "") return fileId === "members" && column === "status" ? T.masters.statusActive : value;
    if (column === "team_id" && fileId !== "teams") return teamNames().get(value) ?? `${value}${T.masters.unknownTeam}`;
    if (column === "parent_team_id") return teamNames().get(value) ?? `${value}${T.masters.unknownTeam}`;
    if ((column === "member_id" && fileId !== "members") || column === "leader_member_id") return memberNames().get(value) || fmt(T.masters.unknownMemberValue, { id: value });
    if (fileId === "rates" && column === "key") return memberNames().get(value) || value;
    // 作業時間の紐付け（§201）は更新前後の同じ名前の案件に 1 行ずつ足すので、期間も添えて見分ける
    if (column === "contract_id" && fileId === "mapping") {
      const c = cIndex().byId.get(value);
      return c ? `${contractText(value)}（${contractPeriodJa(c)}）` : contractText(value);
    }
    if (column === "contract_id" && fileId !== "contracts") return contractText(value);
    // 正式な案件ID（§137）は案件名と並べる
    if (fileId === "contracts" && column === "project_id") {
      const p = officialProjects().find((x) => x.projectId === value);
      return p ? `${p.projectName}（${value}）` : value;
    }
    // 金額は CSV の読み込みと同じ読み方（「48,000,000」「４８００００００」「48000000円」も数値。§80）
    if (column === "total_amount" || column === "amount" || column === "profit_amount") return Number.isFinite(parseNumberCell(value)) ? money(parseNumberCell(value), "yen") : value;
    if (column === "remaining_rate") return `${value}%`;
    if (column === "target_type") return T.targets.kinds[value] ?? value;
    // 区分は日本語を主に（CSV の値 employee などは入力欄の選択肢に残す。§115）
    if (fileId === "members" && column === "kind") return KIND_LABELS[value] ?? value;
    // 在籍状態（§35・§155）: 理由（退職・休職など）は出さず「一時不在」か「終了」。CSV の値はそのまま残す
    if (fileId === "members" && column === "status") {
      const st = memberStatus(value);
      return st.status === "left" ? leaveLabel(st.leave) : T.masters.statusActive;
    }
    // 仮の値（§103）: 仮なら「仮」、それ以外（空・0 など）は本番の値なので何も出さない
    if (column === "provisional") return isProvisionalCell(value) ? T.masterFiles.provisionalYes : "";
    return value;
  }
  /** 行を指す名前（氏名・組織名・「顧客 / 案件名」・目標の対象。ID だけにしない。§26・§31.1） */
  function rowLeadText(fileId, rec) {
    const get = (k) => (rec?.[k] ?? "").trim();
    const def = MASTER_FILES[fileId];
    if (fileId === "members" || fileId === "teams") return get("name") || get(def.keyColumns[0]);
    if (fileId === "contracts") return [get("customer_name"), get("project_name")].filter(Boolean).join(" / ") || get("contract_id");
    if (fileId === "targets") return [displayValue(fileId, "target_type", get("target_type")), goalTargetName(get("target_type"), get("target_id"))].filter(Boolean).join(" / ");
    // 作業時間の紐付け（§201）: 作業時間の名前 → 案件
    if (fileId === "mapping") return fmt(T.masters.linkLead, { from: [get("worklog_customer_name"), get("worklog_project_name")].filter(Boolean).join(" / "), to: displayValue("mapping", "contract_id", get("contract_id")) });
    return def.keyColumns.map((k) => displayValue(fileId, k, get(k))).join(" / ");
  }
  /** 目標の対象の名前（チーム名・顧客名・「顧客 / 案件名」）と種類 */
  function goalTargetName(kind, id) {
    if (id === "") return "";
    if (kind === "team") return teamNames().get(id) ?? `${id}${T.masters.unknownTeam}`;
    if (kind === "project") return contractText(id);
    return id;
  }
  /** 目標の対象の候補（チーム → 顧客 → 案件） */
  function targetOptions() {
    const teams = [...teamNames().entries()].map(([id, name]) => ({ value: `team:${id}`, label: name || id, sub: T.targets.kinds.team, search: id }));
    const customers = [...new Set(cIndex().list.map((c) => c.customer).filter(Boolean))].map((name) => ({ value: `customer:${name}`, label: name, sub: T.targets.kinds.customer }));
    const projectsList = cIndex().list.map((c) => ({ value: `project:${c.id}`, label: c.project || c.customer, sub: `${T.targets.kinds.project} ・ ${c.customer} ・ ${c.startMonth}〜${c.endMonth}`, search: c.id }));
    return [...teams, ...customers, ...projectsList];
  }
  function memberNames() {
    const latest = latestByKey(docs.members, "member_id");
    return new Map([...latest.entries()].map(([id, v]) => [id, cellOf(docs.members, v.row, "name")]));
  }
  /** 変更者（GitLab のユーザー名）→ 氏名。メンバーマスタの gitlab_username（§113）に無ければユーザー名のまま（§117） */
  function stampName(username) {
    const u = normalizeGitlabUsername(username);
    if (!u || !docs.members.header.includes("gitlab_username")) return username;
    for (const [, v] of latestByKey(docs.members, "member_id")) {
      if (normalizeGitlabUsername(cellOf(docs.members, v.row, "gitlab_username")) === u) return cellOf(docs.members, v.row, "name") || username;
    }
    return username;
  }
  function teamNames() {
    const latest = latestByKey(docs.teams, "team_id");
    return new Map([...latest.entries()].map(([id, v]) => [id, cellOf(docs.teams, v.row, "name")]));
  }
  /** 組織の種別の候補（いま使われている値。§21） */
  function levelOptions() {
    const s = new Set();
    for (const r of docs.teams.rows) {
      const v = cellOf(docs.teams, r, "level");
      if (v) s.add(v);
    }
    return [...s];
  }
  /** 事業本部・部・課の候補（§31.5）: メンバーに書かれている値（多い順） */
  function orgOptions(column) {
    const n = new Map();
    for (const r of docs.members.rows) {
      const v = cellOf(docs.members, r, column);
      if (v) n.set(v, (n.get(v) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja")).map(([v]) => v);
  }
  /** 費用の種類の候補（§198）: 予算枠・実績に書かれている種類（多い順）→ 既定の例 */
  function expenseTypeOptions() {
    const n = new Map();
    for (const id of ["expenseBudgets", "expenses"]) {
      const doc = docs[id];
      if (!doc) continue;
      for (const r of doc.rows) {
        const v = cellOf(doc, r, "expense_type").trim();
        if (v) n.set(v, (n.get(v) ?? 0) + 1);
      }
    }
    for (const v of T.expenses.typeExamples) if (!n.has(v)) n.set(v, 0);
    return [...n].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0])).map(([v]) => v);
  }
  /** 役職の候補（§31.5）: 単価マスタの役職（並びもそのまま）→ メンバーに書かれている役職。役職マスタは持たない */
  function titleOptions() {
    const s = new Set();
    const members = new Set(docs.members.rows.map((r) => cellOf(docs.members, r, "member_id")));
    for (const r of docs.rates.rows) {
      const k = cellOf(docs.rates, r, "key");
      if (k && !members.has(k)) s.add(k);
    }
    for (const r of docs.members.rows) {
      const t = cellOf(docs.members, r, "title");
      if (t) s.add(t);
    }
    return [...s];
  }

  /** 履歴の行の適用開始（メンバー・単価は日付 §186。日付の無い行は月の 1 日。ほかは月） */
  function entryFrom(fileId, e) {
    if (fileId !== "members" && fileId !== "rates") return e.from;
    if (!/^\d{4}-\d{2}$/.test(e.from)) return e.from;
    const d = String(e.record.effective_date ?? "").trim() || String(e.record.status_date ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(`${e.from}-`) ? d : firstDayOf(e.from);
  }

  /** 表示用の補足（時間換算・区分名・契約の期間・個人単価） */
  function cellHint(fileId, column, value, record = null) {
    // 在籍・不在の開始日（§119）は在籍の列に添える
    if (fileId === "members" && column === "status") {
      const d = String(record?.effective_date ?? "").trim() || String(record?.status_date ?? "").trim();
      const m = String(record?.effective_from ?? "").trim();
      // 日だけでは何月か分からないので月日で。年は隣の「変更の履歴」の列にある（§162）。不在の行は日付が無くても月の 1 日から（§185）
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return fmt(T.masters.statusDayHint, { date: monthDayJa(d) });
      return memberStatus(value).status === "left" && /^\d{4}-\d{2}$/.test(m) ? fmt(T.masters.statusDayHint, { date: monthDayJa(firstDayOf(m)) }) : null;
    }
    if (value === "") return null;
    // 祝日（§80）は曜日を添える（土日を入れても営業日は変わらない）
    if (fileId === "holidays" && column === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const d = new Date(`${value}T00:00:00Z`);
      return Number.isNaN(d.getTime()) ? null : T.masters.weekdays[d.getUTCDay()];
    }
    if (column === "allocation" && Number.isFinite(Number(value))) {
      // 開始月の稼働時間で換算する（§114）。開始月が分からなければ出さない
      const m = String(record?.start_month ?? "").trim();
      return /^\d{4}-\d{2}$/.test(m) ? fmt(T.plan.equalsHours, { hours: hoursFromAllocation(Number(value), hoursOfMonth(m)) }) : null;
    }
    if (column === "contract_id" && fileId !== "contracts") {
      const c = cIndex().byId.get(value);
      return c ? periodText(c) : null;
    }
    if (fileId === "rates" && column === "key" && memberNames().has(value)) return T.masters.personalRateHint;
    return null;
  }

  /** ファイルを編集する画面の名前 */
  function pageName(fileId) {
    return fileId === "assignments" || fileId === "outside" ? T.app.pages.plan : T.app.pages.masters;
  }

  function changeCounts() {
    return Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, diffMasterDoc(docs[id]).count]));
  }
  function totalChanges() {
    return Object.values(changeCounts()).reduce((a, b) => a + b, 0);
  }
  function errorCount(fileId, severity = "error") {
    return Object.values(validation.byRow[fileId]).reduce((s, list) => s + list.filter((i) => i.severity === severity).length, 0);
  }

  function persistDraft() {
    if (pendingDraft) return;
    // このタブの内容が新しい下書きになる。待たせていた別のタブの下書きは古いので使わない（§203）
    heldForeign = null;
    const d = makeDraft(docs, bases, new Date().toISOString());
    if (d) {
      local.set(DRAFT_STORAGE_KEY, JSON.stringify(d));
      session.set(DRAFT_SESSION_KEY, d.savedAt);
      draftSavedAt = d.savedAt;
    } else {
      local.remove(DRAFT_STORAGE_KEY);
      draftSavedAt = null;
    }
  }

  /** 文書を差し替え → 検証 → 下書き保存 → 描き直し */
  function commit(fileId, nextDoc, focus, opts) {
    commitMany([{ fileId, doc: nextDoc }], focus, opts);
  }

  /** 複数のファイルをまとめて差し替える（リソース計画のセルでアサインと契約外予定を一度に直すとき） */
  function commitMany(changes, focus, { render = true } = {}) {
    for (const { fileId, doc } of changes) {
      docs = { ...docs, [fileId]: doc };
      // 追加・修正した行が見えるよう、その行を含む台帳の対象・リソース計画のメンバーを開く
      const m = /^(edit|next|del):(.+)$/.exec(focus ?? "");
      if (m) {
        const row = doc.rows.find((r) => r.id === m[2]);
        if (row) {
          openGroupOfRow(fileId, row.id);
          if (fileId === "assignments" || fileId === "outside") plan.open.add(cellOf(doc, row, "member_id"));
        }
      }
    }
    validation = validateDocs(docs);
    outcome = outcome?.kind === "error" ? outcome : null;
    downloaded = new Set();
    persistDraft();
    if (!render) return;
    renderAll();
    if (focus) focusKey(focus);
  }

  // ---- 下書きの復元 ---------------------------------------------------------
  const CONFLICT_TEXT = {
    "both-changed": T.masters.conflictBothChanged,
    "changed-vs-deleted": T.masters.conflictTheyDeleted,
    "deleted-vs-changed": T.masters.conflictYouDeleted,
  };

  /** 衝突 1 件の選択肢（自分の下書き／最新のデータ） */
  function conflictItem(fileId, c) {
    const def = MASTER_FILES[fileId];
    const cols = def.columns.filter((col) => docs[fileId].header.includes(col.name));
    const keyText = rowLeadText(fileId, c.base);
    const shown = cols.filter((col) => c.columns.includes(col.name));
    const values = (rec, deletedText) =>
      rec === null
        ? html`<span class="yn-me-conflict-del">${deletedText}</span>`
        : html`<span class="yn-me-conflict-vals">${(shown.length ? shown : cols).map((col, i) => html`${i > 0 ? " / " : ""}${col.label}: <strong>${displayValue(fileId, col.name, (rec[col.name] ?? "").trim()) || T.masters.emptyValue}</strong>`)}</span>`;
    const chosen = draftChoices[fileId]?.[c.id] ?? null;
    const name = `yn-me-conflict-${fileId}-${c.id}`;
    const option = (value, label, rec, deletedText) => {
      const input = html`<input type="radio" name=${name} value=${value} checked=${chosen === value}>`;
      input.dataset.fk = `conflict:${fileId}:${c.id}:${value}`;
      input.addEventListener("change", () => {
        draftChoices = { ...draftChoices, [fileId]: { ...(draftChoices[fileId] ?? {}), [c.id]: value } };
        draftMsg = "";
        renderDraft();
        focusKey(`conflict:${fileId}:${c.id}:${value}`);
      });
      return html`<label class="yn-me-conflict-opt">${input}<span><span class="yn-me-conflict-label">${label}:</span> ${values(rec, deletedText)}</span></label>`;
    };
    return html`<fieldset class=${`yn-me-conflict${chosen ? "" : " is-unresolved"}`} data-conflict=${`${fileId}:${c.id}`}>
      <legend><span class="yn-chip yn-chip-neutral">${def.label}</span> ${keyText}: ${CONFLICT_TEXT[c.kind]}</legend>
      <p class="yn-me-small">${T.masters.conflictBaseRow} ${cols.map((col) => displayValue(fileId, col.name, (c.base[col.name] ?? "").trim()) || "—").join(" ・ ")}</p>
      ${option("mine", T.masters.keepMine, c.mine, T.masters.deleteThisRow)}
      ${option("theirs", T.masters.keepTheirs, c.theirs, T.masters.keepDeleted)}
    </fieldset>`;
  }

  function renderDraft() {
    if (!pendingDraft) {
      parts.draft.replaceChildren();
      return;
    }
    const d = pendingDraft;
    const stale = staleDraftFiles(d, bases);
    const ids = MASTER_FILE_IDS.filter((id) => d.files[id]);
    // 下書きの差分を、このビルドの元データ（最新の土台）に当て直す。土台が同じならそのまま戻るだけ
    const results = Object.fromEntries(ids.map((id) => [id, rebaseDraftFile(id, d.files[id], bases[id].text, draftChoices[id] ?? {})]));
    const counts = ids.map((id) => fmt(T.masters.draftFileCount, { file: MASTER_FILES[id].label, n: integer(draftFileCount(d.files[id])) }));
    const conflicts = ids.flatMap((id) => results[id].conflicts.map((c) => ({ fileId: id, c })));
    const unresolved = ids.flatMap((id) => results[id].unresolved.map((cid) => `${id}:${cid}`));
    const applied = ids.reduce((sum, id) => sum + results[id].applied, 0);
    const restore = () => {
      if (unresolved.length) {
        draftMsg = fmt(T.masters.unresolvedLeft, { n: integer(unresolved.length) });
        renderDraft();
        parts.draft.querySelector(`[data-conflict="${CSS.escape(unresolved[0])}"] input`)?.focus();
        return;
      }
      rebasedInfo = {};
      for (const id of ids) {
        docs = { ...docs, [id]: results[id].doc };
        if (results[id].stale) rebasedInfo[id] = { applied: results[id].applied, resolved: results[id].conflicts.length };
      }
      pendingDraft = null;
      draftChoices = {};
      draftMsg = "";
      validation = validateDocs(docs);
      // 戻した変更のあるタブを開く（今のタブに変更が無いとき）
      if (docs[active] && diffMasterDoc(docs[active]).count === 0) active = VIEW_IDS.find((id) => docs[id] && diffMasterDoc(docs[id]).count > 0) ?? active;
      persistDraft();
      renderAll();
      focusKey(`tab:${active}`);
      runAfterDraft();
    };
    const discard = () => {
      local.remove(DRAFT_STORAGE_KEY);
      pendingDraft = null;
      draftChoices = {};
      draftMsg = "";
      persistDraft();
      renderAll();
      focusKey(`tab:${active}`);
      runAfterDraft();
    };
    parts.draft.replaceChildren(html`<section class="yn-me-banner" role="region" aria-labelledby="yn-me-draft-title">
      <div class="yn-title-with-tip"><h2 id="yn-me-draft-title" class="yn-me-banner-title">${T.masters.draftTitle}</h2>${infoTip(`${T.masters.draftRestoreHint}${T.masters.draftLocked}${T.masters.draftNotSavedUntilChoice}`, { guide: guideHref("下書き"), label: T.masters.draftTipLabel })}</div>
      <p>${dateTimeJst(d.savedAt)} ${T.masters.draftSavedAt} ${counts.join("、")}</p>
      ${stale.length
        ? html`<div class="yn-me-stale" role="alert">
            <p><strong>${T.masters.staleTitle}</strong>（${stale.map((id) => fileName(MASTER_FILES[id].path)).join("、")}${T.masters.staleText1}<strong>${T.masters.staleText2}</strong>${T.masters.staleText3}</p>
            <p>${T.masters.appliable} ${integer(applied)} ${T.masters.countSuffixPeriod}${conflicts.length
              ? html`${T.masters.notAppliable} <strong>${integer(conflicts.length)} ${T.masters.countSuffix}</strong>${T.masters.chooseBeforeRestore}`
              : T.masters.noConflicts}</p>
          </div>`
        : null}
      ${conflicts.length
        ? html`<div class="yn-me-conflicts">
            <h3 class="yn-me-subtitle">${T.masters.chooseTitle1}${integer(conflicts.length)} ${T.masters.chooseTitle2} ${integer(unresolved.length)} ${T.masters.countSuffixParen}</h3>
            ${conflicts.map(({ fileId, c }) => conflictItem(fileId, c))}
          </div>`
        : null}
      ${draftMsg ? html`<p class="yn-me-form-msg" role="alert">${draftMsg}</p>` : null}
      <p class="yn-me-actions">
        <button type="button" class="yn-btn yn-btn-primary" data-fk="draft:restore" onclick=${restore}>${T.masters.restoreDraft}</button>
        <button type="button" class="yn-btn" data-fk="draft:discard" onclick=${discard}>${T.masters.discardDraft}</button>
      </p>
    </section>`);
  }

  // ---- タブ ---------------------------------------------------------------
  function renderTabs() {
    // 1 つの見せ方だけの画面（リソース計画）はタブを出さない
    if (VIEW_IDS.length < 2) {
      parts.tabs.replaceChildren();
      return;
    }
    const counts = changeCounts();
    const select = (id, focus = true) => {
      active = id;
      renderTabs();
      renderPanel();
      if (focus) focusKey(`tab:${id}`);
    };
    const onKey = (ev) => {
      const i = VIEW_IDS.indexOf(active);
      let next = null;
      if (ev.key === "ArrowRight") next = VIEW_IDS[(i + 1) % VIEW_IDS.length];
      else if (ev.key === "ArrowLeft") next = VIEW_IDS[(i + VIEW_IDS.length - 1) % VIEW_IDS.length];
      else if (ev.key === "Home") next = VIEW_IDS[0];
      else if (ev.key === "End") next = VIEW_IDS[VIEW_IDS.length - 1];
      if (next) {
        ev.preventDefault();
        select(next);
      }
    };
    parts.tabs.replaceChildren(html`<div class="yn-me-tabs" role="tablist" aria-label=${T.masters.tabsLabel} onkeydown=${onKey}>
      ${VIEW_IDS.map((id) => {
        const errs = errorCount(id);
        const selected = id === active;
        return html`<button type="button" role="tab" id=${`yn-me-tab-${id}`} class="yn-me-tab" aria-selected=${selected ? "true" : "false"} aria-controls="yn-me-panel" tabindex=${selected ? "0" : "-1"} data-fk=${`tab:${id}`} onclick=${() => select(id)}>
          <span class="yn-me-tab-label">${MASTER_FILES[id].label}</span>
          ${counts[id] > 0 ? html`<span class="yn-chip yn-chip-neutral">${T.masters.changed} ${integer(counts[id])}</span>` : null}
          ${errs > 0 ? html`<span class="yn-chip yn-chip-danger"><span aria-hidden="true">!</span> ${T.dataCheck.severityError} ${integer(errs)}</span>` : null}
        </button>`;
      })}
    </div>`);
  }

  // ---- 表 -----------------------------------------------------------------
  /** 表の検索の対象（セルの値と、ID の列の名前） */
  function searchText(fileId, doc, r) {
    const rec = rowRecord(doc, r);
    // 目標（§63）は表に出す対象の名前（チーム名・案件名）でも探せるように
    const goal = fileId === "targets" ? [goalTargetName((rec.target_type ?? "").trim(), (rec.target_id ?? "").trim())] : [];
    return [...r.cells, ...Object.entries(rec).map(([k, v]) => displayValue(fileId, k, v.trim())), ...goal].join(" ").normalize("NFKC").toLowerCase();
  }

  /** 台帳の開いている対象（fileId → キー）。エラーのある対象は、閉じたものを除いて開いて見せる */
  const ledgerOpen = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, new Set()]));
  const ledgerClosed = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, new Set()]));

  /** 文書の行 → 台帳のまとまり（§36） */
  /**
   * マスタ編集の表の基本の順（§168）。CSV の行の順は使わない。追加した対象は保存まで一番下（足した行を見失わないように）。
   * 人 = 組織の木の順 → リーダー・社員・パートナー → 社員番号、案件 = 顧客名 → 案件名 → 開始月、組織 = 木の順
   */
  function ledgerOrder(fileId, doc, rowById) {
    // 並びは保存済みの内容で決める（直している途中の行が動いて見失わないように）。追加した対象は足した順のまま一番下
    const saved = Object.fromEntries(Object.entries(docs).map(([id, d]) => [id, { ...d, rows: d.rows.filter((r) => d.originals[r.id]).map((r) => ({ ...r, cells: d.originals[r.id].cells })) }]));
    const src = planSourcesFromDocs(saved, contractsText(), []);
    const recMemo = new Map();
    const rec = (g) => {
      if (!recMemo.has(g)) {
        const o = doc.originals[g.shown.rowId];
        recMemo.set(g, o ? rowRecord(doc, o) : g.shown.record);
      }
      return recMemo.get(g);
    };
    const addedMemo = new Map();
    const added = (g) => {
      if (!addedMemo.has(g)) addedMemo.set(g, g.entries.every((e) => rowState(doc, rowById.get(e.rowId)) === "added") ? 1 : 0);
      return addedMemo.get(g);
    };
    const memberIds = new Set(src.members.map((m) => m.memberId));
    const person = personComparator(src, asOfMonth);
    const contractOf = (r) => ({ customerName: r.customer_name, projectName: r.project_name, startMonth: r.start_date, contractId: r.contract_id });
    const kinds = Object.keys(T.targets.kinds);
    const kindRank = (k) => (kinds.includes(k) ? kinds.indexOf(k) : kinds.length);
    let cmp;
    if (fileId === "members") cmp = (a, b) => person(a.key, b.key);
    else if (fileId === "teams") {
      const { tree, rootTeamIds } = teamTreeAt({ teams: src.teams }, asOfMonth);
      const team = teamComparator(tree, rootTeamIds);
      cmp = (a, b) => team(a.key, b.key);
    } else if (fileId === "contracts") cmp = (a, b) => compareContracts(contractOf(rec(a)), contractOf(rec(b)));
    // 単価: 役職の単価（名前の順）→ 個人の単価（人の基本の順）
    else if (fileId === "rates") cmp = (a, b) => Number(memberIds.has(a.key)) - Number(memberIds.has(b.key)) || (memberIds.has(a.key) ? person(a.key, b.key) : compareText(a.key, b.key));
    else if (fileId === "customerTeams") cmp = (a, b) => compareText(rec(a).customer_name, rec(b).customer_name);
    // 祝日: 今日（閲覧者の日本時間）以降を近い順に上、過ぎた祝日はその下に新しい順（§174）
    else if (fileId === "holidays") {
      const today = todayJst(now());
      const past = (g) => (String(rec(g).date ?? "") < today ? 1 : 0);
      cmp = (a, b) => past(a) - past(b) || (past(a) ? compareId(rec(b).date, rec(a).date) : compareId(rec(a).date, rec(b).date));
    }
    else if (fileId === "targets") cmp = (a, b) => kindRank(rec(a).target_type) - kindRank(rec(b).target_type) || compareText(goalTargetName(rec(a).target_type ?? "", rec(a).target_id ?? ""), goalTargetName(rec(b).target_type ?? "", rec(b).target_id ?? ""));
    // 工数以外の費用（§198）: 案件の基本の順 → 日付の古い順 → 種類
    else if (fileId === "expenseBudgets" || fileId === "expenses") {
      const contractRec = (id) => {
        const c = cIndex().byId.get(id);
        return c ? { customerName: c.customer, projectName: c.project, startMonth: c.startDate ?? c.startMonth, contractId: c.id } : { customerName: "", projectName: "", startMonth: "", contractId: id ?? "" };
      };
      cmp = (a, b) => compareContracts(contractRec(rec(a).contract_id), contractRec(rec(b).contract_id)) || compareId(rec(a).start_date, rec(b).start_date) || compareText(rec(a).expense_type, rec(b).expense_type);
    }
    else if (fileId === "assignments" || fileId === "outside") cmp = (a, b) => person(rec(a).member_id, rec(b).member_id) || compareId(rec(a).contract_id ?? rec(a).type, rec(b).contract_id ?? rec(b).type) || compareId(rec(a).start_month, rec(b).start_month);
    else cmp = () => 0;
    return (a, b) => added(a) - added(b) || (added(a) ? 0 : cmp(a, b));
  }

  function groupsOf(fileId) {
    const doc = docs[fileId];
    // 目標（§63）は 1 行が 1 件（キーの無い列でまとめると行ごとに別になる）
    const list = MASTER_FILES[fileId].history === "list";
    return ledgerGroups(
      doc.rows.map((r) => ({ id: r.id, record: rowRecord(doc, r) })),
      list ? "\u0000" : MASTER_FILES[fileId].keyColumns[0],
      asOfMonth,
    );
  }

  /** 行 id を含む台帳の対象を開く（追加・修正のあとにその行を見せる） */
  function openGroupOfRow(fileId, rowId) {
    if (MASTER_FILES[fileId].history !== "effective") return;
    const g = groupsOf(fileId).find((x) => x.entries.some((e) => e.rowId === rowId));
    if (g) {
      ledgerOpen[fileId].add(g.key);
      ledgerClosed[fileId].delete(g.key);
    }
  }

  /** マージ待ちの変更がある対象の印（§126.3）。title に誰の何の変更か */
  function pendingChip(fileIds, key) {
    const list = pendingFor(pendingMrs, fileIds, key);
    // 承認済みでまだほかの画面に出ていない対象（§149）
    const approved = pendingFor(publishWait, fileIds, key).length > 0 ? html`<span class="yn-chip yn-chip-approved" title=${T.masters.approvedTitle}>${T.masters.approvedChip}</span>` : null;
    if (list.length === 0) return approved;
    const chip = html`<span class="yn-chip yn-chip-pending" title=${list.map((m) => fmt(T.masters.pendingTitle, { name: m.author, title: m.title })).join("\n")}>${T.masters.pendingChip}${list.length > 1 ? ` ${integer(list.length)}` : ""}</span>`;
    return approved ? [approved, chip] : chip;
  }

  /** 変更・エラーの数（台帳の対象・リソース計画の行のチップ） */
  function stateChips(changed, added, errors) {
    if (!changed && !added && !errors) return null;
    return html`<span class="yn-chip-row">${added ? html`<span class="yn-chip yn-chip-ok">＋ ${T.masters.added}${added > 1 ? ` ${integer(added)}` : ""}</span>` : null}${changed ? html`<span class="yn-chip yn-chip-neutral">✎ ${T.masters.changed}${changed > 1 ? ` ${integer(changed)}` : ""}</span>` : null}${errors ? html`<span class="yn-chip yn-chip-danger"><span aria-hidden="true">!</span> ${T.dataCheck.severityError}${errors > 1 ? ` ${integer(errors)}` : ""}</span>` : null}</span>`;
  }

  function issueList(list) {
    return html`<ul class="yn-me-issues">${list.map(
      (i) => html`<li class=${i.severity === "error" ? "is-error" : "is-warning"}><span aria-hidden="true">${i.severity === "error" ? "!" : "i"}</span> ${i.severity === "error" ? T.dataCheck.severityError : T.dataCheck.severityWarning}: ${issueMessage(i)}</li>`,
    )}</ul>`;
  }

  /** マスタ編集の表の列幅（ファイルごとに「列 → px」。未指定の列は中身に合わせる）。このブラウザに覚える */
  const ledgerColW = {};
  function ledgerWidths(fileId) {
    if (!ledgerColW[fileId]) {
      let saved = {};
      try {
        saved = JSON.parse(local.get(LEDGER_COL_W_KEY + fileId) || "{}") ?? {};
      } catch {
        saved = {};
      }
      ledgerColW[fileId] = Object.fromEntries(
        Object.entries(typeof saved === "object" ? saved : {})
          .map(([k, v]) => [k, clampLedgerColW(Number(v))])
          .filter(([, v]) => v != null),
      );
    }
    return ledgerColW[fileId];
  }
  /** 表の 1 列の幅を決める（null = 既定）。入りきらない中身は「…」で切る。行をまたぐ行（エラーの説明など）はそのまま */
  function sizeLedgerColumn(table, index, w) {
    const n = table.tHead.rows[0].cells.length;
    // 先頭（名前）の列は左に貼り付くので表示幅の 6 割まで（広い幅を覚えたまま狭い画面で開いても他の列が隠れないように）
    const v = w == null ? "" : index === 0 ? `min(${w}px, ${LEDGER_LEAD_VW}vw)` : `${w}px`;
    for (const tr of table.rows) {
      if (tr.cells.length !== n) continue;
      const c = tr.cells[index];
      c.classList.toggle("is-col-sized", w != null);
      c.style.width = v;
      c.style.minWidth = v;
      c.style.maxWidth = v;
    }
  }
  function ledgerColResizer(fileId, key, label) {
    const name = fmt(T.masters.colResize, { col: label });
    const handle = html`<span class="yn-col-resizer" role="separator" aria-orientation="vertical" tabindex="0" aria-label=${name} title=${name} aria-valuemin=${LEDGER_COL_W_MIN} aria-valuemax=${LEDGER_COL_W_MAX}></span>`;
    handle.dataset.col = key;
    const ws = ledgerWidths(fileId);
    const current = () => Math.round(handle.closest("th").getBoundingClientRect().width);
    // 先頭の列の上限は表示幅の 6 割（sizeLedgerColumn と同じ）
    const maxNow = () => (key === "__lead" ? Math.max(LEDGER_COL_W_MIN, Math.min(LEDGER_COL_W_MAX, Math.floor((window.innerWidth * LEDGER_LEAD_VW) / 100))) : LEDGER_COL_W_MAX);
    handle.setAttribute("aria-valuemax", String(maxNow()));
    if (ws[key] != null) handle.setAttribute("aria-valuenow", String(Math.min(ws[key], maxNow())));
    const apply = (w, save) => {
      const v = w == null ? null : clampLedgerColW(Math.min(w, maxNow()));
      handle.setAttribute("aria-valuemax", String(maxNow()));
      if (v == null) delete ws[key];
      else ws[key] = v;
      const th = handle.closest("th");
      if (th) sizeLedgerColumn(th.closest("table"), th.cellIndex, v);
      if (v == null) handle.removeAttribute("aria-valuenow");
      else handle.setAttribute("aria-valuenow", String(v));
      if (save) Object.keys(ws).length ? local.set(LEDGER_COL_W_KEY + fileId, JSON.stringify(ws)) : local.remove(LEDGER_COL_W_KEY + fileId);
    };
    bindColResizer(handle, current, apply);
    return handle;
  }
  /** 幅を決めて「…」で切った欄は、マウスを載せると全文が出るように */
  function clippedTitle(ev) {
    const cell = ev.target.closest?.("td.is-col-sized, tbody th.is-col-sized");
    if (!cell) return;
    const clipped = cell.scrollWidth > cell.clientWidth + 1 || [...cell.children].some((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1);
    if (clipped) cell.title = cell.innerText.replace(/\s+/g, " ").trim();
    else cell.removeAttribute("title");
  }

  let drawnView = null;
  function renderPanel() {
    // 別のタブへ移ったら、前のタブの列の絞り込みの吹き出しを閉じる
    if (drawnView !== active) {
      for (const p of Object.values(ledgerPops)) p.close();
      closeColumnPop();
    }
    // 同じ表の描き直しで表の枠のスクロール位置が先頭に戻らないように引き継ぐ（行を開いても位置がずれない。2026-10-31 試用版のコメント）
    const wrap = drawnView === active ? parts.panel.querySelector(".yn-me-table-wrap") : null;
    const scroll = wrap ? { top: wrap.scrollTop, left: wrap.scrollLeft } : null;
    drawPanel();
    drawnView = active;
    const next = scroll && parts.panel.querySelector(".yn-me-table-wrap");
    if (next) {
      next.scrollTop = scroll.top;
      next.scrollLeft = scroll.left;
    }
  }

  function drawPanel() {
    if (active === PLAN_VIEW_ID) {
      renderPlanPanel();
      return;
    }
    if (active === "settings" && !csvEdit.settings.on) {
      drawSettingsPanel();
      return;
    }
    const fileId = active;
    const def = MASTER_FILES[fileId];
    const doc = docs[fileId];
    const help = FILE_HELP[fileId];
    const meta = data.files[fileId];
    const f = listFilter[fileId];
    const q = f.q.normalize("NFKC").toLowerCase().trim();
    const issues = validation.byRow[fileId];
    const keyColumn = def.keyColumns[0];
    // 1 行が 1 件（目標。§63）: 履歴の列は無く、行ごとに修正・削除する
    const isList = def.history === "list";
    // 台帳の 1 行: 先頭に対象（名前と ID）、続けて値の列。適用開始月は履歴の側に出す
    // 目標は対象の名前（チーム・顧客・案件）を先頭に出す。案件（§80）は顧客名（補足に案件ID）
    const isGoal = fileId === "targets";
    const nameColumn = (fileId === "members" || fileId === "teams") && doc.header.includes("name") ? "name" : fileId === "contracts" && doc.header.includes("customer_name") ? "customer_name" : null;
    const allColumns = def.columns.filter((c) => doc.header.includes(c.name) && !c.listHidden && c.name !== "effective_from" && !def.keyColumns.slice(0, isList ? 2 : 1).includes(c.name) && c.name !== nameColumn);
    // 値の列の表示・並び順（一覧表と同じ部品。§106）。先頭の対象の列と、履歴・状態・操作の列は固定
    const colPrefsId = `masters:${fileId}`;
    const columns = allColumns.length >= 2 ? arrangeColumns(allColumns, loadColumnPrefs(colPrefsId), (c) => c.name) : allColumns;
    const colsBtn =
      allColumns.length >= 2
        ? columnsButton({
            id: colPrefsId,
            fk: `cols:${fileId}`,
            columns: allColumns.map((c) => ({ key: c.name, label: c.label })),
            anchor: () => root.querySelector(`[data-fk="cols:${fileId}"]`),
            onChange: () => renderPanel(),
          })
        : null;
    const keyDef = def.columns.find((c) => c.name === keyColumn);
    const leadLabel = isGoal ? T.masterFiles.colTarget : nameColumn ? fmt(T.ledger.leadLabel, { name: def.columns.find((c) => c.name === nameColumn).label, key: keyDef.label }) : keyDef.label;
    const colCount = columns.length + (isList ? 3 : 4);
    const rowById = new Map(doc.rows.map((r) => [r.id, r]));
    // 列ごとの絞り込み・並べ替え（一覧表と同じ部品。§73.1）。対象は今の値（基準月の行）
    const leadText = (g) => (isGoal && goalTargetName(g.shown.record.target_type ?? "", g.shown.record.target_id ?? "")) || (nameColumn && g.shown.record[nameColumn]) || displayValue(fileId, keyColumn, g.shown.record[keyColumn] ?? "") || "";
    const isNum = (c) => c.input === "number" || c.input === "percent";
    const fcols = [
      {
        key: "__lead",
        label: leadLabel,
        type: "text",
        filterValue: (g) => leadText(g),
        sortValue: (g) => leadText(g),
        // 先頭が日付・年月の表（祝日）は以降〜以前で絞る（§109）
        ...(!isGoal && !nameColumn && (keyDef.input === "date" || keyDef.input === "month") ? { filter: "date", dateValue: (g) => parseDateFilterInput(g.shown.record[keyColumn] ?? "") ?? null } : {}),
      },
      ...columns.map((c) => ({
        key: c.name,
        label: c.label,
        type: "text",
        numeric: isNum(c),
        // 数値の列は以上〜以下、年月・日付の列は以降〜以前で絞る（一覧表と同じ。§109）。率は % で入れる
        ...(isNum(c)
          ? {
              filter: "range",
              rangeUnit: c.input === "percent" ? "%" : "",
              get: (g) => {
                const raw = g.shown.record[c.name] ?? "";
                const n = raw === "" ? Number.NaN : c.input === "percent" ? parsePercentCell(raw) * 100 : parseNumberCell(raw);
                // 率は 0.07 × 100 の誤差で「7 以下」から漏れないよう丸める
                return Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : null;
              },
            }
          : c.input === "month" || c.input === "date"
            ? { filter: "date", dateValue: (g) => parseDateFilterInput(g.shown.record[c.name] ?? "") ?? null }
            : {}),
        filterValue: (g) => String(displayValue(fileId, c.name, g.shown.record[c.name] ?? "") ?? ""),
        sortValue: (g) => {
          const raw = g.shown.record[c.name] ?? "";
          if (raw === "") return null;
          // 数値の列は CSV の読み込みと同じ読み方で並べる（カンマ区切り・全角・「円」付きも数値。率は ▲ のマイナスも）
          if (isNum(c)) {
            const n = c.input === "percent" ? parsePercentCell(raw) : parseNumberCell(raw);
            return Number.isFinite(n) ? n : null;
          }
          return String(displayValue(fileId, c.name, raw) ?? "");
        },
      })),
    ];
    const fcolByKey = new Map(fcols.map((c) => [c.key, c]));
    for (const k of Object.keys(f.cols)) if (!fcolByKey.has(k) || !isActiveFilter(f.cols[k])) delete f.cols[k];
    if (f.sort && !fcolByKey.has(f.sort.key)) f.sort = null;
    const activeCols = Object.entries(f.cols).map(([k, v]) => [fcolByKey.get(k), v]);
    if (!ledgerPops[fileId]) {
      ledgerPops[fileId] = createFilterPopover({
        getRows: () => groupsOf(fileId),
        getFilter: (key) => listFilter[fileId].cols[key],
        setFilter: (col, v) => {
          if (isActiveFilter(v)) listFilter[fileId].cols[col.key] = v;
          else delete listFilter[fileId].cols[col.key];
          renderPanel();
        },
      });
    }
    const pop = ledgerPops[fileId];
    // 未設定・仮の値の行だけ（§103）
    const unsetDefs = UNSET_FILTERS[fileId] ?? {};
    const unsetCtx = { inheritedTeam };
    if (f.unset && !unsetDefs[f.unset]) f.unset = null;
    const unsetTest = f.unset ? unsetDefs[f.unset] : null;
    // 今の行か、履歴のどれかの行が当たれば出す（過去・予定の仮の単価も見つけられるように）
    const unsetHit = (g, test) => test(g.shown.record, unsetCtx) || g.entries.some((e) => test(e.record, unsetCtx));
    // 終了した人（§156）: 既定で隠し「終了した人も表示」で出す。直している途中・エラーのある人は隠さない（終了にした直後に消えないように）
    const endRank = ENDED_RANK[fileId];
    let memberRanks = null;
    const endCtx = {
      memberRank: (id) => {
        if (!memberRanks) memberRanks = new Map(groupsOf("members").map((mg) => [mg.key, memberEndRank(mg.shown.record)]));
        return memberRanks.get(id) ?? 0;
      },
    };
    const endedOf = (g) => !!endRank && endRank.rank(g.shown.record, endCtx) === endRank.max;
    const touched = (rows) => rows.some((r) => rowState(doc, r) !== "unchanged" || issues[r.id]?.length > 0);
    let groups = sortedBy(groupsOf(fileId), ledgerOrder(fileId, doc, rowById)).filter((g) => {
      const rows = g.entries.map((e) => rowById.get(e.rowId));
      if (endRank && !f.showLeft && endedOf(g) && !touched(rows)) return false;
      if (f.changedOnly && !touched(rows)) return false;
      if (q && !rows.some((r) => searchHit(searchText(fileId, doc, r), q))) return false;
      if (!activeCols.every(([c, v]) => matchesFilter(c, v, g, "yen"))) return false;
      if (unsetTest && !unsetHit(g, unsetTest)) return false;
      return true;
    });
    // 終わった対象は最下部へ（§156）: メンバーは 在籍 → 一時不在 → 終了。
    // 見出しで並べ替えてもこの段の中で並べる（その列そのもので並べたときだけ外す）
    const rankOf = endRank && !(f.sort && f.sort.key === endRank.column) ? (g) => endRank.rank(g.shown.record, endCtx) : null;
    if (rankOf && !f.sort) groups = groups.map((g, i) => ({ g, i, r: rankOf(g) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.g);
    if (f.sort) {
      const sc = fcolByKey.get(f.sort.key);
      const sign = f.sort.dir === "asc" ? 1 : -1;
      groups = groups
        .map((g, i) => ({ g, i, v: sc.sortValue(g), r: rankOf ? rankOf(g) : 0 }))
        .sort((a, b) => {
          if (a.r !== b.r) return a.r - b.r;
          // 空は向きに関係なく最後
          if (a.v === null || a.v === "") return b.v === null || b.v === "" ? a.i - b.i : 1;
          if (b.v === null || b.v === "") return -1;
          const d = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "ja", { numeric: true });
          return d * sign || a.i - b.i;
        })
        .map((x) => x.g);
    }
    /** 見出し: 並べ替えのボタン＋絞り込みの漏斗（一覧表と同じ見た目） */
    const headCell = (key, label, sub) => {
      const fc = fcolByKey.get(key);
      const active = f.sort && f.sort.key === key;
      return sortFilterHead({
        key,
        label,
        sub,
        dir: active ? f.sort.dir : null,
        filterOn: isActiveFilter(f.cols[key]),
        sortFk: `sort:${fileId}:${key}`,
        onSort: () => {
          f.sort = active ? { key, dir: f.sort.dir === "asc" ? "desc" : "asc" } : { key, dir: fc.numeric ? "desc" : "asc" };
          renderPanel();
          focusKey(`sort:${fileId}:${key}`);
        },
        onFilter: (fb) => (pop.isOpenFor(fc) ? pop.close() : pop.open(fc, fb)),
      });
    };
    const ariaSort = (key) => (f.sort && f.sort.key === key ? (f.sort.dir === "asc" ? "ascending" : "descending") : "none");
    const colsFiltered = activeCols.length > 0;
    const clearCols = colsFiltered ? html`<button type="button" class="yn-btn yn-btn-sm yn-filter-clear-all">${T.table.filterClearAll}</button>` : null;
    if (clearCols) {
      clearCols.dataset.fk = `clearcols:${fileId}`;
      clearCols.addEventListener("click", () => {
        pop.close({ discard: true });
        f.cols = {};
        renderPanel();
        focusKey(`add:${fileId}`);
      });
    }

    const search = html`<input type="search" class="yn-input yn-me-search" id=${`yn-me-q-${fileId}`} placeholder=${T.masters.searchPlaceholder} aria-label=${fmt(T.masters.searchAria, { file: def.label })} value=${f.q}>`;
    // 描き直すと欄が作り直されるので、日本語の変換中は反映しない（確定してから。§105）
    onTextInput(search, () => {
      // 入力の直後にタブの切り替え・一覧からの移動で描き直したときは、古い欄の値で上書きしない
      if (!search.isConnected) return;
      f.q = search.value;
      renderPanel();
      const el = root.querySelector(`#yn-me-q-${fileId}`);
      if (el) {
        el.focus();
        el.setSelectionRange?.(el.value.length, el.value.length);
      }
    });
    const changedOnly = html`<input type="checkbox" id=${`yn-me-changed-${fileId}`} checked=${f.changedOnly}>`;
    changedOnly.addEventListener("change", () => {
      f.changedOnly = changedOnly.checked;
      renderPanel();
      focusKey(`changed:${fileId}`);
    });
    changedOnly.dataset.fk = `changed:${fileId}`;
    // 終了した人も表示（メンバー別と同じ言葉・部品。§138・§156）
    let showLeft = null;
    if (endRank) {
      showLeft = html`<input type="checkbox" id=${`yn-me-left-${fileId}`} checked=${f.showLeft}>`;
      showLeft.addEventListener("change", () => {
        f.showLeft = showLeft.checked;
        renderPanel();
        focusKey(`left:${fileId}`);
      });
      showLeft.dataset.fk = `left:${fileId}`;
    }

    const addLabel = T.ledger.addNew[fileId];
    const notes = [];
    if (meta.encoding && meta.encoding !== "utf-8") notes.push(fmt(T.masters.encodingNote, { encoding: meta.encoding === "shift_jis" ? "Shift_JIS" : T.masters.encodingBom }));
    if (meta.lineEnding === "crlf") notes.push(T.masters.crlfNote);
    if (rebasedInfo[fileId]) {
      const ri = rebasedInfo[fileId];
      notes.push(fmt(T.masters.rebasedNote, { n: integer(ri.applied), resolved: ri.resolved ? fmt(T.masters.rebasedResolved, { n: integer(ri.resolved) }) : "" }));
    }
    if (fileId === "members" && importMode) notes.push(fmt(T.masters.hrImportNote, { adapter: data.memberSourceAdapter }));
    const editable = !(locked || pendingDraft);

    /** 値の表示（空は —） */
    const valueEl = (column, raw, cls = "yn-me-val") => {
      const v = displayValue(fileId, column, raw);
      // 行 × 列の数だけ作るので html`` でなく直接作る（§107）
      return h("span", { class: cls }, v === "" ? h("span", { class: "yn-muted", "aria-label": T.masters.emptyAria }, "—") : v);
    };

    const rowsHtml = groups.flatMap((g) => {
      const rows = g.entries.map((e) => rowById.get(e.rowId));
      const states = rows.map((r) => rowState(doc, r));
      const nAdded = states.filter((x) => x === "added").length;
      const nChanged = states.filter((x) => x === "changed").length;
      const nErrors = rows.reduce((n, r) => n + (issues[r.id] ?? []).filter((i) => i.severity === "error").length, 0);
      const open = ledgerOpen[fileId].has(g.key) || (nErrors > 0 && !ledgerClosed[fileId].has(g.key));
      const keyText = (isGoal && goalTargetName(g.shown.record.target_type ?? "", g.shown.record.target_id ?? "")) || (nameColumn && g.shown.record[nameColumn]) || displayValue(fileId, keyColumn, g.shown.record[keyColumn] ?? "") || T.masters.emptyValue;
      const histId = `yn-me-hist-${fileId}-${g.shown.rowId}`;
      const toggle = (fk = `grp:${fileId}:${g.key}`) => {
        if (open) {
          ledgerOpen[fileId].delete(g.key);
          ledgerClosed[fileId].add(g.key);
        } else {
          ledgerOpen[fileId].add(g.key);
          ledgerClosed[fileId].delete(g.key);
        }
        renderPanel();
        focusKey(fk);
      };
      const nextEl = (column) => {
        const next = nextChangeOf(g, column);
        if (!next) return null;
        // メンバー・単価は日付から（§186。日付の無い行は月の 1 日）。ほかは月
        const dated = fileId === "members" || fileId === "rates";
        const day = dated ? String(next.record.effective_date ?? "").trim() || String(next.record.status_date ?? "").trim() : "";
        const when = /^\d{4}-\d{2}-\d{2}$/.test(day) && day.startsWith(next.from) ? dateJa(day) : dated ? dateJa(firstDayOf(next.from)) : monthJa(next.from);
        return html`<span class="yn-me-next" title=${T.ledger.nextTitle}>${fmt(T.ledger.nextChange, { month: when, value: displayValue(fileId, column, next.value) || T.masters.emptyValue })}</span>`;
      };
      const rawKey = g.shown.record[keyColumn] ?? "";
      const keyHint = cellHint(fileId, keyColumn, rawKey);
      const lead = isGoal
        ? html`<th scope="row"><span class="yn-me-val yn-me-lead-name">${keyText}</span><span class="yn-me-hint">${T.targets.kinds[g.shown.record.target_type] ?? `${g.shown.record.target_type ?? ""}${T.masters.invalidValue}`}</span>${stampEl(doc, rowById.get(g.shown.rowId), stampName)}</th>`
        : isList && nameColumn
        ? html`<th scope="row"><span class="yn-me-val yn-me-lead-name">${g.shown.record[nameColumn] || html`<span class="yn-muted">${T.masters.emptyValue}</span>`}</span><span class="yn-me-hint">${rawKey || T.masters.emptyValue}</span>${stampEl(doc, rowById.get(g.shown.rowId), stampName)}</th>`
        : (() => {
            // 名前（対象）を押すだけで変更の履歴を開閉する（§161）。履歴の列のボタンと同じ開閉
            const btn = (inner) => html`<button type="button" class="yn-me-lead-toggle" data-fk=${`lead:${fileId}:${g.key}`} aria-expanded=${open ? "true" : "false"} aria-controls=${histId} aria-label=${fmt(T.ledger.leadAria, { key: keyText, n: g.entries.length })} onclick=${() => toggle(`lead:${fileId}:${g.key}`)}><span class="yn-disc" aria-hidden="true"></span><span class="yn-me-lead-text">${inner}</span></button>`;
            if (isList) return html`<th scope="row">${valueEl(keyColumn, rawKey, "yn-me-val yn-me-lead-name")}${keyHint ? html`<span class="yn-me-hint">${keyHint}</span>` : null}</th>`;
            return nameColumn
              ? html`<th scope="row">${btn([html`<span class="yn-me-val yn-me-lead-name">${g.shown.record[nameColumn] || html`<span class="yn-muted">${T.masters.emptyValue}</span>`}</span>`, html`<span class="yn-me-hint">${rawKey || T.masters.emptyValue}</span>`])}${nextEl(nameColumn)}</th>`
              : html`<th scope="row">${btn([valueEl(keyColumn, rawKey, "yn-me-val yn-me-lead-name"), keyHint ? html`<span class="yn-me-hint">${keyHint}</span>` : null])}</th>`;
          })();
      const cells = [
        lead,
        ...columns.map((c) => {
          const raw = g.shown.record[c.name] ?? "";
          const hint = cellHint(fileId, c.name, raw, g.shown.record);
          // 案件の担当チームが空で顧客の既定があれば、そのチームを薄く出す（§103）
          const inherited = fileId === "contracts" && c.name === "team_id" && raw.trim() === "" ? inheritedTeam(g.shown.record) : "";
          if (inherited) return html`<td class="is-val"><span class="yn-me-val is-same">${displayValue(fileId, "team_id", inherited)}</span><span class="yn-me-hint">${T.masters.customerDefaultHint}</span></td>`;
          return h("td", { class: c.input === "number" || c.input === "percent" ? "num" : c.input === "text" || c.input === "customer" ? "is-text" : c.input === "date" || c.input === "month" ? "is-val is-date" : "is-val" }, valueEl(c.name, raw), hint ? h("span", { class: fileId === "members" && c.name === "status" ? "yn-me-hint is-nowrap" : "yn-me-hint" }, hint) : null, nextEl(c.name));
        }),
      ];
      if (isList) {
        const r = rowById.get(g.shown.rowId);
        const st = rowState(doc, r);
        const list = issues[r.id] ?? [];
        const invalid = list.some((i) => i.severity === "error");
        const issueId = `yn-me-issue-${fileId}-${r.id}`;
        const tr = html`<tr data-key=${r.id} class=${`yn-me-group yn-me-row is-${st}${invalid ? " is-invalid" : ""}${endedOf(g) ? " is-ended" : ""}`} aria-describedby=${list.length ? issueId : null}>
          ${cells}
          <td class="yn-me-state">${stateChips(st === "changed" ? 1 : 0, st === "added" ? 1 : 0, invalid ? 1 : 0)}</td>
          <td class="yn-me-actions-cell"><div class="yn-me-row-actions">
            <button type="button" class="yn-btn yn-btn-sm" data-fk=${`edit:${r.id}`} disabled=${!editable} aria-label=${isGoal ? fmt(T.masters.targetEditAria, { key: keyText, month: g.shown.record.end_month ?? "" }) : fileId === "holidays" ? fmt(T.masters.holidayEditAria, { key: keyText }) : fmt(T.masters.contractEditAria, { key: [keyText, g.shown.record.project_name].filter(Boolean).join(" / "), id: rawKey })} onclick=${() => openRowDialog({ fileId, mode: "edit", rowId: r.id, focus: `edit:${r.id}` })}>${T.masters.edit}</button>
            ${st === "changed" ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`revert:${r.id}`} disabled=${!editable} onclick=${() => commit(fileId, revertRow(docs[fileId], r.id), `edit:${r.id}`)}>${T.masters.revert}</button>` : null}
            ${def.editableColumns && !(def.addable && st === "added") ? null : html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`del:${r.id}`} disabled=${!editable} aria-label=${isGoal ? fmt(T.masters.targetDeleteAria, { key: keyText, month: g.shown.record.end_month ?? "" }) : fileId === "contracts" ? fmt(T.masters.contractDeleteAria, { key: [keyText, g.shown.record.project_name].filter(Boolean).join(" / ") }) : fmt(T.masters.holidayDeleteAria, { key: keyText })} onclick=${() => openDeleteDialog(fileId, r.id, `add:${fileId}`)}>${T.masters.deleteKind}</button>`}
          </div></td>
        </tr>`;
        if (list.length === 0) return [tr];
        return [tr, html`<tr class=${`yn-me-issue-row${invalid ? " is-error" : ""}`}><td colspan=${colCount} id=${issueId}>${issueList(list)}</td></tr>`];
      }
      const since = g.shown.from;
      // 1 件でも複数でも「今の値がいつからか」を先に出し、履歴の数は後ろに添える（§115）
      const histText = g.entries.length === 1 ? fmt(T.ledger.since, { month: since || "?" }) : fmt(T.ledger.historyCount, { month: since || "?", n: integer(g.entries.length) });
      const groupRow = html`<tr class=${`yn-me-group${open ? " is-open" : ""}${nErrors ? " is-invalid" : ""}${endedOf(g) ? " is-ended" : ""}`} data-group=${g.key}>
        ${cells}
        <td class="yn-me-hist-cell">
          <button type="button" class="yn-btn yn-btn-sm yn-me-hist-toggle" data-fk=${`grp:${fileId}:${g.key}`} aria-expanded=${open ? "true" : "false"} aria-controls=${histId} aria-label=${fmt(T.ledger.toggleAria, { key: keyText, n: g.entries.length })} onclick=${() => toggle()}>${histText} ${open ? "▴" : "▾"}</button>
          ${g.upcoming.length ? html`<span class="yn-chip yn-chip-neutral">${fmt(T.ledger.upcoming, { n: integer(g.upcoming.length) })}</span>` : null}
          ${!g.shown.current && g.entries.length ? html`<span class="yn-chip yn-chip-neutral">${fmt(T.ledger.notYet, { month: monthJa(g.shown.from) })}</span>` : null}
        </td>
        <td class="yn-me-state">${stateChips(nChanged, nAdded, nErrors)}${pendingChip([fileId], fileId === "targets" ? `${g.shown.record.target_type ?? ""}\u0001${g.shown.record.target_id ?? ""}` : rawKey)}</td>
        <td class="yn-me-actions-cell"><div class="yn-me-row-actions">
          <button type="button" class="yn-btn yn-btn-sm" data-fk=${`next:${g.shown.rowId}`} disabled=${!editable} aria-label=${fmt(T.ledger.addChangeAria, { key: keyText })} onclick=${() => openRowDialog({ fileId, mode: "add", template: latestRowOf(g, rowById), focus: `next:${g.shown.rowId}` })}>${T.ledger.addChange}</button>
          <button type="button" class="yn-btn yn-btn-sm" data-fk=${`edit:${g.shown.rowId}`} disabled=${!editable} aria-label=${fmt(T.ledger.editCurrentAria, { key: keyText, month: g.shown.from })} onclick=${() => openRowDialog({ fileId, mode: "edit", rowId: g.shown.rowId, focus: `edit:${g.shown.rowId}` })}>${T.masters.edit}</button>
        </div></td>
      </tr>`;
      if (!open) return [groupRow];
      // 変更の履歴: 適用開始月の順。前の履歴から変わった列は「前 → 後」、変わらない列は薄く
      const deletable = (st) => !(fileId === "members" && importMode && st !== "added");
      const hist = g.entries.flatMap((e, idx) => {
        const r = rowById.get(e.rowId);
        const st = rowState(doc, r);
        const list = issues[r.id] ?? [];
        const invalid = list.some((i) => i.severity === "error");
        const issueId = `yn-me-issue-${fileId}-${r.id}`;
        const label = idx === 0 ? T.ledger.firstEntry : e.changes.length ? T.ledger.changeEntry : T.ledger.sameEntry;
        const valueOrDiff = (c) => {
          const raw = e.record[c] ?? "";
          if (idx > 0 && e.changes.includes(c)) return html`<span class="yn-me-diff-val">${valueEl(c, e.previous?.[c] ?? "", "yn-me-before")} <span aria-label=${T.ledger.toAria}>→</span> ${valueEl(c, raw, "yn-me-val is-changed")}</span>`;
          return valueEl(c, raw, idx === 0 ? "yn-me-val" : "yn-me-val is-same");
        };
        // 修正した列（保存前の変更）は強調
        const edited = (c) => st === "changed" && doc.originals[r.id] && (doc.originals[r.id].cells[doc.header.indexOf(c)] ?? "") !== (r.cells[doc.header.indexOf(c)] ?? "");
        const nameChanged = nameColumn && ((idx > 0 && e.changes.includes(nameColumn)) || edited(nameColumn));
        const tds = [
          html`<th scope="row"><span class="yn-me-hist-from"><span class="yn-me-hist-arrow" aria-hidden="true">↳</span> ${e.from ? fmt(T.ledger.fromMonth, { month: entryFrom(fileId, e) }) : T.masters.emptyValue}</span><span class="yn-me-hint">${label}${e.current ? html` ・ <strong>${T.ledger.current}</strong>` : e.future ? ` ・ ${T.ledger.future}` : ""}</span>${nameChanged ? html`<span class="yn-me-hist-name">${def.columns.find((c) => c.name === nameColumn).label}: ${valueOrDiff(nameColumn)}</span>` : null}</th>`,
          ...columns.map((c) => {
            // 在籍・不在の開始日（§119）は在籍の列に添える
            const dayHint = fileId === "members" && c.name === "status" ? cellHint(fileId, c.name, e.record[c.name] ?? "", e.record) : null;
            return html`<td class=${`${c.input === "number" || c.input === "percent" ? "num" : c.input === "text" || c.input === "customer" ? "is-text" : "is-val"}${edited(c.name) ? " is-edited" : ""}`}>${valueOrDiff(c.name)}${dayHint ? html`<span class="yn-me-hint is-nowrap">${dayHint}</span>` : null}</td>`;
          }),
        ];
        const tr = html`<tr data-key=${r.id} class=${`yn-me-row yn-me-hist is-${st}${invalid ? " is-invalid" : ""}`} aria-describedby=${list.length ? issueId : null}>
          ${tds}
          <td></td>
          <td class="yn-me-state">${stateChips(st === "changed" ? 1 : 0, st === "added" ? 1 : 0, invalid ? 1 : 0)}</td>
          <td class="yn-me-actions-cell"><div class="yn-me-row-actions">
            <button type="button" class="yn-btn yn-btn-sm" data-fk=${`edit:${r.id}`} disabled=${!editable} aria-label=${fmt(T.ledger.entryEditAria, { key: keyText, month: e.from })} onclick=${() => openRowDialog({ fileId, mode: "edit", rowId: r.id, focus: `edit:${r.id}` })}>${T.masters.edit}</button>
            ${st === "changed" ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`revert:${r.id}`} disabled=${!editable} aria-label=${fmt(T.ledger.entryRevertAria, { key: keyText, month: e.from })} onclick=${() => commit(fileId, revertRow(docs[fileId], r.id), `edit:${r.id}`)}>${T.masters.revert}</button>` : null}
            ${deletable(st) ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`del:${r.id}`} disabled=${!editable} aria-label=${fmt(T.ledger.entryDeleteAria, { key: keyText, month: e.from })} onclick=${() => openDeleteDialog(fileId, r.id, `grp:${fileId}:${g.key}`)}>${T.masters.deleteKind}</button>` : null}
          </div></td>
        </tr>`;
        if (list.length === 0) return [tr];
        return [tr, html`<tr class=${`yn-me-issue-row${invalid ? " is-error" : ""}`}><td colspan=${colCount} id=${issueId}>${issueList(list)}</td></tr>`];
      });
      // 履歴の行は開閉ボタンの aria-controls が指すよう、最初の行に id を付ける
      for (const x of hist) x.dataset.parent = g.key;
      if (hist[0]) hist[0].id = histId;
      return [groupRow, ...hist];
    });

    const removed = diffMasterDoc(doc).removed;
    const csv = csvEdit[fileId];
    // 行が取り込みで決まるファイル（案件。§80）は、行の追加・削除と CSV での編集をさせない。
    // メンバーも社員番号・氏名を CSV で書き換えさせないため CSV での編集は無し（§81）
    const fixedRows = !!def.editableColumns;
    const csvBlocked = fileId === "members" || fixedRows;
    // 未設定・仮の値の数（§103）。0 件の種類は出さない（選んでいるものは 0 件でも出して外せるようにする）
    const unsetChips = Object.entries(unsetDefs)
      .map(([key, test]) => {
        const n = groupsOf(fileId).filter((g) => unsetHit(g, test)).length;
        if (n === 0 && f.unset !== key) return null;
        const on = f.unset === key;
        return html`<button type="button" class=${`yn-btn yn-btn-sm yn-me-unset${on ? " is-on" : ""}`} aria-pressed=${on ? "true" : "false"} data-fk=${`unset:${fileId}:${key}`} onclick=${() => {
          f.unset = on ? null : key;
          renderPanel();
          focusKey(`unset:${fileId}:${key}`);
        }}>${T.masters.unsetFilters[key]} <span class="num">${integer(n)}</span></button>`;
      })
      .filter(Boolean);
    const tableBody = html`<div class="yn-me-toolbar">
        ${fixedRows && !def.addable ? null : html`<button type="button" class="yn-btn yn-btn-primary" data-fk=${`add:${fileId}`} disabled=${!editable} onclick=${() => (fileId === "contracts" ? openOfficialPick(`add:${fileId}`) : openRowDialog({ fileId, mode: "add", focus: `add:${fileId}` }))}>${addLabel}</button>`}
        ${search}
        <label class="yn-toggle-chip" for=${`yn-me-changed-${fileId}`}>${changedOnly}<span>${T.masters.onlyChanged}</span></label>
        ${showLeft ? html`<label class="yn-toggle-chip" for=${`yn-me-left-${fileId}`} title=${T.masters.showLeftTitle}>${showLeft}<span>${T.members.chipShowLeft}</span></label>` : null}
        ${unsetChips}
        <span class="yn-table-count" aria-live="polite">${fmt(T.ledger.count, { n: integer(groups.length), total: integer(groupsOf(fileId).length), unit: T.ledger.unit[fileId] })}</span>${clearCols}${colsBtn}
      </div>
      <div class="yn-table-wrap yn-me-table-wrap" tabindex="0" role="region" aria-label=${fmt(T.masters.tableAria, { file: def.label })}>
        <table class="yn-table yn-table-compact yn-me-table yn-me-ledger" onmouseover=${clippedTitle}>
          <caption class="visually-hidden">${fmt(T.ledger.caption, { file: def.label, path: meta.path })}</caption>
          <thead><tr>
            <th scope="col" class=${`has-filter${f.cols.__lead ? " is-filtered" : ""}`} aria-sort=${ariaSort("__lead")}>${headCell("__lead", leadLabel, null)}${ledgerColResizer(fileId, "__lead", leadLabel)}</th>
            ${columns.map((c) => html`<th scope="col" class=${`${isNum(c) ? "num " : ""}has-filter${f.cols[c.name] ? " is-filtered" : ""}`} aria-sort=${ariaSort(c.name)}>${headCell(c.name, c.label, null)}${ledgerColResizer(fileId, c.name, c.label)}</th>`)}
            ${isList ? null : html`<th scope="col"><span class="yn-me-th">${T.ledger.colHistory}</span>${ledgerColResizer(fileId, "__hist", T.ledger.colHistory)}</th>`}
            <th scope="col">${T.columns.status}</th>
            <th scope="col">${T.masters.colActions}</th>
          </tr></thead>
          <tbody>${rowsHtml.length ? rowsHtml : html`<tr class="yn-table-empty"><td colspan=${colCount}>${doc.rows.length === 0 ? (addLabel ? fmt(T.ledger.empty, { add: addLabel.replace("＋ ", "") }) : T.masters.noRows) : T.masters.noMatchRows}</td></tr>`}</tbody>
        </table>
      </div>
      ${removedList(fileId, removed, def.columns.filter((c) => doc.header.includes(c.name)))}`;
    parts.panel.replaceChildren(html`<section id="yn-me-panel" class="yn-me-panel" role="tabpanel" aria-labelledby=${`yn-me-tab-${fileId}`}>
      <div class="yn-me-panel-head">
        <div>
          <div class="yn-title-with-tip"><h2 class="yn-section-title">${def.label}${csv.on && !csvBlocked ? html`<span class="yn-me-path"> ${meta.path}</span>` : null}</h2>${infoTip(
            html`<span class="yn-me-help"><strong>${T.masters.helpWhat}</strong> ${help.what}</span><span class="yn-me-help"><strong>${T.masters.helpEffect}</strong> ${help.effect}</span><span class="yn-me-help"><strong>${T.masters.helpHowto}</strong> ${help.howto}</span>`,
            { label: fmt(T.layout.aboutSection, { title: def.label }), guide: guideHref(def.label), title: def.label },
          )}</div>
        </div>
      </div>
      ${notes.map((n) => html`<p class="yn-note yn-note-warn">${n}</p>`)}
      ${csvBlocked ? null : modeSwitch(fileId, () => renderPanel())}
      ${csv.on && !csvBlocked ? renderCsvEditor(fileId) : tableBody}
    </section>`);
    // 開いている絞り込みの吹き出しを、描き直した見出しのボタンに付け直す
    for (const c of fcols) pop.rebind(c.key, parts.panel.querySelector(`.yn-filter-btn[data-fcol="${c.key}"]`));
    // 決めた列幅をあてる（列見出しの右端をドラッグして変えたもの）
    const ledger = parts.panel.querySelector("table.yn-me-ledger");
    if (ledger) {
      const ws = ledgerWidths(fileId);
      ["__lead", ...columns.map((c) => c.name), ...(isList ? [] : ["__hist"])].forEach((k, i) => ws[k] != null && sizeLedgerColumn(ledger, i, ws[k]));
    }
  }

  /**
   * 環境の設定（§175。data/settings.csv）: 表ではなく項目ごとの入力欄。1 行 = 1 項目（key,value）。
   * 欄を離れたときに文書へ書き、保存（申請 → 承認）はほかのタブと同じ
   */
  function drawSettingsPanel() {
    const fileId = "settings";
    const def = MASTER_FILES[fileId];
    const doc = docs[fileId];
    const help = FILE_HELP[fileId];
    const editable = !(locked || pendingDraft);
    const issues = validation.byRow[fileId];
    const L = T.siteSettings;
    // 同じ項目が 2 行以上なら後の行（読み込みと同じ）
    const rowIn = (d, key) => [...d.rows].reverse().find((r) => cellOf(d, r, "key").trim() === key) ?? null;
    const rowOf = (key) => rowIn(doc, key);
    const valueOf = (key) => {
      const r = rowOf(key);
      return r ? cellOf(doc, r, "value") : "";
    };
    function setValue(key, value, render = true) {
      const doc = docs[fileId]; // 後で書くときは、その間に変わった最新の文書に
      const r = rowIn(doc, key);
      const now = r ? cellOf(doc, r, "value") : "";
      if (now === value) return;
      let next;
      if (r) next = value === "" && rowState(doc, r) === "added" ? deleteRow(doc, r.id) : updateRow(doc, r.id, { value });
      else if (value !== "") next = addRow(doc, { key, value }).doc;
      else return;
      commit(fileId, next, render ? `setting:${key}` : null, { render });
    }
    const unitNow = config.configDefaultUnit ?? config.currency?.defaultUnit;
    const unitName = (u) => L.units[u] ?? u;
    const field = (key, control, extra = null) => {
      const r = rowOf(key);
      const st = r ? rowState(doc, r) : "unchanged";
      const list = r ? (issues[r.id] ?? []) : [];
      return html`<div class=${`yn-me-setting${st !== "unchanged" ? " is-changed" : ""}`}>
        <label class="yn-me-setting-label" for=${`yn-me-setting-${key}`}>${L.fields[key]}</label>${st !== "unchanged" ? html`<span class="yn-me-setting-state">${stateChips(st === "changed" ? 1 : 0, st === "added" ? 1 : 0, 0)}</span>` : null}
        ${control}
        ${list.map((i) => html`<p class=${`yn-me-setting-issue is-${i.severity}`} role="note">${i.message.replace(/^settings\.csv: /, "")}</p>`)}
        ${extra}
      </div>`;
    };
    // マウスで別の欄・ボタンを押して欄を離れたときは、値はすぐ文書に書き（押した「保存」にも入る）、
    // 描き直しだけ押した操作が終わってからにする（押した先を消さない・フォーカスを戻さない）
    const onChange = (key) => (e) => {
      const v = key === "links" ? e.currentTarget.value.replace(/\r\n/g, "\n").replace(/\s+$/, "") : e.currentTarget.value.trim();
      write(key, v);
    };
    function write(key, v) {
      if (!settingsPointer.down) return setValue(key, v);
      setValue(key, v, false);
      document.addEventListener("pointerup", () => setTimeout(() => renderAll(), 0), { once: true, capture: true });
    }
    const urlInput = html`<input type="url" class="yn-input" id="yn-me-setting-worklog_entry_url" data-fk="setting:worklog_entry_url" inputmode="url" placeholder="https://" value=${valueOf("worklog_entry_url")} disabled=${!editable} onchange=${onChange("worklog_entry_url")}>`;
    const linksInput = html`<textarea class="yn-input" id="yn-me-setting-links" data-fk="setting:links" rows="4" placeholder=${L.linksPlaceholder} disabled=${!editable} onchange=${onChange("links")}></textarea>`;
    linksInput.value = valueOf("links");
    const unitValue = valueOf("default_unit");
    const unitSelect = html`<select class="yn-input" id="yn-me-setting-default_unit" data-fk="setting:default_unit" disabled=${!editable} onchange=${onChange("default_unit")}>
      <option value="" selected=${unitValue === ""}>${fmt(L.unitFromConfig, { unit: unitName(unitNow) })}</option>
      ${["yen", "thousandYen", "millionYen"].map((u) => html`<option value=${u} selected=${unitValue === u}>${unitName(u)}</option>`)}
    </select>`;
    // 確認が必要な実績を通知する期間（§188）。選ぶだけ（読めない値を入れられないように）
    // CSV で「06」「１２」と書いた値も、読める月数ならその月を選んだ状態で出す（既定のままに見せない）
    const noticeRaw = valueOf("notice_months");
    const noticeParsed = parseNoticeMonths(noticeRaw);
    // 「今月＋確定前の前月」（§197）は closing（大文字・全角で書いた値もこれを選んだ状態に）
    const noticeClosing = isNoticeUntilClosing(noticeRaw);
    const noticeValue = noticeParsed !== null ? String(noticeParsed) : noticeClosing ? NOTICE_UNTIL_CLOSING : noticeRaw;
    const noticeSelect = html`<select class="yn-input" id="yn-me-setting-notice_months" data-fk="setting:notice_months" disabled=${!editable} onchange=${onChange("notice_months")}>
      <option value="" selected=${noticeValue === ""}>${fmt(L.noticeMonthsDefault, { n: NOTICE_MONTHS })}</option>
      <option value=${NOTICE_UNTIL_CLOSING} selected=${noticeValue === NOTICE_UNTIL_CLOSING}>${L.noticeUntilClosing}</option>
      ${Array.from({ length: NOTICE_MONTHS_MAX - NOTICE_MONTHS_MIN + 1 }, (_, i) => String(NOTICE_MONTHS_MIN + i)).map((n) => html`<option value=${n} selected=${noticeValue === n}>${fmt(L.noticeMonthsOption, { n })}</option>`)}
      ${noticeValue !== "" && noticeParsed === null && !noticeClosing ? html`<option value=${noticeValue} selected>${noticeValue}</option>` : null}
    </select>`;
    // 1 日の実働時間（§183）: 「7:45」も 7.75 にして書く。過去の月の計画が変わるので、変わるときは確かめてから書く
    const hoursNow = config.configHoursPerBusinessDay ?? config.hoursPerBusinessDay;
    const onDayHours = (e) => {
      const raw = e.currentTarget.value.trim();
      const n = parseDayHours(raw);
      const v = n === null ? raw : String(Math.round(n * 10000) / 10000);
      const r = rowOf("hours_per_business_day");
      const now = r ? cellOf(doc, r, "value") : "";
      if (v === now) {
        dayHoursPending = null;
        return renderAll();
      }
      const next = r ? (v === "" && rowState(doc, r) === "added" ? deleteRow(doc, r.id) : updateRow(doc, r.id, { value: v })) : v !== "" ? addRow(doc, { key: "hours_per_business_day", value: v }).doc : doc;
      const impact = impactBetween(doc, next, range, impactContext());
      // 読めない値は計算に使わない（確認要求を欄の下に出す）ので確かめずに書く
      if (impact.months.length === 0 || (n === null && v !== "")) {
        dayHoursPending = null;
        return write("hours_per_business_day", v);
      }
      dayHoursPending = { value: v, impact };
      const later = () => {
        renderAll();
        focusKey("setting:hours_per_business_day:apply");
      };
      if (!settingsPointer.down) return later();
      document.addEventListener("pointerup", () => setTimeout(later, 0), { once: true, capture: true });
    };
    const hoursInput = html`<input type="text" class="yn-input" id="yn-me-setting-hours_per_business_day" data-fk="setting:hours_per_business_day" inputmode="decimal" autocomplete="off" placeholder=${fmt(L.hoursFromConfig, { hours: decimal(hoursNow, 4) })} value=${dayHoursPending ? dayHoursPending.value : valueOf("hours_per_business_day")} disabled=${!editable} onchange=${onDayHours}>`;
    const hoursConfirm = dayHoursPending && editable
      ? html`<div class="yn-me-setting-confirm">${impactNote("settings", dayHoursPending.impact, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) }))}<div class="yn-me-setting-actions"><button type="button" class="yn-btn yn-btn-primary yn-btn-sm" data-fk="setting:hours_per_business_day:apply" onclick=${() => {
          const v = dayHoursPending.value;
          dayHoursPending = null;
          setValue("hours_per_business_day", v);
          focusKey("setting:hours_per_business_day");
        }}>${fmt(T.masters.applyWithImpact, { n: dayHoursPending.impact.months.length })}</button><button type="button" class="yn-btn yn-btn-sm" data-fk="setting:hours_per_business_day:cancel" onclick=${() => {
          dayHoursPending = null;
          renderAll();
          focusKey("setting:hours_per_business_day");
        }}>${T.masters.cancel}</button></div></div>`
      : null;
    // 選ぶ欄（§189）: CSV に「03」「３」と書いた値も、読める値ならその値を選んだ状態で出す。読めない値はそのまま 1 つ足して出す（確認要求は欄の下）
    // 選択肢に無いが読める値（CSV に書いた 25% など）も、その値の名前で 1 つ足して選んだ状態にする（既定に戻して見せない）
    const choice = (key, parse, toValue, defaultLabel, options, labelOf) => {
      const raw = valueOf(key);
      const parsed = parse(raw);
      const value = parsed !== null ? toValue(parsed) : raw;
      const extra = value !== "" && !options.some(([v]) => v === value) ? [[value, parsed !== null ? labelOf(value) : value]] : [];
      return html`<select class="yn-input" id=${`yn-me-setting-${key}`} data-fk=${`setting:${key}`} disabled=${!editable} onchange=${onChange(key)}>
        <option value="" selected=${value === ""}>${defaultLabel}</option>
        ${options.map(([v, label]) => html`<option value=${v} selected=${value === v}>${label}</option>`)}
        ${extra.map(([v, label]) => html`<option value=${v} selected>${label}</option>`)}
      </select>`;
    };
    // 数の欄（§189）: 読める値は数にそろえて書く（「１６０」→ 160）。読めない値はそのまま書き、確認要求を欄の下に出す
    const onNumber = (key, parse) => (e) => {
      const raw = e.currentTarget.value.trim();
      const n = parse(raw);
      write(key, n === null ? raw : String(Math.round(n * 10000) / 10000));
    };
    const numberInput = (key, parse, placeholder) =>
      html`<input type="text" class="yn-input" id=${`yn-me-setting-${key}`} data-fk=${`setting:${key}`} inputmode="decimal" autocomplete="off" placeholder=${placeholder} value=${valueOf(key)} disabled=${!editable} onchange=${onNumber(key, parse)}>`;
    const stdNow = config.configStandardHoursPerMonth ?? config.standardHoursPerMonth;
    const stdInput = numberInput("standard_hours_per_month", parseStandardHours, fmt(L.hoursFromConfig, { hours: decimal(stdNow, 4) }));
    const closingNow = config.configClosingBusinessDay ?? config.closingBusinessDay;
    const closingDays = Array.from({ length: CLOSING_DAY_MAX - CLOSING_DAY_MIN + 1 }, (_, i) => String(CLOSING_DAY_MIN + i));
    const closingSelect = choice("closing_business_day", parseClosingDay, String, fmt(L.closingFromConfig, { n: closingNow }), closingDays.map((n) => [n, fmt(L.closingOption, { n })]), (n) => fmt(L.closingOption, { n }));
    const gapRatioSelect = choice("plan_gap_ratio", parseGapPercent, (r) => String(Math.round(r * 100)), fmt(L.gapRatioDefault, { n: Math.round(PLAN_GAP_RATIO * 100) }), PLAN_GAP_PERCENTS.map((n) => [String(n), fmt(L.gapRatioOption, { n })]), (n) => fmt(L.gapRatioOption, { n }));
    const gapHoursInput = numberInput("plan_gap_min_hours", parseGapHours, fmt(L.gapHoursDefault, { hours: PLAN_GAP_MIN_HOURS }));
    parts.panel.replaceChildren(html`<section id="yn-me-panel" class="yn-me-panel" role="tabpanel" aria-labelledby=${`yn-me-tab-${fileId}`}>
      <div class="yn-me-panel-head">
        <div>
          <div class="yn-title-with-tip"><h2 class="yn-section-title">${def.label}</h2>${infoTip(
            html`<span class="yn-me-help"><strong>${T.masters.helpWhat}</strong> ${help.what}</span><span class="yn-me-help"><strong>${T.masters.helpEffect}</strong> ${help.effect}</span><span class="yn-me-help"><strong>${T.masters.helpHowto}</strong> ${help.howto}</span>`,
            { label: fmt(T.layout.aboutSection, { title: def.label }), guide: guideHref(def.label), title: def.label },
          )}</div>
        </div>
      </div>
      ${modeSwitch(fileId, () => renderPanel())}
      <div class="yn-me-settings">
        ${field("worklog_entry_url", urlInput)}
        ${field("links", linksInput)}
        ${field("default_unit", unitSelect)}
        ${field("hours_per_business_day", hoursInput, hoursConfirm)}
        ${field("notice_months", noticeSelect)}
        ${field("standard_hours_per_month", stdInput)}
        ${field("closing_business_day", closingSelect)}
        ${field("plan_gap_ratio", gapRatioSelect)}
        ${field("plan_gap_min_hours", gapHoursInput)}
      </div>
    </section>`);
  }

  /** 対象の最新の履歴の行（「＋ 変更」はこれを写して適用開始月を翌月にする） */
  function latestRowOf(g, rowById) {
    const valid = g.entries.filter((e) => /^\d{4}-\d{2}$/.test(e.from));
    return rowById.get((valid[valid.length - 1] ?? g.entries[g.entries.length - 1]).rowId);
  }

  /** 削除した行（元に戻せる） */
  function removedList(fileId, removed, cols) {
    if (!removed.length) return null;
    return html`<div class="yn-me-removed"><h3 class="yn-me-subtitle">${T.masters.removedTitle}${integer(removed.length)}${T.masters.countSuffixParen}</h3><ul>${removed.map(
      (r) => html`<li><span class="yn-chip yn-chip-neutral">${T.masters.removedChip}</span> <span class="yn-me-removed-text">${cols.map((c) => displayValue(fileId, c.name, (r.before[c.name] ?? "").trim())).join(" ・ ")}</span> <button type="button" class="yn-btn yn-btn-sm" data-fk=${`restore:${r.rowId}`} disabled=${locked || !!pendingDraft} onclick=${() => commit(fileId, restoreRow(docs[fileId], r.rowId), `edit:${r.rowId}`)}>${T.masters.undoDelete}</button></li>`,
    )}</ul></div>`;
  }

  /** 表で編集／CSV で編集 の切替（rerender で描き直す） */
  function modeSwitch(fileId, rerender) {
    const csv = csvEdit[fileId];
    const btn = (on, label) =>
      html`<button type="button" class="yn-seg-btn" aria-pressed=${String(csv.on === on)} data-fk=${`csvmode:${fileId}:${on ? "csv" : "table"}`} onclick=${() => {
        csv.on = on;
        rerender();
        focusKey(on ? `csv:text:${fileId}` : `csvmode:${fileId}:table`);
      }}>${label}</button>`;
    return html`<div class="yn-title-with-tip yn-me-editmode-row"><div class="yn-seg yn-me-editmode" role="group" aria-label=${T.csvEdit.modeLabel}>${btn(false, T.csvEdit.modeTable)}${btn(true, T.csvEdit.modeCsv)}</div>${infoTip(T.csvEdit.lead, { label: T.csvEdit.tipLabel, guide: guideHref("CSV 編集") })}</div>`;
  }

  // ---- CSV で直接編集（§25） ---------------------------------------------------
  function renderCsvEditor(fileId) {
    const def = MASTER_FILES[fileId];
    const csv = csvEdit[fileId];
    const current = serializeMasterDoc(docs[fileId]).text;
    const text = csv.text ?? current;
    const disabled = locked || !!pendingDraft;
    const lines = text.split("\n").length;
    const area = html`<textarea id=${`yn-me-csv-${fileId}`} class="yn-input yn-me-csv-text" rows=${Math.min(24, Math.max(8, lines + 1))} spellcheck="false" wrap="off" autocomplete="off" aria-describedby=${`yn-me-csv-lead-${fileId} yn-me-csv-status-${fileId}`} readonly=${disabled}></textarea>`;
    area.value = text;
    area.dataset.fk = `csv:text:${fileId}`;
    const status = html`<span class="yn-me-small" id=${`yn-me-csv-status-${fileId}`} aria-live="polite"></span>`;
    const pendingText = () => (csv.text !== null && csv.text !== serializeMasterDoc(docs[fileId]).text ? T.csvEdit.unapplied : "");
    status.textContent = pendingText();
    area.addEventListener("input", () => {
      csv.text = area.value;
      csv.result = null;
      status.textContent = pendingText();
      resultSlot.replaceChildren();
    });
    const apply = () => {
      const r = docFromCsvText(docs[fileId], area.value);
      if (!r.doc) {
        csv.text = area.value;
        csv.result = { errors: r.errors };
        renderPanel();
        focusKey(`csv:result:${fileId}`);
        return;
      }
      csv.text = null;
      csv.result = { stats: r.stats, tsv: r.delimiter === "\t" };
      commit(fileId, r.doc, `csv:result:${fileId}`);
    };
    area.addEventListener("keydown", (e) => {
      // Ctrl/⌘ + Enter で反映
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        apply();
      }
    });
    const res = csv.result;
    const resultSlot = html`<div class="yn-me-csv-result"></div>`;
    if (res?.errors) {
      resultSlot.append(html`<div class="yn-me-outcome is-error" role="alert" tabindex="-1" data-fk=${`csv:result:${fileId}`}>
        <p class="yn-me-outcome-title"><span aria-hidden="true">!</span> ${T.csvEdit.errorsTitle}</p>
        <ul>${res.errors.map((e) => html`<li>${e.line ? fmt(T.csvEdit.lineN, { line: e.line }) : ""}${e.message}</li>`)}</ul>
      </div>`);
    } else if (res?.stats) {
      const st = res.stats;
      resultSlot.append(html`<div class="yn-me-outcome is-ok" role="status" tabindex="-1" data-fk=${`csv:result:${fileId}`}>
        <p>${st.added + st.changed + st.removed === 0 ? T.csvEdit.noChange : fmt(T.csvEdit.applied, { added: integer(st.added), changed: integer(st.changed), removed: integer(st.removed) })}${res.tsv ? ` ${T.csvEdit.tsvNote}` : ""}</p>
      </div>`);
    }
    return html`<div class="yn-me-csv">
      <p class=${disabled ? "yn-me-small" : "visually-hidden"} id=${`yn-me-csv-lead-${fileId}`}>${disabled ? T.csvEdit.lockedNote : T.csvEdit.lead}</p>
      <label class="visually-hidden" for=${`yn-me-csv-${fileId}`}>${fmt(T.csvEdit.textareaLabel, { file: def.label })}</label>
      ${area}
      <p class="yn-me-actions">
        <button type="button" class="yn-btn yn-btn-primary" data-fk=${`csv:apply:${fileId}`} disabled=${disabled} onclick=${apply}>${T.csvEdit.apply}</button>
        <button type="button" class="yn-btn" data-fk=${`csv:reset:${fileId}`} disabled=${disabled} onclick=${() => {
          csv.text = null;
          csv.result = null;
          renderPanel();
          focusKey(`csv:text:${fileId}`);
        }}>${T.csvEdit.reset}</button>
        ${status}
      </p>
      ${resultSlot}
    </div>`;
  }

  // ---- リソース計画（§23・§36） ----------------------------------------------------
  /** 契約 → 案件（顧客 × 案件名）。ファイルに無い契約は "c:<ID>" の案件として扱う */
  function projectOfContract(contractId) {
    const c = cIndex().byId.get(contractId);
    if (!c) return { key: `c:${contractId}`, label: fmt(T.masters.unknownContractValue, { id: contractId }), sub: "", contracts: [{ contractId, startMonth: "0000-01", endMonth: "9999-12" }] };
    const key = projectKey(c.customer, c.project);
    return { key, label: c.project || c.customer, sub: c.project ? c.customer : "", contracts: cIndex().projects.get(key)?.contracts ?? [] };
  }
  /** メンバーの期間付きの行（アサイン or 契約外予定）。value は数値（数値でなければ NaN） */
  function memberPeriodRows(fileId, memberId, doc = docs[fileId]) {
    const vcol = MASTER_FILES[fileId].valueColumn;
    return doc.rows
      .filter((r) => cellOf(doc, r, "member_id") === memberId)
      .map((r) => {
        const text = cellOf(doc, r, vcol);
        return { rowId: r.id, contractId: fileId === "assignments" ? cellOf(doc, r, "contract_id") : "", type: fileId === "outside" ? cellOf(doc, r, "type") : "", startMonth: cellOf(doc, r, "start_month"), endMonth: cellOf(doc, r, "end_month"), startDate: cellOf(doc, r, "start_date"), endDate: cellOf(doc, r, "end_date"), value: text === "" ? Number.NaN : parseNumberCell(text), text };
      });
  }
  /**
   * その人のその月に計画のある作業が 1 つだけならその作業（案件 or 運用保守以外の種別）。0 件・2 件以上は null。
   * 人の行のワンクリック調整（§173）で、どの作業を増減するかを決める
   */
  function singleWorkAt(memberId, m) {
    const works = new Map();
    for (const x of memberPeriodRows("assignments", memberId)) {
      if (x.startMonth > m || m > x.endMonth || !(x.value > 0)) continue;
      const key = projectOfContract(x.contractId).key;
      works.set(`p:${key}`, { kind: "project", key });
    }
    for (const x of memberPeriodRows("outside", memberId)) {
      if (x.startMonth > m || m > x.endMonth || !(x.value > 0)) continue;
      works.set(`o:${typeKey(x.type)}`, { kind: "outside", type: x.type });
    }
    return works.size === 1 ? [...works.values()][0] : null;
  }
  /** 上限の人月の表示（1.0 はそのまま、月の途中で在籍が変わる月は 0.50 など） */
  const capText = (limit) => (Math.abs(limit - 1) < 1e-9 ? "1.0" : pm(limit));
  /** 対象（案件 or 契約外予定の種別）の行。target = { kind: "project", key } | { kind: "outside", type } */
  function targetRows(memberId, target) {
    if (target.kind === "outside") return memberPeriodRows("outside", memberId).filter((x) => sameType(x.type, target.type ?? ""));
    return memberPeriodRows("assignments", memberId).filter((x) => projectOfContract(x.contractId).key === target.key);
  }
  const targetFile = (target) => (target.kind === "outside" ? "outside" : "assignments");
  const targetId = (target) => (target.kind === "outside" ? `o:${target.type ?? ""}` : `p:${target.key}`);
  /** 種別の比較（全角半角・大文字小文字・前後の空白を区別しない） */
  const typeKey = (t) => String(t ?? "").normalize("NFKC").trim().toLowerCase();
  const sameType = (a, b) => typeKey(a) === typeKey(b);
  /** 契約外の種別の表示名（空 = 「契約外予定」） */
  const outsideLabel = (type) => (type ? type : T.masterFiles.outside);
  /**
   * その人の運用保守以外の種別: 表示中の期間に計画（月の不正な行も）か実績がある種別だけ（2026-10-31 依頼者「全員が全部やるわけじゃない」）。
   * 並びは分類表の順、分類表に無い種別はその後。ほかの種別はセルの「作業を追加」から足す
   */
  function memberOutsideTypes(oRows, memberId, months = plan.months) {
    const first = months[0];
    const last = months[months.length - 1];
    const ym = /^\d{4}-\d{2}$/;
    // 保存済みの行も見る（編集中に消しても、保存するまでは行を残して履歴から戻せるように）
    const doc = docs.outside;
    const saved = Object.values(doc.originals)
      .filter((o) => cellOf(doc, o, "member_id") === memberId)
      .map((o) => ({ type: cellOf(doc, o, "type"), startMonth: cellOf(doc, o, "start_month"), endMonth: cellOf(doc, o, "end_month") }));
    const planned = [...oRows, ...saved].filter((x) => !ym.test(x.startMonth) || !ym.test(x.endMonth) || (x.startMonth <= last && x.endMonth >= first)).map((x) => x.type);
    const actual = [];
    for (const [month, type] of outsideActuals.get(memberId) ?? []) if (month >= first && month <= last) actual.push(type);
    const used = [...planned, ...actual];
    const list = [];
    for (const t of [...outsideTypeList, ...used]) if (used.some((u) => sameType(u, t)) && !list.some((x) => sameType(x, t))) list.push(t);
    return list;
  }
  /** 期間を契約へ割り当てる（契約外予定は 1 区間） */
  function targetSegments(target) {
    if (target.kind === "outside") return (from, to) => [{ contractId: "", startMonth: from, endMonth: to }];
    if (target.key.startsWith("c:")) return (from, to) => [{ contractId: target.key.slice(2), startMonth: from, endMonth: to }];
    const p = cIndex().projects.get(target.key);
    return (from, to, dates) => (p ? contractSegments(p.contracts, from, to, dates) : []);
  }
  /** 対象の名前（案件名、または「契約外予定」） */
  function targetLabel(target) {
    if (target.kind === "outside") return outsideLabel(target.type);
    if (target.key.startsWith("c:")) return fmt(T.masters.unknownContractValue, { id: target.key.slice(2) });
    const p = cIndex().projects.get(target.key);
    return p ? p.project || p.customer : target.key;
  }

  /**
   * 対象の期間 [from, to] の人月を value にした文書（§36）。変更が無ければ doc: null。重なりなどで決められなければ error
   */
  function rangeEditDoc(baseDoc, memberId, target, from, to, value, dates = null) {
    const fileId = targetFile(target);
    const vcol = MASTER_FILES[fileId].valueColumn;
    const rows = targetRows(memberId, target).map((x) => ({ id: x.rowId, contractId: x.contractId, startMonth: x.startMonth, endMonth: x.endMonth, startDate: x.startDate, endDate: x.endDate, value: x.text }));
    const res = replaceRange(rows, from, to, value, targetSegments(target), dates ?? undefined);
    if (!res.ok) return { error: res.reason === "overlap" ? T.planEdit.overlapError : T.planEdit.rangeError };
    const e = res.edit;
    if (e.updates.size + e.deletes.length + e.adds.length === 0) return { doc: null };
    let doc = withDateColumns(baseDoc, [...e.updates.values(), ...e.adds]);
    for (const [id, u] of e.updates) doc = updateRow(doc, id, { ...(fileId === "assignments" ? { contract_id: u.contractId } : {}), start_month: u.startMonth, end_month: u.endMonth, start_date: u.startDate, end_date: u.endDate, [vcol]: u.value });
    for (const id of e.deletes) doc = deleteRow(doc, id);
    for (const a of e.adds) doc = addRow(doc, { member_id: memberId, ...(fileId === "assignments" ? { contract_id: a.contractId } : { type: target.type ?? "" }), start_month: a.startMonth, end_month: a.endMonth, start_date: a.startDate, end_date: a.endDate, [vcol]: a.value }).doc;
    return { doc };
  }
  /** 開始日・終了日（§123）を書く行があれば、列の無いファイルの見出しに足す */
  function withDateColumns(doc, pieces) {
    let d = doc;
    if (pieces.some((p) => (p.startDate ?? "") !== "")) d = withColumn(d, "start_date");
    if (pieces.some((p) => (p.endDate ?? "") !== "")) d = withColumn(d, "end_date");
    return d;
  }

  // ---- 先の作業時間を取り込む（§192） ------------------------------------------
  /** h() で作った要素にイベントを付けて返す */
  const listen = (el, type, fn) => {
    el.addEventListener(type, fn);
    return el;
  };
  /**
   * 表示中の組織の人の、計画より多く作業時間が登録された人 × 案件 × 月（今月以降）。
   * 案件ごとにまとめ（月の途中で契約が切り替わる案件は合わせる）、今の計画（編集中のデータ）と比べて多いときだけ出す（下げない）。
   * その月に同じ案件の行が 2 つ以上ある（どの行を増やすか決まらない。§173 と同じ）・人月が読めない行は出さない
   */
  function futureProposals(memberIds) {
    if (!futureWork?.length || !memberIds.length) return [];
    const order = new Map(memberIds.map((id, i) => [id, i]));
    const hol = holidayCache().set;
    const acc = new Map();
    for (const f of futureWork) {
      if (!order.has(f.memberId) || f.month < asOfMonth) continue;
      const p = projectOfContract(f.contractId);
      if (p.key.startsWith("c:")) continue;
      const k = `${f.memberId}|${p.key}|${f.month}`;
      let x = acc.get(k);
      if (!x) acc.set(k, (x = { memberId: f.memberId, key: p.key, label: p.label, sub: p.sub, month: f.month, hours: 0, future: false }));
      x.hours += f.hours;
      // 先の日付の分があるかは案件ごとに見る（月の途中で契約が切り替わる案件は、前の契約の今日までの分も合わせて数える）
      if (f.future !== false) x.future = true;
    }
    const out = [];
    for (const x of acc.values()) {
      if (!x.future) continue;
      const rows = memberPeriodRows("assignments", x.memberId).filter((r) => projectOfContract(r.contractId).key === x.key && r.startMonth <= x.month && x.month <= r.endMonth);
      if (rows.length > 1) continue;
      let current = 0;
      let share = 0;
      if (rows.length === 1) {
        const r = rows[0];
        if (r.text.trim() !== "" && !Number.isFinite(r.value)) continue;
        current = Number.isFinite(r.value) ? r.value : 0;
        share = periodShareAt(r, x.month, hol);
      } else {
        const p = cIndex().projects.get(x.key);
        if (!p || !contractsCover(p.contracts, x.month, x.month)) continue;
        for (const sg of contractSegments(p.contracts, x.month, x.month)) share += periodShareAt(sg, x.month, hol);
      }
      const monthHours = hoursOfMonth(x.month);
      const next = raisedAllocation(current, share, x.hours, monthHours);
      if (next === null) continue;
      out.push({ ...x, id: `${x.memberId}|${x.key}|${x.month}`, current: current * share, after: next * share, next, planned: x.hours / monthHours });
    }
    // 並び: 人（表と同じ順）→ 月（古い順）→ 案件名
    return out.sort((a, b) => order.get(a.memberId) - order.get(b.memberId) || compareText(a.month, b.month) || compareText(a.label, b.label) || compareText(a.key, b.key));
  }

  /** 選んだ取り込みを当てたアサインの文書（その月だけ書き換え、隣り合う同じ人月の行はまとめ直す。§31.4 と同じ） */
  function futureAppliedDoc(items) {
    let doc = docs.assignments;
    const touched = new Map();
    const touch = (memberId, contractId) => (touched.get(memberId) ?? touched.set(memberId, new Set()).get(memberId)).add(contractId);
    for (const x of items) {
      const value = String(x.next);
      // 前の取り込みで行が分かれていることがあるので、毎回いまの文書から探す
      const rows = memberPeriodRows("assignments", x.memberId, doc).filter((r) => projectOfContract(r.contractId).key === x.key && r.startMonth <= x.month && x.month <= r.endMonth);
      if (rows.length > 1) continue;
      if (rows.length === 1) {
        const a = rows[0];
        const pieces = editMonthAllocation({ startMonth: a.startMonth, endMonth: a.endMonth, startDate: a.startDate ?? "", endDate: a.endDate ?? "", allocation: a.text }, x.month, value, "month");
        doc = withDateColumns(doc, pieces);
        doc = updateRow(doc, a.rowId, { start_month: pieces[0].startMonth, end_month: pieces[0].endMonth, start_date: pieces[0].startDate ?? "", end_date: pieces[0].endDate ?? "", allocation: pieces[0].allocation });
        for (const pc of pieces.slice(1)) doc = addRow(doc, { member_id: x.memberId, contract_id: a.contractId, start_month: pc.startMonth, end_month: pc.endMonth, start_date: pc.startDate ?? "", end_date: pc.endDate ?? "", allocation: pc.allocation }).doc;
        touch(x.memberId, a.contractId);
      } else {
        const p = cIndex().projects.get(x.key);
        const segs = p ? contractSegments(p.contracts, x.month, x.month) : [];
        if (segs.some((sg) => sg.startDate || sg.endDate)) doc = withDateColumns(doc, segs);
        for (const sg of segs) {
          doc = addRow(doc, { member_id: x.memberId, contract_id: sg.contractId, start_month: sg.startMonth, end_month: sg.endMonth, ...(sg.startDate || sg.endDate ? { start_date: sg.startDate ?? "", end_date: sg.endDate ?? "" } : {}), allocation: value }).doc;
          touch(x.memberId, sg.contractId);
        }
      }
    }
    for (const [memberId, ids] of touched) {
      for (const contractId of ids) {
        const rows = doc.rows
          .filter((r) => cellOf(doc, r, "member_id") === memberId && cellOf(doc, r, "contract_id") === contractId)
          .map((r) => ({ id: r.id, startMonth: cellOf(doc, r, "start_month"), endMonth: cellOf(doc, r, "end_month"), startDate: cellOf(doc, r, "start_date"), endDate: cellOf(doc, r, "end_date"), allocation: cellOf(doc, r, "allocation") }));
        const { keep, drop } = mergeAdjacent(rows, new Set(rows.filter((r) => doc.originals[r.id]).map((r) => r.id)));
        for (const [id, period] of keep) doc = updateRow(doc, id, { start_month: period.startMonth, end_month: period.endMonth, start_date: period.startDate ?? "", end_date: period.endDate ?? "" });
        for (const id of drop) doc = deleteRow(doc, id);
      }
    }
    return doc;
  }

  /** ツールバーの「先の作業時間を取り込む（n）」。取り込めるものが無ければ出さない */
  function futureButton(memberIds, editable) {
    const items = futureProposals(memberIds);
    if (!items.length) return null;
    return listen(h("button", { type: "button", class: "yn-btn yn-me-plan-future", "data-fk": "plan:future", disabled: !editable }, fmt(T.plan.future.button, { n: integer(items.length) })), "click", () => openFutureDialog(items));
  }

  /** 取り込みの一覧（選んで「取り込む」。今月など過去の数字が変わる月があるときは確認してから） */
  function openFutureDialog(items) {
    const F = T.plan.future;
    const names = memberNames();
    const checks = new Map();
    const submit = h("button", { type: "submit", class: "yn-btn yn-btn-primary" }, F.apply);
    const note = h("div", { class: "yn-plan-future-note" });
    let pending = null;
    const update = () => {
      const n = [...checks.values()].filter((c) => c.checked).length;
      submit.disabled = n === 0;
      all.checked = n === items.length;
      all.indeterminate = n > 0 && n < items.length;
      pending = null;
      note.replaceChildren();
      submit.textContent = F.apply;
    };
    const all = listen(h("input", { type: "checkbox", checked: true, "aria-label": F.selectAll }), "change", () => {
      for (const c of checks.values()) c.checked = all.checked;
      update();
    });
    const body = items.map((x) => {
      const c = listen(h("input", { type: "checkbox", checked: true, "aria-label": fmt(F.rowAria, { name: names.get(x.memberId) || x.memberId, project: x.label, month: monthJa(x.month) }) }), "change", update);
      checks.set(x.id, c);
      return h("tr", null, [
        h("td", null, c),
        h("td", null, names.get(x.memberId) || fmt(T.masters.unknownMemberValue, { id: x.memberId })),
        h("td", { class: "yn-plan-future-project", title: x.sub ? `${x.label}（${x.sub}）` : x.label }, x.label),
        h("td", null, monthJa(x.month)),
        h("td", { class: "num" }, decimal(x.hours, 2)),
        h("td", { class: "num" }, x.current > 0 ? pm(x.current) : h("span", { class: "yn-muted" }, "—")),
        h("td", { class: "num yn-plan-future-after" }, pm(x.after)),
      ]);
    });
    const cancel = listen(h("button", { type: "button", class: "yn-btn" }, T.masters.cancel), "click", () => dialog.close());
    const form = h("form", { class: "yn-plan-future-form" }, [
      h("div", { class: "yn-table-wrap yn-plan-future-wrap" }, h("table", { class: "yn-table yn-table-compact yn-plan-future-table" }, [
        h("caption", { class: "visually-hidden" }, F.title),
        h("thead", null, h("tr", null, [
          h("th", { scope: "col" }, all),
          h("th", { scope: "col" }, F.colMember),
          h("th", { scope: "col" }, F.colProject),
          h("th", { scope: "col" }, F.colMonth),
          h("th", { scope: "col", class: "num" }, F.colHours),
          h("th", { scope: "col", class: "num" }, F.colPlan),
          h("th", { scope: "col", class: "num" }, F.colAfter),
        ])),
        h("tbody", null, body),
      ])),
      note,
      h("div", { class: "yn-me-form-foot" }, [cancel, submit]),
    ]);
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const picked = items.filter((x) => checks.get(x.id)?.checked);
      if (!picked.length) return;
      const next = pending ?? futureAppliedDoc(picked);
      if (next === docs.assignments) {
        dialog.close();
        return;
      }
      // 今月など、計算基準月までの数字が変わるときは確認してから（§31.4 と同じ）
      if (!pending) {
        const impact = impactBetween(docs.assignments, next, range, impactContext());
        if (impact.months.length) {
          pending = next;
          note.replaceChildren(impactNote("assignments", impact, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) })));
          submit.textContent = fmt(T.plan.applyWithImpact, { n: impact.months.length });
          submit.focus();
          return;
        }
      }
      returnFocusKey = "plan:future";
      dialog.close();
      for (const x of picked) plan.open.add(x.memberId);
      savePlanList();
      commit("assignments", next, "plan:future");
    });
    dialog.replaceChildren(html`<div class="yn-dialog-inner yn-plan-future-dialog">
      <header class="yn-dialog-head">
        <div class="yn-title-with-tip"><h2 id="yn-me-dialog-title" class="yn-dialog-title">${F.title}</h2>${infoTip(html`<span class="yn-me-help">${rich(F.help)}</span>`, { label: T.masters.dialogTipLabel, guide: guideHref("先の作業時間を取り込む") })}</div>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">${form}</div>
    </div>`);
    update();
    if (!dialog.open) dialog.showModal();
    submit.focus();
  }

  function renderPlanPanel() {
    if (csvEdit.assignments.on) {
      renderPlanCsv();
      return;
    }
    const src = planSources();
    const months = plan.months;
    const last = months[months.length - 1];
    const treeMonth = last < asOfMonth ? last : asOfMonth < months[0] ? months[0] : asOfMonth;
    const tree = teamTreeAt({ teams: src.teams }, treeMonth).tree;
    planTree = tree;
    const flat = flattenTeamTree(tree);
    const view = planView(src, plan.teamId, months);
    const names = memberNames();
    const tNames = teamNames();
    const unit = plan.teamId ? tree[plan.teamId] : null;
    const leaderText = (id) => (id ? names.get(id) || fmt(T.masters.unknownMemberValue, { id }) : T.plan.leaderUnset);
    const optSub = (n) => [n.level, n.leaderMemberId ? fmt(T.plan.optLeader, { name: names.get(n.leaderMemberId) || T.plan.unknownMember }).trim().replace(/^・\s*/, "") : ""].filter(Boolean).join(" ・ ");
    const fyLabel = fmt(T.plan.rangeLabel, { first: monthJa(months[0]), last: monthJa(last), n: months.length });
    const changeRange = (r, fk) => {
      applyPlanRange(r, true);
      renderPanel();
      // 表示する月で組織の人が変わるので、確認要求の畳み方も数え直す（§136）
      renderCheck();
      focusKey(fk);
    };
    const rangeOptions = planRangeOptions(asOfMonth, minMonth, plan.range);
    const monthSelect = (id, fk, value, aria, onPick) => {
      const sel = html`<select id=${id} class="yn-select yn-me-plan-month" data-fk=${fk} aria-label=${aria}>
        ${rangeOptions.map((m) => html`<option value=${m} selected=${m === value}>${monthJa(m)}</option>`)}
      </select>`;
      sel.addEventListener("change", () => changeRange(onPick(sel.value), fk));
      return sel;
    };
    const fromSel = monthSelect("yn-me-plan-from", "plan:from", plan.range.from, T.plan.rangeFrom, (v) => setPlanRangeFrom(plan.range, v));
    const toSel = monthSelect("yn-me-plan-to", "plan:to", plan.range.to, T.plan.rangeTo, (v) => setPlanRangeTo(plan.range, v));
    // 組織は数十件あるので、文字で探せる選択欄にする（組織名・種別・リーダー名で探せる。§117）
    const teamOpts = [
      { value: "", label: T.plan.allUnits },
      ...(() => {
        // 木の順（深さ優先）なので、段ごとの名前を積んで上位の名前（絞り込み中の補足）を作る
        const stack = [];
        return flat.map((n) => {
          stack.length = n.depth;
          const path = stack.join(" / ");
          stack.push(n.name);
          return { value: n.teamId, label: n.name, depth: n.depth, sub: optSub(n), path, search: path };
        });
      })(),
      ...(plan.teamId !== null && !tree[plan.teamId] ? [{ value: plan.teamId, label: `${tNames.get(plan.teamId) ?? plan.teamId}${T.plan.notInYear}` }] : []),
    ];
    const teamSel = combobox({
      id: "yn-me-plan-team",
      name: "__plan_team",
      options: teamOpts,
      value: plan.teamId ?? "",
      emptyLabel: T.plan.allUnits,
      max: Infinity,
      selectOnFocus: true,
      onChange: (v) => {
        plan.teamId = v || null;
        plan.focusMember = null;
        renderPanel();
        renderCheck();
        focusKey("plan:team");
      },
    });
    teamSel.classList.add("yn-team-combo");
    teamSel.input.dataset.fk = "plan:team";
    const defaultStart = () => {
      const next = addMonths(asOfMonth, 1);
      return next >= months[0] && next <= last ? next : months[0];
    };
    const addFor = (memberId, focus) => openRowDialog({ fileId: "assignments", mode: "add", preset: { ...(memberId ? { member_id: memberId } : {}), start_month: defaultStart(), end_month: last }, focus });
    const toggle = (memberId) => {
      if (plan.open.has(memberId)) plan.open.delete(memberId);
      else plan.open.add(memberId);
      savePlanList();
      renderPanel();
      focusKey(`plan:toggle:${memberId}`);
    };
    const toggleHist = (memberId, target) => {
      const k = `${memberId}|${targetId(target)}`;
      if (plan.hist.has(k)) plan.hist.delete(k);
      else plan.hist.add(k);
      renderPanel();
      focusKey(`plan:hist:${k}`);
    };

    /** 表示中の人をまとめて開く・閉じる（1 人でも閉じていれば「すべて開く」） */
    const expandAll = (ids) => {
      const allOpen = ids.every((id) => plan.open.has(id));
      const btn = h(
        "button",
        { type: "button", class: "yn-btn yn-btn-sm yn-me-plan-expand-all", "data-fk": "plan:expand-all", "aria-label": allOpen ? T.planEdit.collapseAllAria : T.planEdit.expandAllAria },
        h("span", { class: `yn-disc${allOpen ? " is-open" : ""}`, "aria-hidden": "true" }),
        allOpen ? T.planEdit.collapseAll : T.planEdit.expandAll,
      );
      btn.addEventListener("click", () => {
        for (const id of ids) allOpen ? plan.open.delete(id) : plan.open.add(id);
        savePlanList();
        renderPanel();
        focusKey("plan:expand-all");
      });
      return btn;
    };

    const editable = !(locked || pendingDraft);
    const inFy = (x) => /^\d{4}-\d{2}$/.test(x.startMonth) && /^\d{4}-\d{2}$/.test(x.endMonth) && x.startMonth <= last && x.endMonth >= months[0];
    const rowCounts = (fileId, rows) => {
      const doc = docs[fileId];
      const issues = validation.byRow[fileId];
      let changed = 0;
      let added = 0;
      let errors = 0;
      for (const x of rows) {
        const row = doc.rows.find((r) => r.id === x.rowId);
        const st = row ? rowState(doc, row) : "unchanged";
        if (st === "changed") changed++;
        if (st === "added") added++;
        errors += (issues[x.rowId] ?? []).filter((i) => i.severity === "error").length;
      }
      return { changed, added, errors };
    };
    const totals = months.map(() => 0);
    const outsideTotals = months.map(() => 0);
    // 月別の合計グラフ（§58）: 人数 × 1.0 人月（その月に稼働している人。不在になる日から数えない §185。入社前は数えない）と、1.0 人月を超える人の数
    const capacity = months.map(() => 0);
    const overCounts = months.map(() => 0);

    /** 人の行の月合計の色: 1.0 超は黄、0 より多く 1.0 未満は青系（§41）。0（計画なし）は色を付けない */
    const allocLevel = (v, cap = 1) => (v > cap + 1e-9 ? "over" : v > 1e-9 && v < cap - 1e-9 ? "under" : null);
    /** 人の月の上限（§119）: 在籍・不在が切り替わる日のある月は在籍の営業日の割合。稼働しない月は 1.0（不在中の計画は別の警告） */
    const limitAt = (r, i) => (r.activeMonths[i] ? r.capacity[i] : 1);
    /**
     * 計画が何も入っていない人（§116）: 表示中の今月以降で、在籍して組織に所属している月が 1 つ以上あり、そのどの月も案件・運用保守以外とも 0。
     * その月の番号を返す（該当しなければ空）。月ごとの空きで判定すると、年度の切り替わりで次の年度の計画がまだ無い全員が出てしまうので人ごと
     */
    const emptyMonthIdx = (r, monthly) => {
      const need = months.flatMap((m, i) => (m >= asOfMonth && r.planNeededMonths[i] ? [i] : []));
      return need.length > 0 && need.every((i) => monthly[i] <= 1e-9) ? need : [];
    };

    /**
     * 月のセル（クリックでその場の修正。target を渡すとその対象の欄から始める）。
     * fit = { total, limit }: その人のその月の合計と上限。マウスを載せると「編集」「合計 1.0 に」を出す（§173）
     */
    const cellButton = (r, m, v, label, focusTarget, level = null, fit = null) => {
      const fk = `plan:cell:${r.memberId}:${focusTarget ? targetId(focusTarget) : "all"}:${m}`;
      // 人 × 月の数だけ作るので html`` でなく直接作る（§107）
      const empty = level === "empty";
      const btn = h(
        "button",
        { type: "button", class: editable ? "yn-plan-cell-btn" : "yn-plan-cell-btn is-readonly", "data-fk": fk, "aria-label": fmt(empty ? T.plan.cellEmptyAria : T.plan.cellAria, { name: label, month: monthJa(m), pm: pm(v) }), "aria-haspopup": editable ? "dialog" : null },
        v > 0 ? pm(v) : empty ? T.plan.cellEmpty : h("span", { class: "yn-muted", "aria-hidden": "true" }, "—"),
      );
      const tip = () => tooltip.show(btn, cellTip(r, m));
      // 指で触れたときはボタンを出さない（編集欄の中の同じボタンを使う。§173）
      let touch = false;
      btn.addEventListener("pointerenter", (ev) => (touch = ev.pointerType === "touch"));
      btn.addEventListener("mouseenter", () => {
        tip();
        if (editable && fit && !touch) showCellActions(btn, r, m, v, label, focusTarget, fk, fit);
      });
      btn.addEventListener("mouseleave", (ev) => {
        tooltip.hide();
        if (cellActions.isFor(btn) && !cellActions.el.contains(ev.relatedTarget)) cellActions.leaveSoon();
      });
      btn.addEventListener("focus", tip);
      btn.addEventListener("blur", tooltip.hide);
      // 下書きの復元待ち・保存後は修正できない。クリックしても内訳を見せるだけ
      btn.addEventListener("click", () => {
        if (!editable) return tip();
        tooltip.hide();
        cellActions.hide();
        openCellEditor(r, m, btn, focusTarget, fk);
      });
      // キーで開く（数字で始める・Enter で反映したら次の月へ。§145）
      if (editable)
        cellOpeners.set(btn, (opts) => {
          tooltip.hide();
          openCellEditor(r, m, btn, focusTarget, fk, opts);
        });
      // 不在した月から（月の途中から不在なら、その月は稼働。§35・§185）
      const left = r.leftFrom != null && m >= r.leftFrom && !r.activeMonths[months.indexOf(m)];
      return h("td", { class: `num yn-me-plan-cell${level ? ` is-${level}` : ""}${left ? " is-left" : ""}` }, btn);
    };

    /**
     * セルに載せたときの「編集」「合計 1.0 に」（§173）。人の行は作業が 1 つの月だけ（どの作業を増減するか分かるときだけ）。
     * 合計がちょうど上限・超過なのにこのセルが 0 のときは「合計 1.0 に」を押せなくする
     */
    function showCellActions(btn, r, m, v, label, focusTarget, fk, fit) {
      const target = focusTarget ?? singleWorkAt(r.memberId, m);
      if (!target) return;
      const cap = capText(fit.limit);
      const over = fit.total > fit.limit + 1e-9;
      const disabled = Math.abs(fit.limit - fit.total) < 1e-9 || (over && v <= 1e-9);
      // 吹き出しが上に出ていればボタンは下に（重ねない）
      const tipAbove = !tooltip.el.hidden && tooltip.el.getBoundingClientRect().top < btn.getBoundingClientRect().top;
      cellActions.show(btn, {
        editLabel: T.plan.actEdit,
        editAria: fmt(T.plan.actEditAria, { name: label, month: monthJa(m) }),
        fitLabel: fmt(T.plan.fitLabel, { cap }),
        fitAria: fmt(T.plan.fitAria, { name: label, month: monthJa(m), cap }),
        fitDisabled: disabled,
        below: tipAbove,
        onEdit: () => {
          tooltip.hide();
          openCellEditor(r, m, btn, focusTarget, fk);
        },
        onFit: () => {
          tooltip.hide();
          openCellEditor(r, m, btn, target, fk, { fit: true });
        },
      });
    }

    /** 行 x が月 m の途中から・途中まで（開始日・終了日。§123）か */
    const partialIn = (x, m) => !!periodPresenceAt(x, m, holidayCache().set);
    /** 月 m の途中から・途中までの印（「11月16日から」「11月15日まで」「11月10日〜11月20日」。§162）。無ければ "" */
    const partialText = (x, m) => {
      if (!partialIn(x, m)) return "";
      const s = m === x.startMonth ? startDateOf(x) : null;
      const e = m === x.endMonth ? endDateOf(x) : null;
      const day = monthDayJa;
      return s && e ? fmt(T.plan.tipDaysBetween, { from: day(s), to: day(e) }) : s ? fmt(T.plan.tipDaysFrom, { day: day(s) }) : fmt(T.plan.tipDaysUntil, { day: day(e) });
    };

    // 人ごとの月の配分（案件＋運用保守以外）。列の絞り込み・並べ替えと表の行の両方で使う
    const round6 = (v) => Math.round(v * 1e6) / 1e6;
    const people = view.rows.map((r) => {
      const oRows = memberPeriodRows("outside", r.memberId);
      // 開始日・終了日のある端の月は日割り（§123）
      const outsideMonthly = months.map((m) => valueAt(oRows, m, holidayCache().set));
      const monthly = months.map((m, i) => r.monthly[i] + outsideMonthly[i]);
      return { r, oRows, outsideMonthly, monthly, empty: new Set(emptyMonthIdx(r, monthly)), total: monthly.reduce((a, b) => a + b, 0), name: r.name || fmt(T.masters.unknownMemberValue, { id: r.memberId }) };
    });
    const emptyPeople = people.filter((d) => d.empty.size > 0).length;
    // 絞り込んでいた人がいなくなったら（全員に計画を入れた）外す
    if (plan.emptyOnly && emptyPeople === 0) {
      plan.emptyOnly = false;
      savePlanList();
    }
    // 列ごとの絞り込み・並べ替え（一覧表と同じ部品。§99）。名前は値の一覧、月・期間計は人月の範囲
    const pcols = [
      { key: "__name", label: T.plan.colMember, type: "text", filterValue: (d) => d.name, sortValue: (d) => d.name },
      ...months.map((m, i) => ({ key: `m:${m}`, label: monthJa(m), type: "custom", align: "num", numeric: true, rangeUnit: T.plan.unitPersonMonth, get: (d) => round6(d.monthly[i]) })),
      { key: "__total", label: T.plan.colFyTotal, type: "custom", align: "num", numeric: true, rangeUnit: T.plan.unitPersonMonth, get: (d) => round6(d.total) },
    ];
    const pcolByKey = new Map(pcols.map((c) => [c.key, c]));
    // 表示する月を変えて無くなった列の絞り込み・並べ替えは外す
    let dropped = false;
    for (const k of Object.keys(plan.cols)) {
      if (pcolByKey.has(k) && isActiveFilter(plan.cols[k])) continue;
      delete plan.cols[k];
      dropped = true;
    }
    if (plan.sort && !pcolByKey.has(plan.sort.key)) {
      plan.sort = null;
      dropped = true;
    }
    if (dropped) savePlanList();
    if (!ledgerPops[PLAN_VIEW_ID]) {
      ledgerPops[PLAN_VIEW_ID] = createFilterPopover({
        getRows: () => planPeople,
        getFilter: (key) => plan.cols[key],
        setFilter: (col, v) => {
          if (isActiveFilter(v)) plan.cols[col.key] = v;
          else delete plan.cols[col.key];
          savePlanList();
          renderPanel();
        },
      });
    }
    const pop = ledgerPops[PLAN_VIEW_ID];
    planPeople = people;
    const activeCols = Object.entries(plan.cols).map(([k, v]) => [pcolByKey.get(k), v]);

    // 名前・所属・案件で絞り込む（空白区切りの語をすべて含む）＋列ごとの絞り込み
    const terms = plan.q.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
    let rowsShown = people.filter((d) => {
      const r = d.r;
      if (plan.emptyOnly && d.empty.size === 0) return false;
      if (terms.length) {
        const projectsText = memberPeriodRows("assignments", r.memberId).map((x) => contractText(x.contractId)).join(" ");
        const text = `${r.name ?? ""} ${r.teamId ? (tNames.get(r.teamId) ?? "") : ""} ${r.memberId} ${projectsText}`.normalize("NFKC").toLowerCase();
        if (!searchHit(text, terms.join(" "))) return false;
      }
      return activeCols.every(([c, v]) => matchesFilter(c, v, d, "yen"));
    });
    if (plan.sort) {
      const sc = pcolByKey.get(plan.sort.key);
      const val = (d) => (sc.sortValue ? sc.sortValue(d) : sc.get(d));
      const sign = plan.sort.dir === "asc" ? 1 : -1;
      rowsShown = rowsShown
        .map((d, i) => ({ d, i, v: val(d) }))
        .sort((a, b) => {
          const dd = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "ja", { numeric: true });
          return dd * sign || a.i - b.i;
        })
        .map((x) => x.d);
    }
    /** 見出し（並べ替え＋漏斗）。月の列は狭いので、見出しは「11月」のまま、読み上げ・吹き出しは「2026年11月」 */
    const planHead = (key, shortLabel, sub = null) => {
      const pc = pcolByKey.get(key);
      const active = plan.sort && plan.sort.key === key;
      return sortFilterHead({
        key,
        label: shortLabel,
        filterLabel: pc.label,
        sub,
        dir: active ? plan.sort.dir : null,
        filterOn: isActiveFilter(plan.cols[key]),
        sortFk: `plan:sort:${key}`,
        onSort: () => {
          plan.sort = active ? { key, dir: plan.sort.dir === "asc" ? "desc" : "asc" } : { key, dir: pc.numeric ? "desc" : "asc" };
          savePlanList();
          renderPanel();
          focusKey(`plan:sort:${key}`);
        },
        onFilter: (fb) => (pop.isOpenFor(pc) ? pop.close() : pop.open(pc, fb)),
      });
    };
    const planAriaSort = (key) => (plan.sort && plan.sort.key === key ? (plan.sort.dir === "asc" ? "ascending" : "descending") : "none");
    const planThCls = (key, base) => `${base}has-filter${isActiveFilter(plan.cols[key]) ? " is-filtered" : ""}`;
    const clearCols = activeCols.length
      ? html`<button type="button" class="yn-btn yn-btn-sm yn-filter-clear-all" data-fk="plan:clearcols" onclick=${() => {
          pop.close({ discard: true });
          plan.cols = {};
          savePlanList();
          renderPanel();
          focusKey("plan:q");
        }}>${T.table.filterClearAll}</button>`
      : null;
    const search = html`<input type="search" class="yn-input yn-me-search" id="yn-me-plan-q" data-fk="plan:q" placeholder=${T.planEdit.searchPlaceholder} aria-label=${T.planEdit.searchAria} value=${plan.q}>`;
    // 描き直すと欄が作り直されるので、日本語の変換中は反映しない（確定してから。§105）
    onTextInput(search, () => {
      if (!search.isConnected) return;
      plan.q = search.value;
      renderPanel();
      const el = root.querySelector("#yn-me-plan-q");
      if (el) {
        el.focus();
        el.setSelectionRange?.(el.value.length, el.value.length);
      }
    });

    /** 表の上の月別の合計（§58）。表の合計行と同じ値。配色は描くときのテーマ（自動で PC の設定が変わったら yn-theme で描き直す） */
    const planChart = () => {
      const isDark = () => document.documentElement.dataset.theme === "dark";
      planChartBuild = planChart;
      const subtitle = `${unit ? unit.name : T.plan.allUnits} ・ ${fyLabel}`;
      const controls = planChartModeSwitch();
      // 金額（§122）: 組織の担当案件の計画の額を顧客ごとに積み上げ、予算と目標の上限を重ねる。絞り込み・検索には連動しない
      if (plan.chartMode === "amount") {
        const data = planAmountFor(plan.teamId, tree, treeMonth, months);
        return chartFigure({
          title: T.plan.chartAmountTitle,
          subtitle,
          controls,
          legend: planAmountLegend(data, isDark()),
          draw: (width, height) => planAmountChart({ data, dark: isDark(), width, height, unit: savedState(model).unit }),
          className: "yn-me-plan-chart is-amount",
        });
      }
      const data = months.map((m, i) => ({ month: m, main: totals[i] - outsideTotals[i], outside: outsideTotals[i], capacity: capacity[i], over: overCounts[i] }));
      return chartFigure({
        title: T.plan.chartTitle,
        subtitle,
        controls,
        legend: planLoadLegend(isDark()),
        draw: (width, height) => planLoadChart({ data, dark: isDark(), width, height }),
        className: "yn-me-plan-chart",
      });
    };
    /** グラフの単位の切り替え（人月／金額。§122） */
    const planChartModeSwitch = () => {
      const btn = (mode, label) => {
        const b = h("button", { type: "button", class: "yn-seg-btn", "aria-pressed": String(plan.chartMode === mode), "data-fk": `plan:chart:${mode}` }, label);
        b.addEventListener("click", () => {
          if (plan.chartMode === mode) return;
          plan.chartMode = mode;
          if (mode === "pm") local.remove(PLAN_CHART_KEY);
          else local.set(PLAN_CHART_KEY, mode);
          root.querySelector(".yn-me-plan-chart")?.replaceWith(planChart());
          focusKey(`plan:chart:${mode}`);
        });
        return b;
      };
      return h("div", { class: "yn-seg yn-me-plan-chart-mode", role: "group", "aria-label": T.plan.chartModeLabel }, btn("pm", T.plan.chartModePm), btn("amount", T.plan.chartModeAmount));
    };

    /** 計画が入っていない人だけに絞る（§116）。いなければ出さない */
    const emptyToggle = () => {
      if (emptyPeople === 0) return null;
      const btn = h(
        "button",
        { type: "button", class: `yn-btn yn-btn-sm yn-me-plan-empty-toggle${plan.emptyOnly ? " is-on" : ""}`, "data-fk": "plan:empty-only", "aria-pressed": plan.emptyOnly ? "true" : "false", title: T.plan.emptyToggleTitle },
        fmt(T.plan.emptyToggle, { n: integer(emptyPeople) }),
      );
      btn.addEventListener("click", () => {
        plan.emptyOnly = !plan.emptyOnly;
        savePlanList();
        renderPanel();
        focusKey("plan:empty-only");
      });
      return btn;
    };

    const body = rowsShown.flatMap(({ r, oRows, outsideMonthly, monthly, empty, name }) => {
      const open = plan.open.has(r.memberId);
      const detailId = `yn-me-plan-d-${r.memberId}`;
      const aRows = memberPeriodRows("assignments", r.memberId);
      monthly.forEach((v, i) => (totals[i] += v));
      outsideMonthly.forEach((v, i) => (outsideTotals[i] += v));
      months.forEach((m, i) => {
        // 月の途中で異動した月は組織にいた日の割合だけ（§186）
        capacity[i] += r.capacity[i] * (r.teamShare?.[i] ?? 1);
        if (monthly[i] > limitAt(r, i) + 1e-9) overCounts[i] += 1;
      });
      const overMonths = months.filter((_, i) => monthly[i] > limitAt(r, i) + 1e-9);
      // 案件の名前は案件詳細へ（§187）。更新前後で契約が分かれていれば、終わりのいちばん遅い契約
      const projectHref = (rows) => {
        const ids = rows.map((x) => cIndex().byId.get(x.contractId)).filter(Boolean).sort((a, b) => b.endMonth.localeCompare(a.endMonth));
        return ids.length ? contractHref(ids[0].id) : null;
      };
      // 案件ごと（表示中の期間に掛かる計画のある案件。月の不正な行も見せる）
      const byProject = new Map();
      for (const x of aRows) {
        const p = projectOfContract(x.contractId);
        const g = byProject.get(p.key) ?? { project: p, rows: [] };
        g.rows.push(x);
        byProject.set(p.key, g);
      }
      const projectList = [...byProject.values()].filter((g) => g.rows.some((x) => inFy(x) || !/^\d{4}-\d{2}$/.test(x.startMonth) || !/^\d{4}-\d{2}$/.test(x.endMonth)));
      const counts = rowCounts("assignments", aRows);
      const oCounts = rowCounts("outside", oRows);
      // 開くと出る作業の数 = 案件 ＋ 表示中の期間に計画がある運用保守以外の種別（2026-10-30 試用版のコメント「案件じゃなくて作業」）
      const outTypes = memberOutsideTypes(oRows, r.memberId);
      const workCount = projectList.length + outTypes.length;
      const teamName = r.teamId ? (tNames.get(r.teamId) ?? "") : "";
      const main = html`<tr class=${`yn-me-plan-row${plan.focusMember === r.memberId ? " is-focus" : ""}${open ? " is-open" : ""}`} data-member=${r.memberId}>
        <th scope="row"><div class="yn-me-plan-who">
          <button type="button" class="yn-me-plan-toggle" data-fk=${`plan:toggle:${r.memberId}`} aria-expanded=${open ? "true" : "false"} aria-controls=${detailId} aria-label=${fmt(T.planEdit.toggleAria, { name, n: workCount })} title=${[name, teamName, fmt(T.planEdit.countTitle, { n: integer(workCount) })].filter(Boolean).join(" ・ ")} onclick=${() => toggle(r.memberId)}><span class="yn-disc" aria-hidden="true"></span><span class="yn-me-plan-name">${name}</span><span class="yn-me-plan-count" aria-hidden="true">${integer(workCount)}</span>${teamName ? html`<span class="yn-me-plan-team">${teamName}</span>` : null}</button>
          <a class="yn-me-plan-link" href=${memberHref(r.memberId)} aria-label=${fmt(T.plan.toMemberAria, { name })} title=${fmt(T.plan.toMemberAria, { name })}>${T.plan.toDetail}</a>
          ${r.support ? html`<span class="yn-chip yn-chip-neutral">${T.plan.support}</span>` : null}${r.leftFrom ? html`<span class="yn-chip yn-chip-neutral" title=${fmt(T.members.chipLeftTitle, { month: dateJa(r.leftDate ?? `${r.leftFrom}-01`), label: leaveLabel(r.leftKind) })}>${leaveLabel(r.leftKind)} ${dateJa(r.leftDate ?? `${r.leftFrom}-01`)}</span>` : null}${r.afterLeftMonths.length ? html`<span class="yn-chip yn-chip-warn" title=${T.plan.afterLeftTitle}><span aria-hidden="true">!</span> ${fmt(T.plan.afterLeftChip, { n: integer(r.afterLeftMonths.length) })}</span>` : null}${overMonths.length ? html`<span class="yn-chip yn-chip-warn">${fmt(T.plan.overChip, { n: integer(overMonths.length) })}</span>` : null}${empty.size ? html`<span class="yn-chip yn-chip-empty" title=${fmt(T.plan.emptyChipTitle, { months: monthRuns(months.filter((_, i) => empty.has(i))) })}>${T.plan.emptyChip}</span>` : null}${stateChips(counts.changed + oCounts.changed, counts.added + oCounts.added, counts.errors + oCounts.errors)}${pendingChip(["assignments", "outside", "members"], r.memberId)}
        </div></th>
        ${months.map((m, i) => cellButton({ ...r, name }, m, monthly[i], name, null, empty.has(i) ? "empty" : allocLevel(monthly[i], limitAt(r, i)), { total: monthly[i], limit: limitAt(r, i) }))}
        <td class="num">${pm(monthly.reduce((a, b) => a + b, 0))}</td>
        <td class="yn-me-actions-cell"><div class="yn-me-row-actions">
          <button type="button" class="yn-btn yn-btn-sm" data-fk=${`plan:add:${r.memberId}`} disabled=${!editable} aria-label=${fmt(T.plan.addForAria, { name })} onclick=${() => addFor(r.memberId, `plan:add:${r.memberId}`)}>${T.planEdit.addWork}</button>
        </div></td>
      </tr>`;
      if (!open) return [main];

      /** 案件・契約外予定の行（月ごとの人月）と、開いていれば変更の履歴 */
      const subRows = (target, rows, label, sub, extraCls, href = null) => {
        const fileId = targetFile(target);
        const k = `${r.memberId}|${targetId(target)}`;
        const histOpen = plan.hist.has(k);
        const histId = `yn-me-plan-h-${r.memberId}-${targetId(target).replace(/[^\w-]/g, "_")}`;
        const mv = months.map((m) => valueAt(rows, m, holidayCache().set));
        const c = rowCounts(fileId, rows);
        const entries = periodHistory(rows);
        const tr = html`<tr class=${`yn-me-plan-sub ${extraCls}`} data-member=${r.memberId} data-target=${targetId(target)}>
          <th scope="row"><div class="yn-me-plan-who yn-me-plan-sub-who">
            ${href ? html`<a class="yn-me-plan-name" href=${href} title=${sub ? `${label} ・ ${sub}` : label}>${label}</a>` : html`<span class="yn-me-plan-name" title=${sub ? `${label} ・ ${sub}` : label}>${label}</span>`}${sub ? html`<span class="yn-me-plan-team">${sub}</span>` : null}${stateChips(c.changed, c.added, c.errors)}
          </div></th>
          ${months.map((m, i) => cellButton({ ...r, name }, m, mv[i], `${name} ${label}`, target, rows.some((x) => partialIn(x, m)) ? "partial" : null, { total: monthly[i], limit: limitAt(r, i) }))}
          <td class="num">${pm(mv.reduce((a, b) => a + b, 0))}</td>
          <td class="yn-me-actions-cell"><div class="yn-me-row-actions">
            ${entries.length ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`plan:hist:${k}`} aria-expanded=${histOpen ? "true" : "false"} aria-controls=${histId} aria-label=${fmt(T.planEdit.histAria, { name, target: label, n: entries.length })} onclick=${() => toggleHist(r.memberId, target)}>${fmt(T.planEdit.histToggle, { n: integer(entries.length) })} ${histOpen ? "▴" : "▾"}</button>` : null}
            <button type="button" class="yn-btn yn-btn-sm" data-fk=${`plan:change:${k}`} disabled=${!editable} aria-label=${fmt(T.planEdit.changeAria, { name, target: label })} onclick=${() => openChangeDialog({ ...r, name }, target, `plan:change:${k}`)}>${T.planEdit.change}</button>
          </div></td>
        </tr>`;
        if (!histOpen) return [tr];
        return [tr, html`<tr class="yn-me-plan-hist" id=${histId}><td colspan=${months.length + 3}>${historyList({ ...r, name }, target, entries, fileId)}</td></tr>`];
      };
      const projRows = projectList
        .sort((a, b) => (a.project.sub + a.project.label).localeCompare(b.project.sub + b.project.label, "ja"))
        .flatMap((g) => subRows({ kind: "project", key: g.project.key }, g.rows, g.project.label, g.project.sub, "is-project", projectHref(g.rows)));
      const outRows = outTypes.flatMap((type) =>
        subRows({ kind: "outside", type }, oRows.filter((x) => sameType(x.type, type)), outsideLabel(type), type ? T.planEdit.outsideTypeSub : T.planEdit.outsideSub, "is-outside"),
      );
      const group = [
        main,
        ...projRows.map((x) => ((x.dataset.parent = r.memberId), x)),
        ...(projectList.length ? [] : [html`<tr class="yn-me-plan-sub is-empty" data-parent=${r.memberId}><td colspan=${months.length + 3}><span class="yn-muted">${T.plan.noItems}</span></td></tr>`]),
        ...outRows.map((x) => ((x.dataset.parent = r.memberId), x)),
      ].map((x, i) => (i === 1 && !x.id ? ((x.id = detailId), x) : x));
      // 枝の線（人の行から作業の行へ）: 最後の作業の行で止める。その後ろの履歴には線を引かない
      const lastSub = group.findLastIndex((x) => x.classList.contains("yn-me-plan-sub"));
      group[lastSub]?.classList.add("is-last");
      group.slice(lastSub + 1).forEach((x) => x.classList.add("is-after-last"));
      return group;
    });

    /**
     * 名前列の幅を変える境目（列見出しの右端）。ドラッグ、または矢印キー（Shift で大きく）で変え、ダブルクリック・Home で既定に戻す。
     * 表は描き直さず、表の CSS 変数だけを変える（描き直すとドラッグが途切れるため）。覚えるのは離したとき
     */
    function planNameResizer() {
      const handle = html`<span class="yn-col-resizer" role="separator" aria-orientation="vertical" tabindex="0" aria-label=${T.plan.nameResize} title=${T.plan.nameResize} aria-valuemin=${PLAN_NAME_W_MIN}></span>`;
      const table = () => handle.closest("table");
      const current = () => Math.round(handle.closest("th").getBoundingClientRect().width);
      // 上限は 480px か、表示幅の 6 割の狭い方（CSS の --yn-plan-name-w-eff と同じ）
      const maxNow = () => Math.max(PLAN_NAME_W_MIN, Math.min(PLAN_NAME_W_MAX, Math.floor(window.innerWidth * 0.6)));
      const apply = (w, save) => {
        plan.nameW = w == null ? null : clampPlanNameW(Math.min(w, maxNow()));
        const t = table();
        if (t) {
          t.classList.toggle("is-name-sized", plan.nameW != null);
          if (plan.nameW != null) t.style.setProperty("--yn-plan-name-w", `${plan.nameW}px`);
          else t.style.removeProperty("--yn-plan-name-w");
        }
        handle.setAttribute("aria-valuemax", String(maxNow()));
        if (plan.nameW != null) handle.setAttribute("aria-valuenow", String(plan.nameW));
        else handle.removeAttribute("aria-valuenow");
        if (save) plan.nameW != null ? local.set(PLAN_NAME_W_KEY, String(plan.nameW)) : local.remove(PLAN_NAME_W_KEY);
      };
      handle.setAttribute("aria-valuemax", String(maxNow()));
      if (plan.nameW != null) handle.setAttribute("aria-valuenow", String(Math.min(plan.nameW, maxNow())));
      bindColResizer(handle, current, apply);
      return handle;
    }

    /** セルの吹き出し: その月の案件ごとの人月・契約外予定・合計・空き */
    function cellTip(r, m) {
      const aRows = memberPeriodRows("assignments", r.memberId).filter((x) => x.startMonth <= m && m <= x.endMonth);
      const oRows = memberPeriodRows("outside", r.memberId);
      const outs = memberOutsideTypes(oRows, r.memberId)
        .map((type) => {
          const list = oRows.filter((x) => sameType(x.type, type) && x.startMonth <= m && m <= x.endMonth);
          return { type, v: valueAt(list, m, holidayCache().set), days: list.map((x) => partialText(x, m)).find(Boolean) ?? "" };
        })
        .filter((o) => o.v > 0);
      const out = outs.reduce((s, o) => s + o.v, 0);
      // 開始日・終了日のある端の月は日割りした人月（§123）
      const effective = (x) => (Number.isFinite(x.value) ? x.value * periodShareAt(x, m, holidayCache().set) : 0);
      const total = aRows.reduce((s, x) => s + effective(x), 0) + out;
      const i = months.indexOf(m);
      const presence = i >= 0 ? r.presence?.[i] : null;
      const cap = i >= 0 && r.activeMonths ? limitAt(r, i) : 1;
      const free = cap - total;
      return html`<div class="yn-plan-tip-inner">
        <p class="yn-plan-tip-head">${fmt(T.plan.tipTotal, { month: monthJa(m), pm: pm(total), hours: hoursFromAllocation(total, hoursOfMonth(m)) })}</p>
        ${aRows.length || out > 0
          ? html`<ul class="yn-plan-tip-list">${aRows.map((x) => html`<li><span>${contractText(x.contractId)}${partialText(x, m) ? html` <span class="yn-plan-tip-days">${partialText(x, m)}</span>` : null}</span><span class="num">${Number.isFinite(x.value) ? pm(effective(x)) : "?"}</span></li>`)}${outs.map((o) => html`<li class="is-outside"><span>${o.type ? fmt(T.planEdit.outsideTypeTip, { type: o.type }) : T.masterFiles.outside}${o.days ? html` <span class="yn-plan-tip-days">${o.days}</span>` : null}</span><span class="num">${pm(o.v)}</span></li>`)}</ul>`
          : html`<p class="yn-muted">${T.plan.tipNone}</p>`}
        ${presence ? html`<p class="yn-plan-tip-foot">${fmt(T.plan.tipPresence, { present: integer(presence.present), total: integer(presence.total), pm: pm(presence.present / presence.total) })}</p>` : null}
        <p class="yn-plan-tip-foot">${free < -1e-9 ? html`<strong>${fmt(T.plan.tipOver, { cap: cap === 1 ? "1.0" : pm(cap), pm: pm(-free) })}</strong>` : fmt(T.plan.tipFree, { pm: pm(free) })}${editable ? html` ・ ${T.plan.tipAction}` : null}</p>
      </div>`;
    }

    // 目標の警告（§110）: 未達見込みの目標と、目安の上限を超える月（月の見出しに !）
    const alerts = planTargetAlertsFor(plan.teamId, tree, treeMonth);
    const overByMonth = new Map();
    for (const a of alerts) for (const m of a.overMonths) overByMonth.set(m, [...(overByMonth.get(m) ?? []), alertTargetName(a)]);
    const monthMark = (m) => {
      const t = fmt(T.plan.targetAlert.monthTitle, { month: monthJa(m), names: overByMonth.get(m).join("、") });
      return h("span", { class: "yn-me-plan-target-mark", role: "img", "aria-label": t, title: t }, T.plan.targetAlert.monthMark);
    };
    parts.panel.replaceChildren(html`<section id="yn-me-panel" class="yn-me-panel yn-me-plan">
      <div class="yn-me-panel-head">
        <div>
          <div class="yn-title-with-tip"><h2 class="yn-section-title">${T.planEdit.title}</h2>${infoTip(
            html`<span class="yn-me-help">${rich(T.plan.helpWhat)}</span><span class="yn-me-help">${rich(T.plan.helpHowto, { perDay: decimal(config.hoursPerBusinessDay, 4) })}</span><span class="yn-me-help">${rich(T.plan.helpKeys)}</span><span class="yn-me-help">${rich(T.plan.helpFit)}</span><span class="yn-me-help">${rich(T.planEdit.helpHistory)}</span><span class="yn-me-help">${T.planEdit.legend}</span><span class="yn-me-help">${T.plan.unitHelp}</span><span class="yn-me-help">${T.plan.sortFilterHelp}</span><span class="yn-me-help">${rich(T.plan.targetAlertHelp)}</span><span class="yn-me-help">${rich(T.plan.amountHelp)}</span>`,
            { label: fmt(T.layout.aboutSection, { title: T.planEdit.title }), guide: guideHref(T.planEdit.title), title: T.planEdit.title },
          )}</div>
        </div>
      </div>
      ${modeSwitch("assignments", () => renderPanel())}
      <div class="yn-me-toolbar yn-me-plan-toolbar">
        <label class="yn-me-plan-label" for="yn-me-plan-team">${T.plan.unitLabel}</label>${teamSel}
        <span class="yn-me-plan-fy">
          <button type="button" class="yn-btn yn-btn-sm" data-fk="plan:prev" aria-label=${T.plan.prevMonth} onclick=${() => changeRange(shiftPlanRange(plan.range, -1), "plan:prev")}>◀</button>
          ${fromSel}<span aria-hidden="true">〜</span>${toSel}
          <button type="button" class="yn-btn yn-btn-sm" data-fk="plan:next" aria-label=${T.plan.nextMonth} onclick=${() => changeRange(shiftPlanRange(plan.range, 1), "plan:next")}>▶</button>
        </span>
        <button type="button" class="yn-btn yn-btn-primary" data-fk="add:plan" disabled=${!editable} onclick=${() => addFor(null, "add:plan")}>${T.plan.add}</button>
        ${futureButton(view.rows.map((r) => r.memberId), editable)}
      </div>
      <div class="yn-me-toolbar yn-me-plan-filter">
        ${search}
        ${rowsShown.length ? expandAll(rowsShown.map((d) => d.r.memberId)) : null}
        ${emptyToggle()}
        <span class="yn-table-count" aria-live="polite">${fmt(T.ledger.count, { n: integer(rowsShown.length), total: integer(view.rows.length), unit: T.ledger.unit.members })}</span>
        ${clearCols}
      </div>
      ${unit ? html`<p class="yn-me-plan-unit"><a href=${teamHref(plan.teamId)}>${unit.name}</a>${unit.level ? html` <span class="yn-chip yn-chip-neutral">${unit.level}</span>` : null} ${fmt(T.plan.unitNote, { leader: leaderText(unit.leaderMemberId) })}</p>` : null}
      ${planAlertsEl(alerts)}
      ${rowsShown.length ? planChart() : null}
      <div class="yn-table-wrap yn-me-table-wrap" tabindex="0" role="region" aria-label=${T.plan.tableAria} onkeydown=${gridKeys}>
        <table class=${`yn-table yn-table-compact yn-me-table yn-me-plan-table${plan.nameW ? " is-name-sized" : ""}`} style=${plan.nameW ? `--yn-plan-name-w: ${plan.nameW}px` : ""}>
          <caption class="visually-hidden">${fmt(T.plan.caption, { unit: unit ? unit.name : T.plan.allUnits, fy: fyLabel })}</caption>
          <thead><tr>
            <th scope="col" class=${planThCls("__name", "yn-me-plan-name-th ")} aria-sort=${planAriaSort("__name")}>${planHead("__name", T.plan.colMember)}${planNameResizer()}</th>
            ${months.map((m, i) => html`<th scope="col" class=${planThCls(`m:${m}`, "num ")} aria-sort=${planAriaSort(`m:${m}`)}>${planHead(`m:${m}`, fmt(T.plan.colMonth, { m: Number(m.slice(5)) }), i === 0 || m.endsWith("-01") ? fmt(T.plan.colYear, { y: m.slice(0, 4) }) : null)}${overByMonth.has(m) ? monthMark(m) : null}</th>`)}
            <th scope="col" class=${planThCls("__total", "num ")} aria-sort=${planAriaSort("__total")}>${planHead("__total", T.plan.colFyTotal, T.plan.unitPersonMonth)}</th>
            <th scope="col">${T.masters.colActions}</th>
          </tr></thead>
          <tbody>${body.length ? body : html`<tr class="yn-table-empty"><td colspan=${months.length + 3}>${view.rows.length ? T.planEdit.noMatch : T.plan.noMembers}</td></tr>`}</tbody>
          ${rowsShown.length
            ? html`<tfoot>
                <tr><th scope="row">${fmt(T.plan.total, { n: integer(rowsShown.length) })}</th>${totals.map((v) => html`<td class="num">${pm(v)}</td>`)}<td class="num">${pm(totals.reduce((a, b) => a + b, 0))}</td><td></td></tr>
                <tr class="yn-me-plan-foot-sub"><th scope="row">${T.planEdit.footOutside}</th>${outsideTotals.map((v) => html`<td class="num">${v > 0 ? pm(v) : html`<span class="yn-muted">—</span>`}</td>`)}<td class="num">${pm(outsideTotals.reduce((a, b) => a + b, 0))}</td><td></td></tr>
              </tfoot>`
            : null}
        </table>
      </div>
      ${removedList("assignments", diffMasterDoc(docs.assignments).removed, MASTER_FILES.assignments.columns)}
      ${removedList("outside", diffMasterDoc(docs.outside).removed, MASTER_FILES.outside.columns)}
    </section>`);
    // onfocusin は htl の属性で付けられない（プロパティが無いブラウザがある）ので直接付ける
    parts.panel.querySelector(".yn-me-plan .yn-me-table-wrap")?.addEventListener("focusin", revealCell);
    // 開いている絞り込みの吹き出しを、描き直した見出しのボタンに付け直す
    for (const c of pcols) pop.rebind(c.key, parts.panel.querySelector(`.yn-filter-btn[data-fcol="${CSS.escape(c.key)}"]`));
  }

  /** リソース計画の CSV 編集: アサインと契約外予定の 2 つのファイル */
  function renderPlanCsv() {
    parts.panel.replaceChildren(html`<section id="yn-me-panel" class="yn-me-panel yn-me-plan">
      <div class="yn-me-panel-head"><div><h2 class="yn-section-title">${T.planEdit.title}<span class="yn-me-path"> ${data.files.assignments.path} ・ ${data.files.outside.path}</span></h2></div></div>
      ${modeSwitch("assignments", () => renderPanel())}
      ${["assignments", "outside"].map((id) => html`<div class="yn-me-plan-csv"><h3 class="yn-me-subtitle">${MASTER_FILES[id].label} <span class="yn-me-path">${data.files[id].path}</span></h3>${renderCsvEditor(id)}</div>`)}
    </section>`);
  }

  /** 変更の履歴（開始・変更・再開・終了。行ごとに修正・削除） */
  function historyList(r, target, entries, fileId) {
    const doc = docs[fileId];
    const issues = validation.byRow[fileId];
    const editable = !(locked || pendingDraft);
    const label = targetLabel(target);
    const pmText = (v) => (Number.isFinite(v) ? fmt(T.planEdit.pmValue, { pm: pm(v) }) : T.plan.allocNotNumber);
    // 「YYYY-MM から計画なし」は、その月より後に始まる最初の履歴の手前（無ければ最後）に置く（重なりのある履歴の間に挟まないため）
    const ends = [];
    /** 誰がいつ変えたか（保存時に書いた変更者・変更日。§56）。無ければ出さない */
    const stampOf = (row) => stampEl(doc, row, stampName);
    const items = entries.flatMap((e) => {
      const row = doc.rows.find((x) => x.id === e.rowId);
      const st = row ? rowState(doc, row) : "unchanged";
      const list = issues[e.rowId] ?? [];
      const what = {
        start: T.planEdit.kindStart,
        restart: T.planEdit.kindRestart,
        change: Number.isFinite(e.previousValue) ? fmt(T.planEdit.kindChange, { before: pm(e.previousValue), after: Number.isFinite(e.value) ? pm(e.value) : "?" }) : T.planEdit.kindChangeUnknown,
        contract: T.planEdit.kindContract,
        same: T.planEdit.kindSame,
        overlap: T.planEdit.kindOverlap,
        invalid: T.planEdit.kindInvalid,
      }[e.kind];
      const contract = fileId === "assignments" ? cIndex().byId.get(e.contractId) : null;
      // 開始日・終了日（§123）があれば日付で
      const period = `${e.startDate || e.startMonth || "?"}〜${e.endDate || e.endMonth || "?"}`;
      const li = html`<li class=${`yn-me-plan-entry is-${st} kind-${e.kind}`} data-key=${e.rowId}>
        <span class="yn-me-plan-period">${period}</span>
        <span class="yn-me-plan-alloc">${pmText(e.value)}</span>
        <span class=${`yn-me-plan-kind${e.kind === "overlap" || e.kind === "invalid" ? " is-warn" : e.kind === "change" ? " is-change" : ""}`}>${e.kind === "overlap" || e.kind === "invalid" ? html`<span aria-hidden="true">! </span>` : null}${what}</span>
        ${stampOf(row)}
        ${contract ? html`<span class="yn-me-hint">${fmt(T.planEdit.contractPeriod, { from: contract.startMonth, to: contract.endMonth })}</span>` : null}
        ${fileId === "outside" && row && cellOf(doc, row, "note") ? html`<span class="yn-me-hint yn-me-plan-note" title=${cellOf(doc, row, "note")}>${cellOf(doc, row, "note")}</span>` : null}
        ${stateChips(st === "changed" ? 1 : 0, st === "added" ? 1 : 0, list.some((i) => i.severity === "error") ? 1 : 0)}
        <span class="yn-me-row-actions">
          <button type="button" class="yn-btn yn-btn-sm" data-fk=${`edit:${e.rowId}`} disabled=${!editable} aria-label=${fmt(T.planEdit.entryEditAria, { target: label, period })} onclick=${() => openRowDialog({ fileId, mode: "edit", rowId: e.rowId, focus: `edit:${e.rowId}` })}>${T.masters.edit}</button>
          ${st === "changed" ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`revert:${e.rowId}`} disabled=${!editable} aria-label=${fmt(T.planEdit.entryRevertAria, { target: label, period })} onclick=${() => commit(fileId, revertRow(docs[fileId], e.rowId), `edit:${e.rowId}`)}>${T.masters.revert}</button>` : null}
          <button type="button" class="yn-btn yn-btn-sm" data-fk=${`del:${e.rowId}`} disabled=${!editable} aria-label=${fmt(T.planEdit.entryDeleteAria, { target: label, period })} onclick=${() => openDeleteDialog(fileId, e.rowId, `plan:hist:${r.memberId}|${targetId(target)}`)}>${T.masters.deleteKind}</button>
        </span>
        ${list.length ? issueList(list) : null}
      </li>`;
      if (e.endsBefore) ends.push({ month: e.endsBefore, el: html`<li class="yn-me-plan-entry kind-end"><span class="yn-me-plan-period">${fmt(T.planEdit.fromMonth, { month: e.endsBefore })}</span><span class="yn-me-plan-kind">${T.planEdit.kindEnd}</span></li>` });
      li.dataset.start = /^\d{4}-\d{2}$/.test(e.startMonth) ? e.startMonth : "";
      return [li];
    });
    for (const end of ends) {
      const at = items.findIndex((x) => x.dataset.start && x.dataset.start > end.month);
      if (at < 0) items.push(end.el);
      else items.splice(at, 0, end.el);
    }
    return html`<div class="yn-me-plan-histbox">
      <p class="yn-me-small">${fmt(T.planEdit.histLead, { target: label })}</p>
      ${items.length ? html`<ol class="yn-me-plan-entries">${items}</ol>` : html`<p class="yn-muted">${T.planEdit.histEmpty}</p>`}
    </div>`;
  }

  /**
   * 「＋ 変更」: 対象（案件 or 契約外予定）の人月を、ある月から変える（§36）。
   * 期間は「計画の終わりまで」（既定）／「この月だけ」／「終了月を指定」。0 にするとその期間の計画を外す
   */
  function openChangeDialog(r, target, focus) {
    if (locked || pendingDraft) return;
    returnFocusKey = focus;
    const fileId = targetFile(target);
    const label = targetLabel(target);
    const fyLast = plan.months[plan.months.length - 1];
    const next = addMonths(asOfMonth, 1);
    const startDefault = next >= plan.months[0] && next <= fyLast ? next : plan.months[0];
    const rows = targetRows(r.memberId, target).filter((x) => /^\d{4}-\d{2}$/.test(x.startMonth) && /^\d{4}-\d{2}$/.test(x.endMonth));
    /** 「計画の終わりまで」の終了月: 月 from 以降に掛かる計画の最後の月。無ければ表示中の期間の終わり（案件は契約の終わりまで） */
    const planEnd = (from) => {
      const ends = rows.filter((x) => x.endMonth >= from).map((x) => x.endMonth);
      if (ends.length) return ends.reduce((a, b) => (a > b ? a : b));
      if (target.kind === "project") {
        const cs = cIndex().projects.get(target.key)?.contracts ?? [];
        const cend = cs.map((c) => c.endMonth).filter((m) => m >= from).reduce((a, b) => (a > b ? a : b), "");
        if (cend) return cend;
      }
      return fyLast >= from ? fyLast : from;
    };
    const fromInput = html`<input type="month" id="yn-me-chg-from" class="yn-input" value=${startDefault} required>`;
    const toInput = html`<input type="month" id="yn-me-chg-to" class="yn-input" value=${fyLast} aria-label=${T.planEdit.toMonthLabel}>`;
    const valueField = html`<div class="yn-me-chg-value">${fieldFor(fileId, { name: "__value", label: T.planEdit.valueLabel, input: "allocation", required: false }, "", false)}</div>`;
    const scopeName = "yn-me-chg-scope";
    let scope = "end";
    const radios = ["end", "month", "until"].map((v) => {
      const input = html`<input type="radio" name=${scopeName} value=${v} checked=${scope === v}>`;
      input.addEventListener("change", () => {
        scope = v;
        toInput.disabled = v !== "until";
        update();
      });
      return { v, input };
    });
    toInput.disabled = true;
    const endLabel = html`<span></span>`;
    const preview = html`<p class="yn-me-chg-preview" aria-live="polite"></p>`;
    const msg = html`<div class="yn-me-form-msg" role="alert"></div>`;
    const confirmBox = html`<div class="yn-me-confirm" hidden></div>`;
    const submitBtn = html`<button type="submit" class="yn-btn yn-btn-primary">${T.planEdit.applyChange}</button>`;
    const valueInput = () => valueField.querySelector?.("input") ?? null;
    const unitSel = () => valueField.querySelector?.("select") ?? null;
    const readValue = () => allocationFromInput(String(valueInput()?.value ?? ""), unitSel()?.value ?? "personMonth", hoursOfMonth(/^\d{4}-\d{2}$/.test(fromInput.value) ? fromInput.value : plan.months[0]));
    const span = () => {
      const from = fromInput.value;
      const to = scope === "month" ? from : scope === "until" ? toInput.value : planEnd(from);
      return { from, to };
    };
    let pending = null;
    function update() {
      pending = null;
      confirmBox.hidden = true;
      confirmBox.replaceChildren();
      submitBtn.textContent = T.planEdit.applyChange;
      msg.textContent = "";
      const { from, to } = span();
      endLabel.textContent = /^\d{4}-\d{2}$/.test(from) ? fmt(T.planEdit.scopeEndAt, { month: planEnd(from) }) : "";
      if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) {
        preview.textContent = "";
        return;
      }
      const before = valueAt(rows, from);
      const text = readValue();
      const n = parseNumberCell(text);
      preview.textContent =
        text === "" || !Number.isFinite(n)
          ? fmt(T.planEdit.previewNow, { from, pm: pm(before) })
          : Math.abs(n) < 1e-9
            ? fmt(T.planEdit.previewStop, { from, to })
            : before > 1e-9
              ? fmt(T.planEdit.previewChange, { from, to, before: pm(before), after: pm(n) })
              : fmt(T.planEdit.previewAdd, { from, to, after: pm(n) });
    }
    const form = html`<form class="yn-me-form" novalidate>
      <div class="yn-me-fields">
        <div class="yn-me-field"><label for="yn-me-chg-from">${T.planEdit.fromLabel}<span class="yn-me-req" aria-hidden="true"> *</span></label>${fromInput}<span class="yn-me-field-hint">${T.planEdit.fromHint}</span></div>
        <div class="yn-me-field"><label for="yn-me-f-__value">${T.planEdit.valueLabel}<span class="yn-me-req" aria-hidden="true"> *</span></label>${valueField}<span class="yn-me-field-hint" id="yn-me-f-__value-hint">${T.planEdit.valueHint}</span></div>
        <fieldset class="yn-me-field yn-me-chg-scope"><legend>${T.planEdit.scopeLabel}</legend>
          <div class="yn-radio-group yn-radio-col">
            <label class="yn-radio">${radios[0].input}<span>${T.planEdit.scopeEnd} ${endLabel}</span></label>
            <label class="yn-radio">${radios[1].input}<span>${T.planEdit.scopeMonth}</span></label>
            <label class="yn-radio">${radios[2].input}<span>${T.planEdit.scopeUntil}</span> ${toInput}</label>
          </div>
        </fieldset>
      </div>
      ${preview}
      ${msg}
      ${confirmBox}
      <div class="yn-me-form-foot"><button type="button" class="yn-btn" onclick=${() => dialog.close()}>${T.masters.cancel}</button>${submitBtn}</div>
    </form>`;
    form.addEventListener("input", (ev) => {
      if (ev.target === fromInput || ev.target === toInput || ev.target === valueInput()) update();
    });
    form.addEventListener("change", update);
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (pending) {
        const p = pending;
        returnFocusKey = focus;
        dialog.close();
        plan.hist.add(`${r.memberId}|${targetId(target)}`);
        commit(fileId, p, focus);
        return;
      }
      const { from, to } = span();
      const text = readValue();
      if (!/^\d{4}-\d{2}$/.test(from)) {
        msg.textContent = T.planEdit.needFrom;
        fromInput.focus();
        return;
      }
      if (text === "") {
        msg.textContent = T.planEdit.needValue;
        valueInput()?.focus();
        return;
      }
      const n = parseNumberCell(text);
      if (!Number.isFinite(n) || n < 0) {
        msg.textContent = T.planEdit.valueRange;
        valueInput()?.focus();
        return;
      }
      if (!/^\d{4}-\d{2}$/.test(to) || to < from) {
        msg.textContent = T.planEdit.toBeforeFrom;
        toInput.focus();
        return;
      }
      const res = rangeEditDoc(docs[fileId], r.memberId, target, from, to, text);
      if (res.error) {
        msg.textContent = res.error;
        return;
      }
      if (!res.doc) {
        msg.textContent = T.plan.noChange;
        return;
      }
      const impact = impactBetween(docs[fileId], res.doc, range, impactContext());
      if (impact.months.length === 0) {
        returnFocusKey = focus;
        dialog.close();
        plan.hist.add(`${r.memberId}|${targetId(target)}`);
        commit(fileId, res.doc, focus);
        return;
      }
      pending = res.doc;
      confirmBox.hidden = false;
      confirmBox.replaceChildren(impactNote(fileId, impact, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) })));
      submitBtn.textContent = fmt(T.masters.applyWithImpact, { n: impact.months.length });
      submitBtn.focus();
    });
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <div class="yn-title-with-tip"><h2 id="yn-me-dialog-title" class="yn-dialog-title">${fmt(T.planEdit.changeTitle, { name: r.name, target: label })}</h2>${infoTip(fmt(T.planEdit.changeLead, { name: r.name, target: label }), { label: T.masters.dialogTipLabel, guide: guideHref("@change") })}</div>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">${form}</div>
    </div>`);
    update();
    if (!dialog.open) dialog.showModal();
    valueInput()?.focus();
  }

  // ---- リソース計画のセル: その場で修正（§31.4） -----------------------------------
  /** セルのボタン → 編集欄を開く関数（キーで開くとき用。人 × 月の数だけあるので要素に持たせず WeakMap で引く） */
  const cellOpeners = new WeakMap();
  /** 人の行・作業の行（空の行を除く）か */
  const isGridRow = (row) => row.classList.contains("yn-me-plan-row") || (row.classList.contains("yn-me-plan-sub") && !row.classList.contains("is-empty"));
  /**
   * 表の中のキー操作（§145）。マウスの操作は変えない。
   * セル: 矢印で隣、Home/End で行の最初・最後の月、← の端で名前（人の行の開閉）、
   *       Enter・F2 で編集欄、数字を打つとその値で編集を始める、Delete・BackSpace で空にして始める
   * 名前（開閉のボタン）: → で最初の月、↑↓ でほかの人の名前
   * 日本語の変換中（isComposing）のキーは扱わない
   */
  function gridKeys(ev) {
    if (ev.isComposing || ev.keyCode === 229 || ev.altKey || ev.metaKey) return;
    const toggleBtn = ev.target.closest?.(".yn-me-plan-toggle");
    if (toggleBtn) {
      if (ev.ctrlKey) return;
      const tr = toggleBtn.closest("tr");
      let target = null;
      if (ev.key === "ArrowRight") target = tr.querySelector(".yn-plan-cell-btn");
      else if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
        let row = tr;
        do row = ev.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
        while (row && !row.classList.contains("yn-me-plan-row"));
        target = row?.querySelector(".yn-me-plan-toggle");
      }
      if (target) {
        ev.preventDefault();
        target.focus();
      }
      return;
    }
    const btn = ev.target.closest?.(".yn-plan-cell-btn");
    if (!btn) return;
    const td = btn.closest("td");
    const tr = td.closest("tr");
    const cellsOf = (row) => row.querySelectorAll(".yn-plan-cell-btn");
    let target = null;
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
      if (ev.ctrlKey) return;
      target = (ev.key === "ArrowLeft" ? td.previousElementSibling : td.nextElementSibling)?.querySelector(".yn-plan-cell-btn");
      // 最初の月から ← で名前（作業の行は人の行の名前）へ
      if (!target && ev.key === "ArrowLeft") {
        const owner = tr.classList.contains("yn-me-plan-row") ? tr : tr.parentElement.querySelector(`tr.yn-me-plan-row[data-member="${CSS.escape(tr.dataset.member ?? "")}"]`);
        target = owner?.querySelector(".yn-me-plan-toggle") ?? null;
      }
    } else if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      if (ev.ctrlKey) return;
      const idx = [...tr.children].indexOf(td);
      let row = tr;
      do row = ev.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
      while (row && !isGridRow(row));
      target = row?.children[idx]?.querySelector(".yn-plan-cell-btn");
    } else if (ev.key === "Home" || ev.key === "End") {
      const cells = cellsOf(tr);
      target = ev.key === "Home" ? cells[0] : cells[cells.length - 1];
      if (target === btn) target = null;
    } else if (ev.key === "=" && !ev.ctrlKey && cellOpeners.has(btn)) {
      // 合計を上限に合わせる（§173）。日本語配列では = に Shift が要るので Shift は見ない
      ev.preventDefault();
      cellOpeners.get(btn)({ viaKey: true, fit: true });
      return;
    } else if (!ev.ctrlKey && !ev.shiftKey && cellOpeners.has(btn)) {
      // 修正できないセル（申請中・保存後）は opener が無いので何もしない
      const open = cellOpeners.get(btn);
      if (ev.key === "F2") {
        ev.preventDefault();
        open({ viaKey: true });
      } else if (/^[0-9.]$/.test(ev.key)) {
        ev.preventDefault();
        open({ viaKey: true, initial: ev.key });
      } else if (ev.key === "Delete" || ev.key === "Backspace") {
        ev.preventDefault();
        open({ viaKey: true, initial: "" });
      } else if (ev.key === "Enter" || ev.key === " ") {
        // ボタンの既定（click）より先に、キーで開いたことを伝える
        ev.preventDefault();
        open({ viaKey: true });
      }
      return;
    }
    if (target) {
      ev.preventDefault();
      target.focus();
    }
  }

  /** 名前の列（左に固定）の下にセルが隠れないよう、表を横にずらす（狭い画面で ← で戻ったとき） */
  function revealCell(ev) {
    const btn = ev.target;
    if (!btn.classList?.contains("yn-plan-cell-btn")) return;
    const wrap = btn.closest(".yn-table-wrap");
    const head = btn.closest("tr")?.firstElementChild;
    if (!wrap || !head) return;
    const covered = head.getBoundingClientRect().right - btn.closest("td").getBoundingClientRect().left;
    if (covered > 0) wrap.scrollLeft -= covered;
  }

  const SCOPE_KEY = "yojitsu-navi:plan-cell-scope";

  /**
   * セルの編集欄。その月に掛かる案件ごとの人月・契約外予定・新しい案件の行。
   * 反映すると行を月で分けて書き直し、隣り合う同じ配分の行はまとめ直す
   */
  function openCellEditor(r, month, anchor, focusTarget = null, fk = `plan:cell:${r.memberId}:all:${month}`, { viaKey = false, initial = null, fit = false } = {}) {
    // ワンクリック調整（§173）: 増減する作業（人の行は作業が 1 つの月だけ）を選んだ状態で開き、合わせてそのまま反映する
    if (fit && !focusTarget) focusTarget = singleWorkAt(r.memberId, month);
    const fyLast = plan.months[plan.months.length - 1];
    const name = r.name || fmt(T.masters.unknownMemberValue, { id: r.memberId });
    const active = memberPeriodRows("assignments", r.memberId).filter((a) => a.startMonth <= month && month <= a.endMonth);
    const outAll = memberPeriodRows("outside", r.memberId);
    // 契約外予定は種別ごとに 1 欄（§50.1）。同じ月に同じ種別の行が重なっていれば欄を無効にする
    // 出す種別 = 表示中の期間に計画・実績がある種別。分類表に種別が無ければ種別なしの 1 欄
    const shownTypes = memberOutsideTypes(outAll, r.memberId);
    if (!shownTypes.length && !outsideTypeList.length) shownTypes.push("");
    const outs = shownTypes.map((type, i) => {
      const covering = outAll.filter((o) => sameType(o.type, type) && o.startMonth <= month && month <= o.endMonth);
      const before = covering.length === 1 ? covering[0].text : covering.length === 0 ? "" : null;
      const label = outsideLabel(type);
      const input = html`<input type="text" class="yn-input yn-plan-pop-num" inputmode="decimal" autocomplete="off" id=${`yn-plan-pop-out-${i}`} value=${before ?? ""} disabled=${before === null} aria-label=${fmt(T.plan.editRowAria, { project: label, month: monthJa(month) })}>`;
      return { type, label, covering, before, input };
    });
    // ワンクリック調整はこの月だけ（前回の選択は変えない）
    let scope = fit ? "month" : session.get(SCOPE_KEY) === "after" ? "after" : "month";
    let confirmed = false;
    const inputs = active.map((a, i) => {
      const input = html`<input type="text" class="yn-input yn-plan-pop-num" inputmode="decimal" autocomplete="off" id=${`yn-plan-pop-${i}`} value=${a.text} aria-label=${fmt(T.plan.editRowAria, { project: contractText(a.contractId), month: monthJa(month) })}>`;
      return { a, input, before: a.text };
    });
    // 追加する作業 = 案件 ＋ まだ出ていない運用保守以外の種別（作業の種類は人によって 100 を超えるので検索して選ぶ）
    const typeOptions = outsideTypeList.length ? outsideOptions(shownTypes) : [];
    // 案件の候補は反映範囲（この月だけ／この月以降）に契約があるかで印を付ける（§31.6）
    const proj = combobox({ id: "yn-plan-pop-project", name: "__plan_project", options: () => [...typeOptions, ...projectOptions({ from: month, to: scope === "after" && fyLast >= month ? fyLast : month })], value: "", placeholder: T.masters.workPlaceholder });
    const newNum = html`<input type="text" class="yn-input yn-plan-pop-num" inputmode="decimal" autocomplete="off" id="yn-plan-pop-new" aria-label=${fmt(T.plan.editRowAria, { project: T.plan.editNewRow, month: monthJa(month) })}>`;
    const msg = html`<p class="yn-me-form-msg" role="alert"></p>`;
    const note = html`<div class="yn-plan-pop-note"></div>`;
    const submit = html`<button type="submit" class="yn-btn yn-btn-primary">${T.plan.apply}</button>`;
    const afterNote = html`<span class="yn-me-small yn-plan-pop-after">${fmt(T.plan.scopeAfterNew, { last: monthJa(fyLast) })}</span>`;
    const scopeRadios = ["month", "after"].map((v) => {
      const input = html`<input type="radio" name="yn-plan-scope" value=${v} checked=${scope === v}>`;
      input.addEventListener("change", () => {
        scope = v;
        session.set(SCOPE_KEY, v);
        reset();
      });
      return html`<label class="yn-radio">${input}<span>${v === "month" ? T.plan.scopeMonth : T.plan.scopeAfter}</span></label>`;
    });
    const reset = () => {
      confirmed = false;
      note.replaceChildren();
      submit.textContent = T.plan.apply;
      afterNote.hidden = scope !== "after";
      cellEditor.refresh();
    };
    // 目標の上限までの余力（§122）: 案件の上限 − 今の計画の額（入力中の値との差を、この人の 1 人月の額で人月に直す）。目標の無い案件は出さない
    const roomOf = (contractId) => (model ? planRoomAt(model, planInputsNow(), contractId, month, planTree ?? undefined) : null);
    const perPm = (() => {
      const rate = rateFor(planInputsNow().masters, r.memberId, month).hourlyRate;
      return Number.isFinite(rate) ? rate * hoursOfMonth(month) : 0;
    })();
    const roomEls = new Map();
    const rooms = new Map();
    for (const { a } of inputs) {
      if (rooms.has(a.contractId)) continue;
      const room = roomOf(a.contractId);
      if (room?.room == null || perPm <= 0) continue;
      rooms.set(a.contractId, room);
      roomEls.set(a.contractId, h("p", { class: "yn-plan-pop-room", "data-contract": a.contractId, "aria-live": "polite" }));
    }
    const newRoomEl = h("p", { class: "yn-plan-pop-room is-new", "aria-live": "polite", hidden: true });
    const pmOf = (text) => {
      const v = parseNumberCell(allocationFromInput(text, "personMonth", 0));
      return Number.isFinite(v) ? v : 0;
    };
    // ワンクリック調整（§173）: その人のその月の上限（§119。limitAt と同じ）と、欄ごとのその月に掛かる割合
    // （開始日・終了日のある端の月は 1 未満。§123）。合計は入力中の値で数える
    const hol = holidayCache().set;
    const limitIdx = plan.months.indexOf(month);
    const limit = limitIdx >= 0 && r.activeMonths ? (r.activeMonths[limitIdx] ? r.capacity[limitIdx] : 1) : 1;
    const cap = capText(limit);
    const fitItems = [
      ...inputs.map(({ a, input }) => ({ input, share: periodShareAt(a, month, hol), label: contractText(a.contractId) })),
      ...outs.filter((o) => o.before !== null).map((o) => ({ input: o.input, share: o.covering[0] ? periodShareAt(o.covering[0], month, hol) : 1, label: o.label })),
      { input: newNum, share: 1, label: T.plan.editNewRow, isNew: true },
    ];
    // 同じ種別の行が重なっていて直せない運用保守以外の欄は、今の値のまま合計に入れる
    const fixedOut = outs.filter((o) => o.before === null).reduce((sum, o) => sum + valueAt(o.covering, month, hol), 0);
    const totalNow = () => fitItems.reduce((sum, x) => sum + pmOf(x.input.value) * x.share, fixedOut);
    const fitNext = (item) => fitAllocation(pmOf(item.input.value), item.share, totalNow(), limit);
    /** その欄を増減して合計を上限に合わせる。変わらなければ false */
    const fitInput = (item) => {
      const next = fitNext(item);
      if (next === null) return false;
      item.input.value = String(next);
      item.input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    };
    for (const item of fitItems) {
      item.button = h("button", { type: "button", class: "yn-btn yn-btn-sm yn-plan-pop-fit", "aria-label": fmt(T.plan.fitRowAria, { project: item.label, cap }) }, fmt(T.plan.fitLabel, { cap }));
      item.button.addEventListener("click", () => {
        fitInput(item);
        item.input.focus();
      });
    }
    const fitButtonOf = (input) => fitItems.find((x) => x.input === input)?.button ?? null;
    // 1 つの作業で 1.0 人月を超える値は打ち間違いのことが多いので、入力欄の下に注意を出す（止めはしない。§201）
    const bigNote = h("p", { class: "yn-plan-pop-big", role: "status", hidden: true });
    const checkBig = () => {
      const over = fitItems.filter((x) => !x.input.disabled && pmOf(x.input.value) > 1);
      for (const x of fitItems) x.input.classList.toggle("is-big", over.includes(x));
      const wasHidden = bigNote.hidden;
      bigNote.hidden = over.length === 0;
      // 注意が出たり消えたりすると高さが変わるので、画面からはみ出さないよう置き直す
      if (wasHidden !== bigNote.hidden && bigNote.isConnected) cellEditor.refresh();
      bigNote.textContent = over.length ? fmt(T.plan.bigValue, { items: over.map((x) => `${x.label} ${pm(pmOf(x.input.value))}`).join("、") }) : "";
    };
    const refreshFit = () => {
      for (const item of fitItems) item.button.disabled = item.input.disabled || (item.isNew && !proj.getValue()) || fitNext(item) === null;
    };
    /** 選んだ作業（案件）のこの月の契約 */
    const pickedContract = () => {
      const picked = proj.getValue();
      if (!picked || picked.startsWith(OUTSIDE_OPTION)) return null;
      const p = cIndex().projects.get(picked);
      // 月の途中で契約が切り替わる月（§181）は後の契約
      return p ? (contractSegments(p.contracts, month, month).at(-1)?.contractId ?? null) : null;
    };
    const showRoom = (el, yen) => {
      const over = yen < -0.5;
      // 残りは金額。人月はこの人の単価での目安なので括弧で添える（単価は人によって違う）
      const abs = Math.abs(yen);
      const man = abs >= 1e5 ? integer(Math.round(abs / 1e4)) : maxFractionFormat(1).format(abs / 1e4);
      el.classList.toggle("is-over", over);
      el.textContent = fmt(over ? T.plan.roomOver : T.plan.roomLeft, { man, pm: pm(abs / perPm) });
      el.title = fmt(T.plan.roomTitle, { cap: money(rooms.get(el.dataset.contract)?.cap ?? 0, "yen"), name });
    };
    const updateRooms = () => {
      // 入力中の値の差（同じ案件の欄は合わせる）
      const delta = new Map();
      for (const { a, input, before } of inputs) delta.set(a.contractId, (delta.get(a.contractId) ?? 0) + pmOf(input.value) - pmOf(before));
      const nc = pickedContract();
      if (nc) delta.set(nc, (delta.get(nc) ?? 0) + pmOf(newNum.value));
      for (const [id, el] of roomEls) showRoom(el, rooms.get(id).room - (delta.get(id) ?? 0) * perPm);
      newRoomEl.hidden = true;
      if (nc && !roomEls.has(nc) && perPm > 0) {
        if (!rooms.has(nc)) {
          const room = roomOf(nc);
          if (room?.room != null) rooms.set(nc, room);
        }
        if (rooms.has(nc)) {
          newRoomEl.dataset.contract = nc;
          showRoom(newRoomEl, rooms.get(nc).room - (delta.get(nc) ?? 0) * perPm);
          newRoomEl.hidden = false;
        }
      }
    };
    const form = html`<form class="yn-plan-pop-form" novalidate>
      <header class="yn-plan-pop-head">
        <div class="yn-title-with-tip"><h2 id="yn-plan-pop-title" class="yn-plan-pop-title">${fmt(T.plan.editTitle, { name, month: monthJa(month) })}</h2>${infoTip(T.plan.editLead, { label: T.masters.dialogTipLabel, guide: guideHref("@cell") })}</div>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => cellEditor.close()}>×</button>
      </header>
      ${inputs.length
        ? html`<ul class="yn-plan-pop-rows">${inputs.map(({ a, input }) => {
            const c = cIndex().byId.get(a.contractId);
            return html`<li><label for=${input.id}><span class="yn-plan-pop-project">${c ? c.project || c.customer : contractText(a.contractId)}</span>${c && c.project ? html`<span class="yn-me-hint">${c.customer}</span>` : null}</label><span class="yn-plan-pop-val">${input}<span class="yn-me-small">${T.plan.unitPersonMonth}</span>${fitButtonOf(input)}</span>${roomEls.get(a.contractId) ?? null}</li>`;
          })}</ul>`
        : html`<p class="yn-muted">${T.plan.tipNone}</p>`}
      <ul class="yn-plan-pop-rows yn-plan-pop-outside">${outs.map((o) => html`<li><label for=${o.input.id}><span class="yn-plan-pop-project">${o.label}</span><span class="yn-me-hint">${o.before === null ? T.planEdit.outsideOverlapHint : o.type ? T.planEdit.outsideTypeSub : T.planEdit.outsideSub}</span></label><span class="yn-plan-pop-val">${o.input}<span class="yn-me-small">${T.plan.unitPersonMonth}</span>${fitButtonOf(o.input)}</span></li>`)}</ul>
      <div class="yn-plan-pop-new">
        <label for="yn-plan-pop-project">${T.plan.editNewRow}</label>
        <div class="yn-plan-pop-new-row">${proj}<span class="yn-plan-pop-val">${newNum}<span class="yn-me-small">${T.plan.unitPersonMonth}</span>${fitButtonOf(newNum)}</span></div>
        ${newRoomEl}
      </div>
      <fieldset class="yn-plan-pop-scope"><legend>${T.plan.scopeLabel}</legend><div class="yn-radio-group">${scopeRadios}</div>${afterNote}</fieldset>
      ${msg}${note}${bigNote}
      <div class="yn-me-form-foot">
        <button type="button" class="yn-btn-link yn-plan-pop-full" onclick=${() => {
          cellEditor.close();
          openRowDialog({ fileId: "assignments", mode: "add", preset: { member_id: r.memberId, start_month: month, end_month: fyLast }, focus: fk });
        }}>${T.plan.openFull}</button>
        <button type="button" class="yn-btn" onclick=${() => cellEditor.close()}>${T.masters.cancel}</button>
        ${submit}
      </div>
    </form>`;
    afterNote.hidden = scope !== "after";
    updateRooms();
    refreshFit();
    checkBig();
    // 作業の選択は hidden の欄なので input が来ないことがある。change でも数え直す
    form.addEventListener("change", () => {
      updateRooms();
      refreshFit();
    });
    form.addEventListener("input", () => {
      updateRooms();
      refreshFit();
      checkBig();
      msg.textContent = "";
      if (confirmed) reset();
    });
    // Enter で反映したら次の月のセルへ進む（§145）。マウスで反映・取り消したときは今のセルに戻る。
    // 変換中の Enter（isComposing）は確定だけなので数えない
    let enterSubmit = false;
    let closeFk = fk;
    form.addEventListener("keydown", (ev) => {
      enterSubmit = ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229 && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
    });
    form.addEventListener("pointerdown", () => (enterSubmit = false));
    // = キーでその欄を増減して合計を上限に合わせる（§173）
    form.addEventListener("keydown", (ev) => {
      if (ev.key !== "=" || ev.isComposing || ev.keyCode === 229 || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const item = fitItems.find((x) => x.input === ev.target);
      if (!item) return;
      ev.preventDefault();
      fitInput(item);
    });
    const nextCellKey = () => {
      const i = plan.months.indexOf(month);
      return i >= 0 && i < plan.months.length - 1 ? fk.replace(new RegExp(`:${month}$`), `:${plan.months[i + 1]}`) : null;
    };
    /** Enter で反映したときだけ次の月へ（無ければ今のセルのまま） */
    const advance = () => {
      if (!enterSubmit) return;
      const next = nextCellKey();
      const el = next ? root.querySelector(`[data-fk="${CSS.escape(next)}"]`) : null;
      if (!el) return;
      // 閉じたときの「元のセルに戻す」は close イベント（後から来る）なので、戻す先も次の月にする
      closeFk = next;
      el.focus();
    };
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const result = buildCellEdit();
      if (result.error) {
        msg.textContent = result.error;
        result.focus?.focus();
        cellEditor.refresh();
        return;
      }
      if (!result.changes.length) {
        cellEditor.close();
        advance();
        return;
      }
      const months = new Set();
      let impactFile = null;
      let impactAll = null;
      for (const ch of result.changes) {
        const impact = impactBetween(docs[ch.fileId], ch.doc, range, impactContext());
        for (const m of impact.months) months.add(m);
        if (impact.months.length && (!impactAll || ch.fileId === "assignments")) {
          impactFile = ch.fileId;
          impactAll = impact;
        }
      }
      if (months.size && !confirmed) {
        confirmed = true;
        note.replaceChildren(impactNote(impactFile, { ...impactAll, months: [...months].sort() }, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) })));
        submit.textContent = fmt(T.plan.applyWithImpact, { n: months.size });
        cellEditor.refresh();
        submit.focus();
        return;
      }
      returnFocusKey = null;
      cellEditor.close();
      commitMany(result.changes, fk);
      advance();
    });

    const isNum = (text) => text.trim() === "" || Number.isFinite(parseNumberCell(allocationFromInput(text, "personMonth", 0)));
    const inRange = (text) => {
      const n = parseNumberCell(text);
      return text.trim() === "" || (Number.isFinite(n) && n >= 0);
    };

    /** 入力から新しい文書を作る（変わったファイルだけ changes に入れる） */
    function buildCellEdit() {
      let doc = docs.assignments;
      const touched = new Set();
      const num = (text) => allocationFromInput(text, "personMonth", 0);
      for (const { input } of inputs) if (!isNum(input.value)) return { error: T.plan.notNumber, focus: input };
      if (!isNum(newNum.value)) return { error: T.plan.notNumber, focus: newNum };
      for (const o of outs) {
        if (!isNum(o.input.value)) return { error: T.plan.notNumber, focus: o.input };
        if (!inRange(num(o.input.value))) return { error: T.planEdit.valueRange, focus: o.input };
      }
      const picked = proj.getValue();
      const newType = picked.startsWith(OUTSIDE_OPTION) ? picked.slice(OUTSIDE_OPTION.length) : null;
      const pKey = newType === null ? picked : "";
      const newVal = num(newNum.value);
      const newZero = newVal === "" || Math.abs(parseNumberCell(newVal)) < 1e-9;
      if (!newZero && !picked) return { error: T.plan.needProject, focus: proj.input };
      for (const { a, input, before } of inputs) {
        const after = num(input.value);
        const same = after === before || (after !== "" && before !== "" && Math.abs(parseNumberCell(after) - parseNumberCell(before)) < 1e-9);
        if (same) continue;
        const row = doc.rows.find((x) => x.id === a.rowId);
        if (!row) continue;
        const pieces = editMonthAllocation({ startMonth: a.startMonth, endMonth: a.endMonth, startDate: a.startDate ?? "", endDate: a.endDate ?? "", allocation: before }, month, after, scope);
        if (pieces.length === 0) doc = deleteRow(doc, a.rowId);
        else {
          // 開始日・終了日（§123）は元の行の端の月を持つ部分に残す
          doc = withDateColumns(doc, pieces);
          doc = updateRow(doc, a.rowId, { start_month: pieces[0].startMonth, end_month: pieces[0].endMonth, start_date: pieces[0].startDate ?? "", end_date: pieces[0].endDate ?? "", allocation: pieces[0].allocation });
          for (const p of pieces.slice(1)) doc = addRow(doc, { member_id: r.memberId, contract_id: a.contractId, start_month: p.startMonth, end_month: p.endMonth, start_date: p.startDate ?? "", end_date: p.endDate ?? "", allocation: p.allocation }).doc;
        }
        touched.add(a.contractId);
      }
      if (pKey && !newZero) {
        const p = cIndex().projects.get(pKey);
        const to = scope === "after" ? (fyLast >= month ? fyLast : month) : month;
        const segs = p ? contractSegments(p.contracts, month, to) : [];
        // 月の途中で契約が切り替わる所（§181）は区間に日付が付く
        if (segs.some((sg) => sg.startDate || sg.endDate)) doc = withDateColumns(doc, segs);
        for (const sg of segs) {
          doc = addRow(doc, { member_id: r.memberId, contract_id: sg.contractId, start_month: sg.startMonth, end_month: sg.endMonth, ...(sg.startDate || sg.endDate ? { start_date: sg.startDate ?? "", end_date: sg.endDate ?? "" } : {}), allocation: newVal }).doc;
          touched.add(sg.contractId);
        }
      }
      // 同じメンバー・契約で隣り合う同じ配分の行をまとめ直す（元の行を残す）
      for (const contractId of touched) {
        const rows = doc.rows
          .filter((x) => cellOf(doc, x, "member_id") === r.memberId && cellOf(doc, x, "contract_id") === contractId)
          .map((x) => ({ id: x.id, startMonth: cellOf(doc, x, "start_month"), endMonth: cellOf(doc, x, "end_month"), startDate: cellOf(doc, x, "start_date"), endDate: cellOf(doc, x, "end_date"), allocation: cellOf(doc, x, "allocation") }));
        const { keep, drop } = mergeAdjacent(rows, new Set(rows.filter((x) => doc.originals[x.id]).map((x) => x.id)));
        for (const [id, period] of keep) doc = updateRow(doc, id, { start_month: period.startMonth, end_month: period.endMonth, start_date: period.startDate ?? "", end_date: period.endDate ?? "" });
        for (const id of drop) doc = deleteRow(doc, id);
      }
      const changes = touched.size ? [{ fileId: "assignments", doc }] : [];
      // 契約外予定: この月だけ／この月以降（掛かっている行の終わりまで、無ければ表示中の期間の終わりまで）
      // 種別ごとに順に当てる（前の種別の変更を土台に次の種別を書き直す）
      let outDoc = docs.outside;
      for (const o of outs) {
        if (o.before === null) continue;
        const after = num(o.input.value);
        const same = after === o.before || (after !== "" && o.before !== "" && Math.abs(parseNumberCell(after) - parseNumberCell(o.before)) < 1e-9) || (after !== "" && o.before === "" && Math.abs(parseNumberCell(after)) < 1e-9);
        if (same) continue;
        const to = scope === "month" ? month : o.covering[0] ? o.covering[0].endMonth : fyLast >= month ? fyLast : month;
        const res = rangeEditDoc(outDoc, r.memberId, { kind: "outside", type: o.type }, month, to, after);
        if (res.error) return { error: res.error, focus: o.input };
        if (res.doc) outDoc = res.doc;
      }
      if (newType !== null && !newZero) {
        const to = scope === "after" ? (fyLast >= month ? fyLast : month) : month;
        const res = rangeEditDoc(outDoc, r.memberId, { kind: "outside", type: newType }, month, to, newVal);
        if (res.error) return { error: res.error, focus: newNum };
        if (res.doc) outDoc = res.doc;
      }
      if (outDoc !== docs.outside) changes.push({ fileId: "outside", doc: outDoc });
      return { changes };
    }

    cellEditor.open(anchor, form, { onClose: () => focusKey(closeFk) });
    // 作業の行で計画の無い月: その作業を選んだ状態で人月の欄から（この月に契約がある案件だけ。§145）
    let presetNew = false;
    if (focusTarget?.kind === "project" && !inputs.some(({ a }) => projectOfContract(a.contractId).key === focusTarget.key)) {
      const p = cIndex().projects.get(focusTarget.key);
      if (p && contractSegments(p.contracts, month, month).length) {
        proj.setValue(focusTarget.key);
        presetNew = true;
        updateRooms();
      }
    }
    const first = presetNew
      ? newNum
      : focusTarget?.kind === "outside"
        ? (outs.find((o) => sameType(o.type, focusTarget.type ?? "") && !o.input.disabled)?.input ?? null)
        : focusTarget
          ? (inputs.find(({ a }) => projectOfContract(a.contractId).key === focusTarget.key)?.input ?? (focusTarget.kind === "project" ? proj.input : null))
          : null;
    // 人の行: 入っている値の欄（案件 → 運用保守以外）から。何も無ければ作業の選択から
    const filled = [...inputs.map((x) => x.input), ...outs.filter((o) => !o.input.disabled && o.before !== "").map((o) => o.input)];
    const el = first ?? filled[0] ?? proj.input;
    if (presetNew) refreshFit();
    // ワンクリック調整（§173）: その作業の欄を合わせてそのまま反映する（過去の月に及ぶときは確認を出して止まる）。
    // 合わせても変わらなければ閉じる。増減できる欄が無ければ（契約の無い月など）普通に開いたまま
    if (fit) {
      // 同じ案件の行がこの月に 2 つ以上（どれを増減するか決まらない）・契約の無い月に足すときは、合わせずに開く
      const sameProject = focusTarget?.kind === "project" ? inputs.filter(({ a }) => projectOfContract(a.contractId).key === focusTarget.key).length : 0;
      const p = presetNew ? cIndex().projects.get(focusTarget.key) : null;
      const ambiguous = sameProject > 1 || (presetNew && !(p && contractsCover(p.contracts, month, month)));
      const item = first && !ambiguous ? fitItems.find((x) => x.input === first && !x.input.disabled) : null;
      if (item) {
        if (!fitInput(item)) {
          cellEditor.close();
          return;
        }
        form.requestSubmit(submit);
        return;
      }
    }
    // 数字・Delete で始めたとき（§145）: 最初に入る欄（Enter で開いたときと同じ欄）をその文字にする。
    // 作業の選択から始めるときは人月の欄に入れて、作業を選ばせる
    if (viaKey && initial !== null) {
      const target = el === proj.input ? null : el;
      if (target) {
        target.value = initial;
        updateRooms();
        target.focus();
        target.setSelectionRange?.(target.value.length, target.value.length);
        return;
      }
      if (initial !== "") newNum.value = initial;
      updateRooms();
    }
    el.focus();
    el.select?.();
  }

  // ---- 行の追加・修正ダイアログ --------------------------------------------
  /** withOutside: 案件の欄に運用保守以外の種別も候補に出す（リソース計画の「計画を追加」。§50.6） */
  function fieldFor(fileId, col, value, disabled, { withOutside = false, projectName = "" } = {}) {
    const id = `yn-me-f-${col.name}`;
    const req = col.required;
    if (col.input === "kind") {
      return html`<select id=${id} name=${col.name} class="yn-select" required=${req} disabled=${disabled}>
        ${["employee", "partner"].map((k) => html`<option value=${k} selected=${value === k}>${KIND_LABELS[k]}</option>`)}
        ${value !== "" && value !== "employee" && value !== "partner" ? html`<option value=${value} selected>${value}${T.masters.invalidValue}</option>` : null}
      </select>`;
    }
    if (col.input === "status") {
      // 在籍状態（§35・§155）。CSV では空 = 在籍、何か書いてあれば不在。「休」「一時」を含めば一時不在、ほかは終了。
      // 書いてある値（退職・休職など）は、同じ種類を選んでいる間はそのまま残す
      const st = memberStatus(value);
      const kept = (kind) => (st.leave === kind ? value : T.members.leave[kind]);
      return html`<select id=${id} name=${col.name} class="yn-select" disabled=${disabled} aria-describedby=${`${id}-hint`}>
        <option value="" selected=${!st.leave}>${T.masters.statusActive}</option>
        <option value=${kept("temporary")} selected=${st.leave === "temporary"}>${T.members.leave.temporary}</option>
        <option value=${kept("permanent")} selected=${st.leave === "permanent"}>${T.members.leave.permanent}</option>
      </select>`;
    }
    if (col.input === "team") {
      // 組織は数十件あるので、文字で探せる選択欄（§117 と同じ木の並び。§194）。空 = なし
      const cb = combobox({ id, name: col.name, options: [{ value: "", label: T.masters.noneOption }, ...teamTreeOptions()], value, required: req, disabled, placeholder: T.masters.noneOption, emptyLabel: "", max: Infinity, selectOnFocus: true, describedBy: `${id}-hint`, unknownLabel: (x) => `${x}${T.masters.unknownTeam}` });
      cb.classList.add("yn-team-combo");
      return cb;
    }
    if (col.input === "project") {
      // 案件で選ぶ（値は案件のキー）。ファイルに無い契約を指す既存の行は "c:<ID>" のまま持つ（§31.3）
      const c = cIndex().byId.get(value);
      const v = value === "" ? "" : c ? projectKey(c.customer, c.project) : `c:${value}`;
      // 候補を開くたびに、フォームの開始月〜終了月に契約があるかで印を付ける（§31.6）
      const periodOf = (root) => {
        const f = root?.closest?.("form");
        const from = monthOfField(f?.elements?.namedItem?.("start_month")?.value ?? f?.elements?.namedItem?.("start_date")?.value);
        const to = monthOfField(f?.elements?.namedItem?.("end_month")?.value ?? f?.elements?.namedItem?.("end_date")?.value) || from;
        return from && to ? { from, to } : null;
      };
      return combobox({ id, name: PROJECT_FIELD, options: (root) => (withOutside ? [...outsideOptions(), ...projectOptions(periodOf(root))] : projectOptions(periodOf(root))), value: v, required: req, disabled, placeholder: withOutside ? T.masters.workPlaceholder : T.masters.projectPlaceholder, describedBy: `${id}-hint`, unknownLabel: (x) => fmt(T.masters.unknownContractValue, { id: x.replace(/^c:/, "") }) });
    }
    if (col.input === "target") {
      // 目標の対象（§63）: チーム・顧客・案件から 1 つ。値は「種類:ID」
      const kindOf = (v) => v.slice(0, v.indexOf(":"));
      const idOf = (v) => v.slice(v.indexOf(":") + 1);
      return combobox({ id, name: TARGET_FIELD, options: targetOptions(), value, required: req, disabled, placeholder: T.masters.targetPlaceholder, describedBy: `${id}-hint`, unknownLabel: (x) => `${goalTargetName(kindOf(x), idOf(x))}${T.masters.invalidValue}` });
    }
    if (col.input === "percent") {
      return html`<input id=${id} name=${col.name} class="yn-input" type="text" value=${value} required=${req} disabled=${disabled} autocomplete="off" inputmode="decimal" aria-describedby=${`${id}-hint`}>`;
    }
    if (col.input === "member") {
      return combobox({ id, name: col.name, options: memberOptions(), value, required: req, disabled, placeholder: T.masters.memberPlaceholder, describedBy: `${id}-hint`, unknownLabel: (x) => fmt(T.masters.unknownMemberValue, { id: x }) });
    }
    if (col.input === "rateKey") {
      // 役職名（新しい役職も入れられる）か、個人単価ならメンバーを名前で選ぶ
      const titles = titleOptions().map((t) => ({ value: t, label: t, sub: T.members.colTitle }));
      const people = memberOptions().map((o) => ({ ...o, sub: [T.masters.personalRateHint, o.sub].filter(Boolean).join(" ・ ") }));
      return combobox({ id, name: col.name, options: [...titles, ...people], value, required: req, disabled, allowCustom: true, describedBy: `${id}-hint` });
    }
    if (col.input === "allocation") {
      // 入力は人月か時間を選べる。保存は人月（§23.2）
      const unitSel = html`<select id=${`${id}-unit`} name="__allocation_unit" class="yn-select yn-me-unit" disabled=${disabled}>
        <option value="personMonth" selected>${T.plan.unitPersonMonth}</option>
        <option value="hours">${T.plan.unitHours}</option>
      </select>`;
      const input = html`<input id=${id} name=${col.name} class="yn-input" type="text" value=${value} required=${req} disabled=${disabled} autocomplete="off" inputmode="decimal" aria-describedby=${`${id}-hint ${id}-conv`}>`;
      const conv = html`<span class="yn-me-conv" id=${`${id}-conv`} aria-live="polite"></span>`;
      // 時間 ⇔ 人月は開始月の稼働時間（営業日 × 1 日の時間）で換算する（§114）
      const baseMonth = () => hoursBaseMonth(input);
      const update = () => {
        const m = baseMonth();
        const std = hoursOfMonth(m);
        const out = allocationFromInput(input.value, unitSel.value, std);
        const n = parseNumberCell(out);
        conv.textContent = out === "" || !Number.isFinite(n) ? "" : unitSel.value === "hours" ? fmt(T.plan.convFromHours, { hours: input.value.trim(), pm: out, std, month: monthJa(m) }) : fmt(T.plan.convFromPm, { pm: out, hours: hoursFromAllocation(n, std), month: monthJa(m) });
        // 1 つの作業で 1.0 人月を超える値は注意（§201。セルの編集欄と同じ。止めはしない）
        const big = Number.isFinite(n) && n > 1;
        input.classList.toggle("is-big", big);
        if (big) conv.textContent += ` ${fmt(T.plan.bigValueOne, { pm: pm(n) })}`;
      };
      let lastUnit = "personMonth";
      unitSel.addEventListener("change", () => {
        // 単位を切り替えたら、入っている値を新しい単位に換算して見せる
        const n = parseNumberCell(input.value);
        const std = hoursOfMonth(baseMonth());
        if (input.value.trim() !== "" && Number.isFinite(n)) input.value = lastUnit === "personMonth" ? String(hoursFromAllocation(n, std)) : allocationFromInput(String(n), "hours", std);
        lastUnit = unitSel.value;
        update();
      });
      input.addEventListener("input", update);
      // 開始月を変えたら換算し直す（フォームに入ってから付ける）
      queueMicrotask(() => {
        input.closest?.("form")?.addEventListener("input", (ev) => {
          if (ev.target !== input && (ev.target?.name === "start_month" || ev.target?.id === "yn-me-chg-from")) update();
        });
        update();
      });
      update();
      return html`<span class="yn-me-alloc">${input}<label class="visually-hidden" for=${`${id}-unit`}>${T.plan.unitSelectLabel}</label>${unitSel}</span>${conv}`;
    }
    if (col.input === "org") {
      // 事業本部・部・課（§31.5）。役職と同じく既存の値から選べる。組織のマスタは持たないので、新しい名前もそのまま書ける
      const listId = `${id}-list`;
      return html`<span class="yn-me-combo"><input id=${id} name=${col.name} class="yn-input" type="text" value=${value} disabled=${disabled} list=${listId} autocomplete="off" aria-describedby=${`${id}-hint`}><datalist id=${listId}>${orgOptions(col.name).map((v) => html`<option value=${v}></option>`)}</datalist></span>`;
    }
    if (col.input === "expenseType") {
      // 費用の種類（§198）: マスタを持たず、予算枠・実績にある種類から選ぶか新しく書く（役職・組織と同じ）
      const listId = `${id}-list`;
      return html`<span class="yn-me-combo"><input id=${id} name=${col.name} class="yn-input" type="text" value=${value} required=${req} disabled=${disabled} list=${listId} autocomplete="off" aria-describedby=${`${id}-hint`}><datalist id=${listId}>${expenseTypeOptions().map((v) => html`<option value=${v}></option>`)}</datalist></span>`;
    }
    if (col.input === "level") {
      const listId = `${id}-list`;
      return html`<span class="yn-me-combo"><input id=${id} name=${col.name} class="yn-input" type="text" value=${value} disabled=${disabled} list=${listId} autocomplete="off" aria-describedby=${`${id}-hint`}><datalist id=${listId}>${levelOptions().map((v) => html`<option value=${v}></option>`)}</datalist></span>`;
    }
    if (col.input === "outsideType") {
      // 運用保守以外の種別（§50.1）。分類表の種別から検索して選ぶ（人によって 100 を超えるため）。分類表に無い値も消さずに残す。空 = 種別なし
      const v = outsideTypeList.find((t) => sameType(t, value)) ?? value;
      return combobox({ id, name: col.name, options: outsideTypeList.map((t) => ({ value: t, label: t })), value: v, disabled, placeholder: outsideTypeList.length ? T.masters.workTypePlaceholder : T.masterFiles.outsideNoType, describedBy: `${id}-hint`, unknownLabel: (x) => `${x}${T.masters.invalidValue}` });
    }
    if (col.input === "flag") {
      // 仮の値（§103）: 空 = 本番の値、1 = 仮。CSV に書いてある別の表記（true・仮 など）はそのまま残す
      const on = isProvisionalCell(value);
      return html`<select id=${id} name=${col.name} class="yn-select" disabled=${disabled} aria-describedby=${`${id}-hint`}>
        <option value="" selected=${!on}>${T.masterFiles.provisionalNo}</option>
        <option value=${on ? value : "1"} selected=${on}>${T.masterFiles.provisionalYes}</option>
      </select>`;
    }
    if (col.input === "officialProject" && officialProjects().length > 0) {
      // 正式な案件（§137）: 案件名で選ぶ。選ぶと顧客名・案件名は正式な値にする（読み取りで上書き）
      // 案件名が同じ正式な案件（§98 の候補）を先に
      const form = (k) => normalizeName(k ?? "");
      const here = form(projectName);
      const all = officialProjects().map((p) => ({ value: p.projectId, label: p.projectName, sub: `${p.customerName} ・ ${p.projectId}`, search: p.projectId }));
      const options = here === "" ? all : [...all.filter((o) => form(o.label) === here), ...all.filter((o) => form(o.label) !== here)];
      return combobox({ id, name: col.name, options, value, disabled, placeholder: T.masters.noneOption, emptyLabel: "", describedBy: `${id}-hint`, unknownLabel: (x) => `${x}${T.masters.invalidValue}` });
    }
    if (col.input === "customer") {
      // 顧客名（§103）: 案件の顧客名から選ぶ（案件の無い顧客も書ける。検証で警告）
      const listId = `${id}-list`;
      return html`<span class="yn-me-combo"><input id=${id} name=${col.name} class="yn-input" type="text" value=${value} required=${req} disabled=${disabled} list=${listId} autocomplete="off" aria-describedby=${`${id}-hint`}><datalist id=${listId}>${customerOptions().map((v) => html`<option value=${v}></option>`)}</datalist></span>`;
    }
    if (col.input === "date") {
      return html`<input id=${id} name=${col.name} class="yn-input" type="date" value=${/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""} required=${req} disabled=${disabled} aria-describedby=${`${id}-hint`}>`;
    }
    if (col.input === "month") {
      return html`<input id=${id} name=${col.name} class="yn-input" type="month" value=${/^\d{4}-\d{2}$/.test(value) ? value : ""} required=${req} disabled=${disabled} aria-describedby=${`${id}-hint`}>`;
    }
    if (col.input === "title") {
      // 役職はプルダウンで選ぶ（§31.5）。候補は単価マスタとメンバーの役職から作る（新しい役職は単価マスタに行を足す）
      const opts = titleOptions();
      return html`<select id=${id} name=${col.name} class="yn-select" required=${req} disabled=${disabled} aria-describedby=${`${id}-hint`}>
        <option value="" selected=${value === ""}>${T.masters.noneOption}</option>
        ${opts.map((t) => html`<option value=${t} selected=${value === t}>${t}</option>`)}
        ${value !== "" && !opts.includes(value) ? html`<option value=${value} selected>${value}</option>` : null}
      </select>`;
    }
    if (col.name === "note") {
      // メモは複数行を書ける（CSV の改行入りのメモを 1 行の欄で読み込むと改行が消え、ほかの列だけ直しても書き戻してしまうため。§152）
      const ta = html`<textarea id=${id} name=${col.name} class="yn-input yn-me-note" rows="2" disabled=${disabled} autocomplete="off" aria-describedby=${`${id}-hint`}></textarea>`;
      ta.value = value;
      return ta;
    }
    if (col.input === "number") {
      // 金額・単価は 3 桁ごとにカンマを付けて見せる（§194。保存はカンマなし）
      const input = html`<input id=${id} name=${col.name} class="yn-input yn-me-number" type="text" value=${groupDigits(value)} required=${req} disabled=${disabled} autocomplete="off" inputmode="decimal" aria-describedby=${`${id}-hint`}>`;
      input.addEventListener("blur", () => {
        const v = groupDigits(input.value);
        if (v !== input.value) input.value = v;
      });
      return input;
    }
    return html`<input id=${id} name=${col.name} class="yn-input" type="text" value=${value} required=${req} disabled=${disabled} autocomplete="off" aria-describedby=${`${id}-hint`}>`;
  }

  /** 過去月への影響の注記。何が変わるかは、過去の月で値が変わる列で出し分ける（§19.1） */
  function impactNote(fileId, impact, tail) {
    const eff = describeImpactEffects(fileId, impact.columns);
    return html`<p class="yn-me-impact" role="alert" data-cost-changes=${eff.costChanges ? "true" : "false"}><span aria-hidden="true">!</span> <strong>${T.masters.impact1} ${integer(impact.months.length)} ${T.masters.impact2}</strong><br>${describeImpactMonths(impact.months)} ${T.masters.particleNo}${eff.effects.join("、")}${T.masters.impact3}${eff.note ? html`<strong class="yn-me-impact-safe">${eff.note}</strong>` : null}${tail}</p>`;
  }

  /**
   * 登録・修正の画面のまとまり（§194）: [見出しのキー（T.masters.formGroups）, 列の並び]。決める順に並べる。
   * ここに無い列は最後の「その他」へ。いつから効くか（適用開始日）は別に先頭へ出す
   */
  const FORM_GROUPS = {
    members: [["person", ["member_id", "name"]], ["role", ["kind", "title", "status"]], ["affiliation", ["division", "department", "section", "team_id"]]],
    rates: [["rate", ["key", "hourly_rate", "provisional"]]],
    teams: [["org", ["team_id", "name", "level"]], ["parent", ["parent_team_id", "leader_member_id"]]],
    contracts: [["project", ["project_id", "customer_name", "project_name"]], ["periodAmount", ["start_date", "end_date", "total_amount", "profit_amount"]], ["charge", ["team_id", "document_path", "cost_estimate_path", "note"]]],
    customers: [["customer", ["customer_name", "team_id", "note"]]],
    holidays: [["holiday", ["date", "name"]]],
    assignments: [["assign", ["member_id", "contract_id"]], ["periodAlloc", ["start_month", "end_month", "allocation"]]],
    outside: [["assign", ["member_id", "type"]], ["periodAlloc", ["start_month", "end_month", "person_months", "note"]]],
    targets: [["target", ["target_id"]], ["goal", ["remaining_rate", "start_month", "end_month", "note"]]],
    expenseBudgets: [["expense", ["contract_id", "expense_type"]], ["expenseWhen", ["start_date", "end_date", "amount", "vendor", "note"]]],
    expenses: [["expense", ["contract_id", "expense_type"]], ["expenseWhen", ["start_date", "end_date", "amount", "vendor", "note"]]],
  };

  /** 正式な案件ID の無い案件で変えられる列（§137） */
  const CONTRACT_LINK_COLUMNS = ["customer_name", "project_name", "project_id"];

  /** 案件（§80）の入力欄の補足（アサインの案件欄と同じ列名でも中身が違うもの） */
  const CONTRACT_HINTS = {
    contract_id: T.masters.hintContractId,
    total_amount: T.masters.hintTotalAmount,
    profit_amount: T.masters.hintProfitAmount,
    // 契約期間は日付（§181）。月の途中は予算を営業日で日割り
    start_date: T.masters.hintContractStartDate,
    end_date: T.masters.hintContractEndDate,
  };
  /** 工数以外の費用（§198）の入力欄の補足 */
  const EXPENSE_HINTS = {
    contract_id: T.masters.hintExpenseProject,
    expense_type: T.masters.hintExpenseType,
    start_date: T.masters.hintExpenseDate,
    end_date: T.masters.hintExpenseEndDate,
    amount: T.masters.hintExpenseAmount,
    vendor: T.masters.hintExpenseVendor,
  };
  const FIELD_HINTS = {
    effective_from: T.masters.hintEffectiveFrom,
    start_month: "YYYY-MM",
    end_month: T.masters.hintMonth,
    allocation: T.masters.hintAllocation,
    level: T.masters.hintLevel,
    leader_member_id: T.masters.hintLeader,
    parent_team_id: T.masters.hintParentTeam,
    hourly_rate: T.masters.hintRate,
    key: T.masters.hintRateKey,
    member_id: T.masters.hintMember,
    contract_id: T.masters.hintProject,
    team_id: T.masters.hintTeamId,
    title: T.masters.hintTitle,
    status: T.masters.statusHint,
    target_id: T.masters.hintTarget,
    remaining_rate: T.masters.hintRemainingRate,
  };

  /**
   * 日付の欄 1 つで入れる列（§123）: 月の列 → 日付の列・端（開始 / 終了）。
   * 画面は日付だけ。CSV は月の列に月、月の初日・末日でないときだけ日付の列に日付を書く（今のデータのまま読める）
   */
  const DATE_PAIRS = {
    assignments: { start_month: { dateCol: "start_date", side: "start", label: T.masterFiles.colStartDate, hint: T.masters.hintStartDate }, end_month: { dateCol: "end_date", side: "end", label: T.masterFiles.colEndDate, hint: T.masters.hintEndDate } },
    outside: { start_month: { dateCol: "start_date", side: "start", label: T.masterFiles.colStartDate, hint: T.masters.hintStartDate }, end_month: { dateCol: "end_date", side: "end", label: T.masterFiles.colEndDate, hint: T.masters.hintEndDate } },
    // 異動・役職・在籍・単価も日付から効く（§186）。members は旧名 status_date も読み、画面で保存した行は effective_date に移す
    members: { effective_from: { dateCol: "effective_date", legacyCol: "status_date", side: "start", label: T.masterFiles.colEffectiveFromDate, hint: T.masters.hintEffectiveFromDate } },
    rates: { effective_from: { dateCol: "effective_date", side: "start", label: T.masterFiles.colEffectiveFromDate, hint: T.masters.hintEffectiveFromDate } },
  };
  /** 月の列と日付の列から、画面の日付の欄の値（月だけなら開始は初日・終了は末日。月が不正なら空） */
  function pairedDateValue(record, monthCol, pair) {
    const m = String(record?.[monthCol] ?? "").trim();
    if (!/^\d{4}-\d{2}$/.test(m)) return "";
    const d = String(record?.[pair.dateCol] ?? "").trim() || (pair.legacyCol ? String(record?.[pair.legacyCol] ?? "").trim() : "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(m)) return d;
    return pair.side === "start" ? firstDayOf(m) : lastDayOf(m);
  }
  /** フォームの開始の欄（日付か月）の月。無ければ "" */
  function monthOfField(v) {
    const t = String(v ?? "").trim();
    return /^\d{4}-\d{2}(-\d{2})?$/.test(t) ? t.slice(0, 7) : "";
  }

  /**
   * フォームの値（アサインの contract_id 欄は案件のキー）を、書き込む行の値の配列にする（§31.3）
   * 案件の契約へ期間の月ごとに割り当て、契約が切り替わる所で行を分ける。アサイン以外はそのまま 1 行
   */
  function resolveProjectRows(fileId, values) {
    if (fileId === "expenseBudgets" || fileId === "expenses") return expenseContractRows(values);
    if (fileId !== "assignments") return [values];
    const v = values.contract_id ?? "";
    if (v.startsWith("c:")) return [{ ...values, contract_id: v.slice(2) }];
    const p = cIndex().projects.get(v);
    if (!p) return [values];
    const segs = contractSegments(p.contracts, values.start_month, values.end_month, { startDate: values.start_date ?? "", endDate: values.end_date ?? "" });
    if (segs.length === 0) {
      // 月が未入力・逆順など。開始月に最も近い契約を入れておき、期間の誤りは検証で知らせる
      const latest = p.contracts.reduce((a, b) => (b.startMonth > a.startMonth ? b : a));
      return [{ ...values, contract_id: latest.contractId }];
    }
    // 開始日・終了日（§123）は、入れた期間の端の月を持つ行にだけ付ける
    // 契約が月の途中で切り替わる所（§181）は区間の日付
    return segs.map((sg) => ({ ...values, contract_id: sg.contractId, start_month: sg.startMonth, end_month: sg.endMonth, start_date: sg.startDate ?? (sg.startMonth === values.start_month ? (values.start_date ?? "") : ""), end_date: sg.endDate ?? (sg.endMonth === values.end_month ? (values.end_date ?? "") : "") }));
  }

  /**
   * 工数以外の費用（§198）: 案件 → 開始日を期間に含む契約（無ければ開始日に最も近い契約。期間外は検証で知らせる）
   */
  function expenseContractRows(values) {
    const v = values.contract_id ?? "";
    if (v.startsWith("c:")) return [{ ...values, contract_id: v.slice(2) }];
    const p = cIndex().projects.get(v);
    if (!p || p.contracts.length === 0) return [values];
    // 期間の行が案件の更新をまたぐときは、契約ごとの行に分ける（金額は日数で按分）
    const amount = parseNumberCell(values.amount ?? "");
    const split = splitExpenseByContracts({ startDate: values.start_date ?? "", endDate: values.end_date ?? "", amount }, p.contracts, holidayCache().set);
    if (split) return split.map((x) => ({ ...values, contract_id: x.contractId, start_date: x.startDate, end_date: x.endDate, amount: String(x.amount) }));
    return [expenseContractRow(values, p)];
  }
  function expenseContractRow(values, p) {
    const day = String(values.start_date ?? "").trim();
    const hit = p.contracts.find((c) => /^\d{4}-\d{2}-\d{2}$/.test(day) && contractCoversDate(c, day));
    const near = (c) => (day === "" ? 0 : Math.min(Math.abs(Date.parse(`${c.startMonth}-01`) - Date.parse(day)), Math.abs(Date.parse(`${c.endMonth}-01`) - Date.parse(day))));
    const pick = hit ?? p.contracts.reduce((a, b) => (near(b) < near(a) ? b : a));
    return { ...values, contract_id: pick.contractId };
  }

  /**
   * 追加（mode: "add"、template があればその行を写して適用開始月を翌月に）／修正（mode: "edit"）
   */
  /**
   * 新しい案件は、まず正式な案件（§98 の projects.csv）のうち、まだ案件に結び付いていないものから探して選ぶ（§196）。
   * 選ぶと顧客名・案件名・正式な案件ID の入った登録の画面へ（データ確認の「案件に登録」と同じ。§103）。
   * 見つからないときだけ「正式な案件に無い案件として入力」で今の登録の画面へ。正式な案件の一覧が無い・全部登録済みなら、すぐ登録の画面へ。
   * 自動では結び付けない（選ぶのは人。曖昧な一致はしない）
   */
  function openOfficialPick(focus) {
    if (locked || pendingDraft) return;
    const doc = docs.contracts;
    const linked = new Set(doc.rows.map((r) => cellOf(doc, r, "project_id")).filter(Boolean));
    const candidates = officialProjects().filter((p) => !linked.has(p.projectId));
    if (candidates.length === 0) {
      openRowDialog({ fileId: "contracts", mode: "add", focus });
      return;
    }
    returnFocusKey = focus;
    // 同じ案件名の案件がもう登録されている候補には印（二重登録を避ける。§126 の「同じ案件名の案件」と同じ考え）
    const names = new Set(doc.rows.map((r) => normalizeName(cellOf(doc, r, "project_name"))));
    const options = sortedBy(candidates, (a, b) => compareText(a.customerName, b.customerName) || compareText(a.projectName, b.projectName) || compareId(a.projectId, b.projectId)).map((p) => ({
      value: p.projectId,
      label: p.projectName,
      sub: [p.customerName, names.has(normalizeName(p.projectName)) ? T.masters.officialPickSameName : ""].filter(Boolean).join(" ・ "),
      search: p.customerName,
    }));
    // 押した要素の click が画面の外を押したとして閉じないよう、押し終えてから中身を入れ替える
    // 待つ間に閉じられた（× や画面の外を押した）ときは登録の画面を開かない
    const toForm = (preset) =>
      setTimeout(() => {
        if (dialog.open && pick.isConnected) openRowDialog({ fileId: "contracts", mode: "add", preset, focus });
      }, 0);
    const pick = combobox({
      id: "yn-me-official-pick",
      name: "__official_pick",
      options,
      placeholder: T.masters.officialPickPlaceholder,
      onChange: (v) => {
        // 欄を離れたときの確定（閉じるボタン・画面の外を押したときなど）では進まない。候補を選ぶ・Enter のときだけ
        if (document.activeElement !== pick.input) return;
        const p = candidates.find((x) => x.projectId === v);
        if (p) toForm({ project_id: p.projectId, customer_name: p.customerName, project_name: p.projectName });
      },
    });
    const manual = html`<button type="button" class="yn-btn" data-role="manual">${T.masters.officialPickManual}</button>`;
    manual.addEventListener("click", () => toForm(null));
    const cancel = html`<button type="button" class="yn-btn">${T.masters.cancel}</button>`;
    cancel.addEventListener("click", () => dialog.close());
    // 押した瞬間に検索欄から離れると候補が閉じてボタンの位置がずれ、押した所が画面の外になる。押しても検索欄から離れないように
    for (const btn of [manual, cancel]) btn.addEventListener("mousedown", (ev) => ev.preventDefault());
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <div class="yn-title-with-tip"><h2 id="yn-me-dialog-title" class="yn-dialog-title">${T.ledger.addNew.contracts}</h2>${infoTip(T.masters.officialPickTip, { label: T.masters.dialogTipLabel, guide: guideHref("#guide-masters#contract-add") })}</div>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onmousedown=${(ev) => ev.preventDefault()} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body yn-me-official-pick">
        <div class="yn-me-field"><label for="yn-me-official-pick">${T.masters.officialPickLabel}</label>${pick}</div>
        <div class="yn-me-form-foot">${cancel}${manual}</div>
      </div>
    </div>`);
    if (!dialog.open) dialog.showModal();
    // 開いたらすぐ候補を出す（打てば絞れる）
    pick.input.focus();
    pick.input.click();
  }

  /** 行の追加・修正の画面の Esc の確かめ（§194）を外すためのもの */
  let rowDialogGuard = null;
  function openRowDialog({ fileId, mode, rowId = null, template = null, preset = null, focus }) {
    if (locked || pendingDraft) return;
    returnFocusKey = focus;
    const def = MASTER_FILES[fileId];
    const doc = docs[fileId];
    // 列が無くても入れられる列（§103 の仮の値）は欄を出し、値を入れたときに見出しへ足す
    const columns = def.columns.filter((c) => doc.header.includes(c.name) || c.addOnInput);
    const row = rowId ? doc.rows.find((r) => r.id === rowId) : null;
    const isOriginal = !!(row && doc.originals[row.id]);
    // 画面で足す行（§103 の案件）は、保存するまで取り込みの列も入れられる
    const newRow = !!def.addable && ((mode === "add" && !template) || (mode === "edit" && !isOriginal));
    // 正式な案件ID の無い案件（取り込みで書き換わらない行。§137）は、登録済みでも正式な案件を選んで結び付けるか、顧客名・案件名を直せる。
    // 結び付いた案件も、正式な案件の一覧があれば結び付け先を選び直す・外すことができる（顧客名・案件名は選んだ正式な案件の値。§152）
    const linkable = fileId === "contracts" && !!row && (cellOf(doc, row, "project_id") === "" || officialProjects().length > 0);
    const importedCol = (name) => !!def.editableColumns && !def.editableColumns.includes(name) && !newRow && !(linkable && CONTRACT_LINK_COLUMNS.includes(name));
    // 目標の対象の種類は、対象の欄（種類:ID）でまとめて入れる
    // 取り込む列（案件の顧客名・案件名など。§80）は入力欄にせず、上に値だけ出す
    const pairs = DATE_PAIRS[fileId] ?? {};
    const pairedDateCols = new Set(Object.values(pairs).flatMap((p) => (p.legacyCol ? [p.dateCol, p.legacyCol] : [p.dateCol])));
    // 日付の列は月の列の日付の欄でまとめて入れる（§123）
    const shownColumns = columns.filter((c) => c.input !== "targetType" && !importedCol(c.name) && !pairedDateCols.has(c.name));
    // 正式な案件（§137）は顧客名・案件名より先に（選ぶと顧客名・案件名が決まるため）
    if (fileId === "contracts" && officialProjects().length > 0) {
      const at = shownColumns.findIndex((c) => c.name === "project_id");
      if (at > 0) shownColumns.splice(Math.max(0, shownColumns.findIndex((c) => c.name === "customer_name")), 0, ...shownColumns.splice(at, 1));
    }
    const fixedColumns = columns.filter((c) => importedCol(c.name));
    let initial = row ? rowRecord(doc, row) : template ? rowRecord(doc, template) : Object.fromEntries(columns.map((c) => [c.name, ""]));
    if (mode === "add") {
      const next = addMonths(asOfMonth, 1);
      // 変更の追加は翌月から（最新の履歴がそれより後なら、その翌月から）
      const tFrom = template ? (initial.effective_from ?? "").trim() : "";
      if (def.history === "effective") initial = { ...initial, effective_from: /^\d{4}-\d{2}$/.test(tFrom) && tFrom >= next ? addMonths(tFrom, 1) : next };
      else if (template) initial = { ...initial, start_month: next };
      if (!template && fileId === "members") initial = { ...initial, kind: "employee" };
      // 日付（§119・§123）は写した行の月の日なので引き継がない
      if (template) for (const p of Object.values(pairs)) for (const col of [p.dateCol, p.legacyCol]) if (col && col in initial) initial = { ...initial, [col]: "" };
      // 新しい案件（§103）の案件ID は、今の ID の続き番号を入れておく
      // 申請中の変更で使っている ID も避ける（承認すると重複するため。§160）
      if (!template && fileId === "contracts") initial = { ...initial, contract_id: nextContractId([...cIndex().list.map((c) => c.id), ...(pendingMrs.contracts?.keys() ?? [])]) };
      if (preset) initial = { ...initial, ...preset };
    }
    // 他システムから取り込む列（案件の顧客名・案件名など。§80）は変えさせない
    const lockedByDef = importedCol;
    // メンバーの社員番号・氏名（§81）と取り込みで入る列（§20.2）は、保存済みの行では変えさせない（新しいメンバーと未保存の行は入力できる）
    const memberLocked = (name) => fileId === "members" && (MEMBER_FIXED_COLUMNS.includes(name) || memberImported.includes(name));
    const lockImported = (name) => lockedByDef(name) || (memberLocked(name) && !(mode === "edit" && !isOriginal) && !(mode === "add" && !template));
    // 「＋ 変更」（同じ対象の履歴を足す）では対象の ID を変えさせない。変えると別の対象の行になってしまう
    const lockKey = (name) => mode === "add" && !!template && def.history === "effective" && name === def.keyColumns[0];
    // 計画の追加（アサインの新規）は、案件の欄で運用保守以外の種別も選べる。選ぶと outside-plans.csv に入れる（§50.6）
    const withOutside = fileId === "assignments" && mode === "add" && !template;
    // 対象は名前で呼ぶ（メンバー・組織。ID は前面に出さない）
    const templateKey = template ? ((fileId === "members" || fileId === "teams") && (initial.name ?? "").trim()) || displayValue(fileId, def.keyColumns[0], (initial[def.keyColumns[0]] ?? "").trim()) : "";
    const title =
      mode === "edit"
        ? def.history === "effective"
          ? fmt(T.ledger.editTitle, { file: def.label })
          : fmt(T.masters.editTitle, { file: def.label })
        : def.history === "effective"
          ? template
            ? fmt(T.ledger.addChangeTitle, { key: templateKey })
            : T.ledger.addNew[fileId]
          : def.history === "list"
            ? T.ledger.addNew[fileId]
            : fileId === "outside"
            ? T.planEdit.addOutsideTitle
            : withOutside
            ? T.plan.addTitle
            : T.masters.addAssignmentTitle;
    const lead =
      mode === "edit"
        ? isOriginal
          ? def.history === "effective"
            ? T.ledger.editLead
            : T.planEdit.editLead
          : T.masters.editAddedLead
        : def.history === "effective"
          ? template
            ? T.ledger.addChangeLead
            : T.ledger.addNewLead
          : def.history === "list"
            ? FILE_HELP[fileId].howto
            : fileId === "outside"
            ? T.planEdit.addOutsideLead
            : withOutside
            ? T.plan.addLead
            : T.masters.addAssignmentLead;

    // 入力欄の補足（§194: 欄の下には出さず、まとまりの見出しの「?」にまとめる。読み上げ用に欄にも結び付けたまま残す）
    const hintFor = (c) => {
      const keyLocked = lockKey(c.name);
      const disabled = keyLocked || lockImported(c.name);
      const pair = pairs[c.name];
      return `${keyLocked ? T.masters.keyLocked : disabled && lockedByDef(c.name) ? T.masters.importedReadonly : disabled ? T.masters.hrReadonly : pair ? pair.hint : fileId === "members" && c.name === "member_id" ? T.masters.hintMemberKey : c.name === "team_id" && c.input !== "text" ? "" : fileId === "targets" && c.name === "start_month" ? T.masters.hintTargetStart : fileId === "targets" && c.name === "end_month" ? T.masters.hintEndMonth : fileId === "contracts" ? (CONTRACT_HINTS[c.name] ?? FIELD_HINTS[c.name] ?? "") : fileId === "expenseBudgets" || fileId === "expenses" ? (EXPENSE_HINTS[c.name] ?? "") : (FIELD_HINTS[c.name] ?? "")}${fileId === "contracts" && c.name === "team_id" && customerDefaults().size > 0 ? T.masters.hintContractTeamDefault : ""}`;
    };
    const labelFor = (c) => (pairs[c.name] ? pairs[c.name].label : withOutside && c.input === "project" ? T.masters.colWork : c.input === "officialProject" ? T.masters.officialProjectField : c.label);
    const fieldName = (c) => (c.input === "project" ? PROJECT_FIELD : c.input === "target" ? TARGET_FIELD : c.name);
    const valueFor = (c) => {
      const pair = pairs[c.name];
      const tType = (initial.target_type ?? "").trim();
      const tId = (initial.target_id ?? "").trim();
      return pair ? pairedDateValue(initial, c.name, pair) : c.input === "target" ? (tType || tId ? `${tType}:${tId}` : "") : (initial[c.name] ?? "").trim();
    };
    // 変えられない欄（取り込みの列・変更の追加の対象）は入力欄にせず、上に値だけ出す。値は hidden で持つ（§194）
    const textOnly = shownColumns.filter((c) => lockKey(c.name) || lockImported(c.name));
    // 案件ID（§103）は続き番号を入れておくので、下の行に値だけ出す（§194）
    const idInFoot = fileId === "contracts" ? shownColumns.find((c) => c.name === "contract_id" && !textOnly.includes(c)) : null;
    const inputColumns = shownColumns.filter((c) => !textOnly.includes(c) && c !== idInFoot);
    const fixedNote = fixedColumns.length ? T.masters.importedReadonly : "";
    const fixedValues =
      fixedColumns.length || textOnly.length
        ? html`<dl class="yn-me-dl yn-me-fixed" aria-describedby=${fixedNote ? "yn-me-fixed-note" : null}>${fixedColumns.map((c) => html`<div><dt>${c.label}</dt><dd>${displayValue(fileId, c.name, (initial[c.name] ?? "").trim()) || "—"}</dd></div>`)}${textOnly.map((c) => {
            const v = valueFor(c);
            const shown = pairs[c.name] || c.input === "date" ? (v ? dateJa(v) : "") : displayValue(fileId, c.name, v);
            return html`<div><dt>${labelFor(c)}</dt><dd>${shown || "—"}<input type="hidden" id=${`yn-me-f-${c.name}`} name=${fieldName(c)} value=${v}><span class="yn-me-field-hint visually-hidden" id=${`yn-me-f-${c.name}-hint`}>${hintFor(c)}</span></dd></div>`;
          })}</dl>${fixedNote ? html`<p class="yn-me-small" id="yn-me-fixed-note">${fixedNote}</p>` : null}`
        : null;
    const fieldBlock = (c, tip = null) => {
      const label = html`<label for=${`yn-me-f-${c.name}`}>${labelFor(c)}${c.required ? html`<span class="yn-me-req" aria-hidden="true">${T.masters.requiredMark}</span>` : null}</label>`;
      const labelTip = c.input === "status" ? infoTip(html`${T.masters.statusTip.map((t, i) => html`${i ? html`<br>` : ""}${t}`)}`, { label: T.masters.statusTipLabel, guide: guideHref("在籍") }) : tip;
      return html`<div class=${c.name === "note" ? "yn-me-field is-wide" : "yn-me-field"} data-col=${c.name}>
        ${labelTip ? html`<span class="yn-me-label-row">${label}${labelTip}</span>` : label}
        ${fieldFor(fileId, pairs[c.name] ? { ...c, input: "date" } : c, valueFor(c), false, { withOutside, projectName: (initial.project_name ?? "").trim() })}
        <span class="yn-me-field-hint visually-hidden" id=${`yn-me-f-${c.name}-hint`}>${hintFor(c)}</span>
      </div>`;
    };
    // 決める順のまとまりに分けて並べる（§194）。いつから効くか（適用開始日）は先頭に
    const whenCol = def.history === "effective" ? inputColumns.find((c) => c.name === "effective_from") : null;
    const grouped = [];
    const placed = new Set(whenCol ? [whenCol] : []);
    for (const [key, names] of FORM_GROUPS[fileId] ?? []) {
      const cols = names.map((n) => inputColumns.find((c) => c.name === n && !placed.has(c))).filter(Boolean);
      for (const c of cols) placed.add(c);
      if (cols.length) grouped.push({ key, cols });
    }
    const rest = inputColumns.filter((c) => !placed.has(c));
    if (rest.length) grouped.push({ key: grouped.length ? "other" : "", cols: rest });
    const tipOf = (cols, label) => {
      const lines = cols.map((c) => [labelFor(c), hintFor(c)]).filter(([, t]) => t);
      return lines.length ? infoTip(html`${lines.map(([l, t], i) => html`${i ? html`<br>` : ""}<strong>${l}</strong>: ${t}`)}`, { label, guide: guideHref(dialogGuideKey(fileId, mode, template)) }) : null;
    };
    // まとまりが 1 つだけなら見出しは出さない（題名と同じことを言うだけなので）。補足は題名の「?」に足す
    const single = grouped.length === 1;
    const groupTitle = (key) => T.masters.formGroups[key] ?? T.masters.formGroups.other;
    // 変更の追加・修正では「いつから」を先頭に。新しく足すときは、誰・何か（最初のまとまり）を決めてから
    const whenFirst = mode === "edit" || !!template || grouped.length === 0;
    const whenBlock = whenCol ? html`<div class="yn-me-when">${fieldBlock(whenCol, single ? null : tipOf([whenCol], fmt(T.masters.groupTipLabel, { group: labelFor(whenCol) })))}</div>` : null;
    const form = html`<form class="yn-me-form yn-me-rowform" novalidate>
      ${fixedValues}
      <div class="yn-me-fields">
        ${whenCol && whenFirst ? whenBlock : null}
        ${grouped.flatMap((g, gi) => [
          single
            ? html`<div class="yn-me-grid">${g.cols.map((c) => fieldBlock(c))}</div>`
            : html`<section class="yn-me-fgroup" data-group=${g.key}>
                <h3 class="yn-me-fgroup-title">${groupTitle(g.key)}${tipOf(g.cols, fmt(T.masters.groupTipLabel, { group: groupTitle(g.key) }))}</h3>
                <div class="yn-me-grid">${g.cols.map((c) => fieldBlock(c))}</div>
              </section>`,
          ...(whenCol && !whenFirst && gi === 0 ? [whenBlock] : []),
        ])}
      </div>
      <div class="yn-me-form-msg" role="alert"></div>
      <div class="yn-me-confirm" hidden></div>
    </form>`;
    const singleTip = single ? grouped[0].cols.concat(whenCol ? [whenCol] : []).map((c) => [labelFor(c), hintFor(c)]).filter(([, t]) => t) : [];
    // 取り込みモードのメンバー追加: 社員番号を選ぶと取り込み列を最新の行から写す
    if (fileId === "members" && importMode && mode === "add") {
      const idInput = form.querySelector('[name="member_id"]');
      idInput?.addEventListener("change", () => {
        const latest = latestByKey(docs.members, "member_id").get(idInput.value.trim());
        if (!latest) return;
        for (const name of memberImported) {
          const el = form.querySelector(`[name="${name}"]`);
          if (el) el.value = cellOf(docs.members, latest.row, name);
        }
      });
    }
    // 正式な案件を選んだら、顧客名・案件名は正式な値にして変えさせない（取り込みでも同じ値になる。§137）
    const officialEl = fileId === "contracts" ? form.querySelector('input[type="hidden"][name="project_id"]') : null;
    if (officialEl) {
      const syncOfficial = () => {
        const p = officialProjects().find((x) => x.projectId === officialEl.value.trim());
        for (const [name, v] of [["customer_name", p?.customerName], ["project_name", p?.projectName]]) {
          const el = form.querySelector(`#yn-me-f-${name}`);
          if (!el) continue;
          if (p) el.value = v;
          el.disabled = !!p;
        }
      };
      officialEl.addEventListener("change", syncOfficial);
      syncOfficial();
    }
    const msg = form.querySelector(".yn-me-form-msg");
    const confirmBox = form.querySelector(".yn-me-confirm");
    const submitBtn = html`<button type="submit" class="yn-btn yn-btn-primary" data-role="submit">${mode === "edit" ? T.masters.confirm : T.masters.add}</button>`;
    const cancelBtn = html`<button type="button" class="yn-btn" onclick=${() => tryClose()}>${T.masters.cancel}</button>`;
    const footNote = idInFoot ? html`<span class="yn-me-foot-note">${fmt(T.masters.contractIdShown, { id: valueFor(idInFoot) })}<input type="hidden" id="yn-me-f-contract_id" name="contract_id" value=${valueFor(idInFoot)}></span>` : null;
    const footButtons = html`<span class="yn-me-foot-buttons">${cancelBtn}${submitBtn}</span>`;
    const foot = html`<div class="yn-me-form-foot">${footNote}${footButtons}</div>`;
    form.append(foot);
    // 開いたときの値（§194）: 閉じる前の確かめと、修正・変更の追加で変えた欄の印に使う
    const formState = () => [...form.elements].filter((el) => el.name && el.name !== "__allocation_unit").map((el) => `${el.name}=${el.value}`).join("\n");
    const openedState = formState();
    const isDirty = () => !!pending || formState() !== openedState;
    /** 欄の見せている値（選択は選んだ名前、候補から選ぶ欄は名前、日付は年月日） */
    const shownOf = (box) => {
      const sel = box.querySelector("select:not(.yn-me-unit)");
      if (sel) return sel.selectedOptions[0]?.textContent.trim() ?? "";
      const combo = box.querySelector(".yn-combo-input");
      if (combo) return combo.value.trim();
      const el = box.querySelector("input:not([type=hidden]), textarea");
      if (!el) return "";
      return el.type === "date" && el.value ? dateJa(el.value) : el.value.trim();
    };
    const valueKeyOf = (box) => [...box.querySelectorAll("[name]")].filter((el) => el.name !== "__allocation_unit").map((el) => el.value.trim().replace(/[,，]/g, "")).join("\n");
    // メンバーの所属チームを選んだら、事業本部・部・課をその組織の上の段から入れる（§201。手で直せる）
    if (fileId === "members") {
      const teamEl = form.querySelector('[name="team_id"]');
      teamEl?.addEventListener("change", () => {
        const path = teamPathNames(teamEl.value.trim());
        if (!path) return;
        ORG_COLUMNS.forEach((c, i) => {
          const el = form.querySelector(`[name="${c}"]`);
          if (!el || el.disabled || el.value === (path[i] ?? "")) return;
          el.value = path[i] ?? "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
      });
    }
    // 修正と変更の追加では、開いたときから変えた欄に印と変更前の値を出す（§194）
    if (mode === "edit" || template) {
      const boxes = [...form.querySelectorAll(".yn-me-field[data-col]")].filter((b) => b.dataset.col !== "effective_from");
      const base = new Map(boxes.map((b) => [b, { key: valueKeyOf(b), shown: shownOf(b) }]));
      const mark = () => {
        for (const b of boxes) {
          const was = base.get(b);
          const changed = valueKeyOf(b) !== was.key;
          b.classList.toggle("is-changed", changed);
          const old = b.querySelector(".yn-me-was");
          if (changed && !old) b.append(html`<span class="yn-me-was">${T.masters.wasValue} <s>${was.shown || T.masters.emptyValue}</s></span>`);
          else if (!changed && old) old.remove();
        }
      };
      form.addEventListener("input", mark);
      form.addEventListener("change", mark);
    }
    /** 閉じる（入力があれば、破棄してよいかを下の行で確かめる。§194） */
    function tryClose() {
      if (!isDirty()) {
        dialog.close();
        return;
      }
      const back = html`<button type="button" class="yn-btn">${T.masters.keepEditing}</button>`;
      const discard = html`<button type="button" class="yn-btn" data-role="discard">${T.masters.discard}</button>`;
      const ask = html`<span class="yn-me-foot-ask" role="alert"><span>${T.masters.discardAsk}</span>${back}${discard}</span>`;
      back.addEventListener("click", () => {
        ask.replaceWith(footButtons);
        cancelBtn.focus();
      });
      discard.addEventListener("click", () => dialog.close());
      footButtons.replaceWith(ask);
      back.focus();
    }
    let pending = null;

    const readValues = () => {
      // 入力欄の無い取り込みの列は元の値のまま
      const values = Object.fromEntries(fixedColumns.map((c) => [c.name, (initial[c.name] ?? "").trim()]));
      for (const c of columns) {
        if (c.input === "targetType") continue;
        const el = form.querySelector(`[name="${c.input === "project" ? PROJECT_FIELD : c.input === "target" ? TARGET_FIELD : c.name}"]`);
        if (!el) continue;
        // 金額・単価は 3 桁ごとのカンマを付けて見せる（§194）。CSV にはカンマなしで書く
        const v = c.input === "number" ? String(el.value ?? "").trim().replace(/[,，]/g, "") : String(el.value ?? "").trim();
        if (c.input === "target") {
          // 「種類:ID」→ target_type と target_id（顧客名に : があっても最初の : で分ける）
          const at = v.indexOf(":");
          values.target_type = at < 0 ? "" : v.slice(0, at);
          values[c.name] = at < 0 ? v : v.slice(at + 1);
        } else values[c.name] = v;
      }
      // 日付の欄（§123）→ 月の列と日付の列（月の初日・末日なら日付の列は空）。形式が違えば月の列にそのまま入れて検証で知らせる
      for (const [monthCol, p] of Object.entries(pairs)) {
        if (!(monthCol in values)) continue;
        const sp = splitPeriodDate(values[monthCol], p.side);
        if (sp) {
          values[monthCol] = sp.month;
          values[p.dateCol] = sp.date;
        } else values[p.dateCol] = "";
      }
      // 旧名の日付の列（status_date）は空にする（日付は effective_date に入れた。§186）
      for (const p of Object.values(pairs)) if (p.legacyCol && doc.header.includes(p.legacyCol)) values[p.legacyCol] = "";
      // 不在の行（§155）を月の初日で入れたら日付も書く（§185）。日付の無い行も 1 日からの扱いだが（§185）、CSV でも日付が分かるように
      if (fileId === "members" && "effective_date" in values && values.effective_date === "" && /^\d{4}-\d{2}$/.test(values.effective_from ?? "") && memberStatus(values.status ?? "").status === "left") {
        values.effective_date = firstDayOf(values.effective_from);
      }
      if (officialEl) {
        const p = officialProjects().find((x) => x.projectId === (values.project_id ?? ""));
        if (p) Object.assign(values, { customer_name: p.customerName, project_name: p.projectName });
      }
      const unitSel = form.querySelector('[name="__allocation_unit"]');
      if (unitSel && "allocation" in values) values.allocation = allocationFromInput(values.allocation, unitSel.value, hoursOfMonth(/^\d{4}-\d{2}$/.test(values.start_month ?? "") ? values.start_month : plan.months[0]));
      return values;
    };
    const backToForm = () => {
      pending = null;
      confirmBox.hidden = true;
      confirmBox.replaceChildren();
      form.querySelector(".yn-me-fields").hidden = false;
      submitBtn.textContent = mode === "edit" ? T.masters.confirm : T.masters.add;
      form.querySelector(".yn-me-fields :is(input:not([type=hidden]), select, textarea):not([disabled])")?.focus();
    };
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (pending) {
        const p = pending;
        returnFocusKey = p.focus;
        dialog.close();
        commit(p.fileId ?? fileId, p.doc, p.focus);
        return;
      }
      const values = readValues();
      const missing = shownColumns.filter((c) => c.required && !lockImported(c.name) && (values[c.name] ?? "") === "");
      // 足りない欄そのものに印を付ける（下の一行だけだとどの欄か探すことになる。§115）。入力すると印は外す
      for (const c of shownColumns) {
        const el = form.querySelector(`#yn-me-f-${c.name}`);
        if (!el) continue;
        // 欄の下にも「入力してください」を出す（§194。下の一行まで目で追わなくてよいように）
        const box = el.closest(".yn-me-field");
        box?.querySelector(".yn-me-field-err")?.remove();
        if (missing.includes(c)) {
          el.setAttribute("aria-invalid", "true");
          const err = html`<span class="yn-me-field-err" id=${`yn-me-f-${c.name}-err`}>${T.masters.fieldMissing}</span>`;
          box?.append(err);
          const clear = () => {
            el.removeAttribute("aria-invalid");
            err.remove();
          };
          el.addEventListener("input", clear, { once: true });
          el.addEventListener("change", clear, { once: true });
        } else el.removeAttribute("aria-invalid");
      }
      if (missing.length) {
        msg.textContent = fmt(T.masters.required, { fields: missing.map((c) => c.label).join("、") });
        form.querySelector(`#yn-me-f-${missing[0].name}`)?.focus();
        return;
      }
      msg.textContent = "";
      // 新しいメンバー・組織に、もうある社員番号・組織ID を入れたら止める（その人・組織の変更の行として入り、名前・所属を空にしてしまう。
      // 変更は一覧の「＋ 変更」から。§200）
      if (mode === "add" && !template && (fileId === "members" || fileId === "teams")) {
        const keyCol = def.keyColumns[0];
        const key = (values[keyCol] ?? "").trim();
        const hit = key === "" ? null : docs[fileId].rows.map((r) => rowRecord(docs[fileId], r)).find((r) => (r[keyCol] ?? "").trim() === key);
        if (hit) {
          const el = form.querySelector(`#yn-me-f-${keyCol}`);
          const text = fmt(T.masters.keyExists, { what: shownColumns.find((c) => c.name === keyCol)?.label ?? keyCol, key, name: (hit.name ?? "").trim() || key });
          msg.textContent = text;
          if (el) {
            el.setAttribute("aria-invalid", "true");
            const box = el.closest(".yn-me-field");
            box?.querySelector(".yn-me-field-err")?.remove();
            const err = html`<span class="yn-me-field-err" id=${`yn-me-f-${keyCol}-err`}>${text}</span>`;
            box?.append(err);
            el.addEventListener("input", () => (el.removeAttribute("aria-invalid"), err.remove()), { once: true });
            el.focus();
          }
          return;
        }
      }
      // 運用保守以外の種別を選んだとき: その人・種別の計画として期間の人月を入れる（重なる月は置き換え。§36 の「＋ 変更」と同じ）
      const picked = withOutside ? (values.contract_id ?? "") : "";
      if (picked.startsWith(OUTSIDE_OPTION)) {
        const type = picked.slice(OUTSIDE_OPTION.length);
        const memberId = values.member_id;
        const value = values.allocation;
        const n = parseNumberCell(value);
        if (!Number.isFinite(n) || n < 0) {
          msg.textContent = T.planEdit.valueRange;
          form.querySelector("#yn-me-f-allocation")?.focus();
          return;
        }
        const res = rangeEditDoc(docs.outside, memberId, { kind: "outside", type }, values.start_month, values.end_month, value, { startDate: values.start_date ?? "", endDate: values.end_date ?? "" });
        if (res.error) {
          msg.textContent = res.error;
          return;
        }
        if (!res.doc) {
          dialog.close();
          return;
        }
        const outFocus = `plan:hist:${memberId}|${targetId({ kind: "outside", type })}`;
        plan.open.add(memberId);
        const impact = impactBetween(docs.outside, res.doc, range, impactContext());
        if (impact.months.length === 0) {
          returnFocusKey = outFocus;
          dialog.close();
          commit("outside", res.doc, outFocus);
          return;
        }
        pending = { fileId: "outside", doc: res.doc, focus: outFocus };
        form.querySelector(".yn-me-fields").hidden = true;
        confirmBox.hidden = false;
        confirmBox.replaceChildren(
          html`<div>
            <p><strong>${T.masters.willAdd}</strong></p>
            ${impactNote("outside", impact, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) }))}
            <p><button type="button" class="yn-btn" onclick=${backToForm}>${T.masters.backToInput}</button></p>
          </div>`,
        );
        submitBtn.textContent = fmt(T.masters.applyWithImpact, { n: impact.months.length });
        submitBtn.focus();
        return;
      }
      let before = docs[fileId];
      // 列の無いファイルで値を入れた列（§103 の仮の値）は、見出しの末尾に足してから書く
      for (const c of columns) if (c.addOnInput && (values[c.name] ?? "") !== "") before = withColumn(before, c.name);
      let next;
      let focusAfter;
      // アサインは案件 → 期間の月ごとに契約へ割り当て、切り替わりで行を分ける（§31.3）
      const pieces = resolveProjectRows(fileId, values);
      // 契約が月の途中で切り替わって日付の付いた行は、日付の列が無いファイルでも列を足してから書く（§181。足さないと丸 1 か月の行が 2 つになる）
      for (const col of ["start_date", "end_date"]) if (pieces.some((pc) => (pc[col] ?? "") !== "")) before = withColumn(before, col);
      if (mode === "edit") {
        next = updateRow(before, rowId, pieces[0]);
        focusAfter = `edit:${rowId}`;
        for (const extra of pieces.slice(1)) next = addRow(next, extra).doc;
      } else {
        const r = addRow(before, pieces[0]);
        next = r.doc;
        focusAfter = `edit:${r.rowId}`;
        for (const extra of pieces.slice(1)) next = addRow(next, extra).doc;
      }
      Object.assign(values, pieces[0]);
      const impact = impactBetween(before, next, range, impactContext());
      // 日付の列は月の列の変更として 1 つにまとめて見せる（§123）
      const beforeRec = mode === "edit" ? rowRecord(before, row) : {};
      const shownValue = (rec, c) => (pairs[c.name] ? pairedDateValue(rec, c.name, pairs[c.name]) : (rec[c.name] ?? "").trim());
      const changes = mode === "edit" ? columns.filter((c) => !pairedDateCols.has(c.name) && shownValue(beforeRec, c) !== shownValue(values, c)) : [];
      if (mode === "edit" && changes.length === 0 && pieces.length === 1) {
        // 見た目の日付は同じで日付の列だけ変わる（月だけの不在の行に初日を書く §185）なら、確認なしでそのまま書く
        if ([...pairedDateCols].some((col) => (beforeRec[col] ?? "").trim() !== (values[col] ?? "").trim())) {
          returnFocusKey = focusAfter;
          dialog.close();
          commit(fileId, next, focusAfter);
          return;
        }
        dialog.close();
        return;
      }
      // 追加で過去に影響が無く、行も分けないならそのまま適用。修正は常に確認、追加も過去が変わるなら確認
      if (mode === "add" && impact.months.length === 0 && pieces.length === 1) {
        returnFocusKey = focusAfter;
        dialog.close();
        commit(fileId, next, focusAfter);
        return;
      }
      pending = { doc: next, focus: focusAfter };
      form.querySelector(".yn-me-fields").hidden = true;
      confirmBox.hidden = false;
      confirmBox.replaceChildren(
        html`<div>
          ${changes.length
            ? html`<p><strong>${T.masters.willChange}</strong></p><ul class="yn-me-change-list">${changes.map((c) => (pairs[c.name] ? html`<li>${pairs[c.name].label}: <span class="yn-me-before">${shownValue(beforeRec, c) ? dateJa(shownValue(beforeRec, c)) : T.masters.emptyValue}</span> → <span class="yn-me-after">${shownValue(values, c) ? dateJa(shownValue(values, c)) : T.masters.emptyValue}</span></li>` : html`<li>${c.label}: <span class="yn-me-before">${displayValue(fileId, c.name, (rowRecord(before, row)[c.name] ?? "").trim()) || T.masters.emptyValue}</span> → <span class="yn-me-after">${displayValue(fileId, c.name, values[c.name] ?? "") || T.masters.emptyValue}</span></li>`))}</ul>`
            : html`<p><strong>${T.masters.willAdd}</strong></p>`}
          ${pieces.length > 1 ? html`<p class="yn-me-split" role="note">${fmt(T.masters.splitNote, { n: pieces.length, list: pieces.map((p) => (p.start_month ? `${p.start_month}〜${p.end_month}` : `${dateJa(p.start_date)}${p.end_date ? `〜${dateJa(p.end_date)}` : ""} ${displayValue(fileId, "amount", p.amount ?? "")}`)).join("、") })}</p>` : null}
          ${impact.months.length
            ? impactNote(fileId, impact, fmt(T.masters.pastNote, { month: monthJa(asOfMonth) }))
            : html`<p class="yn-me-impact-none">${T.masters.noImpact1}${monthJa(asOfMonth)} ${T.masters.noImpact2}</p>`}
          <p><button type="button" class="yn-btn" onclick=${backToForm}>${T.masters.backToInput}</button></p>
        </div>`,
      );
      submitBtn.textContent = impact.months.length ? fmt(T.masters.applyWithImpact, { n: impact.months.length }) : T.masters.apply;
      submitBtn.focus();
    });

    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <div class="yn-title-with-tip"><h2 id="yn-me-dialog-title" class="yn-dialog-title">${title}</h2>${infoTip(singleTip.length ? html`${lead}${singleTip.map(([l, t]) => html`<br><strong>${l}</strong>: ${t}`)}` : lead, { label: T.masters.dialogTipLabel, guide: guideHref(dialogGuideKey(fileId, mode, template)) })}</div>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => tryClose()}>×</button>
      </header>
      <div class="yn-dialog-body">${form}</div>
    </div>`);
    // Esc で閉じるときも、入力があれば確かめる（§194）。前に開いた画面の分は外す。
    // 閉じたあとに別の画面を開いても効かないよう、このフォームが画面にある間だけ止める（close イベントでは外さない。§176）
    rowDialogGuard?.abort();
    rowDialogGuard = new AbortController();
    dialog.addEventListener(
      "cancel",
      (ev) => {
        if (!form.isConnected || !isDirty()) return;
        ev.preventDefault();
        tryClose();
      },
      { signal: rowDialogGuard.signal },
    );
    if (!dialog.open) dialog.showModal();
    // 最初の空の入力欄にフォーカス（リソース計画でメンバーを入れて開いたときは配分から）。無ければ最初の欄。
    // 選択欄（select）は Space でリストが開き Esc がダイアログに届かないので、空でも最初には選ばない
    const fields = [...form.querySelectorAll("input:not([disabled]):not([type=hidden]), select:not([disabled])")];
    (fields.find((el) => el.tagName === "INPUT" && el.value === "") ?? fields[0])?.focus();
  }

  function openDeleteDialog(fileId, rowId, focus) {
    if (locked || pendingDraft) return;
    returnFocusKey = focus;
    const def = MASTER_FILES[fileId];
    const before = docs[fileId];
    const row = before.rows.find((r) => r.id === rowId);
    if (!row) return;
    const next = deleteRow(before, rowId);
    const impact = impactBetween(before, next, range, impactContext());
    const rec = rowRecord(before, row);
    const columns = def.columns.filter((c) => before.header.includes(c.name));
    const doDelete = () => {
      // 削除後は対象の開閉ボタン（台帳の対象・リソース計画の履歴）にフォーカス。無くなっていれば追加ボタン
      returnFocusKey = focus;
      dialog.close();
      commit(fileId, next, returnFocusKey);
    };
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <h2 id="yn-me-dialog-title" class="yn-dialog-title">${def.label}${T.masters.deleteConfirmTitle}</h2>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">
        <dl class="yn-me-dl">${columns.map((c) => html`<div><dt>${c.label}</dt><dd>${displayValue(fileId, c.name, (rec[c.name] ?? "").trim()) || "—"}</dd></div>`)}</dl>
        ${impact.months.length
          ? impactNote(fileId, impact, T.masters.deleteHint)
          : html`<p class="yn-me-impact-none">${T.masters.noImpact}</p>`}
        <p class="yn-me-small">${T.masters.deleteNote}</p>
        <div class="yn-me-form-foot">
          <button type="button" class="yn-btn" onclick=${() => dialog.close()}>${T.masters.abort}</button>
          <button type="button" class="yn-btn yn-btn-primary" data-role="confirm-delete" onclick=${doDelete}>${impact.months.length ? fmt(T.masters.deleteWithImpact, { n: impact.months.length }) : T.masters.delete}</button>
        </div>
      </div>
    </div>`);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-role="confirm-delete"]').focus();
  }

  // ---- 検証 ---------------------------------------------------------------
  // ---- 検証の一覧（§40）: 名前で示し、押すと該当箇所へ -------------------------
  /** 一覧に最初に出す件数（残りは「すべて表示」） */
  const ISSUE_PREVIEW = 8;
  let showAllIssues = false;
  // リソース計画で組織を選んでいるとき、他の組織の人の確認要求も出すか（§136）
  let showOtherOrgIssues = false;

  /** 行の列の値（行が無ければ ""） */
  function issueRowCell(i, column) {
    if (!i.fileId || !i.rowId) return "";
    const doc = docs[i.fileId];
    const row = doc.rows.find((r) => r.id === i.rowId);
    return row && doc.header.includes(column) ? cellOf(doc, row, column) : "";
  }
  /** 誰・何のエラーか（名前。ID は名前が無いときだけ） */
  function issueSubject(i) {
    const names = memberNames();
    const memberId = issueRowCell(i, "member_id") || (i.ref?.memberId != null ? String(i.ref.memberId) : "");
    switch (i.fileId) {
      case "members":
        return issueRowCell(i, "name") || names.get(memberId) || memberId;
      case "rates": {
        const key = issueRowCell(i, "key");
        return names.get(key) || key;
      }
      case "teams": {
        const id = issueRowCell(i, "team_id");
        return issueRowCell(i, "name") || teamNames().get(id) || id;
      }
      case "assignments":
      case "outside": {
        const who = memberId ? names.get(memberId) || fmt(T.masters.unknownMemberValue, { id: memberId }) : "";
        // 人の月合計・退職後のアサインは人ごとのこと（案件は付けない）
        if (PERSON_ISSUES.has(i.code)) return who;
        const contractId = issueRowCell(i, "contract_id");
        const what = i.fileId === "outside" ? outsideLabel(issueRowCell(i, "type")) : contractId ? projectOfContract(contractId).label : "";
        return [who, what].filter(Boolean).join(" ・ ");
      }
      case "holidays":
        return issueRowCell(i, "date");
      case "mapping": {
        // 作業時間の名前 → 案件名（ID は出さない）
        const from = [issueRowCell(i, "worklog_customer_name"), issueRowCell(i, "worklog_project_name")].filter(Boolean).join(" / ");
        const contractId = issueRowCell(i, "contract_id");
        const to = contractId ? projectOfContract(contractId).label : "";
        return [from, to].filter(Boolean).join(" → ");
      }
      case "contracts":
        return [issueRowCell(i, "customer_name"), issueRowCell(i, "project_name")].filter(Boolean).join(" / ") || issueRowCell(i, "contract_id");
      case "targets":
        return goalTargetName(issueRowCell(i, "target_type"), issueRowCell(i, "target_id"));
      case "customerTeams":
        return issueRowCell(i, "customer_name");
      case "expenseBudgets":
      case "expenses": {
        const contractId = issueRowCell(i, "contract_id");
        return [contractId ? projectOfContract(contractId).label : "", issueRowCell(i, "expense_type")].filter(Boolean).join(" ・ ");
      }
      default:
        // 新しく足したファイル: キー列の値（無ければ空）
        return i.fileId ? MASTER_FILES[i.fileId].keyColumns.map((c) => issueRowCell(i, c)).filter(Boolean).join(" ・ ") : "";
    }
  }
  /** 文中の ID を名前に（メンバー・案件）。先頭に出した人の名前は文から外す */
  function issueMessage(i) {
    const names = memberNames();
    const subjectId = issueRowCell(i, "member_id") || (i.ref?.memberId != null ? String(i.ref.memberId) : "");
    const isId = (id) => names.has(id) || cIndex().byId.has(id);
    const contractLabel = (id) => `「${projectOfContract(id).label}」`;
    return issueText(i)
      // 検証の文は ID に名前を添えている（「M001（山田 太郎）」。§127）。この画面は ID を名前に置き換えるので、添えた名前は外す
      .replace(/([A-Za-z0-9_-]+)（[^（）]+）/g, (m, id) => (isId(id) ? id : m))
      .replace(/^メンバー(?:ID)? ([A-Za-z0-9_-]+) ?(?:の|は) ?/, (m, id) => (id === subjectId && names.get(id) ? "" : m))
      .replace(/メンバー(?:ID)? ([A-Za-z0-9_-]+)/g, (m, id) => names.get(id) || m)
      // 「別の案件 C150 と C180」のような案件 ID の組も案件名に（§115）
      // 同じ名前の案件（更新前後など）は契約期間を添えて区別する（§187）
      .replace(/案件 ([A-Za-z0-9_-]+) と ([A-Za-z0-9_-]+)/g, (m, a, b) => {
        const ca = cIndex().byId.get(a);
        const cb = cIndex().byId.get(b);
        if (!ca || !cb) return m;
        const la = contractLabel(a);
        const lb = contractLabel(b);
        return la === lb ? `案件「${projectOfContract(a).label}（${contractPeriodJa(ca)}）」と「${projectOfContract(b).label}（${contractPeriodJa(cb)}）」` : `案件${la}と${lb}`;
      })
      .replace(/(?:案件ID|契約ID|案件) ([A-Za-z0-9_-]+)/g, (m, id) => (cIndex().byId.has(id) ? contractLabel(id) : m))
      // 「: M025、M202」「メンバー M025、M202 に」のような社員番号の並びも名前に
      .replace(/([A-Za-z0-9_-]+(?:、[A-Za-z0-9_-]+)+|(?<=: )[A-Za-z0-9_-]+$)/g, (m) => {
        const list = m.split("、");
        return list.every((id) => names.get(id)) ? list.map((id) => names.get(id)).join("、") : m;
      })
      // 行番号は利用者には意味が無い（該当の行へは「該当箇所へ」で移れる）。ファイル名は画面のタブ名に
      .replace(/（行 [\d, ]+）/g, "")
      .replace(/\d+ 行目と同じ/g, T.masters.issueOtherRow)
      .replace(/(?:data\/)?(?:masters\/)?([a-z-]+\.csv)/g, (m, file) => FILE_LABEL_BY_NAME.get(file) ?? m);
  }
  /** 他の画面のファイルは、その画面を開いて該当箇所へ（?jump=ファイル:行番号） */
  function issueHref(i) {
    const base = FILE_PAGE[i.fileId];
    const jump = i.row ? `jump=${i.fileId}:${i.row}` : "";
    return jump ? `${base}${base.includes("?") ? "&" : "?"}${jump}` : base;
  }

  /** 該当箇所を見せてフォーカスする（絞り込み・期間・組織を合わせ、閉じている履歴を開く） */
  function revealIssue(i) {
    const fileId = i.fileId;
    if (!fileId || !pageFiles.includes(fileId) || MASTER_FILES[fileId].view) return;
    const doc = docs[fileId];
    const row = i.rowId ? doc.rows.find((r) => r.id === i.rowId) : null;
    let key = null;
    if (fileId === "assignments" || fileId === "outside") {
      active = PLAN_VIEW_ID;
      if (csvEdit.assignments.on && csvEdit.assignments.text === null) csvEdit.assignments.on = false;
      const memberId = row ? cellOf(doc, row, "member_id") : i.ref?.memberId != null ? String(i.ref.memberId) : "";
      const start = row ? cellOf(doc, row, "start_month") : String(i.ref?.month ?? "");
      if (/^\d{4}-\d{2}$/.test(start)) applyPlanRange(planRangeIncluding(plan.range, start));
      plan.q = "";
      plan.cols = {};
      plan.emptyOnly = false;
      savePlanList();
      const src = planSources();
      const shown = () => planView(src, plan.teamId, plan.months).rows.some((r) => r.memberId === memberId);
      if (memberId && !shown()) {
        const at = plan.months.includes(asOfMonth) ? asOfMonth : plan.months[0];
        plan.teamId = memberTeamAt(src.members, memberId, at) ?? null;
        if (!shown()) plan.teamId = null;
      }
      if (memberId) plan.open.add(memberId);
      if (PERSON_ISSUES.has(i.code) && memberId) {
        // 人の行の、問題の最初の月のセルへ
        const month = String(i.ref?.month ?? start);
        if (/^\d{4}-\d{2}$/.test(month)) applyPlanRange(planRangeIncluding(plan.range, month));
        key = `plan:cell:${memberId}:all:${month}`;
      } else if (row && memberId) {
        const target = fileId === "outside" ? { kind: "outside", type: memberOutsideTypes(memberPeriodRows("outside", memberId), memberId).find((t) => sameType(t, cellOf(doc, row, "type"))) ?? cellOf(doc, row, "type") } : { kind: "project", key: projectOfContract(cellOf(doc, row, "contract_id")).key };
        plan.hist.add(`${memberId}|${targetId(target)}`);
        key = `edit:${row.id}`;
      } else if (memberId) key = `plan:toggle:${memberId}`;
    } else {
      active = fileId;
      if (csvEdit[fileId].on && csvEdit[fileId].text === null) csvEdit[fileId].on = false;
      listFilter[fileId].q = "";
      listFilter[fileId].changedOnly = false;
      listFilter[fileId].cols = {};
      if (row) {
        openGroupOfRow(fileId, row.id);
        key = `edit:${row.id}`;
      } else key = VIEW_IDS.length > 1 ? `tab:${fileId}` : null;
    }
    renderTabs();
    renderPanel();
    // 台帳は対象の行と今の値の履歴の行に同じ「修正」があるので、履歴の行（エラーの文が付く方）を選ぶ
    const el = key ? (row ? root.querySelector(`[data-key="${CSS.escape(row.id)}"] [data-fk="${CSS.escape(key)}"]`) : null) ?? root.querySelector(`[data-fk="${CSS.escape(key)}"]`) : null;
    if (!el) {
      // 画面に出せない行（存在しないメンバーのアサインなど）は修正のダイアログで見せる
      if (row && !(locked || pendingDraft)) openRowDialog({ fileId, mode: "edit", rowId: row.id, focus: `tab:${fileId}` });
      else root.querySelector("#yn-me-panel")?.scrollIntoView({ block: "start" });
      return;
    }
    // 月のセルはそのセルを（横にも）見せる。それ以外は行を
    const box = el.matches(".yn-plan-cell-btn") ? el : (el.closest("li.yn-me-plan-entry, tr") ?? el);
    el.focus({ preventScroll: true });
    box.scrollIntoView({ block: "center", inline: "nearest" });
    // 横にスクロールする表は左端に戻す（名前とエラーの文が見えるように）
    const wrap = el.closest(".yn-table-wrap");
    if (wrap && !el.matches(".yn-plan-cell-btn")) wrap.scrollLeft = 0;
    box.classList.add("is-jumped");
    setTimeout(() => box.classList.remove("is-jumped"), 2400);
  }

  function renderCheck() {
    const v = validation;
    const status =
      v.errors > 0
        ? html`<p class="yn-me-check is-error" role="status"><span class="yn-chip yn-chip-danger"><span aria-hidden="true">!</span> ${T.dataCheck.severityError} ${integer(v.errors)}${T.masters.countSuffix}</span> ${T.masters.cannotSave}${v.warnings ? html` <span class="yn-chip yn-chip-warn"><span aria-hidden="true">i</span> ${T.dataCheck.severityWarning} ${integer(v.warnings)}${T.masters.countSuffix}</span> ${T.masters.warningsNotBlocking}` : null}</p>`
        : html`<p class="yn-me-check is-ok" role="status"><span class="yn-chip yn-chip-ok"><span aria-hidden="true">✓</span> ${T.dataCheck.noErrors}</span>${v.warnings ? html` <span class="yn-chip yn-chip-warn"><span aria-hidden="true">i</span> ${T.dataCheck.severityWarning} ${integer(v.warnings)}${T.masters.countSuffix}</span> ${T.masters.warningsNotBlocking}` : null}</p>`;
    // エラーを先に。同じ重さの中はファイル（この画面のものを先）・行の順
    const order = (i) => (i.fileId && pageFiles.includes(i.fileId) ? 0 : 1);
    // リソース計画で組織を選んでいるときは、その組織に出ている人以外の確認要求（保存は止めない）を畳む。エラーは常に出す（§136）
    const scope = active === PLAN_VIEW_ID && plan.teamId ? new Set(planPeople.map((d) => d.r.memberId)) : null;
    // 人に結び付く確認要求の社員番号（行の member_id、ref.memberId、何人かをまとめたものは ref.memberIds）
    const issueMembers = (i) => {
      const one = issueRowCell(i, "member_id") || (i.ref?.memberId != null ? String(i.ref.memberId) : "");
      if (one) return [one];
      return typeof i.ref?.memberIds === "string" && i.ref.memberIds !== "" ? i.ref.memberIds.split(",") : [];
    };
    const otherOrg = (i) => {
      if (!scope || i.severity === "error") return false;
      const ids = issueMembers(i);
      return ids.length > 0 && !ids.some((id) => scope.has(id));
    };
    const otherCount = scope ? v.issues.filter(otherOrg).length : 0;
    const all = [...v.issues].filter((i) => showOtherOrgIssues || !otherOrg(i)).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1) || order(a) - order(b) || MASTER_FILE_IDS.indexOf(a.fileId) - MASTER_FILE_IDS.indexOf(b.fileId) || (a.row ?? 0) - (b.row ?? 0));
    const shown = showAllIssues ? all : all.slice(0, ISSUE_PREVIEW);
    const item = (i, n) => {
      const err = i.severity === "error";
      const subject = issueSubject(i);
      const where = i.fileId ? MASTER_FILES[i.fileId].label : "";
      const other = i.fileId && !pageFiles.includes(i.fileId);
      const body = html`<span class=${`yn-chip ${err ? "yn-chip-danger" : "yn-chip-warn"}`}><span aria-hidden="true">${err ? "!" : "i"}</span> ${err ? T.dataCheck.severityError : T.dataCheck.severityWarning}</span>
        <span class="yn-me-issue-main">${subject ? html`<strong class="yn-me-issue-subject">${subject}</strong>` : null}<span class="yn-me-issue-msg">${issueMessage(i)}</span></span>
        ${where ? html`<span class="yn-me-issue-where">${other ? fmt(T.masters.issueOnPage, { file: where, page: pageName(i.fileId) }) : where}</span>` : null}`;
      const fk = `issue:${n}`;
      const cls = `yn-me-issue-item ${err ? "is-error" : "is-warning"}`;
      // 自分の表を持たないファイル（view。§201 の作業時間の紐付け）は、飛ぶ先の行が無いので文だけ
      if (!i.fileId || MASTER_FILES[i.fileId].view) return html`<li class=${cls}><span class="yn-me-issue-static">${body}</span></li>`;
      if (other) return html`<li class=${cls}><a class="yn-me-issue-link" href=${issueHref(i)} data-fk=${fk}>${body}</a></li>`;
      return html`<li class=${cls}><button type="button" class="yn-me-issue-link" data-fk=${fk} onclick=${() => revealIssue(i)}>${body}</button></li>`;
    };
    parts.check.replaceChildren(html`<section class="yn-me-section" aria-labelledby="yn-me-check-title">
      <div class="yn-title-with-tip"><h2 id="yn-me-check-title" class="yn-section-title">${T.masters.validationTitle}</h2>${infoTip(html`<span class="yn-me-help">${T.masters.validationOk}</span><span class="yn-me-help">${T.masters.issueListHelp}</span><span class="yn-me-help">${T.masters.worklogWarningsNote}</span>`, { label: fmt(T.layout.aboutSection, { title: T.masters.validationTitle }), guide: guideHref(T.masters.validationTitle) })}</div>
      ${status}
      ${all.length ? html`<ul class="yn-me-issue-list" aria-label=${T.masters.issueListAria}>${shown.map(item)}</ul>` : null}
      ${all.length > ISSUE_PREVIEW
        ? html`<p class="yn-me-actions"><button type="button" class="yn-btn yn-btn-sm" data-fk="issue:more" aria-expanded=${showAllIssues ? "true" : "false"} onclick=${() => {
            showAllIssues = !showAllIssues;
            renderCheck();
            focusKey(showAllIssues ? `issue:${ISSUE_PREVIEW}` : "issue:more");
          }}>${showAllIssues ? fmt(T.masters.issueShowLess, { n: integer(ISSUE_PREVIEW) }) : fmt(T.masters.issueShowAll, { n: integer(all.length) })}</button></p>`
        : null}
      ${otherCount > 0
        ? html`<p class="yn-me-actions"><button type="button" class="yn-btn yn-btn-sm" data-fk="issue:other-org" aria-expanded=${showOtherOrgIssues ? "true" : "false"} onclick=${() => {
            showOtherOrgIssues = !showOtherOrgIssues;
            renderCheck();
            focusKey("issue:other-org");
          }}>${showOtherOrgIssues ? T.masters.issueHideOtherOrg : fmt(T.masters.issueShowOtherOrg, { n: integer(otherCount) })}</button></p>`
        : null}
    </section>`);
  }

  // ---- 差分 ---------------------------------------------------------------
  /** 変更の要約（人 × 作業 × 月）を作るファイルと列（§117） */
  const PLAN_SUMMARY_COLS = { assignments: { targetCol: "contract_id", valueCol: "allocation" }, outside: { targetCol: "type", valueCol: "person_months" } };
  function planSummaryEl(fileId, summary, undoFor = null) {
    if (summary.length === 0) return html`<p class="yn-me-hint">${T.masters.diffSummaryNone}</p>`;
    const names = memberNames();
    const pmText = (v) => (v === 0 ? T.masters.diffSummaryZero : pm(v));
    const monthsText = (r) => (r.from === r.to ? monthJa(r.from) : `${monthJa(r.from)}〜${monthJa(r.to)}`);
    return html`<ul class="yn-me-diff-summary" aria-label=${T.masters.diffSummaryAria}>${summary.map((c) => {
      const who = names.get(c.memberId) || c.memberId;
      const proj = fileId === "assignments" ? projectOfContract(c.target) : null;
      const what = proj ? (proj.sub ? `${proj.sub} / ${proj.label}` : proj.label) : c.target;
      return html`<li><span class="yn-me-diff-who">${who}</span><span class="yn-me-diff-what">${what}</span><span class="yn-me-diff-runs">${c.runs.map((r) => html`<span class="yn-me-diff-run">${monthsText(r)} <span class="yn-num-text">${pmText(r.before)}</span> → <strong class="yn-num-text">${pmText(r.after)}</strong></span>`)}</span>${undoFor ? undoFor(c, fmt(T.masters.undoOneAria, { what: `${who} ${what}` })) : null}</li>`;
    })}</ul>`;
  }
  function renderDiff() {
    const diffs = MASTER_FILE_IDS.map((id) => diffMasterDoc(docs[id])).filter((d) => d.count > 0);
    const body = diffs.length
      ? diffs.map((d) => {
          const def = MASTER_FILES[d.fileId];
          const cols = def.columns.filter((c) => docs[d.fileId].header.includes(c.name));
          const label = (name) => cols.find((c) => c.name === name)?.label ?? name;
          const line = (rec) => cols.map((c) => displayValue(d.fileId, c.name, (rec[c.name] ?? "").trim()) || "—").join(" ・ ");
          const rows = [
            ...d.added.map((a) => ({ kind: T.masters.added, chip: "yn-chip-ok", sign: "＋", key: a.rowId, text: line(a.after), lead: rowLeadText(d.fileId, a.after), detail: null, undo: () => revertRow(docs[d.fileId], a.rowId) })),
            ...d.changed.map((c) => ({ kind: T.masters.changed, chip: "yn-chip-neutral", sign: "✎", key: c.rowId, text: line(c.before), lead: rowLeadText(d.fileId, c.before), detail: c.columns.map((col) => fmt(T.masters.diffValue, { col: label(col), before: displayValue(d.fileId, col, (c.before[col] ?? "").trim()) || T.masters.emptyValue, after: displayValue(d.fileId, col, (c.after[col] ?? "").trim()) || T.masters.emptyValue })).join(" / "), undo: () => revertRow(docs[d.fileId], c.rowId) })),
            ...d.removed.map((r) => ({ kind: T.masters.deleteKind, chip: "yn-chip-neutral", sign: "−", key: r.rowId, text: line(r.before), lead: rowLeadText(d.fileId, r.before), detail: null, undo: () => restoreRow(docs[d.fileId], r.rowId) })),
          ];
          // 1 件ずつ元に戻す（§201）。戻したら変更内容の見出しへ（押したボタンは消える）
          const undoButton = (aria, undo) => hb({ type: "button", class: "yn-btn yn-btn-sm yn-me-undo", disabled: locked || saving, "aria-label": aria, onclick: () => commit(d.fileId, undo(), "diff:heading") }, T.masters.undoOne);
          const table = html`<div class="yn-table-wrap"><table class="yn-table yn-table-compact yn-me-diff-table">
              <caption class="visually-hidden">${def.label}${T.masters.diffCaption}</caption>
              <thead><tr><th scope="col">${T.dataCheck.colKind}</th><th scope="col">${T.masters.diffRowCol}${cols.map((c) => c.label).join(" ・ ")}）</th><th scope="col">${T.masters.diffValuesCol}</th><th scope="col"><span class="visually-hidden">${T.masters.colActions}</span></th></tr></thead>
              <tbody>${rows.map((r) => html`<tr data-key=${r.key}><th scope="row"><span class=${`yn-chip ${r.chip}`}>${r.sign} ${r.kind}</span></th><td>${r.text}</td><td>${r.detail ?? (r.kind === T.masters.added ? T.masters.newRow : T.masters.wholeRowDeleted)}</td><td class="yn-me-undo-cell">${undoButton(fmt(T.masters.undoOneAria, { what: `${r.kind} ${r.lead}` }), r.undo)}</td></tr>`)}</tbody>
            </table></div>`;
          // リソース計画は期間を分けて保存するので、セル 1 つの変更が CSV の何行にもなる。
          // 「誰の・どの作業の・何月が・何人月 → 何人月」の要約を先に出し、行ごとの変更は開いて見る（§117）
          const summary = PLAN_SUMMARY_COLS[d.fileId] ? planChangeSummary(docs[d.fileId], PLAN_SUMMARY_COLS[d.fileId]) : null;
          return html`<div class="yn-me-diff-file">
            <h3 class="yn-me-subtitle">${def.label} <span class="yn-me-small">${T.masters.added} ${integer(d.added.length)} ${T.masters.diffChanged} ${integer(d.changed.length)} ${T.masters.diffRemoved} ${integer(d.removed.length)}</span></h3>
            ${summary ? planSummaryEl(d.fileId, summary, (c, aria) => undoButton(aria, () => revertPlanChange(docs[d.fileId], PLAN_SUMMARY_COLS[d.fileId], c.memberId, c.target))) : null}
            ${summary ? html`<details class="yn-me-diff-rows"><summary><span class="yn-disc" aria-hidden="true"></span>${fmt(T.masters.diffRowsToggle, { n: integer(rows.length) })}</summary>${table}</details>` : table}
          </div>`;
        })
      : html`<p class="yn-me-empty">${T.masters.noDiff}</p>`;
    parts.diff.replaceChildren(html`<section class="yn-me-section" aria-labelledby="yn-me-diff-title">
      <div class="yn-title-with-tip"><h2 id="yn-me-diff-title" class="yn-section-title" tabindex="-1" data-fk="diff:heading">${T.masters.diffTitle}</h2>${infoTip(T.masters.diffNote, { label: fmt(T.layout.aboutSection, { title: T.masters.diffTitle }), guide: guideHref(T.masters.diffTitle) })}</div>
      ${body}
    </section>`);
  }

  // ---- 変更の影響（§65） -----------------------------------------------------
  /** 編集前のマスタで作る計画の材料（土台は変わらないので 1 回だけ） */
  let impactBase = null;
  // 祝日も渡す（編集中の祝日で 1 人月の時間を数える。§114）
  const planInputsOf = (dataset) => ({ masters: createMasterIndex(dataset), assignments: dataset.assignments, holidays: dataset.holidays });

  // ---- 目標の警告（§110） ----------------------------------------------------
  /** 前回の結果（組織・組織の月・編集の内容が同じなら計算し直さない。リソース計画は描き直しが多いため） */
  let alertMemo = null;
  /** 今の計画（編集中は編集後）で未達見込みになる目標。目標が無ければ空 */
  function planTargetAlertsFor(teamId, tree, treeMonth) {
    if (!model || !(model.targets ?? []).length) return [];
    // 承認済みの中身を土台にしたとき（§149）も、ビルドの計画とは違うので今の内容で数え直す
    const edited = IMPACT_FILES.some((id) => bases[id].text !== built[id].text || diffMasterDoc(docs[id]).count > 0) ? validation : null;
    const key = `${teamId ?? ""}|${treeMonth}`;
    if (alertMemo && alertMemo.key === key && alertMemo.edited === edited) return alertMemo.value;
    const value = planTargetAlerts(model, edited ? planInputsOf(edited.dataset) : null, { teamId, tree });
    alertMemo = { key, edited, value };
    return value;
  }
  // ---- 金額と目標の上限（§122） ----------------------------------------------
  /** 今の計画（編集中は編集後）の材料。編集の内容が同じなら作り直さない */
  let planInputsMemo = null;
  function planInputsNow() {
    if (!planInputsMemo || planInputsMemo.validation !== validation) planInputsMemo = { validation, value: planInputsOf(validation.dataset) };
    return planInputsMemo.value;
  }
  let amountMemo = null;
  /** グラフ「金額」のデータ（組織・組織の月・表示する月・編集の内容が同じなら前の結果） */
  function planAmountFor(teamId, tree, treeMonth, months) {
    const key = `${teamId ?? ""}|${treeMonth}|${months.join(",")}`;
    if (amountMemo && amountMemo.key === key && amountMemo.validation === validation) return amountMemo.value;
    const value = model ? planBudgetChart(model, planInputsNow(), { teamId, tree }, months) : { customers: [], months: [] };
    amountMemo = { key, validation, value };
    return value;
  }

  /** 目標の名前（種類・名前・終了月） */
  function alertTargetName(a) {
    const t = a.evaluation.target;
    return fmt(T.plan.impact.targetName, { kind: T.targets.kinds[a.kind], name: goalTargetName(a.kind, t.targetId.trim()), due: monthJa(t.endMonth) });
  }
  /** 続いた月は「最初の月〜最後の月」にまとめ、離れた月は「・」でつなぐ */
  function monthRuns(months) {
    const runs = [];
    for (const m of months) {
      const last = runs.at(-1);
      if (last && addMonths(last.to, 1) === m) last.to = m;
      else runs.push({ from: m, to: m });
    }
    return runs.map((r) => (r.from === r.to ? monthJa(r.from) : `${monthJa(r.from)}〜${monthJa(r.to)}`)).join("・");
  }
  /** 表の上の警告（未達見込みの目標を 1 件 1 行。見込みの率を押すと計算根拠） */
  function planAlertsEl(alerts) {
    if (alerts.length === 0) return null;
    const st = savedState(model);
    const href = (id) => buildHref("./contract", st, { id });
    // スマホ幅では 1 件だけ出して表を押し下げない（残りは「ほか n件」。§115）
    const limit = typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches ? 1 : PLAN_ALERTS_SHOWN;
    const shown = plan.alertsAll ? alerts : alerts.slice(0, limit);
    const items = shown.map((a) => {
      const ev = { ...a.evaluation, method: "assignment" };
      const name = alertTargetName(a);
      const rate = formatPercent(ev.rate);
      return h(
        "li",
        { class: "yn-me-plan-alert", "data-target-kind": a.kind, "data-target-id": ev.target.targetId },
        targetChip(ev),
        h("span", { class: "yn-me-plan-alert-name" }, name),
        h(
          "span",
          { class: "yn-me-plan-alert-rate" },
          fmt(T.plan.targetAlert.goal, { target: targetPct(ev.target.remainingRate) }),
          " → ",
          numberButton(fmt(T.plan.targetAlert.forecast, { rate }), () => targetSpec({ model, ev, name, unit: st.unit, detailHref: href }), { ariaLabel: fmt(T.plan.targetAlert.forecastAria, { name, rate }) }),
        ),
        a.overMonths.length ? h("span", { class: "yn-me-plan-alert-months" }, fmt(T.plan.targetAlert.months, { months: monthRuns(a.overMonths) })) : null,
      );
    });
    const more =
      alerts.length > limit
        ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk="plan:alerts" aria-expanded=${plan.alertsAll ? "true" : "false"} onclick=${() => {
            plan.alertsAll = !plan.alertsAll;
            renderPanel();
            focusKey("plan:alerts");
          }}>${plan.alertsAll ? T.plan.targetAlert.less : fmt(T.plan.targetAlert.more, { n: integer(alerts.length - limit) })}</button>`
        : null;
    return html`<div class="yn-me-plan-alerts is-warning" data-role="plan-target-alerts" role="group" aria-label=${fmt(T.plan.targetAlert.aria, { n: integer(alerts.length) })}>
      <ul class="yn-me-plan-alert-list">${items}</ul>${more}
    </div>`;
  }
  function renderImpact() {
    // リソース計画の画面だけ。計画の明細に効くファイル（アサイン・メンバー・単価・祝日）に変更が無ければ出さない
    if (!model || !VIEW_IDS.includes(PLAN_VIEW_ID) || !IMPACT_FILES.some((id) => diffMasterDoc(docs[id]).count > 0)) {
      parts.impact.replaceChildren();
      return;
    }
    impactBase ??= planInputsOf(validateEdited(Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, parseMasterDoc(id, bases[id].text)])), data.context, config).dataset);
    const st = savedState(model);
    // 期間は表示条件の期間（§54）。基準月より前で終わる期間（実績で確定）なら、基準月の年度
    const period = st.to >= asOfMonth ? { from: st.from, to: st.to } : { from: model.meta.fiscalYearMonths[0], to: model.meta.fiscalYearMonths.at(-1) };
    const r = planImpact(model, impactBase, planInputsOf(validation.dataset), monthRange(period.from, period.to));
    const unit = st.unit;
    const href = (id) => buildHref("./contract", st, { id });
    const neg = (v) => (v < 0 ? "is-neg" : null);
    const amount = (v) => html`<span class=${neg(v)}>${money(v, unit)}</span>`;
    const pair = (b, a, f) => html`<span class="yn-me-impact-before">${f(b)}</span> <span aria-hidden="true">${T.plan.impact.arrow}</span><span class="visually-hidden">${T.plan.impact.arrowSr}</span> ${f(a)}`;
    const rate = (gp, budget) => (budget > 0 ? gp / budget : null);
    const pct = (v) => html`<span class=${v !== null && v < 0 ? "is-neg" : null}>${formatPercent(v)}</span>`;
    const head = html`<div class="yn-title-with-tip"><h2 id="yn-me-impact-title" class="yn-section-title">${T.plan.impact.title}</h2>${infoTip(fmt(T.plan.impact.tip, { period: periodJa(period) }), { label: fmt(T.layout.aboutSection, { title: T.plan.impact.title }), guide: guideHref(T.plan.impact.title) })}</div>`;
    if (r.rows.length === 0 && r.targets.length === 0) {
      parts.impact.replaceChildren(html`<section class="yn-me-section yn-me-impact" aria-labelledby="yn-me-impact-title">${head}<p class="yn-me-empty" data-role="impact-none">${T.plan.impact.none}</p></section>`);
      return;
    }
    const sum = (f) => r.rows.reduce((t, x) => t + f(x), 0);
    const tot = {
      delta: sum((x) => x.after.forecastCost - x.before.forecastCost),
      budget: sum((x) => x.before.targetBudget),
      gpB: sum((x) => x.before.forecastGrossProfit),
      gpA: sum((x) => x.after.forecastGrossProfit),
      endB: sum((x) => x.endBefore.forecastGrossProfit),
      endA: sum((x) => x.endAfter.forecastGrossProfit),
    };
    const rowsTable = r.rows.length
      ? html`<div class="yn-table-wrap"><table class="yn-table yn-table-compact yn-me-impact-table" data-role="impact-rows">
          <caption class="visually-hidden">${T.plan.impact.caption}</caption>
          <thead><tr>
            <th scope="col">${T.plan.impact.colProject}</th>
            <th scope="col" class="num">${T.plan.impact.colDelta}</th>
            <th scope="col" class="num">${T.plan.impact.colRemaining}</th>
            <th scope="col" class="num hide-phone">${T.plan.impact.colRate}</th>
            <th scope="col" class="num">${T.plan.impact.colEnd}</th>
          </tr></thead>
          <tbody>${r.rows.map((x) => {
            const d = x.after.forecastCost - x.before.forecastCost;
            return html`<tr data-contract=${x.contractId} class=${x.after.forecastGrossProfit < 0 || x.endAfter.forecastGrossProfit < 0 ? "is-danger" : null}>
              <th scope="row" class="yn-primary-cell" title=${`${x.customerName} / ${x.projectName}`}><a href=${href(x.contractId)}>${x.customerName} / ${x.projectName}</a></th>
              <td class="num"><span class=${d > 0 ? "is-neg" : null}>${moneySigned(d, unit)}</span></td>
              <td class="num">${pair(x.before.forecastGrossProfit, x.after.forecastGrossProfit, amount)}</td>
              <td class="num hide-phone">${pair(rate(x.before.forecastGrossProfit, x.before.targetBudget), rate(x.after.forecastGrossProfit, x.after.targetBudget), pct)}</td>
              <td class="num">${pair(x.endBefore.forecastGrossProfit, x.endAfter.forecastGrossProfit, amount)}</td>
            </tr>`;
          })}</tbody>
          ${r.rows.length > 1
            ? html`<tfoot><tr>
                <th scope="row">${fmt(T.plan.impact.total, { n: integer(r.rows.length) })}</th>
                <td class="num"><span class=${tot.delta > 0 ? "is-neg" : null}>${moneySigned(tot.delta, unit)}</span></td>
                <td class="num">${pair(tot.gpB, tot.gpA, amount)}</td>
                <td class="num hide-phone">${pair(rate(tot.gpB, tot.budget), rate(tot.gpA, tot.budget), pct)}</td>
                <td class="num">${pair(tot.endB, tot.endA, amount)}</td>
              </tr></tfoot>`
            : null}
        </table></div>`
      : null;
    const targetName = (t) => {
      const ev = t.before;
      const name = t.kind === "team" ? (model.teamTree[ev.target.targetId]?.name ?? ev.target.targetId) : t.kind === "project" ? contractText(ev.target.targetId) : ev.target.targetId;
      return fmt(T.plan.impact.targetName, { kind: T.targets.kinds[t.kind], name, due: monthJa(ev.period.to) });
    };
    const targetsTable = r.targets.length
      ? html`<div class="yn-table-wrap"><table class="yn-table yn-table-compact yn-me-impact-table" data-role="impact-targets">
          <caption class="visually-hidden">${T.plan.impact.targetsCaption}</caption>
          <thead><tr>
            <th scope="col">${T.plan.impact.colTarget}</th>
            <th scope="col" class="num">${T.plan.impact.colGoal}</th>
            <th scope="col" class="num">${T.plan.impact.colRate}</th>
            <th scope="col" class="num hide-phone">${T.plan.impact.colGap}</th>
            <th scope="col">${T.plan.impact.colStatus}</th>
          </tr></thead>
          <tbody>${r.targets.map((t) => html`<tr class=${t.after.status === "atRisk" ? "is-danger" : null}>
            <th scope="row" class="yn-primary-cell" title=${targetName(t)}>${targetName(t)}</th>
            <td class="num">${formatPercent(t.before.target.remainingRate)}</td>
            <td class="num">${pair(t.before.rate, t.after.rate, pct)}</td>
            <td class="num hide-phone">${pointsSigned(t.after.gap)}</td>
            <td>${t.before.status === t.after.status ? targetChip(t.after) : pair(t.before, t.after, targetChip)}</td>
          </tr>`)}</tbody>
        </table></div>`
      : null;
    parts.impact.replaceChildren(html`<section class="yn-me-section yn-me-impact" aria-labelledby="yn-me-impact-title">${head}${rowsTable}${targetsTable}</section>`);
  }

  // ---- 保存 ---------------------------------------------------------------
  function changedFiles() {
    return MASTER_FILE_IDS.filter((id) => diffMasterDoc(docs[id]).count > 0);
  }

  function blockedReason() {
    if (locked) return T.masters.saved;
    if (totalChanges() === 0) return T.masters.noChanges;
    if (validation.errors > 0) return fmt(T.masters.validationErrors, { n: integer(validation.errors) });
    return null;
  }

  /** 利用者が入力したコミットメッセージ（再描画で既定文に戻さない）。null なら既定文 */
  let typedMessage = null;
  function commitMessage() {
    // 申請のタイトルの既定は「何を・誰の」（ファイル名を出さない。GitLab に詳しくない人も読める。§201）
    const title = changedFiles()
      .map((id) => {
        const d = diffMasterDoc(docs[id]);
        const names = [];
        const add = (rec) => {
          const n = id === "assignments" || id === "outside" ? memberNames().get((rec.member_id ?? "").trim()) || (rec.member_id ?? "").trim() : rowLeadText(id, rec);
          if (n && !names.includes(n)) names.push(n);
        };
        for (const a of d.added) add(a.after);
        for (const c of d.changed) add(c.after);
        for (const r of d.removed) add(r.before);
        const shown = names.slice(0, 3).join("、");
        const who = names.length > 3 ? fmt(T.masters.commitTitleMore, { names: shown, n: integer(names.length - 3) }) : shown;
        return fmt(T.masters.commitTitle, { label: id === "assignments" ? T.app.pages.plan : MASTER_FILES[id].label, names: who });
      })
      .join(" ／ ");
    // 長い名前が並ぶと読みにくいので既定は 120 文字まで（GitLab の上限 255 文字は保存の側でも守る）
    const chars = Array.from(title);
    return chars.length <= 120 ? title : chars.slice(0, 119).join("") + "…";
  }

  function mrDescription() {
    const lines = [T.masters.commitBody, ""];
    for (const id of changedFiles()) {
      const d = diffMasterDoc(docs[id]);
      lines.push(fmt(T.masters.commitFileLine, { path: MASTER_FILES[id].path, added: d.added.length, changed: d.changed.length, removed: d.removed.length }));
    }
    return lines.join("\n");
  }

  async function doSave(messageInput) {
    if (saving || blockedReason()) return;
    const token = getToken();
    saving = true;
    outcome = null;
    renderSave();
    // 検証を通った内容をここで固定する（変更者を問い合わせているあいだに編集されても、検証していない内容を送らない）
    const snapshot = changedFiles().map((id) => ({ id, doc: docs[id], text: validation.texts[id] }));
    const message = (messageInput || "").trim() || commitMessage();
    const description = mrDescription();
    try {
      // 追加・変更した行に変更者と変更日を書き込む（§56。リソース計画の変更の履歴に出す）
      const by = snapshot.some((f) => STAMPED_FILES.includes(f.id)) ? (await fetchCurrentUser(gitlab, data.masterEdit, token)).username : "";
      const files = snapshot.map((f) => ({ path: data.files[f.id].repoPath ?? MASTER_FILES[f.id].path, content: stampedText(f.id, by, f.doc, f.text), lastCommitId: bases[f.id].lastCommitId, create: data.files[f.id].exists === false }));
      const result = await saveToGitLab(gitlab, { config: data.masterEdit, token, files, message, description, now: now() });
      outcome = { kind: "ok", result };
      locked = true;
      // 保存できたら下書きは不要
      local.remove(DRAFT_STORAGE_KEY);
      draftSavedAt = null;
      for (const c of Object.values(csvEdit)) c.result = null;
      // 作った MR を「マージ待ちの変更」とヘッダーの件数に出す
      if (result.commitMode === "mr") mrPanel.refresh();
      // 本体に直接入れたときは、そのまま新しい土台にする（§149）
      else void checkLatest();
    } catch (e) {
      outcome = { kind: "error", error: { kind: e?.kind ?? "other", message: e?.message ?? String(e), detail: e?.detail ?? "", status: e?.status ?? null, partial: e?.partial ?? null } };
      if (outcome.error.kind === "permission" && outcome.error.status === 401) clearToken();
      // コミットまでは済んだ（MR だけ失敗）: もう一度保存すると別ブランチに同じ変更が重複するので止める
      if (outcome.error.partial) {
        locked = true;
        local.remove(DRAFT_STORAGE_KEY);
        draftSavedAt = null;
      }
    } finally {
      saving = false;
      renderAll();
      focusKey("save:outcome");
    }
  }

  /** 保存する CSV（追加・変更した行に変更者・変更日を書く。§56） */
  function stampedText(id, by, doc = docs[id], text = validation.texts[id]) {
    if (!STAMPED_FILES.includes(id)) return text;
    const at = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now());
    return serializeMasterDoc(stampChangedRows(doc, by, at)).text;
  }

  function download(id) {
    // ダウンロードでは GitLab のユーザー名が分からないので変更日だけ書く
    const text = stampedText(id, "");
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileName(MASTER_FILES[id].path);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    downloaded.add(id);
    renderSave();
    focusKey(`dl:${id}`);
  }

  /**
   * 承認済みでまだ公開されていない変更（既定ブランチの今の中身）を土台にする（§149）。
   * 保存した直後（申請の結果を出しているとき）は、全部を新しい土台でやり直す。編集中のファイルは書き換えず、やり直すときに使う
   */
  let latestSeq = 0;
  async function checkLatest() {
    // デモ（§29）は模擬の本体と比べる（ビルドが浅いクローンでもコミット ID が無くても動く）
    const demo = data.masterEdit.mode === "demo";
    const builtHead = data.headCommit ?? (demo ? DEMO_BASE_SHA : null);
    if (!gitlabConfigured(data.masterEdit) || !builtHead) return;
    const token = getToken();
    if (token === "") return;
    const my = ++latestSeq;
    let latest = null;
    try {
      latest = await fetchLatestMasters(
        gitlab,
        data.masterEdit,
        token,
        builtHead,
        MASTER_FILE_IDS.map((id) => ({ id, path: data.files[id].repoPath ?? MASTER_FILES[id].path, text: data.files[id].text, lastCommitId: data.files[id].lastCommitId, exists: data.files[id].exists })),
        { includeUnknown: demo },
      );
    } catch {
      return; // 読めなければビルドの中身のまま（今までと同じ）
    }
    if (my !== latestSeq || !latest) return;
    adoptLatest(latest.files);
  }

  /** 入力中・ダイアログを開いているあいだは差し替えを待たせる（その中身。少しずつ確かめて、閉じたら差し替える） */
  let heldLatest = null;
  let heldTimer = 0;
  function holdLatest(files) {
    heldLatest = files;
    if (heldTimer) return;
    heldTimer = setTimeout(() => {
      heldTimer = 0;
      const f = heldLatest;
      heldLatest = null;
      if (f) adoptLatest(f);
    }, 1500);
  }

  function adoptLatest(files) {
    const ids = MASTER_FILE_IDS.filter((id) => files[id] && (files[id].text !== bases[id].text || files[id].lastCommitId !== bases[id].lastCommitId));
    if (ids.length === 0) return;
    const panelSlot = parts.panel;
    const focused = panelSlot.contains(document.activeElement) ? document.activeElement : null;
    // 保存中・入力中・ダイアログ（行の修正・セルの編集・確認）を開いているあいだは描き直さない。
    // 開いたときの行の位置・値のまま反映されると別の行や古い値を書いてしまうため。閉じてから差し替える
    if (saving || (focused && focused.matches("input, textarea, select")) || dialog.open || cellEditor.el.open || document.querySelector("dialog[open]")) {
      holdLatest(files);
      return;
    }
    const focusKeyNow = focused?.closest?.("[data-fk]")?.dataset.fk;
    const next = { ...bases };
    if (locked) {
      for (const id of ids) next[id] = Object.freeze({ ...files[id] });
      bases = Object.freeze(next);
      deferredLatest = {};
      refreshPublishWait();
      resetAll(focusKeyNow ?? `add:${active}`);
      return;
    }
    const changedNow = new Set(changedFiles());
    let touched = false;
    for (const id of ids) {
      if (changedNow.has(id) || csvEdit[id].text !== null) {
        deferredLatest[id] = files[id];
        continue;
      }
      next[id] = Object.freeze({ ...files[id] });
      docs = { ...docs, [id]: parseMasterDoc(id, files[id].text) };
      delete deferredLatest[id];
      touched = true;
    }
    if (!touched) return;
    bases = Object.freeze(next);
    refreshPublishWait();
    impactBase = null;
    // このタブで書いた下書きが新しい土台の上のものなら、聞かずに続きから（読み込んだ時点ではビルドの土台と違って聞いていた。§36.1）
    if (pendingDraft && pendingDraft.savedAt && session.get(DRAFT_SESSION_KEY) === pendingDraft.savedAt && staleDraftFiles(pendingDraft, bases).length === 0) {
      const d = pendingDraft;
      for (const id of MASTER_FILE_IDS.filter((x) => d.files[x])) docs = { ...docs, [id]: rebaseDraftFile(id, d.files[id], bases[id].text, {}).doc };
      draftSavedAt = d.savedAt;
      pendingDraft = null;
    }
    validation = validateDocs(docs);
    renderAll();
    if (focusKeyNow && !panelSlot.contains(document.activeElement)) focusKey(focusKeyNow);
  }

  // ---- 別のタブの下書きに合わせる（§203） ------------------------------------
  // 下書きはブラウザに 1 つ。マスタ編集とリソース計画を別のタブで開いて両方で編集すると、後から編集したタブの分だけが残り、
  // 先のタブの変更は読み直すと消えていた。別のタブが下書きを書いたら、このタブも同じ内容にする（編集のたびにすぐ保存するので、
  // このタブに保存していない変更は開いているダイアログの中だけ）
  /** ダイアログを開いている・保存中・この画面で入力中は待つ（閉じてから合わせる。adoptLatest と同じ考え方） */
  function foreignBusy() {
    const focused = document.hasFocus() && parts.panel.contains(document.activeElement) ? document.activeElement : null;
    return saving || dialog.open || cellEditor.el.open || !!document.querySelector("dialog[open]") || !!(focused && focused.matches("input, textarea, select"));
  }
  function onForeignDraft(text) {
    if (!root.isConnected) return;
    heldForeign = { text };
    if (foreignTimer) return;
    const tick = () => {
      foreignTimer = 0;
      if (!heldForeign || !root.isConnected) return;
      if (foreignBusy()) {
        foreignTimer = setTimeout(tick, 1000);
        return;
      }
      // 待っているあいだにこのタブ・別のタブがさらに書いたかもしれないので、いま保存されている下書きに合わせる（古い内容で上書きしない）
      heldForeign = null;
      adoptForeignDraft(local.get(DRAFT_STORAGE_KEY));
    };
    tick();
  }
  /** 下書きの内容をこの画面に当てる（土台が同じとき）。当てたら true */
  function applySyncedDraft(d) {
    if (staleDraftFiles(d, bases).length) return false;
    let next = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, parseMasterDoc(id, bases[id].text)]));
    for (const id of MASTER_FILE_IDS.filter((x) => d.files[x])) next = { ...next, [id]: rebaseDraftFile(id, d.files[id], bases[id].text, {}).doc };
    docs = next;
    draftSavedAt = d.savedAt;
    session.set(DRAFT_SESSION_KEY, d.savedAt);
    pendingDraft = null;
    draftChoices = {};
    draftMsg = "";
    return true;
  }
  function adoptForeignDraft(text) {
    // 申請の結果を出しているあいだは、この画面の結果を残す（続けて編集するときに resetAll が合わせる）
    if (locked) return;
    const parsed = parseDraft(text);
    const d = parsed && Object.keys(parsed.files).length ? parsed : null;
    if (d && d.savedAt === draftSavedAt) return;
    const focusKeyNow = parts.panel.contains(document.activeElement) ? document.activeElement?.closest?.("[data-fk]")?.dataset.fk : null;
    if (!d) {
      // 別のタブで申請した・全部取り消した・下書きを破棄した: このタブの同じ変更も残さない（残すと同じ変更をもう一度申請してしまう）
      if (!pendingDraft && totalChanges() === 0) return;
      docs = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, parseMasterDoc(id, bases[id].text)]));
      pendingDraft = null;
      draftChoices = {};
      draftMsg = "";
      draftSavedAt = null;
      rebasedInfo = {};
      // 別のタブで申請したなら、その申請を申請中の一覧に出す
      mrPanel.refresh();
    } else if (!applySyncedDraft(d)) {
      // 土台が違う（片方だけ承認済みの変更を読み込んだ）: 今までどおり、戻すか捨てるかを聞く（最新に当て直す。§36.1）
      pendingDraft = d;
      draftChoices = {};
      draftMsg = "";
    }
    outcome = null;
    downloaded = new Set();
    validation = validateDocs(docs);
    renderAll();
    if (focusKeyNow && !parts.panel.contains(document.activeElement)) focusKey(focusKeyNow);
    if (!pendingDraft) runAfterDraft();
  }
  addEventListener("storage", (e) => {
    // key が null = 保存先を全部消した（clear）
    if (e.key !== null && e.key !== DRAFT_STORAGE_KEY) return;
    if (e.storageArea && e.storageArea !== window.localStorage) return;
    onForeignDraft(e.key === null ? null : e.newValue);
  });

  function refreshPublishWait() {
    const changed = MASTER_FILE_IDS.filter((id) => bases[id].text !== built[id].text);
    publishWait = changed.length ? pendingKeysOf([{ mr: { iid: 0, title: "", author: "" }, files: changed.map((id) => ({ id, diff: fileDiff(id, built[id].text, bases[id].text) })) }]) : {};
  }

  function resetAll(focus = "add:" + active) {
    if (Object.keys(deferredLatest).length) {
      bases = Object.freeze({ ...bases, ...Object.fromEntries(Object.entries(deferredLatest).map(([id, f]) => [id, Object.freeze({ ...f })])) });
      deferredLatest = {};
      refreshPublishWait();
      impactBase = null;
    }
    docs = Object.fromEntries(MASTER_FILE_IDS.map((id) => [id, parseMasterDoc(id, bases[id].text)]));
    rebasedInfo = {};
    for (const c of Object.values(csvEdit)) Object.assign(c, { text: null, result: null });
    const wasLocked = locked;
    locked = false;
    outcome = null;
    typedMessage = null;
    downloaded = new Set();
    // 申請の結果を出しているあいだに別のタブで書かれた下書きは、消さずに続きにする（§203）
    const foreign = wasLocked ? parseDraft(local.get(DRAFT_STORAGE_KEY)) : null;
    const synced = !!foreign && Object.keys(foreign.files).length > 0 && applySyncedDraft(foreign);
    if (foreign && Object.keys(foreign.files).length > 0 && !synced) pendingDraft = foreign;
    validation = validateDocs(docs);
    if (!synced) persistDraft();
    renderAll();
    focusKey(focus);
  }

  /**
   * 作業時間の紐付け先を選ぶ（§201）。データ確認の未紐付けの行（?link=1&customer=&project=）から来る。
   * 案件を選ぶと、その案件（同じ顧客・案件名の更新前後の契約も）への対応を mapping.csv に足す。保存（申請）は人が決める
   */
  function openLinkDialog({ customer, project }) {
    if (locked || pendingDraft) return;
    returnFocusKey = "diff:heading";
    const id = "yn-me-link-project";
    let chosen = "";
    const foot = html`<p class="yn-me-hint" role="status"></p>`;
    const ok = html`<button type="button" class="yn-btn yn-btn-primary" data-role="confirm-link" disabled>${T.masters.linkAdd}</button>`;
    const sameName = (key) => cIndex().projects.get(key)?.contracts ?? [];
    const update = () => {
      const list = sameName(chosen);
      ok.disabled = list.length === 0;
      foot.textContent = list.length > 1 ? fmt(T.masters.linkRenewals, { n: list.length }) : "";
    };
    // 同じ顧客の案件を先に（作業時間の顧客名と同じ名前）
    const sameCustomer = (o) => normalizeKeyword(cIndex().projects.get(o.value)?.customer ?? "") === normalizeKeyword(customer);
    const options = projectOptions().sort((a, b) => Number(sameCustomer(b)) - Number(sameCustomer(a)));
    const picker = combobox({ id, name: "__link_project", options, value: "", required: true, placeholder: T.masters.projectPlaceholder, onChange: (v) => {
      chosen = v;
      update();
    } });
    ok.onclick = () => {
      let doc = docs.mapping;
      const have = new Set(doc.rows.map((r) => [cellOf(doc, r, "worklog_customer_name"), cellOf(doc, r, "worklog_project_name"), cellOf(doc, r, "contract_id")].join("\u0000")));
      for (const c of sameName(chosen)) {
        const k = [customer, project, c.contractId].join("\u0000");
        if (have.has(k)) continue;
        doc = addRow(doc, { worklog_customer_name: customer, worklog_project_name: project, contract_id: c.contractId }).doc;
      }
      dialog.close();
      commit("mapping", doc, "diff:heading");
      parts.diff.scrollIntoView({ block: "start" });
    };
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <h2 id="yn-me-dialog-title" class="yn-dialog-title">${T.masters.linkTitle}</h2>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">
        <dl class="yn-facts">
          <div><dt>${T.masterFiles.colWorklogCustomer}</dt><dd>${customer}</dd></div>
          <div><dt>${T.masterFiles.colWorklogProject}</dt><dd>${project || T.dataCheck.empty}</dd></div>
        </dl>
        <div class="yn-me-field"><label for=${id}>${T.masters.linkTo}</label>${picker}</div>
        ${foot}
        <div class="yn-me-form-foot">
          <button type="button" class="yn-btn" onclick=${() => dialog.close()}>${T.masters.abort}</button>
          ${ok}
        </div>
      </div>
    </div>`);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector(`#${id}`)?.focus();
  }

  function openDiscardDialog() {
    returnFocusKey = "save:discard";
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <h2 id="yn-me-dialog-title" class="yn-dialog-title">${T.masters.discardAllTitle}</h2>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">
        <p>${integer(totalChanges())} ${T.masters.discardAllText}</p>
        <div class="yn-me-form-foot">
          <button type="button" class="yn-btn" onclick=${() => dialog.close()}>${T.masters.abort}</button>
          <button type="button" class="yn-btn yn-btn-primary" data-role="confirm-discard" onclick=${() => {
            returnFocusKey = `add:${active}`;
            dialog.close();
            resetAll();
          }}>${T.masters.discardAll}</button>
        </div>
      </div>
    </div>`);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-role="confirm-discard"]').focus();
  }

  function renderOutcome() {
    if (saving) return html`<div class="yn-me-outcome is-busy" role="status" aria-live="polite" tabindex="-1" data-fk="save:outcome"><span class="yn-spinner yn-me-spinner" aria-hidden="true"></span> ${T.masters.saving}</div>`;
    if (!outcome) return html`<div class="yn-me-outcome-slot" aria-live="polite"></div>`;
    if (outcome.kind === "ok") {
      const r = outcome.result;
      return html`<div class="yn-me-outcome is-ok" role="status" tabindex="-1" data-fk="save:outcome">
        <p class="yn-me-outcome-title"><span aria-hidden="true">✓</span> ${r.commitMode === "mr" ? T.masters.mrCreated : fmt(T.masters.committed, { branch: r.branch })}</p>
        ${r.mergeRequestUrl ? html`<p><a href=${r.mergeRequestUrl} target="_blank" rel="noopener">${T.masters.openMrInGitlab}</a></p>` : null}
        ${r.commitUrl || r.commitMode === "mr"
          ? html`<details class="yn-me-outcome-more"><summary><span class="yn-disc" aria-hidden="true"></span>${T.masters.gitlabDetails}</summary><ul>
              ${r.commitUrl ? html`<li>${T.masters.commitLabel} <a href=${r.commitUrl} target="_blank" rel="noopener">${r.commitId ? r.commitId.slice(0, 8) : T.masters.open}（GitLab）</a></li>` : null}
              ${r.commitMode === "mr" ? html`<li>${T.masters.branchLabel} <code>${r.branch}</code></li>` : null}
            </ul></details>`
          : null}
        <p>${r.commitMode === "mr" ? T.masters.afterMrShort : T.masters.afterCommitShort} ${infoTip(r.commitMode === "mr" ? T.masters.afterMr : T.masters.afterCommit, { label: T.masters.afterSaveTipLabel, guide: guideHref(T.mr.title) })}</p>
        <p><button type="button" class="yn-btn" data-fk="save:restart" onclick=${() => resetAll()}>${T.masters.startOver}</button></p>
      </div>`;
    }
    const e = outcome.error;
    const titles = e.partial ? { other: T.masters.errPartial, permission: T.masters.errPartial } : { conflict: T.masters.errConflict, permission: T.masters.errPermission, network: T.masters.errNetwork, other: T.masters.errOther };
    return html`<div class="yn-me-outcome is-error" role="alert" tabindex="-1" data-fk="save:outcome" data-error-kind=${e.kind}>
      <p class="yn-me-outcome-title"><span aria-hidden="true">!</span> ${titles[e.kind] ?? titles.other}</p>
      <p>${e.message}</p>
      ${e.partial
        ? html`<ul>
            <li>${T.masters.branchLabel} <code>${e.partial.branch}</code></li>
            ${e.partial.commitUrl ? html`<li>${T.masters.commitLabel} <a href=${e.partial.commitUrl} target="_blank" rel="noopener">${T.masters.openInGitlab}</a></li>` : null}
          </ul>
          <p><button type="button" class="yn-btn" data-fk="save:restart" onclick=${() => resetAll()}>${T.masters.startOver}</button></p>`
        : html`${e.detail ? html`<p class="yn-me-small">${T.masters.gitlabResponse} <code>${e.detail}</code></p>` : null}
          <p class="yn-me-small">${T.masters.editsKept}</p>`}
      ${e.kind === "network" ? html`<p><button type="button" class="yn-btn yn-btn-primary" data-fk="save:to-download" onclick=${() => {
        mode = "download";
        outcome = null;
        renderAll();
        focusKey("save:heading");
      }}>${T.masters.switchToDownload}</button></p>` : null}
    </div>`;
  }

  /** 他の画面（マスタ編集 ↔ リソース計画）で行った変更も一緒に保存されることの案内 */
  function otherPageNote() {
    const others = changedFiles().filter((id) => !pageFiles.includes(id));
    if (!others.length) return null;
    return html`<p class="yn-note" data-role="other-page-changes">${fmt(T.ledger.otherPageChanges, { files: others.map((id) => `${MASTER_FILES[id].label} ${integer(diffMasterDoc(docs[id]).count)}`).join("、") })} ${[...new Set(others.map((id) => FILE_PAGE[id]))].map((href) => html`<a href=${href}>${fmt(T.ledger.openPage, { page: pageName(others.find((id) => FILE_PAGE[id] === href)) })}</a> `)}</p>`;
  }

  // ---- 未申請の変更の帯（§201） ----------------------------------------------
  // 「反映」で終わったと思って申請せずに離れないよう、変更があるあいだ画面の下に件数と申請のボタンを出す。
  // 下の保存の欄が見えているあいだは同じボタンが 2 つにならないよう隠す
  let saveInView = false;
  const saveObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
    saveInView = entries.some((e) => e.isIntersecting);
    renderBar();
  }) : null;
  saveObserver?.observe(parts.save);
  function renderBar() {
    const n = totalChanges();
    const show = n > 0 && !locked && !saving && !pendingDraft && !saveInView;
    document.body.classList.toggle("yn-has-me-bar", show);
    if (!show) {
      parts.bar.replaceChildren();
      return;
    }
    const reason = blockedReason() ?? (mode === "gitlab" && getToken() === "" ? T.masters.noTokenSave : null);
    const toSave = () => {
      parts.save.scrollIntoView({ block: "start" });
      focusKey("save:heading");
    };
    const submit = mode === "gitlab"
      ? hb({ type: "button", class: "yn-btn yn-btn-primary", "data-fk": "bar:submit", disabled: !!reason, title: reason, onclick: () => doSave(document.getElementById("yn-me-message")?.value ?? "") }, data.masterEdit.gitlab.commitMode === "mr" ? T.masters.barSubmit : T.masters.barSubmitDirect)
      : hb({ type: "button", class: "yn-btn yn-btn-primary", "data-fk": "bar:to-save", onclick: toSave }, T.masters.barToSave);
    parts.bar.replaceChildren(h("div", { class: "yn-me-bar", role: "region", "aria-label": T.masters.barLabel },
      h("span", { class: "yn-me-bar-count" }, fmt(T.masters.barCount, { n: integer(n) })),
      validation.errors > 0 ? h("span", { class: "yn-chip yn-chip-danger" }, fmt(T.masters.barErrors, { n: integer(validation.errors) })) : null,
      h("span", { class: "yn-me-bar-actions" },
        hb({ type: "button", class: "yn-btn", "data-fk": "bar:diff", onclick: () => {
          parts.diff.scrollIntoView({ block: "start" });
          focusKey("diff:heading");
        } }, T.masters.barShowDiff),
        hb({ type: "button", class: "yn-btn", "data-fk": "bar:discard", onclick: openDiscardDialog }, T.masters.barDiscard),
        submit,
      ),
      reason && mode === "gitlab" ? h("span", { class: "yn-me-bar-reason yn-me-small" }, reason) : null,
    ));
  }

  function renderSave() {
    renderBar();
    const reason = blockedReason();
    const files = changedFiles();
    const cfg = data.masterEdit;
    // 変更が無いうちは保存の欄を出さない（保存の結果を表示中は除く）
    if (files.length === 0 && !outcome && !saving) {
      parts.save.replaceChildren();
      return;
    }
    let body;
    let help;
    if (mode === "gitlab") {
      // トークンの登録・接続の確認は設定画面だけで行う（SPEC §28）。ここは未登録のときに設定へのリンクを出すだけ
      const hasToken = getToken() !== "";
      const msgInput = html`<input type="text" id="yn-me-message" class="yn-input yn-me-message" value=${typedMessage ?? commitMessage()}>`;
      msgInput.addEventListener("input", () => {
        typedMessage = msgInput.value.trim() === "" ? null : msgInput.value;
      });
      const tokenReason = hasToken ? null : T.masters.noTokenSave;
      const disabled = saving || !!reason || !!tokenReason;
      help = html`<span class="yn-me-help">${fmt(T.masters.saveTargetTip, { project: cfg.gitlab.projectId, branch: cfg.gitlab.targetBranch })}${cfg.gitlab.commitMode === "mr" ? T.masters.modeMr : fmt(T.masters.modeDirect, { branch: cfg.gitlab.targetBranch })}</span><span class="yn-me-help">${T.masters.saveWho}</span><span class="yn-me-help">${T.masters.commitMessageHelp}</span>`;
      body = html`<div class="yn-me-save-body">
        ${data.gitAvailable ? null : html`<p class="yn-note yn-note-warn">${T.masters.noBaseWarning}</p>`}
        <div class="yn-me-field">
          <label for="yn-me-message">${cfg.gitlab.commitMode === "mr" ? T.masters.mrTitleLabel : T.masters.commitMessage}</label>
          ${msgInput}
        </div>
        <p class="yn-me-actions">
          <button type="button" class="yn-btn yn-btn-primary" data-fk="save:submit" disabled=${disabled} aria-describedby="yn-me-save-reason" onclick=${() => doSave(msgInput.value)}>${cfg.gitlab.commitMode === "mr" ? T.masters.saveMr : T.masters.saveDirect}</button>
          <span id="yn-me-save-reason" class="yn-me-small">${reason ?? tokenReason ?? ""}${!reason && tokenReason ? html` <a href="./settings" data-fk="save:to-settings">${T.masters.toSettings}</a>` : null}</span>
        </p>
      </div>`;
    } else {
      help = html`<span class="yn-me-help">${configuredMode === "gitlab" || data.masterEdit.mode !== "download" ? T.masters.downloadLeadFallback : T.masters.downloadLead}</span>
        <ol class="yn-me-steps">
          <li>${T.masters.step1}</li>
          <li>${T.masters.step2a}${files.length ? files.map((id, i) => html`${i > 0 ? "、" : ""}<code>${MASTER_FILES[id].path}</code>`) : html`<code>data/masters/…</code>`}${T.masters.step2b}</li>
          <li class="yn-me-step-check">${T.masters.step3a}<strong>${T.masters.step3b}</strong>${T.masters.step3c}</li>
          <li>${T.masters.step4}</li>
          <li>${T.masters.step5}</li>
          <li>${T.masters.step6}</li>
        </ol>
        <span class="yn-me-help">${T.masters.downloadNote}</span>`;
      body = html`<div class="yn-me-save-body">
        ${configuredMode === "gitlab" ? html`<p class="yn-note yn-note-warn">${T.masters.fallbackDownload}</p>` : null}
        <div class="yn-me-downloads">
          ${files.map((id) => {
            const link = webFileUrl(cfg, data.files[id].repoPath ?? MASTER_FILES[id].path);
            return html`<p class="yn-me-dl-row">
              <button type="button" class="yn-btn yn-btn-primary yn-export" data-fk=${`dl:${id}`} disabled=${!!reason} onclick=${() => download(id)}>⤓ ${fileName(MASTER_FILES[id].path)} ${T.masters.downloadSuffix}</button>
              <span class="yn-me-small">${MASTER_FILES[id].label}: ${integer(diffMasterDoc(docs[id]).count)}${T.masters.changesSuffix}${downloaded.has(id) ? T.masters.downloaded : ""}</span>
              <span class="yn-me-small" data-base-commit=${id}>${bases[id].lastCommitId ? html`${T.masters.baseCommit} <code>${bases[id].lastCommitId.slice(0, 8)}</code>` : T.masters.noBaseCommit}</span>
              ${link ? html`<a href=${link} target="_blank" rel="noopener" class="yn-me-small">${T.masters.openInGitlab}</a>` : null}
            </p>`;
          })}
        </div>
        <p id="yn-me-save-reason" class="yn-me-small">${reason ?? ""}</p>
      </div>`;
    }
    const saveTitle = `${T.masters.saveTitle1}${mode === "gitlab" ? "GitLab" : T.masters.csvDownload}）`;
    parts.save.replaceChildren(html`<section class="yn-me-section yn-me-save" aria-labelledby="yn-me-save-title">
      <div class="yn-title-with-tip"><h2 id="yn-me-save-title" class="yn-section-title" tabindex="-1" data-fk="save:heading">${saveTitle}</h2>${infoTip(help, { label: fmt(T.layout.aboutSection, { title: saveTitle }), guide: guideHref("保存") })}</div>
      ${otherPageNote()}
      ${body}
      ${renderOutcome()}
      <p class="yn-me-actions yn-me-discard">
        <button type="button" class="yn-btn" data-fk="save:discard" disabled=${totalChanges() === 0 || saving} onclick=${openDiscardDialog}>${T.masters.discardAllButton}</button>
        ${draftSavedAt ? html`<span class="yn-me-small">${T.masters.autosaved1}${dateTimeJst(draftSavedAt)}</span>` : null}
      </p>
    </section>`);
  }

  function renderAll() {
    root.dataset.mode = mode;
    // 下書きの復元／破棄を選ぶまでは編集させない（選ぶ前の編集は下書きに保存されず、再読み込みで消えるため）
    root.classList.toggle("is-locked", locked || !!pendingDraft);
    renderDraft();
    renderTabs();
    renderPanel();
    renderCheck();
    renderDiff();
    renderImpact();
    renderSave();
  }

  // 設定画面でトークンを登録して「戻る」で戻ったとき（ページがキャッシュから復元されたとき）は、保存の欄とマージ待ちを読み直す
  // 月別の合計グラフ（§58）は描いたときの配色なので、テーマが変わったら（自動で PC の設定が変わったときなど）描き直す
  addEventListener("yn-theme", () => {
    const old = root.querySelector(".yn-me-plan-chart");
    if (old && planChartBuild) old.replaceWith(planChartBuild());
  });
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    renderSave();
    mrPanel.refresh();
    void checkLatest();
  });
  root.append(mrPanel.el, parts.draft, parts.tabs, parts.panel, parts.check, parts.diff, parts.impact, parts.save, parts.bar, dialog, tooltip.el, cellActions.el, cellEditor.el);
  renderAll();
  mrPanel.refresh();
  void checkLatest();
  // 他の画面の検証の一覧から来たとき（?jump=ファイル:行番号）は、その行を見せる（§40）
  const jm = /^([a-z]+):(\d+)$/.exec(initialJump ?? "");
  if (jm && pageFiles.includes(jm[1])) {
    const fileId = jm[1];
    const row = Number(jm[2]);
    const issue = validation.issues.find((i) => i.fileId === fileId && i.row === row) ?? { fileId, row, rowId: docs[fileId].rows[row - 2]?.id ?? null };
    // 画面に入ってから（スクロールとフォーカスのため）
    requestAnimationFrame(() => revealIssue(issue));
  }
  // メンバー詳細の「この人のリソース計画を入力」から来たとき（?member=）は、その人の行（開いた状態）を画面の中ほどに出す（§117）
  if (initialMember && active === PLAN_VIEW_ID && !jm) {
    requestAnimationFrame(() => {
      const tr = root.querySelector(`tr.yn-me-plan-row[data-member="${CSS.escape(initialMember)}"]`);
      if (tr) tr.scrollIntoView({ block: "center" });
    });
  }
  // データ確認の未紐付けの「紐付け先を選ぶ」から来たとき（?link=1&customer=&project=。§201）
  if (initialLink && active === MASTER_FILES.mapping.view && typeof initialLink.customer === "string" && initialLink.customer !== "") {
    const go = () => openLinkDialog({ customer: initialLink.customer, project: initialLink.project ?? "" });
    // 前回の下書きが残っているときは、戻すか捨てるかを決めてから開く
    if (pendingDraft) afterDraft = go;
    else requestAnimationFrame(go);
  }
  // データ確認の「案件に登録」「単価を登録」から来たとき（?new=1&列名=値）は、値を入れた追加のダイアログを開く（§103。保存は人が決める）
  if (initialAdd && active !== PLAN_VIEW_ID && VIEW_IDS.includes(active)) {
    const def = MASTER_FILES[active];
    if (!def.editableColumns || def.addable) {
      const names = new Set(def.columns.map((c) => c.name));
      // 以前のリンクの案件の start_month（YYYY-MM）は、その月の初日の start_date として入れる（§181）
      const given = active === "contracts" && !initialAdd.start_date && /^\d{4}-\d{2}$/.test(initialAdd.start_month ?? "") ? { ...initialAdd, start_date: `${initialAdd.start_month}-01` } : initialAdd;
      const preset = Object.fromEntries(Object.entries(given).filter(([k, v]) => names.has(k) && typeof v === "string" && v !== ""));
      requestAnimationFrame(() => openRowDialog({ fileId: active, mode: "add", preset, focus: `add:${active}` }));
    }
  }
  return root;
}
