export function isWebUrlJs(v: unknown): boolean;
export function siteLinksOf(text: unknown): Array<{ name: string; url: string }>;
export function siteSettingsOf(config: { worklogEntryUrl?: unknown } | null | undefined, rows: Array<[string, string]>): { entryUrl: string; links: Array<{ name: string; url: string }> };
