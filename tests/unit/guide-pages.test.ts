/**
 * 使い方（複数ページ。SPEC §195）の組み立てと、画面との対応の検査
 * - ja.guide.pages のページごとに本文（src/i18n/guide/*.txt）とページローダ（src/<slug>.md.js）がある。余分な本文も無い
 * - 本文の行き先（{#…}）はページの中で重ならない。本文の中のリンクは、ある画面・ある使い方のページの節を指す
 * - 画面の「?」から飛ぶ先（components/guide-links.js）がすべて使い方の本文にある。上部の画面・マスタ編集のタブには必ず行き先がある
 * - 画面で行える操作（ボタン・切り替えの名前）が、使い方の本文のどこかに書いてある（「アプリで行える全ての操作に使い方がある」。依頼者 12/11）
 * すべての画面の「?」に実際にリンクが付くかは tests/e2e/guide-links.spec.ts が確かめる
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { T } from "../../src/i18n/index.js";
import { MASTER_FILES } from "../../src/core/masterEdit.js";
import { HEADER_PAGES, navItems } from "../../src/components/nav-items.js";
// @ts-expect-error 型定義の無い .js（画面の部品）
import { DIALOG_GUIDE, GUIDE_LINKS, currentGuidePath, dialogGuideKey, guideHref } from "../../src/components/guide-links.js";
// @ts-expect-error 型定義の無い .js（ページローダの部品）
import { guideAnchors, guideHeadings } from "../../src/prose-page.js";

const ROOT = join(import.meta.dirname, "..", "..");
const GUIDE_DIR = join(ROOT, "src", "i18n", "guide");
const pages = T.guide.pages as Array<{ slug: string; file: string; title: string }>;
const strip = (t: string) => t.replace(/<!--[\s\S]*?-->/g, "");
const bodies = new Map(pages.map((p) => [p.slug, strip(readFileSync(join(GUIDE_DIR, `${p.file}.txt`), "utf-8"))]));
const anchors = new Map(pages.map((p) => [p.slug, guideAnchors(bodies.get(p.slug)) as string[]]));
const allText = [...bodies.values()].join("\n");

/** "guide-plan#cell" が使い方の本文にあるか */
const exists = (to: string) => {
  const [slug, id] = to.split("#");
  return !!anchors.get(slug!)?.includes(id!);
};

