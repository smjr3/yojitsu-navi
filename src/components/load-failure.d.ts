export type LoadFailureCause = "stale" | "offline" | "unknown";
export function loadFailureCause(): Promise<LoadFailureCause>;
export function resetLoadFailureCause(): void;
export function reloadButton(): HTMLButtonElement;
export function causeText(fallback: string, onCause?: (cause: LoadFailureCause) => void): HTMLElement;
export function loadFailedNote(text: string, options?: { tag?: string; class?: string }): HTMLElement;
