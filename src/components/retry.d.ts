export const RETRY: { waits: number[]; sleep: (ms: number) => Promise<void> };
export function withRetry<R>(fn: () => Promise<R>, options?: { retryable?: (error: unknown) => boolean }): Promise<R>;
export function readJson<T = any>(file: { json(): Promise<T> }): Promise<T>;
export function fetchRetry(url: string | URL, init?: RequestInit): Promise<Response>;
