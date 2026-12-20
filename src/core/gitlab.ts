/**
 * マスタ編集の保存: GitLab REST API（v4）呼び出し（SPEC §19.2）
 *
 * fetch を引数で受け取る（テストではモックを渡す）。ブラウザからは window.fetch をそのまま渡す。
 * - commits API: POST /projects/:id/repository/commits（actions[] で複数ファイルを 1 コミット。
 *   各 action に last_commit_id を付け、他の人が先に更新していたら GitLab が 400 で拒否する）
 * - mr モード: start_branch = targetBranch、branch = masters/<YYYYMMDD-HHmmss>-<user> に新ブランチでコミットし、
 *   POST /projects/:id/merge_requests で MR を作る
 * - エラーは conflict / permission / network / other に分類し、人が読める文を付ける
 */
import type { MasterEditConfig } from "./types.js";
import { T, fmt } from "../i18n/index.js";

/** fetch の最小限の形（Response は ok / status / text() だけ使う） */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type SaveMode = "gitlab" | "download";

export const DEFAULT_MASTER_EDIT: MasterEditConfig = {
  mode: "gitlab",
  gitlab: { apiBaseUrl: "", projectId: "", targetBranch: "main", commitMode: "mr", tokenUrl: "" },
};

/** デモ（§29）の接続先。ブラウザ内の模擬（gitlab-mock.ts）がこの URL を受ける */
export const DEMO_API_BASE = "https://gitlab.demo.invalid/api/v4";
export const DEMO_PROJECT_ID = "demo/yojitsu-navi";

/** config の masterEdit を既定値で補う（無い・壊れている項目は既定値。§24 で既定は gitlab） */
export function resolveMasterEdit(cfg: Partial<MasterEditConfig> | null | undefined): MasterEditConfig {
  const g: Partial<MasterEditConfig["gitlab"]> = cfg?.gitlab ?? {};
  const mode = cfg?.mode === "download" || cfg?.mode === "demo" ? cfg.mode : "gitlab";
  const apiBaseUrl = typeof g.apiBaseUrl === "string" ? g.apiBaseUrl.trim().replace(/\/+$/, "") : "";
  const projectId = typeof g.projectId === "string" || typeof g.projectId === "number" ? String(g.projectId).trim() : "";
  return {
    mode,
    gitlab: {
      apiBaseUrl: mode === "demo" ? DEMO_API_BASE : apiBaseUrl,
      projectId: mode === "demo" ? DEMO_PROJECT_ID : projectId,
      targetBranch: typeof g.targetBranch === "string" && g.targetBranch.trim() !== "" ? g.targetBranch.trim() : "main",
      commitMode: g.commitMode === "direct" && mode !== "demo" ? "direct" : "mr",
      tokenUrl: typeof g.tokenUrl === "string" ? g.tokenUrl.trim() : "",
    },
  };
}

/** 実際に使う保存方式: mode が gitlab でも apiBaseUrl か projectId が空なら download（§19.2）。demo は gitlab と同じ流れ */
export function effectiveSaveMode(cfg: MasterEditConfig): SaveMode {
  if (cfg.mode === "demo") return "gitlab";
  return cfg.mode === "gitlab" && cfg.gitlab.apiBaseUrl !== "" && cfg.gitlab.projectId !== "" ? "gitlab" : "download";
}

/** GitLab 接続（MR 一覧・バッジ・設定画面）が使えるか */
export function gitlabConfigured(cfg: MasterEditConfig): boolean {
  return effectiveSaveMode(cfg) === "gitlab";
}

/** プロジェクトの API パス（"group/project" は URL エンコードする） */
export function projectPath(cfg: MasterEditConfig): string {
  return `${cfg.gitlab.apiBaseUrl}/projects/${encodeURIComponent(cfg.gitlab.projectId)}`;
}

/** GitLab の Web 画面の URL の根元（apiBaseUrl が …/api/v4 のときだけ。デモ・未設定は null） */
export function webOrigin(cfg: MasterEditConfig): string | null {
  const { apiBaseUrl } = cfg.gitlab;
  if (cfg.mode === "demo" || apiBaseUrl === "") return null;
  const origin = apiBaseUrl.replace(/\/api\/v4$/, "");
  return origin === apiBaseUrl ? null : origin;
}

/** 数値 ID ではない "group/project" か */
const isPathId = (projectId: string): boolean => projectId !== "" && !/^\d+$/.test(projectId);

/**
 * GitLab の Web 画面のファイル URL（projectId が "group/project" 形式のときだけ作れる。数値 ID なら null）。
 * download モードの手順で「このファイルを開く」リンクに使う
 */
