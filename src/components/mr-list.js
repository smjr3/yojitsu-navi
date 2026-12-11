/**
 * マージ待ちの変更（SPEC §26）: この画面から作った GitLab の MR の一覧・内容・マージ・取り下げ
 *
 *   const panel = mergeRequestsPanel({ cfg, fetchImpl, now })
 *   panel.el → HTMLElement、panel.refresh() → 読み直す
 *
 * マージボタンは GitLab の user.can_merge が true の人（リーダー = Maintainer）にだけ出す。権限の強制は GitLab 側。
 */
import { html } from "htl";
import { onDialogClose } from "./dom.js";
import { T, fmt } from "../i18n/index.js";
import { closeMergeRequest, fetchCurrentUser, fetchFileRaw, getMergeRequest, gitlabConfigured, listMasterMergeRequests, mergeMergeRequest, mergeRequestChangedPaths, mergeRequestFileChanges } from "../core/gitlab.js";
import { pendingAddedOf, pendingKeysOf } from "../core/mrPending.js";
import { MASTER_FILES, MASTER_FILE_IDS, diffMasterDoc, parseMasterDoc, timeColumnOf, withColumnsOf } from "../core/masterEdit.js";
import { docFromCsvText } from "../core/csvEdit.js";
import { mergeRemade, prepareRemake, rebaseRemake, remakeMergeRequest } from "../core/mrRebase.js";
import { getToken, publishMrCount } from "./gitlab-client.js";
import { dateTimeJst, integer } from "./format.js";
import { infoTip } from "./layout.js";
import { guideHref } from "./guide-links.js";

const PIPE_CHIP = { success: "yn-chip-ok", failed: "yn-chip-warn" };

/** MR で変わったマスタの行（§19 の差分と同じ形。before → after の CSV。承認済みの公開待ちの印にも使う §149） */
export function fileDiff(fileId, before, after) {
  // 申請で見出しに足した列（§123 の開始日・終了日など、値を入れたときだけ足す列）は前の中身にも足してから比べる（無いと読めず「変更あり」だけになる）
  const doc = withColumnsOf(parseMasterDoc(fileId, before ?? ""), parseMasterDoc(fileId, after ?? "").header);
  const r = docFromCsvText(doc, after ?? "");
  return r.doc ? diffMasterDoc(r.doc) : null;
}

const cell = (rec, name) => (rec?.[name] ?? "").trim();

/**
 * MR の差分を人が読める名前で出すための変換（§26）
 * describe = { value(fileId, column, value), target(kind, id) }: マスタ編集画面の今の台帳で ID → 名前（displayValue と同じ）
 * 同じ MR で追加・変更したメンバー・組織・案件の名前を先に使う（新しく足した人のアサインも名前で出す）
 */
export function namerFor(describe, files) {
  const members = new Map();
  const teams = new Map();
  const contracts = new Map();
  for (const f of files) {
    if (!f.diff) continue;
    for (const r of [...f.diff.added, ...f.diff.changed]) {
      const a = r.after;
      if (f.id === "members" && cell(a, "name")) members.set(cell(a, "member_id"), cell(a, "name"));
      if (f.id === "teams" && cell(a, "name")) teams.set(cell(a, "team_id"), cell(a, "name"));
      if (f.id === "contracts" && (cell(a, "customer_name") || cell(a, "project_name"))) contracts.set(cell(a, "contract_id"), [cell(a, "customer_name"), cell(a, "project_name")].filter(Boolean).join(" / "));
    }
  }
  const value = (fileId, column, v) => {
    if (v === "") return v;
    const input = MASTER_FILES[fileId]?.columns.find((c) => c.name === column)?.input;
    if ((input === "member" || (fileId === "rates" && column === "key")) && members.has(v)) return members.get(v);
    if (input === "team" && teams.has(v)) return teams.get(v);
    if (input === "project" && contracts.has(v)) return contracts.get(v);
    return describe?.value ? String(describe.value(fileId, column, v) ?? v) : v;
  };
  /** 行の見出し: 氏名・組織名・「顧客 / 案件名」・目標の対象など（ID は出さない）＋ 適用開始月 */
  const lead = (fileId, def, rec) => {
    let parts;
    if (fileId === "members" || fileId === "teams") parts = [cell(rec, "name") || cell(rec, def.keyColumns[0])];
    else if (fileId === "contracts") parts = [[cell(rec, "customer_name"), cell(rec, "project_name")].filter(Boolean).join(" / ") || cell(rec, "contract_id")];
    else if (fileId === "targets") {
      const kind = cell(rec, "target_type");
      const id = cell(rec, "target_id");
      const local = kind === "team" ? teams.get(id) : kind === "project" ? contracts.get(id) : null;
      parts = [T.targets.kinds[kind] ?? kind, local || (describe?.target ? describe.target(kind, id) : "") || id];
    } else parts = def.keyColumns.map((k) => value(fileId, k, cell(rec, k)));
    return [...parts, cell(rec, timeColumnOf(def))].filter((v) => v !== "").join(" / ");
  };
  return { value, lead };
}

