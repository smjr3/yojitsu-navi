export interface MyHoursCardRow {
  label: string;
  sub?: string;
  plannedHours: number;
  actualHours: number;
}
export interface MyHoursConfig {
  enabled: boolean;
  demo: boolean;
  api: string;
  demoUser: string;
  labels: Record<string, string>;
  /** 確認が必要な実績のベル（§157）の文言（T.notices）。無ければベルを出さない */
  noticeLabels?: Record<string, string>;
}
export const DEMO_USERNAME: string;
export function myHoursCard(doc: Document, data: { name?: string; memberHref?: string; rows: MyHoursCardRow[] }, labels: Record<string, string>): HTMLElement;
export function runMyHours(cfg: MyHoursConfig, w: unknown, card: typeof myHoursCard, bell?: unknown): void;
export function myHoursConfig(masterEdit: unknown, labels: Record<string, string>, noticeLabels?: Record<string, string>): MyHoursConfig;
export function myHoursScript(cfg: MyHoursConfig): string;
