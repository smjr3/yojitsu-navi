export interface FileHelp {
  what: string;
  effect: string;
  howto: string;
}
export const LEDGER_VIEWS: readonly string[];
export const FILE_HELP: Record<string, FileHelp>;
