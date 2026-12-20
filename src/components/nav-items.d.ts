export interface NavItem {
  name: string;
  path: string;
  match?: string[];
  badge?: boolean;
}
export function navItems(T: { app: { nav: Record<string, string>; settings: string } }): { NAV: NavItem[]; TOOLS: NavItem[]; MORE: NavItem[] };
export const HEADER_PAGES: readonly string[];
