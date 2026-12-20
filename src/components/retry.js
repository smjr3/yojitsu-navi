// 一時的な読み込みの失敗をやり直す（SPEC §203）。
// 回線の瞬断・配信側の一瞬の不調で、画面が「読み込めませんでした」のまま止まらないようにする。
// 読むだけの要求に使う（書き込みは二重に実行されるので使わない）。

/** やり直す前に待つ時間（ミリ秒）。テストは差し替える */
export const RETRY = {
  waits: [300, 1000],
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const RETRIED = Symbol("yn-retried");

/**
 * fn を実行し、失敗したら待ってやり直す。最後まで失敗したら最後の失敗を投げる。
 * retryable(error) が false を返した失敗はやり直さない
 * @template R
 * @param {() => Promise<R>} fn
 * @param {{ retryable?: (error: unknown) => boolean }} [options]
 * @returns {Promise<R>}
 */
export async function withRetry(fn, { retryable = () => true } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const wait = RETRY.waits[attempt];
      // 内側でやり直し済みの失敗は、外側でもう一度やり直さない（待ち時間が掛け算で延びる）
      if (error && typeof error === "object" && error[RETRIED]) throw error;
      if (wait === undefined || !retryable(error)) {
        try {
          if (error && typeof error === "object") error[RETRIED] = true;
        } catch {
          /* 印を付けられない値はそのまま */
        }
        throw error;
      }
      await RETRY.sleep(wait);
    }
  }
}

/**
 * データファイル（FileAttachment）を JSON で読む。一時的な失敗はやり直す
 * @param {{ json(): Promise<any> }} file
 */
export function readJson(file) {
  return withRetry(() => file.json());
}

/** 少し待てば通ることがある応答（配信側の一時的な不調・混雑） */
const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504]);

/**
 * fetch して、通信の失敗と一時的な応答（5xx など）はやり直す。それ以外の応答（404 など）はそのまま返す。
 * 最後まで一時的な応答なら、その応答を返す（呼び出し側が status を見る）
 * @param {string | URL} url
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
export async function fetchRetry(url, init) {
  let last = null;
  try {
    return await withRetry(async () => {
      const res = await fetch(url, init);
      if (TRANSIENT_STATUS.has(res.status)) {
        last = res;
        throw new Error(`HTTP ${res.status}`);
      }
      return res;
    });
  } catch (error) {
    if (last) return last;
    throw error;
  }
}
