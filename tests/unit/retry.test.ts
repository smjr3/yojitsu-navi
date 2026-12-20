/**
 * 一時的な読み込みの失敗のやり直し（SPEC §203）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RETRY, fetchRetry, readJson, withRetry } from "../../src/components/retry.js";

const saved = { ...RETRY };
let waited: number[] = [];
beforeEach(() => {
  waited = [];
  RETRY.sleep = async (ms) => void waited.push(ms);
});
afterEach(() => {
  Object.assign(RETRY, saved);
  vi.unstubAllGlobals();
});

describe("withRetry", () => {
  it("失敗したら待ってやり直し、通ったらその値を返す", async () => {
    let n = 0;
    const v = await withRetry(async () => {
      if (++n < 3) throw new Error("x");
      return "ok";
    });
    expect(v).toBe("ok");
    expect(n).toBe(3);
    expect(waited).toEqual(RETRY.waits);
  });

  it("最後まで失敗したら最後の失敗を投げる（回数は 待ち時間の数 + 1）", async () => {
    let n = 0;
    await expect(withRetry(async () => Promise.reject(new Error(`e${++n}`)))).rejects.toThrow("e3");
    expect(n).toBe(RETRY.waits.length + 1);
  });

  it("retryable が false の失敗はやり直さない", async () => {
    let n = 0;
    await expect(withRetry(async () => Promise.reject(new Error(`e${++n}`)), { retryable: () => false })).rejects.toThrow("e1");
    expect(waited).toEqual([]);
  });

  it("内側でやり直し済みの失敗は外側でやり直さない（待ち時間が掛け算にならない）", async () => {
    let n = 0;
    const inner = () => withRetry(async () => Promise.reject(new Error(`e${++n}`)));
    await expect(withRetry(inner)).rejects.toThrow();
    expect(n).toBe(RETRY.waits.length + 1);
  });
});

describe("readJson", () => {
  it("1 回目が失敗しても読める", async () => {
    let n = 0;
    const file = { json: async () => (++n === 1 ? Promise.reject(new TypeError("Failed to fetch")) : { a: 1 }) };
    expect(await readJson(file)).toEqual({ a: 1 });
  });
});

describe("fetchRetry", () => {
  const res = (status: number) => ({ ok: status >= 200 && status < 300, status }) as Response;

  it("通信の失敗と 5xx はやり直す", async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(res(503)).mockResolvedValueOnce(res(200));
    vi.stubGlobal("fetch", f);
    expect((await fetchRetry("u")).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("404 はやり直さずそのまま返す（無いファイルは待っても無い）", async () => {
    const f = vi.fn().mockResolvedValue(res(404));
    vi.stubGlobal("fetch", f);
    expect((await fetchRetry("u")).status).toBe(404);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("最後まで 5xx ならその応答を返す（呼び出し側が status を見る）", async () => {
    const f = vi.fn().mockResolvedValue(res(502));
    vi.stubGlobal("fetch", f);
    expect((await fetchRetry("u")).status).toBe(502);
    expect(f).toHaveBeenCalledTimes(RETRY.waits.length + 1);
  });

  it("最後まで通信の失敗なら投げる", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(fetchRetry("u")).rejects.toThrow("Failed to fetch");
  });
});

describe("決まり: ページはデータを readJson で読む", () => {
  it("src/*.md で FileAttachment(…).json() を直接呼んでいない", () => {
    const dir = join(__dirname, "../../src");
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .flatMap((f) => (/FileAttachment\([^)]*\)\s*\.json\(\)/.test(readFileSync(join(dir, f), "utf-8")) ? [f] : []));
    expect(bad).toEqual([]);
  });
});
