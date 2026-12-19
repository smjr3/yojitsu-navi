/**
 * ヘッダーの全体検索（SPEC §201）
 *  - 期間・チームの絞り込みに関係なく、案件・顧客・メンバー・チームを名前で探して詳細画面へ移る
 *  - ヘッダーの虫めがねのボタン、または「/」（Ctrl+K・⌘K）で開く。一覧は data/search.json（固定のパス）
 *  - 契約の終わった案件・開始前の案件・終了した人・一時不在の人には印を付ける（「今日」＝閲覧者の日本時間）
 *
 * observablehq.config.js が searchScript() の文字列を全ページの <head> に埋め込む。
 * runGlobalSearch はその場で文字列化して実行するので、外の変数・import を参照しないこと（my-hours.js と同じ）。
 */

/**
 * @param {{ labels: Record<string, string>, limit: number }} cfg
 * @param {Window} w
 */
export function runGlobalSearch(cfg, w) {
  var doc = w.document;
  var L = cfg.labels;
  var LIMIT = cfg.limit || 8;
  var dataPromise = null;
  var dialog = null;
  var input = null;
  var list = null;
  var status = null;
  var items = [];
  var active = -1;
  var composing = false;

  function data() {
    if (dataPromise) return dataPromise;
    var urls = [new w.URL("data/search.json", w.location.href).href, new w.URL("_file/data/search.json", w.location.href).href];
    function next(i) {
      if (i >= urls.length) return Promise.resolve(null);
      return w.fetch(urls[i], { cache: "no-cache" }).then(function (r) {
        return r.ok ? r.json() : r.status === 404 ? next(i + 1) : null;
      });
    }
    dataPromise = next(0)
      .then(function (d) {
        if (!d) dataPromise = null;
        return d ? prepare(d) : null;
      })
      .catch(function () {
        dataPromise = null;
        return null;
      });
    return dataPromise;
  }
  // 照合用の文字: NFKC・小文字。空白は「ある形」と「詰めた形」の両方で当てる（姓名の間の空白の有無を問わない）
  function norm(s) {
    return String(s == null ? "" : s)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\u3000]+/g, " ")
      .trim();
  }
  function hay(parts) {
    var t = norm(parts.join(" "));
    return { t: t, flat: t.replace(/ /g, "") };
  }
  function prepare(d) {
    var c = (d.contracts || []).map(function (x) {
      return { kind: "contract", x: x, h: hay([x.project, x.customer]), name: norm(x.project) };
    });
    var cu = (d.customers || []).map(function (x) {
      return { kind: "customer", x: x, h: hay([x.name]), name: norm(x.name) };
    });
    var m = (d.members || []).map(function (x) {
      return { kind: "member", x: x, h: hay([x.name, x.id]), name: norm(x.name) };
    });
    var t = (d.teams || []).map(function (x) {
      return { kind: "team", x: x, h: hay([x.name, x.path]), name: norm(x.name) };
    });
    return { groups: [["contract", c], ["customer", cu], ["member", m], ["team", t]] };
  }
  function hit(h, terms) {
    for (var i = 0; i < terms.length; i++) if (h.t.indexOf(terms[i]) < 0 && h.flat.indexOf(terms[i]) < 0) return false;
    return true;
  }
  // 名前が同じ・名前の先頭で当たるものを上に、契約の終わった案件・不在の人は下に。同じなら一覧の順（出力の順）のまま
  function rank(e, q, day) {
    var flat = e.name.replace(/ /g, "");
    var r = flat === q ? 0 : flat.indexOf(q) === 0 ? 1 : 2;
    var x = e.x;
    var away = e.kind === "contract" ? (x.to && x.to < day) || (x.from && x.from > day) : e.kind === "member" ? !!(x.leave && x.leaveFrom && x.leaveFrom <= day) : false;
    return r + (away ? 3 : 0);
  }
  function today() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }
  function ym(d) {
    return L.month.replace("{y}", d.slice(0, 4)).replace("{m}", String(Number(d.slice(5, 7))));
  }
  function el(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function chip(text) {
    return el("span", "yn-chip yn-chip-neutral yn-gs-chip", text);
  }
  function rowOf(e, day) {
    var x = e.x;
    var a = el("a", "yn-gs-item");
    var main = el("span", "yn-gs-main");
    var sub = el("span", "yn-gs-sub");
    var marks = [];
    if (e.kind === "contract") {
      a.href = "./contract?id=" + encodeURIComponent(x.id);
      main.textContent = x.project || x.customer;
      // 更新前後の同じ名前の案件を見分けられるよう、期間を添える
      var span = x.from && x.to ? L.period.replace("{from}", ym(x.from)).replace("{to}", ym(x.to)) : "";
      sub.textContent = [x.customer, span, x.team].filter(Boolean).join(" ・ ");
      if (x.to && x.to < day) marks.push(L.ended);
      else if (x.from && x.from > day) marks.push(L.notStarted);
    } else if (e.kind === "customer") {
      a.href = "./customer?key=" + encodeURIComponent(x.key);
      main.textContent = x.name;
      sub.textContent = L.contractCount.replace("{n}", String(x.n));
    } else if (e.kind === "member") {
      a.href = "./member?id=" + encodeURIComponent(x.id);
      main.textContent = x.name;
      sub.textContent = x.team || x.org || "";
      if (x.leave && x.leaveFrom && x.leaveFrom <= day) marks.push(x.leave === "temporary" ? L.temporary : L.left);
    } else {
      a.href = "./team?id=" + encodeURIComponent(x.id);
      main.textContent = x.name;
      sub.textContent = x.path || "";
    }
    a.appendChild(main);
    for (var i = 0; i < marks.length; i++) main.appendChild(chip(marks[i]));
    if (sub.textContent) a.appendChild(sub);
    a.setAttribute("role", "option");
    a.tabIndex = -1;
    return a;
  }
  // 一覧の画面で続きを探す（案件・顧客・メンバーは一覧に検索欄がある）
  function moreHref(kind, q) {
    var enc = encodeURIComponent(q);
    if (kind === "contract") return "./contracts?view=table&f=outside&q=" + enc;
    if (kind === "customer") return "./customers?f=outside&q=" + enc;
    if (kind === "member") return "./members?q=" + enc;
    return "";
  }
  function render() {
    var raw = input.value;
    var q = norm(raw);
    list.replaceChildren();
    items = [];
    active = -1;
    if (!q) {
      status.textContent = "";
      list.hidden = true;
      return;
    }
    data().then(function (d) {
      if (input.value !== raw) return;
      list.replaceChildren();
      items = [];
      if (!d) {
        status.textContent = L.loadError;
        list.hidden = true;
        return;
      }
      var terms = q.split(" ");
      var flatQ = q.replace(/ /g, "");
      var day = today();
      var total = 0;
      for (var g = 0; g < d.groups.length; g++) {
        var kind = d.groups[g][0];
        var hits = [];
        var rows = d.groups[g][1];
        for (var i = 0; i < rows.length; i++) if (hit(rows[i].h, terms)) hits.push({ e: rows[i], r: rank(rows[i], flatQ, day), i: i });
        if (hits.length === 0) continue;
        hits.sort(function (a, b) {
          return a.r - b.r || a.i - b.i;
        });
        total += hits.length;
        var sec = el("div", "yn-gs-group");
        sec.setAttribute("role", "group");
        var head = el("div", "yn-gs-head", L["group_" + kind] + " " + hits.length);
        head.id = "yn-gs-h-" + kind;
        sec.setAttribute("aria-labelledby", head.id);
        sec.appendChild(head);
        for (var k = 0; k < Math.min(LIMIT, hits.length); k++) {
          var a = rowOf(hits[k].e, day);
          a.id = "yn-gs-o-" + items.length;
          items.push(a);
          sec.appendChild(a);
        }
        var mh = hits.length > LIMIT ? moreHref(kind, raw.trim()) : "";
        if (mh) {
          var more = el("a", "yn-gs-more", L.more.replace("{n}", String(hits.length - LIMIT)));
          more.href = mh;
          more.setAttribute("role", "option");
          more.tabIndex = -1;
          more.id = "yn-gs-o-" + items.length;
          items.push(more);
          sec.appendChild(more);
        } else if (hits.length > LIMIT) {
          sec.appendChild(el("div", "yn-gs-rest", L.rest.replace("{n}", String(hits.length - LIMIT))));
        }
        list.appendChild(sec);
      }
      list.hidden = total === 0;
      status.textContent = total === 0 ? L.none : L.count.replace("{n}", String(total));
      if (items.length > 0) move(0);
    });
  }
  function move(i) {
    if (items.length === 0) return;
    if (active >= 0 && items[active]) items[active].removeAttribute("aria-selected");
    active = (i + items.length) % items.length;
    var a = items[active];
    a.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", a.id);
    a.scrollIntoView({ block: "nearest" });
  }
  function build() {
    dialog = el("dialog", "yn-gs");
    dialog.setAttribute("aria-label", L.title);
    var form = el("div", "yn-gs-box");
    var row = el("div", "yn-gs-row");
    input = el("input", "yn-input yn-gs-input");
    input.type = "text";
    input.enterKeyHint = "search";
    input.setAttribute("aria-label", L.inputLabel);
    input.placeholder = L.placeholder;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", "yn-gs-list");
    input.setAttribute("aria-autocomplete", "list");
    input.autocomplete = "off";
    input.spellcheck = false;
    var close = el("button", "yn-btn yn-btn-sm yn-gs-close", L.close);
    close.type = "button";
    close.addEventListener("click", function () {
      dialog.close();
    });
    row.appendChild(input);
    row.appendChild(close);
    status = el("p", "yn-gs-status");
    status.setAttribute("role", "status");
    list = el("div", "yn-gs-list");
    list.id = "yn-gs-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", L.resultsLabel);
    list.hidden = true;
    form.appendChild(row);
    form.appendChild(status);
    form.appendChild(list);
    dialog.appendChild(form);
    // 枠の外（背景）を押したら閉じる
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) dialog.close();
    });
    // IME の変換中は絞り込まない（変換を確定したときに絞り込む）
    input.addEventListener("compositionstart", function () {
      composing = true;
    });
    input.addEventListener("compositionend", function () {
      composing = false;
      render();
    });
    input.addEventListener("input", function () {
      if (!composing) render();
    });
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || composing) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        move(active + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        move(active - 1);
      } else if (e.key === "Enter" && active >= 0 && items[active]) {
        e.preventDefault();
        var a = items[active];
        if (e.ctrlKey || e.metaKey) w.open(a.href, "_blank", "noopener");
        else w.location.href = a.href;
      }
    });
    list.addEventListener("mousemove", function (e) {
      var a = e.target instanceof Element ? e.target.closest("a") : null;
      var i = a ? items.indexOf(a) : -1;
      if (i >= 0 && i !== active) move(i);
    });
    doc.body.appendChild(dialog);
  }
  function open() {
    if (!dialog) build();
    if (dialog.open) {
      input.focus();
      return;
    }
    data();
    dialog.showModal();
    input.focus();
    input.select();
    if (input.value) render();
  }
  function editable(t) {
    if (!(t instanceof Element)) return false;
    return !!t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
  }
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.isComposing) return;
    var k = e.key;
    var slash = k === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target);
    var ctrlK = (k === "k" || k === "K") && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (!slash && !ctrlK) return;
    // ほかのダイアログが開いているあいだは開かない（入力中の内容を隠さない）
    var other = doc.querySelector("dialog[open]");
    if (other && other !== dialog) return;
    e.preventDefault();
    open();
  });
  function attach() {
    var btn = doc.querySelector(".yn-search-btn");
    if (!btn) return;
    btn.addEventListener("click", open);
    // 押す前に一覧を取り始める（押してから待たない）
    btn.addEventListener("pointerenter", data, { once: true });
    btn.addEventListener("focus", data, { once: true });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", attach);
  else attach();
}

/** <head> に埋め込むスクリプト */
export function searchScript(labels) {
  return `(${runGlobalSearch.toString()})(${JSON.stringify({ labels: labels, limit: 8 }).replace(/</g, "\\u003c")}, window);`;
}