export function webFileUrl(cfg: MasterEditConfig, path: string): string | null {
  const origin = webOrigin(cfg);
  if (origin === null || !isPathId(cfg.gitlab.projectId)) return null;
  return `${origin}/${cfg.gitlab.projectId}/-/blob/${encodeURIComponent(cfg.gitlab.targetBranch)}/${path}`;
}

/** 保存先プロジェクトの Web 画面（設定画面の接続先のリンク。§28） */
export function webProjectUrl(cfg: MasterEditConfig): string | null {
  const origin = webOrigin(cfg);
  if (origin === null || !isPathId(cfg.gitlab.projectId)) return null;
  return `${origin}/${cfg.gitlab.projectId}`;
}

/** 個人アクセストークンの作成画面（GitLab 15.x 以降の標準の場所） */
export const TOKEN_PAGE_PATH = "/-/user_settings/personal_access_tokens";
/** 作成画面に前もって入れるトークン名と scope（このアプリに要る最小の権限） */
export const TOKEN_NAME = "yojitsu-navi";
export const TOKEN_SCOPES = ["api"];

/**
 * 個人アクセストークンの作成画面の URL（設定画面の「トークンを作成」。§28）。
 * 既定 = GitLab の Web 画面 + TOKEN_PAGE_PATH。config の masterEdit.gitlab.tokenUrl で変えられる:
 *   "/…" = GitLab 上のパス（例 古い版の /-/profile/personal_access_tokens）、"https://…" = そのまま使う。
 * "?" を含まない URL には名前と scope を付ける（GitLab が作成画面に入れておく）。作れないときは null
 */
