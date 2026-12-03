export function h(tag: string, attrs?: Record<string, unknown> | null, ...children: unknown[]): HTMLElement;
export function appendChildren<E extends Node>(el: E, children: unknown[]): E;
export function onDialogClose(dialog: HTMLDialogElement, fn: () => void): void;
