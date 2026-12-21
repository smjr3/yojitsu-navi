/**
 * ローダの出力の中身（Node 側専用。画面からは import しない）
 *
 * 各ローダ（src/data/*.json.ts）は、ここの関数で中身を作って emitJson で出すだけにする。
 * `npm run build` は先にここの関数を 1 つのプロセスでまとめて呼び（scripts/prebuild-data.ts。データの読み込みと
 * Model の計算は 1 回だけ）、結果を Framework のキャッシュに置く。ローダを個別に動かしても、まとめて作っても同じ中身になる
 * （docs/DATA_LOADERS.md「6. 増分ビルド」、SPEC §102）。
 */
import { createMasterIndex, countedPlans, withoutAbsentPlans, customerKey, effectiveStartDateOf, buildMyHoursPayload, buildNotices, addMonths, noticeClosingDates, noticeFirstMonth, noticeItemsByMember, NOTICE_MONTHS, checkProjects, encodeDaily, encodeDailyHistory, encodeMemberDays, findUnsetItems, encodeWorkRows, memberRateHistory, workPlanRows, type Model, type ValidationIssue } from "../core/index.js";
import type { ParsedDataset } from "../core/csv.js";
import { buildMastersPayload } from "./_masters.js";
import { loadDataset } from "../../scripts/lib/load.js";
import { ROOT_DIR, buildModelFromData, buildStamp, resolveAsOf, stripWorklogs } from "./_shared.js";

/** データの読み込みと Model の計算を 1 回にまとめる入れ物（使うときに初めて作る） */
export interface OutputContext {
  root: string;
  parsed(): ParsedDataset;
  model(): Model;
}

export function createContext(root: string = ROOT_DIR): OutputContext {
  let parsed: ParsedDataset | null = null;
  let model: Model | null = null;
  const ctx: OutputContext = {
    root,
    parsed: () => (parsed ??= loadDataset(root)),
    model: () => (model ??= buildModelFromData(ctx.parsed())),
  };
  return ctx;
}

/** 画面が読む Model（作業時間の明細は除く。明細は data/worklogs/[contractId].json で遅延取得） */
function modelOutput(ctx: OutputContext) {
  const model = ctx.model();
  return {
    ...model,
    contracts: model.contracts.map(stripWorklogs),
    // メンバー別（§18）は data/member-months.json で別に配る（メンバー別の画面だけが読む）
    memberMonths: [],
    // 運用保守以外の日ごとの時間（§130）は data/member-days.json を作るのにだけ使う
    outsideDays: undefined,
    // 未紐付けの人・月ごと（§157）は data/my-month.json の通知を作るのにだけ使う
    unmappedByMember: undefined,
    // 先の日付まで登録された作業時間（§192）は data/future-work.json で別に配る（リソース計画だけが読む）
    futureWork: undefined,
    // 工数の明細（§30）は data/work-hours.json で別に配る（工数・詳細画面の作業種別の内訳だけが読む）
    workRows: [],
    /** 作業時間の明細の取得先（契約IDごと）。画面側は相対パスで fetch する */
    worklogDetailPath: "data/worklogs/{contractId}.json",
    /** 入力の指紋（ビルド後の検証と、作業時間の明細の取得でブラウザの古いキャッシュを避けるのに使う） */
    _build: buildStamp(),
  };
}

/**
 * 使い方・計算ルールの画面が読む小さな Model（SPEC §190）。見出しの基準日・年度と本文の設定値だけを使うので、
 * 案件・メンバーの数値（model.json の大半）は入れない。画面で計算基準日を今日にする（rebaseModel）のに要るものは残す
 */
function pageMetaOutput(ctx: OutputContext) {
  const model = ctx.model();
  return {
    meta: model.meta,
    config: model.config,
    holidays: model.holidays,
    teams: model.teams,
    teamTree: model.teamTree,
    rootTeamIds: model.rootTeamIds,
    contracts: [],
    _build: buildStamp(),
  };
}