describe("使い方のページ", () => {
  it("ja.guide.pages のページごとに本文とページローダがあり、余分な本文が無い", () => {
    for (const p of pages) {
      expect(existsSync(join(GUIDE_DIR, `${p.file}.txt`)), p.file).toBe(true);
      expect(existsSync(join(ROOT, "src", `${p.slug}.md.js`)), p.slug).toBe(true);
    }
    expect(readdirSync(GUIDE_DIR).sort()).toEqual(pages.map((p) => `${p.file}.txt`).sort());
    expect(pages[0]!.slug).toBe("guide");
    // ページローダが使い方のページ以外に無い（ja.guide.pages に足し忘れた src/guide-*.md.js）
    const loaders = readdirSync(join(ROOT, "src")).filter((f) => /^guide(-.+)?\.md\.js$/.test(f));
    expect(loaders.sort()).toEqual(pages.map((p) => `${p.slug}.md.js`).sort());
  });

  it("どのページにも見出しが 3 つ以上あり、行き先はページの中で重ならない", () => {
    for (const p of pages) {
      const hs = guideHeadings(bodies.get(p.slug)) as Array<{ level: number }>;
      expect(hs.filter((h) => h.level === 2).length, p.slug).toBeGreaterThanOrEqual(3);
      const ids = anchors.get(p.slug)!;
      expect(ids.length, p.slug).toBe(new Set(ids).size);
      // 見出しはすべて行き先つき（画面からの節のリンクと目次のため）
      const bare = bodies.get(p.slug)!.split("\n").filter((l) => /^#{2,3} /.test(l) && !/\{#[a-z0-9-]+\}$/.test(l));
      expect(bare, p.slug).toEqual([]);
    }
  });

  it("本文のリンクは、ある画面か、ある使い方のページの節を指す", () => {
    const appPages = new Set(readdirSync(join(ROOT, "src")).filter((f) => /\.md(\.js)?$/.test(f)).map((f) => f.replace(/\.md(\.js)?$/, "")));
    const bad: string[] = [];
    for (const p of pages) {
      for (const m of bodies.get(p.slug)!.matchAll(/\]\((\.\/[^)\s]*|#[^)\s]*)\)/g)) {
        const href = m[1]!;
        const [path, hash] = href.startsWith("#") ? [p.slug, href.slice(1)] : [href.slice(2).split("#")[0]!, href.split("#")[1]];
        const page = path === "" ? "index" : path.split("?")[0]!;
        if (!appPages.has(page)) bad.push(`${p.slug}: ${href}（画面が無い）`);
        else if (hash && !anchors.has(page)) bad.push(`${p.slug}: ${href}（使い方のページではないのに節を指している）`);
        else if (hash && !anchors.get(page)!.includes(hash)) bad.push(`${p.slug}: ${href}（節が無い）`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("画面の「?」から使い方へのリンク", () => {
  it("行き先はすべて使い方の本文にある", () => {
    const targets = [
      ...Object.values(GUIDE_LINKS as Record<string, Record<string, string>>).flatMap((m) => Object.values(m)),
      ...Object.values(DIALOG_GUIDE as Record<string, Record<string, string>>).flatMap((m) => Object.values(m)),
    ];
    expect(targets.filter((t) => !exists(t))).toEqual([]);
  });

  it("上部の画面・⋯ の画面・設定・詳細画面には、ページの「?」の行き先がある（使い方そのものは除く）", () => {
    const { NAV, TOOLS, MORE } = navItems(T);
    const paths = new Set<string>(HEADER_PAGES);
    for (const item of [...NAV, ...TOOLS, ...MORE] as Array<{ path: string; match?: string[] }>) for (const p of [item.path, ...(item.match ?? [])]) paths.add(p);
    paths.delete("/index"); // 全体（"/"）の別名
    const missing = [...paths].filter((p) => !(p === "/guide" || p.startsWith("/guide-")) && !(GUIDE_LINKS as Record<string, Record<string, string>>)[p]?.[""]);
    expect(missing).toEqual([]);
  });

  it("マスタ編集のタブ・ダイアログには、それぞれの節の行き先がある", () => {
    for (const [id, def] of Object.entries(MASTER_FILES)) {
      if (id === "assignments" || id === "outside") continue; // リソース計画の画面で編集する
      expect(guideHref(def.label, "/masters"), def.label).not.toBe(guideHref(null, "/masters"));
      expect(dialogGuideKey(id, "add", null), id).toMatch(/^#guide-/);
    }
  });

  it("パスの読み方と、使い方の中ではリンクを付けないこと", () => {
    expect(currentGuidePath("/")).toBe("/");
    expect(currentGuidePath("/index.html")).toBe("/");
    expect(currentGuidePath("/sub/plan.html")).toBe("/plan");
    // サブフォルダに置いたトップ（GitLab Pages の /<プロジェクト>/）も全体サマリー
    expect(currentGuidePath("/yojitsu-navi/")).toBe("/");
    expect(guideHref(null, "/yojitsu-navi/")).toBe("./guide-screens#summary");
    expect(currentGuidePath("/yojitsu-navi/teams")).toBe("/teams");
    expect(guideHref(null, "/plan")).toBe("./guide-plan#about");
    expect(guideHref("今月の進捗（12月・速報）", "/team")).toBe("./guide-screens#summary");
    expect(guideHref("見出しの無いもの", "/members")).toBe("./guide-screens#members");
    expect(guideHref("#guide-masters#member-add", "/masters")).toBe("./guide-masters#member-add");
    expect(guideHref(null, "/guide-plan")).toBeNull();
    expect(guideHref(null, "/guide")).toBeNull();
  });
});

describe("画面で行える操作が、使い方に書いてある", () => {
  /** 画面の部品・ページで使っている文言の名前（使っていない古い文言は対象にしない） */
  const srcText = [
    ...readdirSync(join(ROOT, "src", "components")).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(ROOT, "src", "components", f), "utf-8")),
    ...readdirSync(join(ROOT, "src")).filter((f) => f.endsWith(".md")).map((f) => readFileSync(join(ROOT, "src", f), "utf-8")),
  ].join("\n");
  const usedKeys = new Set([...srcText.matchAll(/\.(\w+)\b/g)].map((m) => m[1]!));
  /** 画面の言葉から、使い方で探す部分（合計の上限は 1.0、ほかの差し込み口・括弧の補足・記号は除く） */
  const core = (label: string) => label.replace("{cap}", "1.0").replace(/\{[^}]*\}/g, "").replace(/[（(].*$/, "").replace(/[›↗⤓⤢✓]/g, "").trim();
  /** 使い方の本文の {project} などは既定の呼び名で読む */
  const labels = T.rules.defaultLabels as Record<string, string>;
  const guideText = allText.replace(/\{(\w+)\}/g, (w, k) => labels[k] ?? w);
  const ops: string[] = [
    // 新しく足す・変える（画面で使っている「＋ 」で始まるボタンの言葉はすべて。凡例の「＋ 加入」は操作ではないので除く）
    ...(function collect(o: unknown, key: string): string[] {
      if (typeof o === "string") return o.startsWith("＋ ") && key !== "legendJoined" && usedKeys.has(key) ? [o] : [];
      if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => collect(v, k));
      return [];
    })(T, ""),
    // 表・グラフ・表示条件
    T.table.exportButton, T.table.columnsButton, T.table.columnsReset, T.table.filterClearAll, T.table.showAll, T.table.filterMin, T.table.filterMax, T.table.filterFrom, T.table.filterTo,
    T.filters.outsideInclude, ...Object.values(T.filters.presets).filter((v) => !String(v).includes("{")),
    T.charts?.zoom ?? "拡大",
    // 一覧・詳細
    T.members.chipShowLeft, T.contracts.chipDeficit, T.contracts.chipOver, T.contracts.chipPrelim, T.contracts.chipEnding, T.contracts.chipOutside,
    T.contracts.timeline.groupLabel, T.contracts.timeline.sortLabel, T.orgChart.colorPlan, T.orgChart.colorGap, T.orgChart.colorKind,
    T.notices.copy, T.notices.toEntry, T.notices.toDataCheck,
    // リソース計画
    T.plan.fitLabel, T.plan.future.title, T.plan.future.selectAll, T.plan.future.apply, T.plan.scopeMonth, T.plan.scopeAfter, T.plan.apply, T.plan.emptyChip, T.plan.chartModePm, T.plan.chartModeAmount,
    T.planEdit.expandAll, T.planEdit.histToggle, T.planEdit.scopeEnd, T.planEdit.scopeUntil,
    // マスタ編集
    T.masters.edit, T.masters.revert, T.masters.deleteKind, T.masters.undoDelete, T.masters.onlyChanged, T.masters.restoreDraft, T.masters.discardDraft, T.masters.discardAllButton,
    T.masters.keepMine, T.masters.keepTheirs, T.masters.saveMr, T.masters.backToInput, T.masters.apply, T.masters.confirm, T.masters.add, T.masters.officialPickLabel, T.masters.officialPickManual, T.masters.discard, T.masters.keepEditing, ...Object.values(T.masters.unsetFilters),
    T.csvEdit.modeTable, T.csvEdit.modeCsv, T.csvEdit.apply, T.csvEdit.reset, T.masters.statusActive, "一時不在", "終了",
    // 申請・承認
    T.mr.refresh, T.mr.showChanges, T.mr.merge, T.mr.confirmMerge, T.mr.close, T.mr.confirmClose, T.mr.remake, T.mr.keepThisMr, T.mr.keepLatest, T.mr.unfoldList,
    // 設定
    T.settings.tokenCreate, T.settings.tokenSave, T.settings.check, T.settings.tokenClear, T.settings.remember, T.settings.theme, T.settings.accent, T.settings.textSize,
  ].map((x) => String(x));

  it.each([...new Set(ops)].map((o): [string, string] => [core(o), o]).filter(([c]) => c.length > 0))("「%s」", (c) => {
    expect(guideText.includes(c), `使い方に「${c}」の説明がありません（src/i18n/guide/*.txt に手順を書いてください）`).toBe(true);
  });
});
