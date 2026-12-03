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
  /** デモのトークンの期限（今日から何日後か。§167） */
  demoTokenDays?: number;
  /** トークンの期限を知らせ始める日数（§167） */
  tokenWarnDays?: number;
  labels: Record<string, string>;
  /** 確認が必要な実績のベル（§157）の文言（T.notices）。無ければベルを出さない */
  noticeLabels?: Record<string, string>;
  /** 作業時間を登録するシステムの URL（config.json の worklogEntryUrl。§157） */
  worklogEntryUrl?: string;
}
export const DEMO_USERNAME: string;
export const DEMO_TOKEN_DAYS: number;
export const TOKEN_WARN_DAYS: number;
export const GITLAB_ME_KEY: string;
export function myHoursCard(doc: Document, data: { name?: string; memberHref?: string; rows: MyHoursCardRow[] }, labels: Record<string, string>): HTMLElement;
export function runMyHours(cfg: MyHoursConfig, w: unknown, card: typeof myHoursCard, bell?: unknown): void;
export function myHoursConfig(masterEdit: unknown, labels: Record<string, string>, noticeLabels?: Record<string, string>, worklogEntryUrl?: string): MyHoursConfig;
export function myHoursScript(cfg: MyHoursConfig): string;
