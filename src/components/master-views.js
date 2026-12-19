/**
 * マスタ編集の画面の並びと説明（masters.js が使う。登録漏れの検査は tests/unit/extension-registry.test.ts）
 *
 * 新しいマスタ（画面で編集するデータ）を足すときは、src/core/masterEdit.ts の MASTER_FILES に定義を足し、
 * 台帳で編集するもの（page: "ledger"）はここの LEDGER_VIEWS（タブの並び）と FILE_HELP（説明）にも足す（docs/EXTENDING.md）。
 */
import { T } from "../i18n/index.js";

/** マスタ編集の台帳のタブの並び（先頭は /masters を開いたときのタブ） */
export const LEDGER_VIEWS = Object.freeze(["members", "rates", "teams", "contracts", "customerTeams", "expenseBudgets", "expenses", "targets", "holidays", "settings"]);

/** 各ファイルの説明（何を編集すると何が変わるか） */
export const FILE_HELP = {
  members: {
    what: T.masters.membersWhat,
    effect: T.masters.membersEffect,
    howto: T.masters.membersHowto,
  },
  rates: {
    what: T.masters.ratesWhat,
    effect: T.masters.ratesEffect,
    howto: T.masters.ratesHowto,
  },
  teams: {
    what: T.masters.teamsWhat,
    effect: T.masters.teamsEffect,
    howto: T.masters.teamsHowto,
  },
  assignments: {
    what: T.masters.assignmentsWhat,
    effect: T.masters.assignmentsEffect,
    howto: T.masters.assignmentsHowto,
  },
  outside: {
    what: T.masters.outsideWhat,
    effect: T.masters.outsideEffect,
    howto: T.masters.outsideHowto,
  },
  contracts: {
    what: T.masters.contractsWhat,
    effect: T.masters.contractsEffect,
    howto: T.masters.contractsHowto,
  },
  customerTeams: {
    what: T.masters.customerTeamsWhat,
    effect: T.masters.customerTeamsEffect,
    howto: T.masters.customerTeamsHowto,
  },
  mapping: {
    what: T.masters.mappingWhat,
    effect: T.masters.mappingEffect,
    howto: T.masters.mappingHowto,
  },
  holidays: {
    what: T.masters.holidaysWhat,
    effect: T.masters.holidaysEffect,
    howto: T.masters.holidaysHowto,
  },
  settings: {
    what: T.masters.settingsWhat,
    effect: T.masters.settingsEffect,
    howto: T.masters.settingsHowto,
  },
  expenseBudgets: {
    what: T.masters.expenseBudgetsWhat,
    effect: T.masters.expenseBudgetsEffect,
    howto: T.masters.expenseBudgetsHowto,
  },
  expenses: {
    what: T.masters.expensesWhat,
    effect: T.masters.expensesEffect,
    howto: T.masters.expensesHowto,
  },
  targets: {
    what: T.masters.targetsWhat,
    effect: T.masters.targetsEffect,
    howto: T.masters.targetsHowto,
  },
};
