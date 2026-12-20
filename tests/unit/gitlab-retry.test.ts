/**
 * GitLab との通信の一時的な失敗からの回復（SPEC §203）
 *  - 読むだけ（GET）は自動でやり直す。書き込み（POST・PUT）はやり直さない
 *  - コミットの応答だけ届かなかったとき、保存が済んでいれば続きから（同じ変更を二重に申請させない）
 *  - MR の作成の応答だけ届かなかったとき、作れていればそれを使う
 */
import { describe, expect, it } from "vitest";
import { GITLAB_RETRY, GitLabError, closeMergeRequest, fetchCurrentUser, isTransient, listMasterMergeRequests, networkError, saveToGitLab, type FetchLike } from "../../src/core/gitlab.js";
import type { MasterEditConfig } from "../../src/core/types.js";

const cfg = (over: Partial<MasterEditConfig["gitlab"]> = {}): MasterEditConfig => ({ mode: "gitlab", gitlab: { apiBaseUrl: "https://gitlab.example.local/api/v4", projectId: "grp/yn", targetBranch: "main", commitMode: "mr", tokenUrl: "", ...over } });
const NOW = new Date("2026-10-27T01:02:03Z");
const BRANCH = "masters/20261027-100203-taro";
const files = [{ path: "data/masters/rates.csv", content: "key,hourly_rate\n部長,14000\n", lastCommitId: "abc" }];

type Reply = { status?: number; body?: unknown } | Error;
/** 「メソッド URL の一部」ごとに、呼ばれるたび順に返す応答（最後の応答は繰り返す） */
function scripted(script: Record<string, Reply[]>) {
  const calls: string[] = [];
  const used: Record<string, number> = {};
  const fetch: FetchLike = async (url, init) => {
    const key = Object.keys(script).find((k) => {
      const [m, part] = k.split(" ");
      return m === init.method && url.includes(part!);
    });
    calls.push(`${init.method} ${url.replace("https://gitlab.example.local/api/v4", "")}`);
    if (!key) return { ok: false, status: 404, text: async () => '{"message":"404"}' };
    const list = script[key]!;
    const i = Math.min(used[key] ?? 0, list.length - 1);
    used[key] = (used[key] ?? 0) + 1;
    const r = list[i]!;
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(r.body ?? {}) };
  };
  return { fetch, calls, count: (part: string) => calls.filter((c) => c.includes(part)).length };
}
const down = new TypeError("Failed to fetch");
const user = { body: { username: "taro" } };

describe("読むだけの問い合わせは自動でやり直す", () => {
  it("通信の失敗・502・503・504・429 のあとに通ればそのまま成功する", async () => {
    for (const first of [down, { status: 502 }, { status: 503 }, { status: 504 }, { status: 429 }] as Reply[]) {
      const { fetch, calls } = scripted({ "GET /user": [first, user] });
      expect((await fetchCurrentUser(fetch, cfg(), "t")).username).toBe("taro");
      expect(calls).toHaveLength(2);
    }
  });

  it("やり直す回数は GITLAB_RETRY.waits の数まで。待つ時間もその順", async () => {
    const waited: number[] = [];
    const sleep = GITLAB_RETRY.sleep;
    GITLAB_RETRY.sleep = async (ms) => void waited.push(ms);
    try {
      const { fetch, calls } = scripted({ "GET /user": [down] });
      await expect(fetchCurrentUser(fetch, cfg(), "t")).rejects.toMatchObject({ kind: "network" });
      expect(calls).toHaveLength(GITLAB_RETRY.waits.length + 1);
      expect(waited).toEqual(GITLAB_RETRY.waits);
    } finally {
      GITLAB_RETRY.sleep = sleep;
    }
  });

  it("やり直しても同じ結果になる失敗（401・403・404・500）は 1 回でやめる", async () => {
    for (const status of [401, 403, 404, 500]) {
      const { fetch, calls } = scripted({ "GET /merge_requests": [{ status }] });
      await expect(listMasterMergeRequests(fetch, cfg(), "t")).rejects.toBeInstanceOf(GitLabError);
      expect(calls).toHaveLength(1);
    }
  });

  it("書き込み（PUT）はやり直さない", async () => {
    const { fetch, calls } = scripted({ "PUT /merge_requests/7": [down, {}] });
    await expect(closeMergeRequest(fetch, cfg(), "t", 7)).rejects.toMatchObject({ kind: "network" });
    expect(calls).toHaveLength(1);
  });

  it("isTransient: 通信の失敗と 429・502・503・504 だけ", () => {
    expect(isTransient(networkError(down))).toBe(true);
    expect(isTransient(new GitLabError("other", "x", { status: 503 }))).toBe(true);
    expect(isTransient(new GitLabError("other", "x", { status: 500 }))).toBe(false);
    expect(isTransient(new GitLabError("conflict", "x", { status: 409 }))).toBe(false);
    expect(isTransient(new Error("x"))).toBe(false);
  });
});

