/**
 * 機能を足すときの登録漏れの検査（SPEC §158、docs/EXTENDING.md）
 *
 * 新しい画面・マスタ（画面で編集するデータ）・データのファイル・作業時間の取り込み元を足したとき、
 * 決まった場所への登録を忘れると「一部の画面だけ動かない」「保存はできるが検証されない」などになる。
 * 足し忘れをここで止める（直す場所は失敗の文に書く）。
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MASTER_FILES, MASTER_FILE_IDS, STAMPED_FILES, emptyMasterText, type MasterFileId } from "../../src/core/masterEdit.js";
import { REQUIRED_COLUMNS } from "../../src/core/csv.js";
import { DATA_FILES } from "../../scripts/lib/load.js";
import { ADAPTERS } from "../../scripts/adapters/index.js";
import { CONFIG_SCHEMA } from "../../scripts/lib/config-schema.mjs";
import { FILE_HELP, LEDGER_VIEWS } from "../../src/components/master-views.js";
import { HEADER_PAGES, navItems } from "../../src/components/nav-items.js";
import { T } from "../../src/i18n/index.js";

const ROOT = join(__dirname, "..", "..");

describe("マスタ（画面で編集するデータ）の登録", () => {
  it("MASTER_FILES のキーと id が同じで、MASTER_FILE_IDS が全部を持つ", () => {
    for (const [key, def] of Object.entries(MASTER_FILES)) expect(def.id, `MASTER_FILES.${key}.id`).toBe(key);
    expect([...MASTER_FILE_IDS].sort()).toEqual(Object.keys(MASTER_FILES).sort());
  });

  it("パスが scripts/lib/load.ts の DATA_FILES（ビルド・検証で読むファイル）と同じ", () => {
    for (const id of MASTER_FILE_IDS) {
      const def = MASTER_FILES[id];
      expect((DATA_FILES as Record<string, string>)[def.datasetKey], `DATA_FILES.${def.datasetKey} を ${def.path} にする`).toBe(def.path);
      expect(def.issueFile, `${id} の issueFile は data/ からのパス`).toBe(def.path.replace(/^data\//, ""));
    }
  });

  it("csv.ts の必須の列を、マスタ編集の列としてすべて持つ（新しく作ったファイルが列の欠落にならない）", () => {
    for (const id of MASTER_FILE_IDS) {
      const def = MASTER_FILES[id];
      const required = (REQUIRED_COLUMNS as Record<string, readonly string[]>)[def.datasetKey];
      expect(required, `csv.ts の REQUIRED_COLUMNS.${def.datasetKey}`).toBeDefined();
      const names = new Set(def.columns.map((c) => c.name));
      for (const col of required ?? []) expect(names.has(col), `MASTER_FILES.${id}.columns に ${col}`).toBe(true);
    }
  });

  it("キー列・値の列・編集できる列・並べる手がかり・変わる内容の列が、列の定義にある", () => {
    for (const id of MASTER_FILE_IDS) {
      const def = MASTER_FILES[id];
      const names = new Set(def.columns.map((c) => c.name));
      const refs = [...def.keyColumns, ...(def.valueColumn ? [def.valueColumn] : []), ...(def.editableColumns ?? []), ...(def.placeAfter ?? []), ...(def.uniqueColumns ?? []), ...Object.keys(def.effects ?? {})];
      for (const col of refs) expect(names.has(col), `MASTER_FILES.${id}: ${col} が columns に無い`).toBe(true);
    }
  });

  it("画面の名前・列の見出しが文言（src/i18n/ja.js）にある", () => {
    for (const id of MASTER_FILE_IDS) {
      const def = MASTER_FILES[id];
      expect(typeof def.label === "string" && def.label !== "", `T.masterFiles.${id}`).toBe(true);
      for (const c of def.columns) expect(typeof c.label === "string" && c.label !== "", `${id}.${c.name} の見出し`).toBe(true);
    }
  });

  it("説明（何を編集すると何が変わるか）が masters.js の FILE_HELP にある", () => {
    const help = FILE_HELP;
    for (const id of MASTER_FILE_IDS) {
      const h = help[id];
      expect(h, `FILE_HELP.${id}`).toBeDefined();
      for (const k of ["what", "effect", "howto"] as const) expect(typeof h?.[k] === "string" && h[k] !== "", `FILE_HELP.${id}.${k}`).toBe(true);
    }
  });

  it("台帳のファイルはマスタ編集のタブ（LEDGER_VIEWS）に 1 つずつ並ぶ", () => {
    // 別のタブの中で編集するファイル（view。§201 の作業時間の紐付け）はタブにしない
    const ledger = MASTER_FILE_IDS.filter((id) => MASTER_FILES[id].page === "ledger" && !MASTER_FILES[id].view);
    expect([...LEDGER_VIEWS].sort()).toEqual([...ledger].sort());
    for (const id of MASTER_FILE_IDS.filter((x) => MASTER_FILES[x].view)) expect(LEDGER_VIEWS, `${id} の view`).toContain(MASTER_FILES[id].view);
  });

  it("変更者・変更日を書くファイルは stamped で決まる", () => {
    expect(STAMPED_FILES).toEqual(MASTER_FILE_IDS.filter((id) => MASTER_FILES[id].stamped === true));
  });

  it("省略可のファイルは、無いときに見出しだけのファイルを作れる", () => {
    for (const id of MASTER_FILE_IDS.filter((x: MasterFileId) => MASTER_FILES[x].optional)) {
      const text = emptyMasterText(id);
      expect(text.endsWith("\n"), id).toBe(true);
      for (const col of (REQUIRED_COLUMNS as Record<string, readonly string[]>)[MASTER_FILES[id].datasetKey] ?? []) expect(text.split("\n")[0]?.split(","), `${id} の見出しに ${col}`).toContain(col);
    }
  });

  it("docs/DATA.md にファイルの説明がある", () => {
    const doc = readFileSync(join(ROOT, "docs", "DATA.md"), "utf-8");
    for (const path of Object.values(DATA_FILES)) expect(doc.includes(`\`${path}\``), `docs/DATA.md に ${path}`).toBe(true);
  });
});

describe("作業時間の取り込み元（アダプタ）の登録", () => {
  it("scripts/adapters/index.ts の ADAPTERS と、config.json の検査（config-schema.mjs）で選べる名前が同じ", () => {
    const schema = CONFIG_SCHEMA as { props: { worklogSource: { props: { adapter: { enum: string[] } } } } };
    expect(Object.keys(ADAPTERS).sort()).toEqual([...schema.props.worklogSource.props.adapter.enum].sort());
    for (const [name, a] of Object.entries(ADAPTERS)) expect(a.name).toBe(name);
  });
});

describe("画面の登録", () => {
  it("src のすべての画面が、上部のタブ・右上・「⋯」・詳細画面としてどこかから行ける（nav-items.js）", () => {
    const { NAV, TOOLS, MORE } = navItems(T);
    const reachable = new Set<string>(HEADER_PAGES);
    for (const item of [...NAV, ...TOOLS, ...MORE] as Array<{ path: string; match?: string[] }>) for (const p of [item.path, ...(item.match ?? [])]) reachable.add(p);
    const pages = readdirSync(join(ROOT, "src"))
      .filter((f) => /\.md(\.js)?$/.test(f))
      .map((f) => "/" + f.replace(/\.md(\.js)?$/, ""))
      .map((p) => (p === "/index" ? "/" : p));
    const lost = pages.filter((p) => !reachable.has(p));
    expect(lost, "nav-items.js に足す（詳細画面なら一覧のタブの match に）").toEqual([]);
  });

  it("タブ・リンクの名前が文言にある", () => {
    const { NAV, TOOLS, MORE } = navItems(T);
    for (const item of [...NAV, ...TOOLS, ...MORE]) expect(typeof item.name === "string" && item.name !== "", item.path).toBe(true);
  });
});