/** メンバー別の画面（/members, /member）が読むデータ（SPEC §18） */
const memberMonthsMemo = new WeakMap<OutputContext, ReturnType<typeof computeMemberMonths>>();

function memberMonthsOutput(ctx: OutputContext) {
  let v = memberMonthsMemo.get(ctx);
  if (!v) memberMonthsMemo.set(ctx, (v = computeMemberMonths(ctx)));
  return v;
}

function computeMemberMonths(ctx: OutputContext) {
  const parsed = ctx.parsed();
  const model = ctx.model();
  const ids = new Set<string>();
  for (const mm of model.memberMonths) ids.add(mm.memberId);
  for (const m of parsed.dataset.members) ids.add(m.memberId);
  const period = { from: model.meta.minMonth, to: model.meta.maxMonth };
  const rateHistory: Record<string, ReturnType<typeof memberRateHistory>> = {};
  for (const id of [...ids].sort()) rateHistory[id] = memberRateHistory(parsed.dataset, id, period);
  // 確認が必要な実績（§157）。ベルと同じ中身を全員分（誰でも確認できるように）。直近 n か月（環境の設定か NOTICE_MONTHS。§188）と翌月（閲覧する日が翌月になっても出せるように）
  // 「今月＋確定前の前月」（§197）は前月から。境目（閲覧する月 → 前月の確定日）を添え、画面が閲覧した日で決める
  const noticeMonths = model.config.noticeMonths ?? NOTICE_MONTHS;
  const closing = noticeClosingOf(model);
  const items = noticeItemsByMember({ from: noticeFirstMonth(model.meta.asOfMonth, noticeMonths, closing !== undefined), to: addMonths(model.meta.asOfMonth, 1), unmapped: model.unmapped, unmappedByMember: model.unmappedByMember ?? [] });
  return { asOf: model.meta.asOf, memberMonths: model.memberMonths, rateHistory, notices: { months: noticeMonths, items, ...(closing ? { closing } : {}) }, _build: buildStamp() };
}

/** 「今月＋確定前の前月」（§197）のときだけ、閲覧する月（基準月と翌月）→ 前月の確定日 */
function noticeClosingOf(model: Model) {
  if (!model.config.noticeUntilClosing) return undefined;
  return noticeClosingDates([model.meta.asOfMonth, addMonths(model.meta.asOfMonth, 1)], model.config, model.holidays);
}

/** メンバーごとのファイル（data/members/<key>.json）を作るメンバー（members.csv の社員番号。observablehq.config.js の dynamicPaths と同じ） */
export function memberDetailIds(ctx: OutputContext): string[] {
  return [...new Set(ctx.parsed().dataset.members.map((m) => m.memberId).filter((id) => id !== ""))];
}

/**
 * メンバー詳細（/member）が読むその人の分だけのデータ（SPEC §191）。中身は member-months.json と work-hours.json から
 * その人の行を取り出したもの（並び・値は同じ）。全員分を読まずに済むようにする。ファイルが無い人（マスタに無い ID）は画面が全員分から取り出す
 */
export function memberDetailOf(ctx: OutputContext, memberId: string) {
  return memberDetailsOf(ctx, [memberId]).get(memberId)!;
}

export function memberDetailsOf(ctx: OutputContext, ids: readonly string[] = memberDetailIds(ctx)) {
  const all = memberMonthsOutput(ctx);
  const model = ctx.model();
  const want = new Set(ids);
  const months = new Map<string, (typeof all.memberMonths)[number][]>();
  for (const mm of all.memberMonths) if (want.has(mm.memberId)) (months.get(mm.memberId) ?? months.set(mm.memberId, []).get(mm.memberId)!).push(mm);
  const rows = new Map<string, (typeof model.workRows)[number][]>();
  for (const r of model.workRows) if (want.has(r.memberId)) (rows.get(r.memberId) ?? rows.set(r.memberId, []).get(r.memberId)!).push(r);
  const out = new Map<string, ReturnType<typeof memberDetailPayload>>();
  for (const id of ids) out.set(id, memberDetailPayload(all, id, months.get(id) ?? [], rows.get(id) ?? []));
  return out;
}