export function tokenPageUrl(cfg: MasterEditConfig): string | null {
  if (cfg.mode === "demo") return null;
  const custom = typeof cfg.gitlab.tokenUrl === "string" ? cfg.gitlab.tokenUrl.trim() : "";
  let base: string;
  if (/^https?:\/\/[^/?#\s]+/i.test(custom)) base = custom;
  else {
    const origin = webOrigin(cfg);
    if (origin === null) return null;
    base = origin + (/^\/[^/\s]/.test(custom) ? custom : TOKEN_PAGE_PATH);
  }
  if (base.includes("?")) return base;
  const [path, hash] = base.split("#", 2);
  return `${path}?name=${encodeURIComponent(TOKEN_NAME)}&scopes=${TOKEN_SCOPES.join(",")}${hash !== undefined ? `#${hash}` : ""}`;
}

/** ブランチ名 masters/<YYYYMMDD-HHmmss>-<user>（日時は JST。user は英数・.-_ 以外を - に） */
export function masterBranchName(now: Date, user: string): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${jst.getUTCFullYear()}${p(jst.getUTCMonth() + 1)}${p(jst.getUTCDate())}-${p(jst.getUTCHours())}${p(jst.getUTCMinutes())}${p(jst.getUTCSeconds())}`;
  const safe = user
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .replace(/\.{2,}/g, ".")
    .slice(0, 40);
  return `masters/${stamp}-${safe || "user"}`;
}

export interface CommitFile {
  /** リポジトリ内のパス（例 data/masters/rates.csv） */
  path: string;
  content: string;
  /** 編集の土台にしたファイルの最終コミット ID（無ければ競合を検出できない） */
  lastCommitId: string | null;
  /** リポジトリにまだ無いファイル（省略可のファイルを初めて保存する。§36） */
  create?: boolean;
}

export interface CommitPayload {
  branch: string;
  commit_message: string;
  start_branch?: string;
  actions: Array<{ action: "update" | "create"; file_path: string; content: string; encoding: "text"; last_commit_id?: string }>;
}

/** commits API の本文 */
export function buildCommitPayload(args: { files: readonly CommitFile[]; message: string; branch: string; startBranch?: string }): CommitPayload {
  const payload: CommitPayload = {
    branch: args.branch,
    commit_message: args.message,
    actions: args.files.map((f) => {
      const a: CommitPayload["actions"][number] = { action: f.create ? "create" : "update", file_path: f.path, content: f.content, encoding: "text" };
      if (f.lastCommitId && !f.create) a.last_commit_id = f.lastCommitId;
      return a;
    }),
  };
  if (args.startBranch !== undefined) payload.start_branch = args.startBranch;
  return payload;
}

// ---------------------------------------------------------------------------
// エラー
// ---------------------------------------------------------------------------

export type GitLabErrorKind = "conflict" | "permission" | "network" | "other";

export class GitLabError extends Error {
  readonly kind: GitLabErrorKind;
  readonly status: number | null;
  /** GitLab が返したメッセージ（あれば） */
  readonly detail: string;
  /** mr モードでコミットまで成功し、MR の作成で失敗したときのブランチ・コミット */
  readonly partial: { branch: string; commitUrl: string | null } | null;
  constructor(kind: GitLabErrorKind, message: string, opts: { status?: number | null; detail?: string; partial?: GitLabError["partial"] } = {}) {
    super(message);
    this.name = "GitLabError";
    this.kind = kind;
    this.status = opts.status ?? null;
    this.detail = opts.detail ?? "";
    this.partial = opts.partial ?? null;
  }
}

/** GitLab のエラー本文からメッセージを取り出す（{message} / {error} / 文字列） */
export function gitlabMessage(body: string): string {
  try {
    const j = JSON.parse(body) as { message?: unknown; error?: unknown; error_description?: unknown };
    const m = j.message ?? j.error_description ?? j.error;
    if (typeof m === "string") return m;
    if (Array.isArray(m)) return m.map(String).join(" / ");
    if (m && typeof m === "object") return Object.entries(m).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" / ");
  } catch {
    /* JSON でない */
  }
  return body.slice(0, 300);
}

/** last_commit_id 不一致（他の人が先に更新）を表す 400 のメッセージ */
const CONFLICT_PATTERN = /changed since|last_commit_id|has been (?:modified|updated)|conflict|outdated/i;

/** HTTP ステータスと本文からエラーを分類する（step はどの操作か） */
export type Step = "user" | "commit" | "mr" | "project" | "list" | "file" | "merge" | "close";

export function classifyHttpError(step: Step, status: number, body: string): GitLabError {
  const detail = gitlabMessage(body);
  if (step === "merge") {
    // GitLab はマージできない人に 401 を返す（トークンは直前の一覧取得で確認済み）
    if (status === 401 || status === 403) return new GitLabError("permission", T.gitlab.noMergePermission, { status, detail });
    if (status === 405 || status === 406 || status === 422) return new GitLabError("conflict", T.gitlab.notMergeable, { status, detail });
    if (status === 409) return new GitLabError("conflict", T.gitlab.mergeShaChanged, { status, detail });
  }
  if (status === 401) {
    return new GitLabError("permission", T.gitlab.tokenInvalid, { status, detail });
  }
  if (status === 403) {
    return new GitLabError("permission", T.gitlab.noPermission, { status, detail });
  }
  if (step === "commit" && (status === 409 || (status === 400 && CONFLICT_PATTERN.test(detail)))) {
    return new GitLabError("conflict", T.gitlab.conflict, { status, detail });
  }
  if (status === 404) {
    return new GitLabError("other", T.gitlab.notFound, { status, detail });
  }
  const what = T.gitlab.steps[step];
  return new GitLabError("other", fmt(T.gitlab.failed, { step: what, status }), { status, detail });
}

/** fetch 自体が失敗した（ネットワーク断・CORS で拒否・証明書など。ブラウザからは区別できない） */
export function networkError(cause: unknown): GitLabError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new GitLabError(
    "network",
    T.gitlab.network,
    { detail },
  );
}

// ---------------------------------------------------------------------------
// 呼び出し
// ---------------------------------------------------------------------------

/**
 * 一時的な失敗のやり直し（SPEC §203）。読むだけの問い合わせ（GET）に限る。書き込み（POST・PUT）は二重に実行されるのでやり直さない。
 * 対象: 通信そのものの失敗（回線の瞬断・時間切れ）と、少し待てば通る応答（429・502・503・504）。
 * waits = やり直す前に待つ時間（ミリ秒）。テストは waits・sleep を差し替える
 */
export const GITLAB_RETRY: { waits: number[]; sleep: (ms: number) => Promise<void> } = {
  waits: [400, 1200],
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** やり直せば通るかもしれない失敗か */
export function isTransient(e: unknown): boolean {
  return e instanceof GitLabError && (e.kind === "network" || (e.status !== null && RETRY_STATUS.has(e.status)));
}

async function requestOnce(fetchImpl: FetchLike, step: Step, url: string, token: string, method: string, body?: unknown): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = { "PRIVATE-TOKEN": token, Accept: "application/json" };
  const init: { method: string; headers: Record<string, string>; body?: string } = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(url, init);
  } catch (e) {
    throw networkError(e);
  }
  let text = "";
  try {
    text = await res.text();
  } catch (e) {
    if (res.ok) throw networkError(e);
  }
  if (!res.ok) throw classifyHttpError(step, res.status, text);
  return { status: res.status, text };
}

async function requestText(fetchImpl: FetchLike, step: Step, url: string, token: string, method: string, body?: unknown): Promise<{ status: number; text: string }> {
  const waits = method === "GET" ? GITLAB_RETRY.waits : [];
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce(fetchImpl, step, url, token, method, body);
    } catch (e) {
      const wait = waits[attempt];
      if (wait === undefined || !isTransient(e)) throw e;
      await GITLAB_RETRY.sleep(wait);
    }
  }
}

async function request<T>(fetchImpl: FetchLike, step: Step, url: string, token: string, method: string, body?: unknown): Promise<T> {
  const res = await requestText(fetchImpl, step, url, token, method, body);
  try {
    return (res.text === "" ? {} : JSON.parse(res.text)) as T;
  } catch {
    throw new GitLabError("other", T.gitlab.notJson, { status: res.status, detail: res.text.slice(0, 300) });
  }
}

export interface SaveRequest {
  config: MasterEditConfig;
  token: string;
  files: readonly CommitFile[];
  /** コミットメッセージ（MR のタイトルにも使う） */
  message: string;
  /** MR の説明（変更の一覧など） */
  description?: string;
  now?: Date;
}

export interface SaveResult {
  commitMode: "mr" | "direct";
  branch: string;
  commitId: string | null;
  commitUrl: string | null;
  mergeRequestUrl: string | null;
  mergeRequestIid: number | null;
  /** トークンの持ち主（GET /user の username） */
  user: string;
}

/**
 * 変更したファイルを GitLab に保存する。
 * 1) GET /user（トークンの確認とブランチ名用の username）
 * 2) POST /projects/:id/repository/commits
 * 3) mr モードなら POST /projects/:id/merge_requests
 */
export async function saveToGitLab(fetchImpl: FetchLike, req: SaveRequest): Promise<SaveResult> {
  const cfg = req.config;
  if (effectiveSaveMode(cfg) !== "gitlab") throw new GitLabError("other", T.gitlab.notConfigured);
  if (req.token.trim() === "") throw new GitLabError("permission", T.gitlab.noToken);
  if (req.files.length === 0) throw new GitLabError("other", T.gitlab.noChanges);
  const token = req.token.trim();
  const me = await request<{ username?: string }>(fetchImpl, "user", `${cfg.gitlab.apiBaseUrl}/user`, token, "GET");
  const user = typeof me.username === "string" ? me.username : "user";
  const mr = cfg.gitlab.commitMode === "mr";
  const branch = mr ? masterBranchName(req.now ?? new Date(), user) : cfg.gitlab.targetBranch;
  const payload = buildCommitPayload(mr ? { files: req.files, message: req.message, branch, startBranch: cfg.gitlab.targetBranch } : { files: req.files, message: req.message, branch });
  let commit: { id?: string; web_url?: string };
  try {
    commit = await request<{ id?: string; web_url?: string }>(fetchImpl, "commit", `${projectPath(cfg)}/repository/commits`, token, "POST", payload);
  } catch (e) {
    // 応答だけ届かなかった（保存は済んでいる）かもしれない。済んでいれば続きから（もう一度申請して同じ変更が二重にならないように。§203）
    const landed = isTransient(e) ? await optional(() => commitLanded(fetchImpl, cfg, token, branch, mr, req.files)) : null;
    if (!landed) throw e;
    commit = { id: landed };
  }
  const commitId = typeof commit.id === "string" ? commit.id : null;
  const commitUrl = typeof commit.web_url === "string" ? commit.web_url : null;
  if (!mr) return { commitMode: "direct", branch, commitId, commitUrl, mergeRequestUrl: null, mergeRequestIid: null, user };
  const createMr = () =>
    request<{ web_url?: string; iid?: number }>(fetchImpl, "mr", `${projectPath(cfg)}/merge_requests`, token, "POST", {
      source_branch: branch,
      target_branch: cfg.gitlab.targetBranch,
      // GitLab の MR のタイトルは 255 文字まで（超えると作れず、ブランチだけ残る）。コミットのメッセージは全文のまま
      title: mrTitle(req.message),
      description: req.description ?? "",
      remove_source_branch: true,
    });
  let created: { web_url?: string; iid?: number };
  try {
    try {
      created = await createMr();
    } catch (e) {
      // 一時的な失敗・「もうある」（409）: 応答だけ届かずに作れていればそれを使い、無ければもう一度だけ作る（§203）
      const status = e instanceof GitLabError ? e.status : null;
      if (!isTransient(e) && status !== 409) throw e;
      const existing = await optional(() => findOpenMergeRequest(fetchImpl, cfg, token, branch));
      if (existing) created = existing;
      else if (status === 409) throw e;
      else created = await createMr();
    }
  } catch (e) {
    const err = e as GitLabError;
    // コミットは済んでいるので「ダウンロードに切り替え」は出さない（network → other）
    throw new GitLabError(err.kind === "permission" ? "permission" : "other", fmt(T.gitlab.mrFailed, { branch, error: err.status ? `（HTTP ${err.status}${err.detail ? `: ${err.detail}` : ""}）` : "" }), {
      status: err.status,
      detail: err.detail,
      partial: { branch, commitUrl },
    });
  }
  return {
    commitMode: "mr",
    branch,
    commitId,
    commitUrl,
    mergeRequestUrl: typeof created.web_url === "string" ? created.web_url : null,
    mergeRequestIid: typeof created.iid === "number" ? created.iid : null,
    user,
  };
}

/**
 * コミットの応答が届かなかったとき、保存が済んでいるかを確かめる（§203）。済んでいればそのコミット ID、まだなら null。
 *  - 申請（mr）: この申請のために作るブランチ（名前は秒まで入り、この保存でしか作らない）があれば済んでいる
 *  - 直接: 反映先の全ファイルが送った内容と同じなら済んでいる
 */
async function commitLanded(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, branch: string, mr: boolean, files: readonly CommitFile[]): Promise<string | null> {
  if (mr) return fetchBranchHead(fetchImpl, cfg, token, branch);
  for (const f of files) {
    const now = await fetchFileForUpdate(fetchImpl, cfg, token, f.path, branch);
    if (!now || now.text !== f.content.replace(/^\uFEFF/, "")) return null;
  }
  return fetchBranchHead(fetchImpl, cfg, token, branch);
}

/** そのブランチから出ている開いた MR（無ければ null） */
async function findOpenMergeRequest(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, branch: string): Promise<{ web_url?: string; iid?: number } | null> {
  const q = `state=opened&source_branch=${encodeURIComponent(branch)}&target_branch=${encodeURIComponent(cfg.gitlab.targetBranch)}&per_page=1`;
  const list = await request<unknown>(fetchImpl, "list", `${projectPath(cfg)}/merge_requests?${q}`, token, "GET");
  const first = Array.isArray(list) ? (list[0] as { web_url?: unknown; iid?: unknown; source_branch?: unknown } | undefined) : undefined;
  if (!first || first.source_branch !== branch || typeof first.iid !== "number") return null;
  return { iid: first.iid, ...(typeof first.web_url === "string" ? { web_url: first.web_url } : {}) };
}

// ---------------------------------------------------------------------------
// マージ待ちの変更（§26）・設定画面の接続確認（§28）
// ---------------------------------------------------------------------------

/** この画面で作る MR のソースブランチの接頭辞（masterBranchName と同じ） */
export const MASTER_BRANCH_PREFIX = "masters/";

/** GitLab の権限レベル（access_level） */
export const ACCESS_LEVELS: Readonly<Record<number, string>> = { 10: "Guest", 20: "Reporter", 30: "Developer", 40: "Maintainer", 50: "Owner" };

export interface GitLabUser {
  username: string;
  name: string;
}

/**
 * 接続の確認で見つかった本番の設定の不足（§39.3）。取れなかった項目は出さない（判定できないものは警告しない）
 *  - scope: トークンに scope `api` が無い（保存・マージができない）
 *  - visibility: プロジェクトが Private でない（CSV が見える人が広がる）
 *  - pagesPublic: Pages が誰でも見られる設定
 *  - unprotected: 反映先のブランチが保護されていない（Developer もマージ・直接変更できる）
 *  - pushAllowed: 反映先のブランチに直接プッシュできる人がいる
 *  - mergeByDeveloper: Developer もマージできる
 */
export type ConnectionWarning = "scope" | "visibility" | "pagesPublic" | "unprotected" | "pushAllowed" | "mergeByDeveloper";

export interface ConnectionInfo {
  user: GitLabUser;
  /** 配色に使う GitLab のユーザー設定（GET /user の theme_id・color_mode_id。§53） */
  appearance: { theme_id: number | null; color_mode_id: number | null };
  /** プロジェクトでの権限レベル（プロジェクトとグループの大きいほう。取れなければ null） */
  accessLevel: number | null;
  warnings: ConnectionWarning[];
  /** トークンの期限（GET /personal_access_tokens/self の expires_at、YYYY-MM-DD）。期限なし・読めなければ null（§167） */
  expiresAt: string | null;
}

/** トークンの期限を知らせ始める日数（期限の 2 週間前から。§167）。my-hours.js の runMyHours にも同じ値を渡す */
export const TOKEN_WARN_DAYS = 14;

/**
 * トークンの期限まであと何日か（§167）。今日 = 閲覧者の日本時間の日付。期限の日の当日は 0、過ぎたら負
 * 期限なし・形が違うときは null
 */
export function tokenDaysLeft(expiresAt: string | null | undefined, now: number = Date.now()): number | null {
  if (typeof expiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return null;
  const end = Date.parse(`${expiresAt}T00:00:00Z`);
  if (!Number.isFinite(end)) return null;
  const today = Date.parse(`${new Date(now + 9 * 3600000).toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((end - today) / 86400000);
}

function token0(token: string): string {
  const t = token.trim();
  if (t === "") throw new GitLabError("permission", T.gitlab.noToken);
  return t;
}

function ensureConfigured(cfg: MasterEditConfig): void {
  if (!gitlabConfigured(cfg)) throw new GitLabError("other", T.gitlab.notConfigured);
}

/** トークンの持ち主 */
export async function fetchCurrentUser(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string): Promise<GitLabUser> {
  ensureConfigured(cfg);
  const me = await request<{ username?: unknown; name?: unknown }>(fetchImpl, "user", `${cfg.gitlab.apiBaseUrl}/user`, token0(token), "GET");
  return userOf(me);
}

/** 接続の確認: トークンの持ち主と、このプロジェクトでの権限、本番の設定の不足（§28・§39.3） */
export async function checkConnection(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string): Promise<ConnectionInfo> {
  ensureConfigured(cfg);
  const t = token0(token);
  const me = await request<{ theme_id?: unknown; color_mode_id?: unknown }>(fetchImpl, "user", `${cfg.gitlab.apiBaseUrl}/user`, t, "GET");
  const user = userOf(me);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const appearance = { theme_id: num(me?.theme_id), color_mode_id: num(me?.color_mode_id) };
  const project = await request<{
    visibility?: unknown;
    pages_access_level?: unknown;
    permissions?: { project_access?: { access_level?: unknown } | null; group_access?: { access_level?: unknown } | null };
  }>(fetchImpl, "project", projectPath(cfg), t, "GET");
  const levels = [project.permissions?.project_access?.access_level, project.permissions?.group_access?.access_level].filter((v): v is number => typeof v === "number");
  const accessLevel = levels.length ? Math.max(...levels) : null;
  const warnings: ConnectionWarning[] = [];
  const scopes = await optional(() => request<{ scopes?: unknown; expires_at?: unknown }>(fetchImpl, "user", `${cfg.gitlab.apiBaseUrl}/personal_access_tokens/self`, t, "GET"));
  if (Array.isArray(scopes?.scopes) && !scopes.scopes.includes("api")) warnings.push("scope");
  const expiresAt = tokenDaysLeft(scopes?.expires_at as string | undefined) !== null ? (scopes!.expires_at as string) : null;
  if (typeof project.visibility === "string" && project.visibility !== "private") warnings.push("visibility");
  if (project.pages_access_level === "public") warnings.push("pagesPublic");
  // 保護ブランチの設定は Maintainer 以上でないと読めない GitLab があるので、リーダーにだけ確かめる
  if (accessLevel !== null && accessLevel >= 40) warnings.push(...(await protectionWarnings(fetchImpl, cfg, t)));
  return { user, appearance, accessLevel, warnings, expiresAt };
}

/** 失敗しても止めない問い合わせ（古い GitLab に無い API・権限で読めない項目）。失敗は null */
async function optional<R>(fn: () => Promise<R>): Promise<R | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

type AccessLevelRow = { access_level?: unknown };

/** 反映先のブランチの保護（§39.2: push = No one、merge = Maintainers）との違い */
export async function protectionWarnings(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string): Promise<ConnectionWarning[]> {
  const url = `${projectPath(cfg)}/protected_branches/${encodeURIComponent(cfg.gitlab.targetBranch)}`;
  let branch: { push_access_levels?: unknown; merge_access_levels?: unknown };
  try {
    branch = await request<typeof branch>(fetchImpl, "project", url, token, "GET");
  } catch (e) {
    return e instanceof GitLabError && e.status === 404 && e.kind === "other" ? ["unprotected"] : [];
  }
  const rows = (v: unknown): AccessLevelRow[] => (Array.isArray(v) ? (v as AccessLevelRow[]) : []);
  const out: ConnectionWarning[] = [];
  // access_level が null の行は個人・グループの指定（Premium）。誰かは分からないので警告しない
  if (rows(branch.push_access_levels).some((r) => typeof r.access_level === "number" && r.access_level > 0)) out.push("pushAllowed");
  if (rows(branch.merge_access_levels).some((r) => typeof r.access_level === "number" && r.access_level > 0 && r.access_level < 40)) out.push("mergeByDeveloper");
  return out;
}

export interface MergeRequestSummary {
  iid: number;
  title: string;
  description: string;
  author: GitLabUser;
  createdAt: string;
  webUrl: string | null;
  sourceBranch: string;
  /** 競合（GitLab が判定済みのとき） */
  hasConflicts: boolean;
  /** opened / merged / closed（返らなければ空） */
  state: string;
}

function userOf(u: unknown): GitLabUser {
  const o = (u && typeof u === "object" ? u : {}) as { username?: unknown; name?: unknown };
  return { username: typeof o.username === "string" ? o.username : "", name: typeof o.name === "string" ? o.name : "" };
}

function summaryOf(m: Record<string, unknown>): MergeRequestSummary {
  return {
    iid: Number(m.iid),
    title: typeof m.title === "string" ? m.title : "",
    description: typeof m.description === "string" ? m.description : "",
    author: userOf(m.author),
    createdAt: typeof m.created_at === "string" ? m.created_at : "",
    webUrl: typeof m.web_url === "string" ? m.web_url : null,
    sourceBranch: typeof m.source_branch === "string" ? m.source_branch : "",
    hasConflicts: m.has_conflicts === true,
    state: typeof m.state === "string" ? m.state : "",
  };
}

/** マスタ編集の MR か（targetBranch 向けで、この画面のブランチから） */
export function isMasterMergeRequest(cfg: MasterEditConfig, m: { source_branch?: unknown; target_branch?: unknown; state?: unknown }): boolean {
  return typeof m.source_branch === "string" && m.source_branch.startsWith(MASTER_BRANCH_PREFIX) && m.target_branch === cfg.gitlab.targetBranch && (m.state === undefined || m.state === "opened");
}

/** 開いているマスタ編集の MR（新しい順） */
export async function listMasterMergeRequests(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string): Promise<MergeRequestSummary[]> {
  ensureConfigured(cfg);
  const q = `state=opened&target_branch=${encodeURIComponent(cfg.gitlab.targetBranch)}&order_by=created_at&sort=desc&per_page=100`;
  const list = await request<unknown>(fetchImpl, "list", `${projectPath(cfg)}/merge_requests?${q}`, token0(token), "GET");
  if (!Array.isArray(list)) throw new GitLabError("other", T.gitlab.notJson, { detail: "not an array" });
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && isMasterMergeRequest(cfg, m as Record<string, unknown>))
    .map(summaryOf)
    .filter((m) => Number.isFinite(m.iid));
}

export interface MergeRequestDetail extends MergeRequestSummary {
  /** このトークンの人がマージできるか（GitLab の user.can_merge。§26 の出し分けに使う） */
  canMerge: boolean;
  headSha: string | null;
  baseSha: string | null;
  /** MR のパイプラインの状態（success / failed / running …。無ければ null） */
  pipelineStatus: string | null;
  /** GitLab のマージ可否の詳細（mergeable / conflict / ci_must_pass …。古い GitLab は merge_status） */
  mergeStatus: string | null;
}

export async function getMergeRequest(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, iid: number): Promise<MergeRequestDetail> {
  ensureConfigured(cfg);
  const m = await request<Record<string, unknown>>(fetchImpl, "list", `${projectPath(cfg)}/merge_requests/${iid}`, token0(token), "GET");
  const refs = (m.diff_refs && typeof m.diff_refs === "object" ? m.diff_refs : {}) as { base_sha?: unknown; head_sha?: unknown };
  const user = (m.user && typeof m.user === "object" ? m.user : {}) as { can_merge?: unknown };
  const pipe = (m.head_pipeline && typeof m.head_pipeline === "object" ? m.head_pipeline : null) as { status?: unknown } | null;
  const status = typeof m.detailed_merge_status === "string" ? m.detailed_merge_status : typeof m.merge_status === "string" ? m.merge_status : null;
  return {
    ...summaryOf(m),
    canMerge: user.can_merge === true,
    headSha: typeof refs.head_sha === "string" ? refs.head_sha : typeof m.sha === "string" ? m.sha : null,
    baseSha: typeof refs.base_sha === "string" ? refs.base_sha : null,
    pipelineStatus: pipe && typeof pipe.status === "string" ? pipe.status : null,
    mergeStatus: status,
  };
}

/** ファイルの中身（ref 時点）。無ければ null */
export async function fetchFileRaw(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, path: string, ref: string): Promise<string | null> {
  ensureConfigured(cfg);
  try {
    const res = await requestText(fetchImpl, "file", `${projectPath(cfg)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`, token0(token), "GET");
    return res.text;
  } catch (e) {
    if (e instanceof GitLabError && e.status === 404) return null;
    throw e;
  }
}

/** base64 → UTF-8 の文字列（先頭の BOM は外す。raw の取得と同じ） */
function decodeBase64Utf8(b64: string, strict = false): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // strict: UTF-8 でない（Shift_JIS のままの CSV など）なら化けた文字にせず例外（§149 は差し替えない）
  return new TextDecoder("utf-8", { fatal: strict }).decode(bytes);
}