/** 見出しに出した列（値の一覧では繰り返さない） */
function leadColumns(fileId, def) {
  if (fileId === "members" || fileId === "teams") return ["name"];
  if (fileId === "contracts") return ["customer_name", "project_name"];
  return def.keyColumns;
}

/** 変わった列のうち画面に出す列（変更者・変更日時など保存時に自動で入る列は出さない。それしか変わっていなければそのまま） */
function shownColumns(def, columns) {
  const known = columns.filter((col) => def.columns.some((c) => c.name === col));
  return known.length ? known : columns;
}

/** 追加した行の値（見出しに出した列・適用開始月は除く） */
function valuesText(fileId, def, rec, namer) {
  const skip = new Set([...leadColumns(fileId, def), timeColumnOf(def)]);
  return def.columns
    .filter((col) => !skip.has(col.name) && cell(rec, col.name) !== "")
    .map((col) => `${col.label}: ${namer.value(fileId, col.name, cell(rec, col.name)) || cell(rec, col.name)}`)
    .join(" / ");
}

/** MR の見出し: 既定のタイトル（「マスタ更新: rates.csv, targets.csv」）のファイル名をタブの名前にする（表示だけ） */
export function mrTitleText(title) {
  let t = String(title ?? "");
  for (const id of MASTER_FILE_IDS) {
    const path = MASTER_FILES[id].path;
    const base = path.slice(path.lastIndexOf("/") + 1);
    t = t.split(path).join(MASTER_FILES[id].label).split(base).join(MASTER_FILES[id].label);
  }
  return t;
}

/** 「最新に載せ直す」を出す MR か（GitLab が競合と判定したもの。§120） */
export function needsRemake(d) {
  return d.hasConflicts === true || d.mergeStatus === "conflict" || d.mergeStatus === "need_rebase";
}

/** 検証（パイプライン）が動いている途中か（§149。承認を押すと予約になる） */
const PIPELINE_RUNNING = new Set(["created", "waiting_for_resource", "preparing", "pending", "running", "scheduled"]);
export function pipelineRunning(d) {
  return d.pipelineStatus !== null && d.pipelineStatus !== undefined && PIPELINE_RUNNING.has(d.pipelineStatus);
}
/** 予約した承認の見張り: 15 秒ごとに最大 30 分 */
const SCHEDULE_WATCH_MS = 15_000;
const SCHEDULE_WATCH_TRIES = 120;

