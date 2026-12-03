export interface NoticeBellItem {
  kind: string;
  customerName: string;
  projectName: string;
  month: string;
  hours: number;
  count: number;
  endMonth?: string;
  startMonth?: string;
  days?: Array<{ date: string; task: string; hours: number }>;
}
export interface NoticeBellData {
  months?: number;
  items?: Record<string, NoticeBellItem[]>;
  names?: Record<string, string>;
  teams?: Record<string, Record<string, string[]>>;
}
export function noticeBell(
  doc: Document,
  notices: NoticeBellData,
  me: { id: string | null; name: string; month: string; months: number; dataCheckHref: string; token?: { days: number; date: string; href: string } | null },
  labels: Record<string, string>,
): { button: HTMLButtonElement; pop: HTMLElement; count: number } | null;
/** メンバー別の画面: その人の行だけ */
export function noticeBell(
  doc: Document,
  notices: NoticeBellData,
  me: { id: string; name?: string; month: string; months: number; only: true; entryUrl?: string },
  labels: Record<string, string>,
): { list: HTMLElement; count: number; copy: HTMLButtonElement; entry: HTMLAnchorElement | null } | null;