/**
 * ファイルの中身と最終コミット ID（ref 時点。GET /repository/files/:path?ref=）。無ければ null。
 * 「最新に載せ直す」（§120）で、本体の今の中身に当て直して last_commit_id を付けて保存するために使う
 */
export async function fetchFileForUpdate(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, path: string, ref: string, opts: { strictUtf8?: boolean } = {}): Promise<{ text: string; lastCommitId: string | null } | null> {
  ensureConfigured(cfg);
  try {
    const f = await request<{ content?: unknown; encoding?: unknown; last_commit_id?: unknown }>(fetchImpl, "file", `${projectPath(cfg)}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`, token0(token), "GET");
    const content = typeof f.content === "string" ? f.content : "";
    const text = f.encoding === "base64" ? decodeBase64Utf8(content, opts.strictUtf8 === true) : content;
    return { text, lastCommitId: typeof f.last_commit_id === "string" ? f.last_commit_id : null };
  } catch (e) {
    if (e instanceof GitLabError && e.status === 404) return null;
    throw e;
  }
}

/** ブランチの先頭のコミット ID（GET /repository/branches/:branch。§149）。無ければ null */
export async function fetchBranchHead(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, branch: string): Promise<string | null> {
  ensureConfigured(cfg);
  try {
    const b = await request<{ commit?: { id?: unknown } }>(fetchImpl, "file", `${projectPath(cfg)}/repository/branches/${encodeURIComponent(branch)}`, token0(token), "GET");
    return typeof b.commit?.id === "string" && b.commit.id !== "" ? b.commit.id : null;
  } catch (e) {
    if (e instanceof GitLabError && e.status === 404) return null;
    throw e;
  }
}

