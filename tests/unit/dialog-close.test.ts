/**
 * ダイアログを閉じたあとの片付けは onDialogClose()（src/components/dom.js）で付ける（SPEC §176）。
 * close イベントは閉じた後に遅れて届くので、直接 addEventListener("close") で片付けると、
 * その間に開き直した中身を消してしまう（Esc の直後のキーで開いたリソース計画の編集欄が空になった）
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname, "..", "..", "src", "components");

describe("ダイアログの close の片付け", () => {
  it("dom.js 以外で close イベントに直接つながない", () => {
    const found = readdirSync(DIR)
      .filter((f) => f.endsWith(".js") && f !== "dom.js")
      .sort()
      .filter((f) => /addEventListener\(\s*["']close["']/.test(readFileSync(join(DIR, f), "utf8")));
    expect(found).toEqual([]);
  });
});