function memberDetailPayload(all: ReturnType<typeof computeMemberMonths>, memberId: string, memberMonths: Model["memberMonths"], workRows: Model["workRows"]) {
  const pick = <T,>(rec: Record<string, T>): Record<string, T> => (Object.hasOwn(rec, memberId) ? { [memberId]: rec[memberId]! } : {});
  return {
    memberId,
    asOf: all.asOf,
    memberMonths,
    rateHistory: pick(all.rateHistory),
    notices: { months: all.notices.months, items: pick(all.notices.items), ...(all.notices.closing ? { closing: all.notices.closing } : {}) },
    work: encodeWorkRows(workRows),
    // 入力の指紋は持たない（データのどこかが変わるたびに全員分を書き換えないように。作業時間の明細と同じ。古いものの混入はビルド後の検証で見つける）
    _build: { asOf: resolveAsOf() },
  };
}

/** メンバーごとのファイル（data/members/<key>.json）がある社員番号（SPEC §191）。メンバー詳細が model.json と並行して読み、無い人には取りに行かない（404 を出さない） */
function memberIdsOutput(ctx: OutputContext) {
  return { ids: memberDetailIds(ctx), _build: buildStamp() };
}

/** ヘッダー右上の「今月の残り」（SPEC §113）。GitLab のユーザー名がある人だけ。画面は固定のパス data/my-month.json で読む（dynamicPaths） */
function myMonthOutput(ctx: OutputContext) {
  const parsed = ctx.parsed();
  const model = ctx.model();
  const contracts = new Map(model.contracts.map((r) => [r.contract.contractId, r.contract]));
  const payload = buildMyHoursPayload({
    asOf: model.meta.asOf,
    asOfFixed: model.meta.asOfFixed === true,
    asOfMonth: model.meta.asOfMonth,
    members: parsed.dataset.members,
    memberMonths: model.memberMonths,
    contractOf: (id) => contracts.get(id),
  });
  // 確認が必要な実績の通知（§157）。データ確認と同じ判定結果（model.unmapped）を人・月に分けるだけ
  const months = Object.keys(payload.users).sort();
  const notices = buildNotices({
    asOfMonth: model.meta.asOfMonth,
    months,
    viewers: Object.fromEntries(months.map((m) => [m, Object.values(payload.users[m] ?? {})])),
    unmapped: model.unmapped,
    unmappedByMember: model.unmappedByMember ?? [],
    members: parsed.dataset.members,
    teams: parsed.dataset.teams,
    ...(model.config.noticeMonths !== undefined ? { noticeMonths: model.config.noticeMonths } : {}),
    ...(model.config.noticeUntilClosing ? { closing: noticeClosingDates(months.length ? months : [model.meta.asOfMonth], model.config, model.holidays) } : {}),
  });
  return { ...payload, notices, _build: buildStamp() };
}

/** 今月の進捗（SPEC §61） */
function dailyOutput(ctx: OutputContext) {
  return { ...encodeDaily(ctx.model()), _build: buildStamp() };
}

/** グラフの日・週（SPEC §130）: 案件・月・日ごとの実績。画面は日・週を選んだときだけ読む */
function dailyHistoryOutput(ctx: OutputContext) {
  return { ...encodeDailyHistory(ctx.model()), _build: buildStamp() };
}