/** ref 時点でそのファイルを最後に変えたコミット ID（GET /repository/commits?ref_name=&path=&per_page=1。§149）。無ければ null */
export async function fetchLastCommitForPath(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, path: string, ref: string): Promise<string | null> {
  ensureConfigured(cfg);
  const list = await request<unknown>(fetchImpl, "file", `${projectPath(cfg)}/repository/commits?ref_name=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}&per_page=1`, token0(token), "GET");
  const first = Array.isArray(list) ? (list[0] as { id?: unknown } | undefined) : undefined;
  return typeof first?.id === "string" && first.id !== "" ? first.id : null;
}

export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
}

/** MR で変わったファイル（paths のうち、base と head で中身が違うもの） */
export async function mergeRequestFileChanges(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, mr: Pick<MergeRequestDetail, "baseSha" | "headSha">, paths: readonly string[]): Promise<FileChange[]> {
  const base = mr.baseSha ?? cfg.gitlab.targetBranch;
  const head = mr.headSha;
  if (!head) return [];
  const out = await Promise.all(
    paths.map(async (path) => {
      const [before, after] = await Promise.all([fetchFileRaw(fetchImpl, cfg, token, path, base), fetchFileRaw(fetchImpl, cfg, token, path, head)]);
      return { path, before, after };
    }),
  );
  return out.filter((c) => c.before !== c.after);
}

