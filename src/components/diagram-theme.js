// 図（Mermaid）の色・文字をアプリのテーマから作る（SPEC §170）。Framework に依存しない（単体テストで読む）。
// 描くのは diagrams.js

/** CSS の色（color-mix なども）を #rrggbb にする（Mermaid は rgb・16 進しか読めない） */
function hexOf(css, ctx) {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** 今のテーマの色・文字（アプリの CSS の値。不透明の面に重ねた色にする） */
export function themeOf(doc = document) {
  const root = doc.documentElement;
  const cs = getComputedStyle(root);
  const v = (name) => cs.getPropertyValue(name).trim();
  const canvas = doc.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  // 半透明の色（線・面）はカードの面に重ねた色にする
  const card = hexOf(v("--yn-card") || "#fff", ctx);
  const over = (css) => {
    ctx.fillStyle = card;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
  };
  const fs = Number.parseFloat(v("--yn-fs")) || 1;
  return {
    dark: root.dataset.theme === "dark",
    card,
    text: hexOf(v("--yn-text-1"), ctx),
    text2: hexOf(v("--yn-text-2"), ctx),
    accent: hexOf(v("--yn-accent"), ctx),
    accentBg: over(`color-mix(in srgb, ${v("--yn-accent")} 14%, ${card})`),
    wash: over(v("--yn-wash-strong") || "rgba(0,0,0,.08)"),
    washLight: over(v("--yn-wash") || "rgba(0,0,0,.04)"),
    line: over(v("--yn-hairline-strong") || "rgba(0,0,0,.18)"),
    font: v("--sans-serif") || "sans-serif",
    fontSize: `${Math.round(14 * fs)}px`,
  };
}

/** Mermaid の設定（テーマの色を base テーマの変数に当てる） */
export function mermaidConfig(t) {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    darkMode: t.dark,
    fontFamily: t.font,
    flowchart: { htmlLabels: true, useMaxWidth: true, padding: 10, wrappingWidth: 320 },
    sequence: { useMaxWidth: true, mirrorActors: false },
    themeVariables: {
      darkMode: t.dark,
      fontFamily: t.font,
      fontSize: t.fontSize,
      background: t.card,
      mainBkg: t.accentBg,
      primaryColor: t.accentBg,
      primaryTextColor: t.text,
      primaryBorderColor: t.accent,
      secondaryColor: t.wash,
      secondaryTextColor: t.text,
      secondaryBorderColor: t.line,
      tertiaryColor: t.card,
      tertiaryTextColor: t.text,
      tertiaryBorderColor: t.line,
      lineColor: t.text2,
      textColor: t.text,
      nodeTextColor: t.text,
      edgeLabelBackground: t.card,
      clusterBkg: t.washLight,
      clusterBorder: t.line,
      titleColor: t.text,
      noteBkgColor: t.wash,
      noteTextColor: t.text,
      noteBorderColor: t.line,
      actorBkg: t.accentBg,
      actorBorder: t.accent,
      actorTextColor: t.text,
      actorLineColor: t.line,
      signalColor: t.text2,
      signalTextColor: t.text,
      labelBoxBkgColor: t.wash,
      labelBoxBorderColor: t.line,
      labelTextColor: t.text,
      loopTextColor: t.text,
      activationBkgColor: t.wash,
      activationBorderColor: t.line,
      sequenceNumberColor: t.card,
      stateBkg: t.accentBg,
      stateLabelColor: t.text,
      transitionColor: t.text2,
      transitionLabelColor: t.text,
      labelColor: t.text,
    },
  };
}