/** メンバー詳細のグラフの日・週（SPEC §130）: メンバー・月・日ごとの実績の時間と計画の重み */
function memberDaysOutput(ctx: OutputContext) {
  const d = ctx.parsed().dataset;
  // 不在の期間（§207）と契約期間の外の日（§208）に掛かる計画は数えない（月の計算と同じ）
  const masters = createMasterIndex(d);
  const model = ctx.model();
  const contractOf = new Map(model.contracts.map((r) => [r.contract.contractId, r.contract]));
  const assignments = d.assignments.flatMap((a) => {
    const c = contractOf.get(a.contractId);
    return c ? countedPlans([a], masters, c) : [a];
  });
  return { ...encodeMemberDays(model, { assignments, outsidePlans: withoutAbsentPlans(d.outsidePlans ?? [], masters) }), _build: buildStamp() };
}

/** 工数の明細（SPEC §30.2）と、作業時間で比べる運用保守の計画（§150。member-months.json を読まずに済むように小さく詰める） */
function workHoursOutput(ctx: OutputContext) {
  const model = ctx.model();
  return { asOf: model.meta.asOf, ...encodeWorkRows(model.workRows, workPlanRows(model.memberMonths)), _build: buildStamp() };
}

/** データ確認ページ用: CSV 読み込み時の問題 ＋ validateDataset の結果（scripts/validate-data.ts と同じ内容） */
function datasetIssuesOutput(ctx: OutputContext) {
  const parsed = ctx.parsed();
  // parsed.issues は validateDataset の結果も含む（もう一度かけると同じ問題が文面違いで二重に出る）
  const seen = new Set<string>();
  const issues: ValidationIssue[] = [];
  for (const i of parsed.issues) {
    const key = `${i.severity}|${i.code}|${i.file ?? ""}|${i.row ?? ""}|${i.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(i);
  }
  const order = { error: 0, warning: 1 } as const;
  issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.file ?? "").localeCompare(b.file ?? "") || (a.row ?? 0) - (b.row ?? 0));
  return {
    asOf: resolveAsOf(),
    issues,
    summary: {
      contracts: parsed.dataset.contracts.length,
      members: parsed.dataset.members.length,
      worklogs: parsed.dataset.worklogs.length,
      errors: issues.filter((i) => i.severity === "error").length,
      warnings: issues.filter((i) => i.severity === "warning").length,
    },
    // 正式な案件の一覧との照合（§98）。一覧が無ければ enabled: false
    projects: checkProjects(parsed.dataset.contracts, parsed.dataset.projects),
    // 未設定・仮の値（§103）。マスタ編集の該当箇所へ移るための一覧
    unset: findUnsetItems(parsed.dataset),
    // 正式な案件の一覧（§98）。未登録の案件の「案件に登録」で、案件名が同じ正式な案件の ID・顧客名を入れるのに使う
    officialProjects: (parsed.dataset.projects ?? []).filter((p) => p.projectId !== "").map((p) => ({ projectId: p.projectId, customerName: p.customerName, projectName: p.projectName })),
    _build: buildStamp(),
  };
}

/**
 * リソース計画の「先の作業時間を取り込む」（SPEC §192）が読む、人 × 契約 × 月の登録済みの時間。
 * 時間だけ（金額・作業の明細は入れない）。先の日付の作業時間が無ければ items は空
 */
function futureWorkOutput(ctx: OutputContext) {
  const model = ctx.model();
  return { asOf: model.meta.asOf, items: model.futureWork ?? [], _build: buildStamp() };
}

/** マスタ編集画面用（SPEC §19.2） */
function mastersOutput(ctx: OutputContext) {
  return { ...buildMastersPayload(ctx.root), _build: buildStamp() };
}

/**
 * ヘッダーの全体検索（SPEC §201）。期間・チームの絞り込みに関係なく、案件・顧客・メンバー・チームを名前で探すための一覧。
 * 名前とリンク先に要る ID、印（契約の終わった案件・終了した人）を付けるための日付だけ。金額・時間は入れない
 */
function searchOutput(ctx: OutputContext) {
  const parsed = ctx.parsed();
  const model = ctx.model();
  // 今日（ビルドの基準日）に効いている行。まだ始まっていない行だけの人・チームは最初の行（§201）
  const asOf = model.meta.asOf;
  const latest = <T extends { effectiveFrom: string; effectiveDate?: string }>(rows: readonly T[], key: (r: T) => string): Map<string, T> => {
    const m = new Map<string, T>();
    for (const r of rows) {
      const prev = m.get(key(r));
      const day = effectiveStartDateOf(r);
      if (!prev) {
        m.set(key(r), r);
        continue;
      }
      const prevDay = effectiveStartDateOf(prev);
      // 効いている行のうち最も新しい行。効いている行が無ければ最も古い行
      const better = day <= asOf ? prevDay > asOf || prevDay <= day : prevDay > asOf && day < prevDay;
      if (better) m.set(key(r), r);
    }
    return m;
  };
  const teams = latest(parsed.dataset.teams, (t) => t.teamId);
  const teamName = (id: string | null | undefined) => (id ? (teams.get(id)?.name ?? "") : "");
  const teamPath = (id: string): string => {
    const names: string[] = [];
    const seen = new Set<string>();
    let cur = teams.get(id)?.parentTeamId ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const t = teams.get(cur);
      if (!t) break;
      names.unshift(t.name);
      cur = t.parentTeamId;
    }
    return names.join(" / ");
  };
  const contracts = model.contracts.map(({ contract: c }) => ({
    id: c.contractId,
    customer: c.customerName,
    project: c.projectName,
    team: teamName(c.teamId),
    from: c.startDate ?? (c.startMonth ? `${c.startMonth}-01` : ""),
    to: c.endDate ?? (c.endMonth ? `${c.endMonth}-31` : ""),
  }));
  const customers = new Map<string, { key: string; name: string; n: number }>();
  for (const c of contracts) {
    const key = customerKey(c.customer);
    const cur = customers.get(key);
    if (cur) cur.n += 1;
    else customers.set(key, { key, name: c.customer, n: 1 });
  }
  const members = [...latest(parsed.dataset.members, (m) => m.memberId).values()].map((m) => ({
    id: m.memberId,
    name: m.name,
    team: teamName(m.teamId),
    org: [m.division, m.department, m.section].filter(Boolean).join(" "),
    ...(m.status === "left" ? { leave: m.leave ?? "permanent", leaveFrom: m.effectiveDate ?? `${m.effectiveFrom}-01` } : {}),
  }));
  // 人は所属→社員番号の順（ロケールに依らない比較。§79）
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  members.sort((a, b) => cmp(a.org, b.org) || cmp(a.team, b.team) || cmp(a.id, b.id));
  return {
    contracts,
    customers: [...customers.values()],
    members,
    teams: [...teams.values()].map((t) => ({ id: t.teamId, name: t.name, path: teamPath(t.teamId) })),
    _build: buildStamp(),
  };
}

/**
 * 集計の出力（ローダ src/data/<名前>.json.ts → data/<名前>.json）。どれも data/ 全体から作るので、データが 1 行でも変われば作り直す。
 * ローダを足したらここにも足す（tests/unit/incremental-build.test.ts が src/data のローダと突き合わせる）
 */
export const AGGREGATE_OUTPUTS = {
  model: modelOutput,
  "page-meta": pageMetaOutput,
  "member-months": memberMonthsOutput,
  "member-ids": memberIdsOutput,
  daily: dailyOutput,
  "daily-history": dailyHistoryOutput,
  "member-days": memberDaysOutput,
  "my-month": myMonthOutput,
  "work-hours": workHoursOutput,
  "dataset-issues": datasetIssuesOutput,
  masters: mastersOutput,
  "future-work": futureWorkOutput,
  search: searchOutput,
} as const satisfies Record<string, (ctx: OutputContext) => unknown>;

export { worklogDetailOf } from "./_shared.js";