describe("コミットの応答だけ届かなかったとき", () => {
  const save = (fetch: FetchLike, config = cfg()) => saveToGitLab(fetch, { config, token: "t", files, message: "単価改定", now: NOW });

  it("申請: ブランチができていれば保存済みとして MR を作る（コミットは 1 回だけ）", async () => {
    const { fetch, count } = scripted({
      "GET /user": [user],
      "POST /repository/commits": [down],
      [`GET /repository/branches/${encodeURIComponent(BRANCH)}`]: [{ body: { commit: { id: "c0ffee" } } }],
      "POST /merge_requests": [{ body: { iid: 9, web_url: "https://gitlab.example.local/grp/yn/-/merge_requests/9" } }],
    });
    const r = await save(fetch);
    expect(r).toMatchObject({ commitMode: "mr", branch: BRANCH, commitId: "c0ffee", mergeRequestIid: 9 });
    expect(count("POST /projects/grp%2Fyn/repository/commits")).toBe(1);
  });

  it("申請: ブランチが無ければ保存されていない。元の失敗（network）のまま返し、下書きは残る", async () => {
    const { fetch, count } = scripted({ "GET /user": [user], "POST /repository/commits": [down] });
    await expect(save(fetch)).rejects.toMatchObject({ kind: "network", partial: null });
    expect(count("POST /projects/grp%2Fyn/merge_requests")).toBe(0);
  });

  it("申請: 確かめる問い合わせも通らなければ、元の失敗のまま返す", async () => {
    const { fetch } = scripted({ "GET /user": [user], "POST /repository/commits": [down], "GET /repository/branches": [down] });
    await expect(save(fetch)).rejects.toMatchObject({ kind: "network", partial: null });
  });

  it("504（応答が間に合わなかった）でも同じように確かめる", async () => {
    const { fetch } = scripted({
      "GET /user": [user],
      "POST /repository/commits": [{ status: 504 }],
      "GET /repository/branches": [{ body: { commit: { id: "c1" } } }],
      "POST /merge_requests": [{ body: { iid: 3 } }],
    });
    expect(await save(fetch)).toMatchObject({ commitId: "c1", mergeRequestIid: 3 });
  });

  it("競合・権限なしなど、届いたうえで断られた失敗は確かめずにそのまま返す", async () => {
    const { fetch, count } = scripted({ "GET /user": [user], "POST /repository/commits": [{ status: 403 }] });
    await expect(save(fetch)).rejects.toMatchObject({ kind: "permission" });
    expect(count("/repository/branches")).toBe(0);
  });

  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
  const direct = cfg({ commitMode: "direct" });

  it("直接: 反映先の中身が送った内容と同じなら保存済み", async () => {
    const { fetch } = scripted({
      "GET /user": [user],
      "POST /repository/commits": [down],
      "GET /repository/files/": [{ body: { encoding: "base64", content: b64(files[0]!.content), last_commit_id: "n1" } }],
      "GET /repository/branches/main": [{ body: { commit: { id: "n1" } } }],
    });
    expect(await save(fetch, direct)).toMatchObject({ commitMode: "direct", branch: "main", commitId: "n1" });
  });

  it("直接: 中身が違えば保存されていない（元の失敗のまま）", async () => {
    const { fetch } = scripted({
      "GET /user": [user],
      "POST /repository/commits": [down],
      "GET /repository/files/": [{ body: { encoding: "base64", content: b64("key,hourly_rate\n"), last_commit_id: "abc" } }],
    });
    await expect(save(fetch, direct)).rejects.toMatchObject({ kind: "network" });
  });
});

describe("MR の作成の応答だけ届かなかったとき", () => {
  const save = (fetch: FetchLike) => saveToGitLab(fetch, { config: cfg(), token: "t", files, message: "単価改定", now: NOW });
  const commit = { body: { id: "c0ffee", web_url: "https://gitlab.example.local/grp/yn/-/commit/c0ffee" } };
  const existing = { body: [{ iid: 12, source_branch: BRANCH, web_url: "https://gitlab.example.local/grp/yn/-/merge_requests/12" }] };

  it("作れていればそれを使う（もう一度作らない）", async () => {
    const { fetch, count } = scripted({ "GET /user": [user], "POST /repository/commits": [commit], "POST /merge_requests": [down], "GET /merge_requests?": [existing] });
    expect(await save(fetch)).toMatchObject({ mergeRequestIid: 12, mergeRequestUrl: "https://gitlab.example.local/grp/yn/-/merge_requests/12" });
    expect(count("POST /projects/grp%2Fyn/merge_requests")).toBe(1);
  });

  it("作れていなければもう一度だけ作る", async () => {
    const { fetch, count } = scripted({ "GET /user": [user], "POST /repository/commits": [commit], "POST /merge_requests": [down, { body: { iid: 13 } }], "GET /merge_requests?": [{ body: [] }] });
    expect(await save(fetch)).toMatchObject({ mergeRequestIid: 13 });
    expect(count("POST /projects/grp%2Fyn/merge_requests")).toBe(2);
  });

  it("2 回目も失敗したら、今までどおりブランチを案内して止める（もう一度申請させない）", async () => {
    const { fetch, count } = scripted({ "GET /user": [user], "POST /repository/commits": [commit], "POST /merge_requests": [down], "GET /merge_requests?": [{ body: [] }] });
    await expect(save(fetch)).rejects.toMatchObject({ kind: "other", partial: { branch: BRANCH } });
    expect(count("POST /projects/grp%2Fyn/merge_requests")).toBe(2);
  });

  it("「もうある」（409）は、ある MR を使う。別のブランチの MR は使わない", async () => {
    const a = scripted({ "GET /user": [user], "POST /repository/commits": [commit], "POST /merge_requests": [{ status: 409 }], "GET /merge_requests?": [existing] });
    expect(await save(a.fetch)).toMatchObject({ mergeRequestIid: 12 });
    const b = scripted({ "GET /user": [user], "POST /repository/commits": [commit], "POST /merge_requests": [{ status: 409 }], "GET /merge_requests?": [{ body: [{ iid: 5, source_branch: "masters/other" }] }] });
    await expect(save(b.fetch)).rejects.toMatchObject({ partial: { branch: BRANCH } });
    expect(b.count("POST /projects/grp%2Fyn/merge_requests")).toBe(1);
  });
});
