// 計算ルール画面（ページローダ）: 本文は src/i18n/rules.txt（Markdown）。組み立ては src/prose-page.js（使い方画面と共通）
import ja from "./i18n/ja.js";
import { numberHeadings, prosePage, proseToc, readProse } from "./prose-page.js";

const body = readProse("rules.txt");
// 目次は使い方と同じ（SPEC §171）。見出しの id を番号にするので本文の [10](#10) のようなリンクも効く
process.stdout.write(prosePage({ title: ja.app.pages.rules, leadKey: "T.rules.lead", body: numberHeadings(body), toc: proseToc(body, ja.guide.tocLabel) }));
