// 使い方の入口のページ（ページローダ）。本文は src/i18n/guide/index.txt、ほかのページは src/guide-*.md.js（SPEC §195）
// 利用者向けのマニュアル。外部の文書（README など）へ誘導せず、この画面の中で完結させる（§47）
import ja from "./i18n/ja.js";
import { guidePage } from "./prose-page.js";

process.stdout.write(guidePage(ja, "guide"));
