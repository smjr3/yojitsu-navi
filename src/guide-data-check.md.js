// 使い方のページ（ページローダ）。本文は src/i18n/guide/data-check.txt、並びと題名は src/i18n/ja.js の guide.pages（SPEC §195）
import ja from "./i18n/ja.js";
import { guidePage } from "./prose-page.js";

process.stdout.write(guidePage(ja, "guide-data-check"));