/** 一覧を開いておくか（このブラウザに覚える。§126）。null = まだ選んでいない */
const OPEN_KEY = "yojitsu-navi:mr-list-open";
/** 選んでいないとき、この件数までは開いて出す（それより多ければ畳む） */
export const MR_AUTO_OPEN_MAX = 2;
function readOpenPref() {
  try {
    const v = window.localStorage.getItem(OPEN_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}
function writeOpenPref(on) {
  try {
    window.localStorage.setItem(OPEN_KEY, on ? "1" : "0");
  } catch {
    /* 無視 */
  }
}

/** 対応が要る MR か（競合あり・検証の失敗）。畳んでいても出す */
export function needsAttention(d) {
  return needsRemake(d) || d.pipelineStatus === "failed";
}

/** 並び: 対応が要るもの → 自分の分 → その他（それぞれの中は新しい順のまま） */
export function sortMergeRequests(items, me) {
  const rank = (d) => (needsAttention(d) ? 0 : me && d.author?.username === me ? 1 : 2);
  return items.map((it, i) => ({ it, i, r: rank(it.detail) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.it);
}

/**
 * checkMerge(files, others) → 承認すると新しく起きる問題の文の配列（§160）。files = [{ fileId, latest: 本体の今の中身 | null, merged: 申請を当てた中身 }]、
 * others = 申請で変わらないマスタの本体の今の中身（fileId → 中身 | null。ファイル間の参照も今の内容で見る）。
 * 渡すと、承認の直前に最新の内容と合わせて確かめ、問題があれば承認しない
 */
export function mergeRequestsPanel({ cfg, fetchImpl, now = () => new Date(), describe = null, paths = {}, onPending = null, onMerged = null, checkMerge = null }) {
  const el = html`<div class="yn-mr-slot"></div>`;
  const dialog = html`<dialog class="yn-dialog yn-me-dialog" aria-labelledby="yn-mr-dialog-title"></dialog>`;
  dialog.addEventListener("click", (ev) => ev.target === dialog && dialog.close());
  let returnFocus = null;
  onDialogClose(dialog, () => {
    remake = null;
    dialog.replaceChildren();
    returnFocus?.focus?.();
  });
  /** {status: "idle"|"loading"|"ok"|"error", items: [{detail, open, changes}], error, notice} */
  let state = { status: "idle", items: [], error: null, notice: null, busy: null };
  let seq = 0;
  /** トークンの持ち主の username（自分の MR は取り下げられる） */
  let me = null;
  let meToken = null;
  /** 一覧を開いているか（null = 件数で決める） */
  let listOpen = readOpenPref();
  const isOpen = (n) => listOpen ?? n <= MR_AUTO_OPEN_MAX;

  const enabled = () => gitlabConfigured(cfg);
  /** リポジトリ内のパス（導入先でデータを下のフォルダに置いているときは masters.js から渡す） */
  const pathOf = (id) => paths[id] ?? MASTER_FILES[id].path;
  const fk = (key) => el.querySelector(`[data-fk="${CSS.escape(key)}"]`);

  async function refresh({ notice = null } = {}) {
    if (!enabled()) return render();
    const token = getToken();
    if (token === "") {
      state = { status: "idle", items: [], error: null, notice, busy: null };
      render();
      return publishPending();
    }
    const my = ++seq;
    state = { ...state, status: "loading", notice };
    render();
    try {
      if (meToken !== token) {
        me = (await fetchCurrentUser(fetchImpl, cfg, token)).username;
        meToken = token;
      }
      const list = await listMasterMergeRequests(fetchImpl, cfg, token);
      const details = await Promise.all(list.map((m) => getMergeRequest(fetchImpl, cfg, token, m.iid).catch(() => ({ ...m, canMerge: false, headSha: null, baseSha: null, pipelineStatus: null, mergeStatus: null }))));
      if (my !== seq) return;
      const prevOpen = new Set(state.items.filter((i) => i.open).map((i) => i.detail.iid));
      state = { status: "ok", items: details.map((d) => ({ detail: d, open: prevOpen.has(d.iid), changes: null })), error: null, notice, busy: null, loadingChanges: details.length > 0 };
      publishMrCount(details.length);
      render();
      loadAllChanges(my);
      return;
    } catch (e) {
      if (my !== seq) return;
      state = { status: "error", items: [], error: { message: e?.message ?? String(e), detail: e?.detail ?? "" }, notice, busy: null };
    }
    render();
    publishPending();
  }

  /** すべての MR の内容を読む（3 本ずつ）。編集画面の「マージ待ち」の印に使う（§126.3） */
  async function loadAllChanges(my) {
    const queue = state.items.filter((it) => !it.changes);
    state.loadingChanges = queue.length > 0;
    const worker = async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        if (my !== seq) return;
        await loadChanges(it, { quiet: true });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (my !== seq) return;
    state.loadingChanges = false;
    render();
    publishPending();
  }

  function publishPending() {
    if (!onPending) return;
    const entries = state.status === "ok" ? state.items.filter((it) => it.changes?.status === "ok").map((it) => ({ mr: { iid: it.detail.iid, title: mrTitleText(it.detail.title), author: it.detail.author.name || it.detail.author.username }, files: it.changes.files })) : [];
    onPending(pendingKeysOf(entries), pendingAddedOf(entries));
  }

  async function loadChanges(item, { quiet = false } = {}) {
    item.changes = { status: "loading" };
    if (!quiet) render();
    try {
      const all = MASTER_FILE_IDS.map(pathOf);
      const changed = await mergeRequestChangedPaths(fetchImpl, cfg, getToken(), item.detail.iid);
      const changes = await mergeRequestFileChanges(fetchImpl, cfg, getToken(), item.detail, changed ? all.filter((p) => changed.includes(p)) : all);
      item.changes = {
        status: "ok",
        files: changes.map((c) => {
          const id = MASTER_FILE_IDS.find((x) => pathOf(x) === c.path);
          return { path: c.path, id, diff: id ? fileDiff(id, c.before, c.after) : null };
        }),
      };
    } catch (e) {
      item.changes = { status: "error", message: e?.message ?? String(e) };
    }
    if (!quiet) render();
  }

  function toggle(item) {
    item.open = !item.open;
    if (item.open && !item.changes) loadChanges(item);
    else render();
    fk(`mr:toggle:${item.detail.iid}`)?.focus();
  }

  function confirm(kind, item, opener) {
    const d = item.detail;
    const isMerge = kind === "merge";
    returnFocus = opener;
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <h2 id="yn-mr-dialog-title" class="yn-dialog-title">${isMerge ? T.mr.confirmMergeTitle : T.mr.confirmCloseTitle}</h2>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">
        <p>${fmt(isMerge ? (needsRemake(d) ? T.mr.confirmMergeRemakeText : T.mr.confirmMergeText) : T.mr.confirmCloseText, { iid: d.iid, title: mrTitleText(d.title), branch: cfg.gitlab.targetBranch })}</p>
        ${isMerge && item.changes?.status === "ok" ? html`<ul class="yn-mr-summary">${summaryLines(item)}</ul>` : isMerge ? html`<p class="yn-me-small">${T.mr.confirmMergeCheck}</p>` : null}
        <div class="yn-me-form-foot">
          <button type="button" class="yn-btn" onclick=${() => dialog.close()}>${T.mr.cancel}</button>
          <button type="button" class="yn-btn yn-btn-primary" data-role="mr-confirm" onclick=${() => {
            returnFocus = null;
            dialog.close();
            run(kind, item);
          }}>${isMerge ? T.mr.confirmMerge : T.mr.confirmClose}</button>
        </div>
      </div>
    </div>`);
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-role="mr-confirm"]').focus();
  }

  // ---- 最新に載せ直す（§120） ----
  /** {item, status: "loading"|"ready"|"error", plan, choices, message, msg} */
  let remake = null;

  async function openRemake(item, opener, { thenMerge = false, plan: given = null } = {}) {
    returnFocus = opener;
    remake = { item, status: "loading", plan: null, choices: {}, message: "", msg: "", thenMerge };
    renderRemake();
    if (!dialog.open) dialog.showModal();
    try {
      const plan = given ?? (await prepareRemake(fetchImpl, cfg, getToken(), item.detail, paths));
      if (remake?.item !== item) return;
      remake = { ...remake, status: "ready", plan };
    } catch (e) {
      if (remake?.item !== item) return;
      remake = { ...remake, status: "error", message: e?.message ?? String(e) };
    }
    renderRemake();
    (dialog.querySelector(".yn-me-conflict input") ?? dialog.querySelector('[data-role="mr-remake-confirm"]') ?? dialog.querySelector('[data-role="mr-remake-cancel"]'))?.focus();
  }

  function remakeConflict(fileId, c, namer) {
    const def = MASTER_FILES[fileId];
    const cols = def.columns.filter((col) => col.name in c.base || (c.mine && col.name in c.mine) || (c.theirs && col.name in c.theirs));
    const shown = shownColumns(def, c.columns).filter((col) => cols.some((x) => x.name === col));
    const values = (rec, deletedText) =>
      rec === null
        ? html`<span class="yn-me-conflict-del">${deletedText}</span>`
        : html`<span class="yn-me-conflict-vals">${(shown.length ? shown : cols.map((x) => x.name)).map((name, i) => html`${i > 0 ? " / " : ""}${def.columns.find((x) => x.name === name)?.label ?? name}: <strong>${namer.value(fileId, name, cell(rec, name)) || T.masters.emptyValue}</strong>`)}</span>`;
    const chosen = remake.choices[fileId]?.[c.id] ?? null;
    const option = (value, label, rec, deletedText) => {
      const input = html`<input type="radio" name=${`yn-mr-conflict-${fileId}-${c.id}`} value=${value} checked=${chosen === value}>`;
      input.addEventListener("change", () => {
        remake = { ...remake, msg: "", choices: { ...remake.choices, [fileId]: { ...(remake.choices[fileId] ?? {}), [c.id]: value } } };
        renderRemake();
        dialog.querySelector(`input[name="${CSS.escape(`yn-mr-conflict-${fileId}-${c.id}`)}"][value="${value}"]`)?.focus();
      });
      return html`<label class="yn-me-conflict-opt">${input}<span><span class="yn-me-conflict-label">${label}:</span> ${values(rec, deletedText)}</span></label>`;
    };
    return html`<fieldset class=${`yn-me-conflict${chosen ? "" : " is-unresolved"}`}>
      <legend><span class="yn-chip yn-chip-neutral">${def.label}</span> ${namer.lead(fileId, def, c.base)}</legend>
      ${option("mine", T.mr.keepThisMr, c.mine, T.masters.deleteThisRow)}
      ${option("theirs", T.mr.keepLatest, c.theirs, T.masters.keepDeleted)}
    </fieldset>`;
  }

  function renderRemake() {
    if (!remake) return;
    const { item } = remake;
    const d = item.detail;
    let body;
    let action = null;
    if (remake.status === "loading") body = html`<p class="yn-me-small" role="status">${T.mr.remakeLoading}</p>`;
    else if (remake.status === "error") body = html`<p class="yn-note yn-note-warn" role="alert">${T.mr.remakeLoadFailed} ${remake.message}</p>`;
    else {
      const r = rebaseRemake(remake.plan, remake.choices);
      const conflicts = r.files.flatMap((f) => (f.result?.conflicts ?? []).map((c) => ({ fileId: f.fileId, c })));
      const applied = r.files.reduce((n, f) => n + (f.result?.applied ?? 0), 0);
      const namer = namerFor(describe, []);
      if (r.blocked) body = html`<p class="yn-note yn-note-warn">${T.mr.remakeBlocked}</p>`;
      else if (r.empty) body = html`<p>${T.mr.remakeEmpty}</p>`;
      else {
        body = html`<p>${fmt(T.mr.remakeReady, { n: integer(applied) })}</p>
          ${conflicts.length
            ? html`<div class="yn-me-conflicts"><h3 class="yn-me-subtitle">${fmt(T.mr.remakeChoose, { n: integer(conflicts.length) })}</h3>${conflicts.map(({ fileId, c }) => remakeConflict(fileId, c, namer))}</div>`
            : null}
          ${remake.msg ? html`<p class="yn-me-form-msg" role="alert">${remake.msg}</p>` : null}`;
        action = html`<button type="button" class="yn-btn yn-btn-primary" data-role="mr-remake-confirm" onclick=${() => {
          if (r.unresolved > 0) {
            remake = { ...remake, msg: fmt(T.mr.remakeUnresolved, { n: integer(r.unresolved) }) };
            renderRemake();
            dialog.querySelector(".yn-me-conflict.is-unresolved input")?.focus();
            return;
          }
          returnFocus = null;
          const rebased = { ...r, headSha: remake.plan.headSha ?? null };
          const thenMerge = remake.thenMerge;
          remake = null;
          dialog.close();
          runRemake(item, rebased, { thenMerge });
        }}>${remake.thenMerge ? T.mr.remakeMergeConfirm : T.mr.remakeConfirm}</button>`;
      }
    }
    dialog.replaceChildren(html`<div class="yn-dialog-inner">
      <header class="yn-dialog-head">
        <h2 id="yn-mr-dialog-title" class="yn-dialog-title">${remake.thenMerge ? T.mr.remakeMergeTitle : T.mr.remakeTitle}</h2>
        <button type="button" class="yn-btn yn-btn-icon" aria-label=${T.breakdown.close} onclick=${() => dialog.close()}>×</button>
      </header>
      <div class="yn-dialog-body">
        <p class="yn-me-small">${mrTitleText(d.title)}</p>
        ${body}
        <div class="yn-me-form-foot">
          <button type="button" class="yn-btn" data-role="mr-remake-cancel" onclick=${() => dialog.close()}>${T.mr.cancel}</button>
          ${action}
        </div>
      </div>
    </div>`);
  }

  /**
   * 承認の直前の確かめ（§160）: 申請の変更を本体の今の内容に当てた結果を検証し、承認すると新しく起きる問題の文を返す。
   * 別々の申請が同じ ID の行を足したときなど、行の重なり（競合）にならない重複をここで止める。読めないときは例外
   */
  async function mergeProblems(d, rebased = null) {
    if (!checkMerge) return [];
    let r = rebased;
    if (!r) {
      // 元の MR をそのまま承認するので、本体と同じ内容の追加も外さずに確かめる（GitLab は両方の行を残す）
      r = rebaseRemake(await prepareRemake(fetchImpl, cfg, getToken(), d, paths), {}, { keepAlreadyAdded: true });
      // 当て直せない（同じ行の重なり・ファイルの削除など）ときは GitLab の判定に任せる
      if (r.blocked || r.unresolved > 0) return [];
    }
    const files = r.files.filter((f) => f.text !== null).map((f) => ({ fileId: f.fileId, latest: f.latest, merged: f.text }));
    if (!files.length) return [];
    // 申請で変わらないファイルも本体の今の中身を読む（この画面を開いたあとに入った変更との参照のずれも見る）
    const rest = MASTER_FILE_IDS.filter((id) => !files.some((f) => f.fileId === id));
    const texts = await Promise.all(rest.map((id) => fetchFileRaw(fetchImpl, cfg, getToken(), pathOf(id), cfg.gitlab.targetBranch)));
    return checkMerge(files, Object.fromEntries(rest.map((id, i) => [id, texts[i]])));
  }

  /** 確かめで止めたことを出す。true = 止めた */
  async function stoppedByCheck(d, rebased = null) {
    let problems;
    try {
      problems = await mergeProblems(d, rebased);
    } catch (e) {
      state = { ...state, busy: null, notice: { kind: "error", text: fmt(T.mr.mergeCheckUnavailable, { title: mrTitleText(d.title) }), detail: e?.message ?? String(e) } };
    }
    if (problems && problems.length === 0) return false;
    if (problems) state = { ...state, busy: null, notice: { kind: "error", text: fmt(T.mr.mergeCheckFailed, { title: mrTitleText(d.title) }), problems } };
    render();
    fk("mr:notice")?.focus();
    return true;
  }

  async function runRemake(item, rebased, { thenMerge = false } = {}) {
    const d = item.detail;
    state = { ...state, busy: { kind: thenMerge ? "merge" : "remake", iid: d.iid }, notice: null };
    render();
    if (thenMerge && (await stoppedByCheck(d, rebased))) return;
    try {
      const description = [d.description, fmt(T.mr.remakeDescription, { iid: d.iid })].filter((x) => x && x.trim() !== "").join("\n\n");
      const { result, closeError } = await remakeMergeRequest(fetchImpl, cfg, getToken(), d, rebased, { message: d.title, description, now: now(), headSha: rebased.headSha });
      const vars = { iid: d.iid, title: mrTitleText(d.title) };
      if (closeError) return await refresh({ notice: { kind: "error", text: fmt(T.mr.remadeCloseFailed, vars) } });
      if (!thenMerge || result.mergeRequestIid === null) return await refresh({ notice: { kind: "ok", text: fmt(T.mr.remade, vars) } });
      // 載せ直した新しい MR をそのままマージする（§126.2）
      let outcome;
      let error = null;
      try {
        outcome = await mergeRemade(fetchImpl, cfg, getToken(), result.mergeRequestIid);
      } catch (e) {
        outcome = "pending";
        error = e;
      }
      const text = fmt(outcome === "merged" ? T.mr.remadeMerged : outcome === "scheduled" ? T.mr.remadeScheduled : T.mr.remadeNotMerged, vars);
      if (outcome === "scheduled") watchScheduled(result.mergeRequestIid, d.title);
      await refresh({ notice: { kind: outcome === "pending" ? "error" : "ok", text, detail: error ? (error?.message ?? String(error)) : "" } });
      if (outcome === "merged") onMerged?.();
    } catch (e) {
      state = { ...state, busy: null, notice: { kind: "error", text: e?.message ?? String(e), detail: e?.detail ?? "" } };
      render();
    }
    fk("mr:notice")?.focus();
  }

  /** 競合ありの MR のマージ: 本体の今の内容に載せ直してからマージする。同じ行の重なりがあれば選ぶダイアログ（§126.2） */
  async function mergeWithRemake(item) {
    const d = item.detail;
    state = { ...state, busy: { kind: "merge", iid: d.iid }, notice: null };
    render();
    let plan;
    try {
      plan = await prepareRemake(fetchImpl, cfg, getToken(), d, paths);
    } catch (e) {
      state = { ...state, busy: null, notice: { kind: "error", text: `${T.mr.remakeLoadFailed} ${e?.message ?? String(e)}`, detail: e?.detail ?? "" } };
      render();
      fk("mr:notice")?.focus();
      return;
    }
    const r = rebaseRemake(plan, {});
    if (!r.blocked && !r.empty && r.unresolved === 0) return runRemake(item, { ...r, headSha: plan.headSha ?? null }, { thenMerge: true });
    state = { ...state, busy: null };
    render();
    openRemake(item, fk(`mr:merge:${d.iid}`), { thenMerge: true, plan });
  }

  /**
   * 承認を予約した変更が承認されたら知らせる（§149）。開いている編集画面は承認済みの内容に差し替える（onMerged）。
   * 間隔をあけて MR の状態だけを読む。閉じられた・長く終わらないときはやめる（一覧の「更新」で分かる）
   */
  const watching = new Set();
  function watchScheduled(iid, title, { tries = SCHEDULE_WATCH_TRIES, intervalMs = SCHEDULE_WATCH_MS } = {}) {
    if (watching.has(iid)) return;
    watching.add(iid);
    let left = tries;
    const tick = async () => {
      let d = null;
      try {
        d = await getMergeRequest(fetchImpl, cfg, getToken(), iid);
      } catch {
        /* 通信の失敗は次の回に */
      }
      if (d && d.state === "merged") {
        watching.delete(iid);
        await refresh({ notice: { kind: "ok", text: fmt(cfg.mode === "demo" ? T.mr.mergedDemo : T.mr.merged, { iid, title: mrTitleText(title) }) } });
        onMerged?.();
        return;
      }
      if ((d && d.state !== "" && d.state !== "opened") || --left <= 0) {
        watching.delete(iid);
        if (d && d.state !== "opened") await refresh();
        return;
      }
      setTimeout(tick, intervalMs);
    };
    setTimeout(tick, intervalMs);
  }

  async function run(kind, item) {
    const d = item.detail;
    if (kind === "merge" && needsRemake(d)) return mergeWithRemake(item);
    state = { ...state, busy: { kind, iid: d.iid }, notice: null };
    render();
    if (kind === "merge" && (await stoppedByCheck(d))) return;
    try {
      // 検証（パイプライン）の途中なら、通ったら GitLab が自動で承認する予約にする（終わるのを待って押し直さなくてよい。§149）
      const scheduled = kind === "merge" && pipelineRunning(d);
      if (kind === "merge") await mergeMergeRequest(fetchImpl, cfg, getToken(), d.iid, d.headSha, scheduled ? { whenPipelineSucceeds: true } : {});
      else await closeMergeRequest(fetchImpl, cfg, getToken(), d.iid);
      const text = fmt(kind === "merge" ? (scheduled ? T.mr.mergeScheduled : cfg.mode === "demo" ? T.mr.mergedDemo : T.mr.merged) : T.mr.closed, { iid: d.iid, title: mrTitleText(d.title) });
      if (scheduled) watchScheduled(d.iid, d.title);
      await refresh({ notice: { kind: "ok", text } });
      if (kind === "merge" && !scheduled) onMerged?.();
    } catch (e) {
      state = { ...state, busy: null, notice: { kind: "error", text: e?.message ?? String(e), detail: e?.detail ?? "" } };
      render();
    }
    fk("mr:notice")?.focus();
  }

  function summaryLines(item) {
    if (item.changes?.status !== "ok") return [];
    return item.changes.files.map((f) =>
      html`<li>${f.diff ? fmt(T.mr.fileSummary, { file: MASTER_FILES[f.id].label, added: integer(f.diff.added.length), changed: integer(f.diff.changed.length), removed: integer(f.diff.removed.length) }) : fmt(T.mr.otherFile, { path: f.path })}</li>`,
    );
  }

  function renderChanges(item) {
    const c = item.changes;
    if (!c || c.status === "loading") return html`<p class="yn-me-small" role="status">${T.mr.changesLoading}</p>`;
    if (c.status === "error") return html`<p class="yn-note yn-note-warn">${T.mr.changesFailed} ${c.message}</p>`;
    if (c.files.length === 0) return html`<p class="yn-me-small">${T.mr.noFileChanges}</p>`;
    const namer = namerFor(describe, c.files);
    return c.files.map((f) => {
      if (!f.diff) return html`<p class="yn-me-small">${fmt(T.mr.otherFile, { path: f.path })}</p>`;
      const def = MASTER_FILES[f.id];
      const label = (name) => def.columns.find((col) => col.name === name)?.label ?? name;
      const shown = (rec, col) => namer.value(f.id, col, cell(rec, col)) || T.masters.emptyValue;
      const rows = [
        ...f.diff.added.map((r) => ({ chip: "yn-chip-ok", sign: "＋", kind: T.masters.added, key: namer.lead(f.id, def, r.after), text: valuesText(f.id, def, r.after, namer) })),
        ...f.diff.changed.map((r) => ({ chip: "yn-chip-neutral", sign: "✎", kind: T.masters.changed, key: namer.lead(f.id, def, r.before), text: shownColumns(def, r.columns).map((col) => `${label(col)}: ${shown(r.before, col)} → ${shown(r.after, col)}`).join(" / ") })),
        ...f.diff.removed.map((r) => ({ chip: "yn-chip-neutral", sign: "−", kind: T.masters.removedChip, key: namer.lead(f.id, def, r.before), text: T.masters.wholeRowDeleted })),
      ];
      return html`<div class="yn-mr-file">
        <h4 class="yn-mr-file-title">${fmt(T.mr.fileSummary, { file: def.label, added: integer(f.diff.added.length), changed: integer(f.diff.changed.length), removed: integer(f.diff.removed.length) })}</h4>
        <ul class="yn-mr-rows">${rows.map((r) => html`<li><span class=${`yn-chip ${r.chip}`}>${r.sign} ${r.kind}</span> <span class="yn-mr-key">${r.key}</span> <span class="yn-mr-text">${r.text}</span></li>`)}</ul>
      </div>`;
    });
  }

  function renderItem(item) {
    const d = item.detail;
    const busy = state.busy?.iid === d.iid ? state.busy.kind : null;
    const pipe = d.pipelineStatus ? (T.mr.pipelineStatus[d.pipelineStatus] ?? d.pipelineStatus) : null;
    const mine = d.author.username !== "" && d.author.username === me;
    return html`<li class="yn-mr-item" data-iid=${d.iid}>
      <div class="yn-mr-head">
        <p class="yn-mr-title">${mrTitleText(d.title)}</p>
        <p class="yn-mr-meta">
          <span>${fmt(T.mr.by, { name: d.author.name || d.author.username })}</span>
          <span class="yn-mr-iid">${fmt(T.mr.number, { iid: d.iid })}</span>
          ${d.createdAt ? html`<span>${fmt(T.mr.createdAt, { at: dateTimeJst(d.createdAt) })}</span>` : null}
          ${pipe ? html`<span class=${`yn-chip ${PIPE_CHIP[d.pipelineStatus] ?? "yn-chip-neutral"}`}>${T.mr.pipeline}: ${pipe}</span>` : null}
          ${d.hasConflicts ? html`<span class="yn-chip yn-chip-warn"><span aria-hidden="true">!</span> ${T.mr.conflict}</span>` : null}
          ${d.webUrl ? html`<a href=${d.webUrl} target="_blank" rel="noopener">${T.mr.openInGitlab}</a>` : null}
        </p>
      </div>
      <div class="yn-mr-actions">
        <button type="button" class="yn-btn yn-btn-sm" aria-expanded=${String(item.open)} data-fk=${`mr:toggle:${d.iid}`} onclick=${() => toggle(item)}>${item.open ? T.mr.hideChanges : T.mr.showChanges}</button>
        ${d.canMerge
          ? html`<button type="button" class="yn-btn yn-btn-sm yn-btn-primary" data-fk=${`mr:merge:${d.iid}`} aria-label=${fmt(T.mr.mergeAria, { iid: d.iid, title: mrTitleText(d.title) })} disabled=${!!state.busy} onclick=${(e) => confirm("merge", item, e.currentTarget)}>${busy === "merge" ? T.mr.merging : T.mr.merge}</button>`
          : html`<span class="yn-me-small yn-mr-nomerge">${T.mr.cannotMerge}</span>`}
        ${needsRemake(d) && (d.canMerge || mine) ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`mr:remake:${d.iid}`} aria-label=${fmt(T.mr.remakeAria, { iid: d.iid, title: mrTitleText(d.title) })} disabled=${!!state.busy} onclick=${(e) => openRemake(item, e.currentTarget)}>${busy === "remake" ? T.mr.remaking : T.mr.remake}</button>` : null}
        ${d.canMerge || mine ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk=${`mr:close:${d.iid}`} aria-label=${fmt(T.mr.closeAria, { iid: d.iid, title: mrTitleText(d.title) })} disabled=${!!state.busy} onclick=${(e) => confirm("close", item, e.currentTarget)}>${busy === "close" ? T.mr.closing : T.mr.close}</button>` : null}
      </div>
      ${item.open ? html`<div class="yn-mr-changes">${renderChanges(item)}</div>` : null}
    </li>`;
  }

  function render() {
    // 描き直してもフォーカスを保つ（内容の読み込みが終わったときなど、操作と関係なく描き直すため）
    const active = el.contains(document.activeElement) ? document.activeElement?.closest?.("[data-fk]")?.dataset.fk : null;
    draw();
    if (active && !el.contains(document.activeElement)) fk(active)?.focus();
  }

  function draw() {
    if (!enabled()) {
      el.replaceChildren();
      return;
    }
    const token = getToken();
    const n = state.status === "ok" ? state.items.length : null;
    let body;
    if (token === "") body = html`<p class="yn-mr-empty">${T.mr.noToken} <a href="./settings">${T.mr.toSettings}</a></p>`;
    else if (state.status === "loading" && state.items.length === 0) body = html`<p class="yn-mr-empty" role="status">${T.mr.loading}</p>`;
    else if (state.status === "error") body = html`<p class="yn-note yn-note-warn">${T.mr.loadFailed} ${state.error.message}${state.error.detail ? html` <code>${state.error.detail}</code>` : null}</p>`;
    else if (state.items.length === 0) body = html`<p class="yn-mr-empty">${T.mr.none}</p>`;
    else {
      const items = sortMergeRequests(state.items, me);
      const open = isOpen(items.length);
      const shown = open ? items : items.filter((it) => needsAttention(it.detail));
      body = shown.length ? html`<ul class="yn-mr-list" id="yn-mr-list">${shown.map(renderItem)}</ul>` : null;
    }
    const notice = state.notice
      ? html`<div class=${`yn-me-outcome ${state.notice.kind === "ok" ? "is-ok" : "is-error"}`} role=${state.notice.kind === "ok" ? "status" : "alert"} tabindex="-1" data-fk="mr:notice"><p>${state.notice.text}</p>${state.notice.problems?.length ? html`<ul>${state.notice.problems.map((p) => html`<li>${p}</li>`)}</ul>` : null}${state.notice.detail ? html`<p class="yn-me-small"><code>${state.notice.detail}</code></p>` : null}</div>`
      : null;
    const attention = n ? state.items.filter((it) => needsAttention(it.detail)).length : 0;
    const mineN = n && me ? state.items.filter((it) => it.detail.author?.username === me).length : 0;
    const open = n ? isOpen(n) : false;
    const toggleList = () => {
      listOpen = !open;
      writeOpenPref(listOpen);
      render();
      fk("mr:list")?.focus();
    };
    el.replaceChildren(html`<section class=${`yn-me-section yn-mr${n && !open ? " is-folded" : ""}`} aria-labelledby="yn-mr-title" aria-busy=${state.status === "loading" || state.loadingChanges ? "true" : "false"}>
      <div class="yn-mr-bar">
        <div class="yn-title-with-tip"><h2 id="yn-mr-title" class="yn-section-title">${T.mr.title}${n ? html` <span class="yn-mr-count">${fmt(T.mr.countLabel, { n: integer(n) })}</span>` : null}</h2>${infoTip(cfg.mode === "demo" ? `${T.mr.hint} ${T.mr.demoNote}` : T.mr.hint, { label: fmt(T.layout.aboutSection, { title: T.mr.title }) , guide: guideHref(T.mr.title) })}</div>
        ${n ? html`<div class="yn-mr-tally">${attention ? html`<span class="yn-chip yn-chip-warn"><span aria-hidden="true">!</span> ${fmt(T.mr.attentionCount, { n: integer(attention) })}</span>` : null}${mineN ? html`<span class="yn-chip yn-chip-neutral">${fmt(T.mr.mineCount, { n: integer(mineN) })}</span>` : null}</div>` : null}
        <div class="yn-mr-bar-actions">
          ${n ? html`<button type="button" class="yn-btn yn-btn-sm" aria-expanded=${String(open)} aria-controls="yn-mr-list" data-fk="mr:list" onclick=${toggleList}>${open ? T.mr.foldList : fmt(T.mr.unfoldList, { n: integer(n) })}</button>` : null}
          ${token !== "" ? html`<button type="button" class="yn-btn yn-btn-sm" data-fk="mr:refresh" disabled=${state.status === "loading"} onclick=${() => refresh()}>${state.status === "loading" ? T.mr.loading : T.mr.refresh}</button>` : null}
        </div>
      </div>
      ${notice}
      ${body}
    </section>`, dialog);
  }

  render();
  return { el, refresh };
}
