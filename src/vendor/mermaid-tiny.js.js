// 図の部品（@mermaid-js/tiny）をモジュールの形にして出すローダ（SPEC §170）。
// 配布物はブラウザの <script> 向け（最後の行で globalThis.mermaid に入れる）で、そのまま import するとモジュールの中で動かないため、
// 最後の行を export default に置き換える。中身は変えない
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const file = require.resolve("@mermaid-js/tiny");
const src = readFileSync(file, "utf-8");
const LAST = 'globalThis["mermaid"] = globalThis.__esbuild_esm_mermaid_nm["mermaid"].default;';
if (!src.includes(LAST)) throw new Error(`@mermaid-js/tiny の形が想定と違います（${file}）`);
process.stdout.write(src.replace(LAST, 'export default __esbuild_esm_mermaid_nm["mermaid"].default;'));
