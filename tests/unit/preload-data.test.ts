/**
 * 開いてすぐ読むデータの先読みの指定（scripts/lib/preload-data.ts、SPEC §203）
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addDataPreloads, isEagerData, preloadData } from "../../scripts/lib/preload-data.js";

const reg = (name: string, hash = "0a1b2c3d") =>
  `registerFile("./data/${name}", {"name":"./data/${name}","mimeType":"application/json","path":"./_file/data/${name.replace(/\.json$/, "")}.${hash}.json","lastModified":1,"size":2});`;
const page = (files: string[]) =>
  `<!DOCTYPE html><head>\n<link rel="stylesheet" href="./_import/style.css">\n<link rel="modulepreload" href="./_observablehq/client.js">\n<link rel="modulepreload" href="./_import/bundle/x.js">\n</head><body><script type="module">\n${files.map((f) => reg(f)).join("\n")}\n</script></body>`;
const preloads = (html: string) => [...html.matchAll(/<link rel="preload" as="fetch" crossorigin href="([^"]+)">/g)].map((m) => m[1]);

describe("addDataPreloads", () => {
  it("開いてすぐ読むデータだけを、部品の読み込みの指定の前に足す", () => {
    const html = page(["daily-history.json", "daily.json", "model.json"]);
    const next = addDataPreloads(html, "index.html");
    expect(preloads(next)).toEqual(["./_file/data/daily.0a1b2c3d.json", "./_file/data/model.0a1b2c3d.json"]);
    expect(next.indexOf('rel="preload" as="fetch"')).toBeLessThan(next.indexOf('rel="modulepreload"'));
    expect(next.indexOf('rel="preload" as="fetch"')).toBeGreaterThan(next.indexOf('rel="stylesheet"'));
    // 足した行のほかは変えない
    expect(next.replace(/<link rel="preload" as="fetch"[^>]*>\n/g, "")).toBe(html);
  });

  it("ページによって読まないデータは、読むページにだけ足す", () => {
    const files = ["model.json", "member-months.json", "work-hours.json", "member-days.json", "member-ids.json"];
    expect(preloads(addDataPreloads(page(files), "member.html"))).toEqual(["./_file/data/model.0a1b2c3d.json", "./_file/data/member-ids.0a1b2c3d.json"]);
    expect(preloads(addDataPreloads(page(files), "members.html"))).toContain("./_file/data/member-months.0a1b2c3d.json");
    expect(preloads(addDataPreloads(page(files), "workload.html"))).toContain("./_file/data/work-hours.0a1b2c3d.json");
    expect(isEagerData("members.html", "member-months.json")).toBe(true);
    expect(isEagerData("teams.html", "member-months.json")).toBe(false);
    expect(isEagerData("team.html", "member-months.json")).toBe(false);
    expect(isEagerData("index.html", "daily-history.json")).toBe(false);
  });

  it("知らないページ・知らないデータには足さない（足すまで今までどおり）", () => {
    const html = page(["new-data.json", "work-hours.json"]);
    expect(addDataPreloads(html, "new-page.html")).toBe(html);
  });

  it("2 回呼んでも同じ・足す場所が無ければそのまま・同じファイルは 1 回", () => {
    const once = addDataPreloads(page(["model.json", "model.json"]), "index.html");
    expect(preloads(once)).toHaveLength(1);
    expect(addDataPreloads(once, "index.html")).toBe(once);
    const noModule = `<head></head><script>${reg("model.json")}</script>`;
    expect(addDataPreloads(noModule, "index.html")).toBe(noModule);
  });

  it("属性に入れられない文字のパスは足さない", () => {
    const html = page(["model.json"]).replace("./_file/data/model.0a1b2c3d.json", './_file/data/mo\\"del.json');
    expect(preloads(addDataPreloads(html, "index.html"))).toEqual([]);
  });
});

describe("preloadData", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("dist の直下のページを書き換え、足したページ数を返す", () => {
    dir = mkdtempSync(join(tmpdir(), "yn-preload-"));
    writeFileSync(join(dir, "index.html"), page(["model.json"]));
    writeFileSync(join(dir, "404.html"), "<head></head>");
    writeFileSync(join(dir, "note.txt"), reg("model.json"));
    expect(preloadData(dir)).toBe(1);
    expect(preloads(readFileSync(join(dir, "index.html"), "utf-8"))).toEqual(["./_file/data/model.0a1b2c3d.json"]);
    expect(preloadData(dir)).toBe(0);
  });
});
