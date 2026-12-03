/**
 * リソース計画のセル（SPEC §31.4）の吹き出しと、その場で修正する小さな編集欄の置き場所
 *
 *   planCellTooltip() → { el, show(anchor, content), hide() }
 *   planCellEditor() → { el, open(anchor, content, { onClose }), close() }
 *
 * どちらも position: fixed。セルの下に出し、入らなければ上、どちらにも入らなければ画面内に収める。
 * 中身（内訳・入力欄）は masters.js が作る。ここは出し入れと位置だけ。
 */
import { html } from "htl";
import { onDialogClose } from "./dom.js";

/** anchor の下（入らなければ上）に el を置く。横は画面内に収める */
export function placeNear(el, anchor, { width = 320, gap = 6, margin = 8 } = {}) {
  const r = anchor.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const w = Math.min(width, vw - margin * 2);
  el.style.width = `${w}px`;
  el.style.left = `${Math.max(margin, Math.min(r.left + r.width / 2 - w / 2, vw - w - margin))}px`;
  const h = el.offsetHeight;
  const below = r.bottom + gap;
  const above = r.top - gap - h;
  const top = below + h <= vh - margin ? below : above >= margin ? above : vh - margin - h;
  // 画面の高さが変わってセルが画面外に出たとき（下にも上にも入らないとき）も、必ず画面内に収める
  el.style.top = `${Math.max(margin, Math.min(top, vh - margin - h))}px`;
}

export function planCellTooltip() {
  const el = html`<div class="yn-plan-tip" role="tooltip" id="yn-plan-tip" hidden></div>`;
  let anchor = null;
  const onScroll = () => hide();
  function show(a, content, width = 300) {
    anchor = a;
    el.replaceChildren(content);
    el.hidden = false;
    placeNear(el, a, { width });
    a.setAttribute("aria-describedby", "yn-plan-tip");
    addEventListener("scroll", onScroll, { passive: true, capture: true });
  }
  function hide() {
    el.hidden = true;
    anchor?.removeAttribute("aria-describedby");
    anchor = null;
    removeEventListener("scroll", onScroll, { capture: true });
  }
  return { el, show, hide };
}

export function planCellEditor() {
  // showModal でフォーカスを閉じ込め、Esc で閉じる。背景は透明（外側のクリックで閉じる）
  const el = html`<dialog class="yn-plan-pop" aria-labelledby="yn-plan-pop-title"></dialog>`;
  let anchor = null;
  let onClose = null;
  const isSheet = () => document.documentElement.clientWidth < 640;
  // 狭い画面は画面下に寄せたシート（CSS）。広い画面はセルの近く。
  // 開いたまま画面幅が変わったとき（回転・ウィンドウの縮小）も、広い画面で付けた位置を外してシートに戻す
  const place = () => {
    if (!anchor || !el.open) return;
    if (isSheet()) {
      el.style.removeProperty("left");
      el.style.removeProperty("top");
      el.style.removeProperty("width");
    } else placeNear(el, anchor, { width: 380 });
  };
  const reposition = place;
  el.addEventListener("click", (ev) => {
    if (ev.target === el) el.close();
  });
  onDialogClose(el, () => {
    removeEventListener("resize", reposition);
    const cb = onClose;
    onClose = null;
    anchor = null;
    el.replaceChildren();
    cb?.();
  });
  function open(a, content, opts = {}) {
    anchor = a;
    onClose = opts.onClose ?? null;
    el.replaceChildren(content);
    if (!el.open) el.showModal();
    place();
    addEventListener("resize", reposition);
  }
  /** 中身の高さが変わったとき（注記を出したときなど）に置き直す */
  function refresh() {
    reposition();
  }
  return { el, open, close: () => el.open && el.close(), refresh };
}

/**
 * セルにマウスを載せたときの 2 つのボタン（§173）: 「編集」（クリックと同じ）と「合計 1.0 に」（ワンクリック調整）。
 * 表全体で 1 つだけ作り、載せたセルの上（吹き出しが上なら下）に重ねる。セルとボタンの間を動く間は消さない。
 * マウス・ペンだけ（指で触れたときは出さない。編集欄の中の同じボタンを使う）
 */
export function planCellActions() {
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "yn-btn yn-btn-sm yn-plan-acts-edit";
  const fit = document.createElement("button");
  fit.type = "button";
  fit.className = "yn-btn yn-btn-sm yn-plan-acts-fit";
  const el = document.createElement("div");
  el.className = "yn-plan-acts";
  el.hidden = true;
  el.append(edit, fit);
  let anchor = null;
  let handlers = null;
  let timer = 0;
  const onScroll = () => hide();
  function show(a, { editLabel, editAria, fitLabel, fitAria, fitDisabled, onEdit, onFit, below = false }) {
    clearTimeout(timer);
    anchor = a;
    handlers = { onEdit, onFit };
    edit.textContent = editLabel;
    edit.setAttribute("aria-label", editAria);
    fit.textContent = fitLabel;
    fit.setAttribute("aria-label", fitAria);
    fit.disabled = !!fitDisabled;
    el.hidden = false;
    const r = a.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    el.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - w / 2, vw - w - 4))}px`;
    const top = below || r.top - h < 4 ? r.bottom : r.top - h;
    el.style.top = `${top}px`;
    addEventListener("scroll", onScroll, { passive: true, capture: true });
  }
  function hide() {
    clearTimeout(timer);
    el.hidden = true;
    anchor = null;
    handlers = null;
    removeEventListener("scroll", onScroll, { capture: true });
  }
  /** セルから外れたとき: ボタンへ移る間（少しの間）は待つ */
  function leaveSoon() {
    clearTimeout(timer);
    timer = setTimeout(hide, 150);
  }
  el.addEventListener("pointerenter", () => clearTimeout(timer));
  el.addEventListener("pointerleave", (ev) => {
    if (anchor && ev.relatedTarget && anchor.contains(ev.relatedTarget)) return;
    leaveSoon();
  });
  edit.addEventListener("click", () => {
    const h = handlers;
    hide();
    h?.onEdit();
  });
  fit.addEventListener("click", () => {
    const h = handlers;
    hide();
    h?.onFit();
  });
  return { el, show, hide, leaveSoon, isFor: (a) => anchor === a && !el.hidden };
}
