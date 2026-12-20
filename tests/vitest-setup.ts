/**
 * 全テスト共通の準備。
 * 一時的な失敗のやり直し（SPEC §203）は、テストでは待たずにすぐやり直す（回数・順序はそのまま確かめられる）
 */
import { GITLAB_RETRY } from "../src/core/gitlab.js";

GITLAB_RETRY.sleep = async () => {};
