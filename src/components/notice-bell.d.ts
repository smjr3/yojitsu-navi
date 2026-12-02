export interface NoticeBellItem {
  kind: string;
  customerName: string;
  projectName: string;
  month: string;
  hours: number;
  count: number;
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
  me: { id: string; name: string; month: string; months: number; dataCheckHref: string },
  labels: Record<string, string>,
): { button: HTMLButtonElement; pop: HTMLElement; count: number } | null;