/**
 * MR で変わったファイルのパス（`GET …/merge_requests/:iid/diffs`。§126.3）。読めない（古い GitLab など）ときは null（呼び出し側は全ファイルを比べる）
 */
export async function mergeRequestChangedPaths(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, iid: number): Promise<string[] | null> {
  ensureConfigured(cfg);
  try {
    const list = await request<unknown>(fetchImpl, "list", `${projectPath(cfg)}/merge_requests/${iid}/diffs?per_page=100`, token0(token), "GET");
    if (!Array.isArray(list)) return null;
    const paths = new Set<string>();
    for (const d of list as Array<Record<string, unknown>>) for (const p of [d?.new_path, d?.old_path]) if (typeof p === "string" && p !== "") paths.add(p);
    return [...paths];
  } catch {
    return null;
  }
}

/** マージする（sha = 確認した head。違えば GitLab が 409 で拒否する） */
export async function mergeMergeRequest(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, iid: number, sha: string | null, opts: { whenPipelineSucceeds?: boolean } = {}): Promise<void> {
  ensureConfigured(cfg);
  const body: Record<string, unknown> = { should_remove_source_branch: true };
  if (sha) body.sha = sha;
  // 検証（パイプライン）が通ったら GitLab が自動でマージする（§126.2）。新しい GitLab は auto_merge、古い GitLab は merge_when_pipeline_succeeds
  if (opts.whenPipelineSucceeds) Object.assign(body, { merge_when_pipeline_succeeds: true, auto_merge: true });
  await request(fetchImpl, "merge", `${projectPath(cfg)}/merge_requests/${iid}/merge`, token0(token), "PUT", body);
}

/** 取り下げる（MR を閉じる） */
export async function closeMergeRequest(fetchImpl: FetchLike, cfg: MasterEditConfig, token: string, iid: number): Promise<void> {
  ensureConfigured(cfg);
  await request(fetchImpl, "close", `${projectPath(cfg)}/merge_requests/${iid}`, token0(token), "PUT", { state_event: "close" });
}

/** MR のタイトル: 255 文字まで（超える分は「…」で切る。文字は code point で数える） */
export function mrTitle(message: string): string {
  const chars = Array.from(message);
  return chars.length <= 255 ? message : chars.slice(0, 254).join("") + "…";
}
