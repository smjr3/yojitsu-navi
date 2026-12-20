/**
 * ヘッダーの全体検索（SPEC §201）
 *  - 期間・チームの絞り込みに関係なく、案件・顧客・メンバー・チームを名前で探して詳細画面へ移る
 *  - ヘッダーの検索欄（狭い画面は虫めがねのボタンで開くダイアログ）。「/」（Ctrl+K・⌘K）で欄へ。一覧は data/search.json（固定のパス）
 *  - 選んだ項目を検索の履歴として localStorage に残し、欄が空のときに最近の順で出す（§202）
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
  var HISTORY_KEY = "yojitsu-navi:search-history";
  var HISTORY_MAX = 8;
  var dataPromise = null;
  var dialog = null;
  /** 今使っている欄（ヘッダーの欄か、ダイアログの欄） */
  var ui = null;
  var inline = null;
  var dlgUi = null;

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
    a.dataset.kind = e.kind;
    a.dataset.main = main.textContent;
    a.appendChild(main);
    for (var i = 0; i < marks.length; i++) main.appendChild(chip(marks[i]));
    if (sub.textContent) a.appendChild(sub);
    a.setAttribute("role", "option");
    a.tabIndex = -1;
    return a;
  }
  // 検索の履歴: 選んだ項目（種類・行き先・表示名）を新しい順に。読めない・壊れた値は空として扱う
  function readHistory() {
    try {
      var v = JSON.parse(w.localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(v)
        ? v.filter(function (h) {
            return h && typeof h.href === "string" && typeof h.main === "string" && /^\.\/[a-z-]+(\.html)?\?/.test(h.href);
          })
        : [];
    } catch (e) {
      return [];
    }
  }
  function writeHistory(list) {
    try {
      if (list.length) w.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
      else w.localStorage.removeItem(HISTORY_KEY);
    } catch (e) {}
  }
  function remember(a) {
    var main = a.querySelector(".yn-gs-main");
    if (!main || a.classList.contains("yn-gs-more")) return;
    var href = a.getAttribute("href") || "";
    var entry = { kind: a.dataset.kind || "", href: href, main: a.dataset.main || main.textContent || "", sub: (a.querySelector(".yn-gs-sub") || {}).textContent || "" };
    writeHistory(
      [entry].concat(
        readHistory().filter(function (h) {
          return h.href !== href;
        }),
      ),
    );
  }
  /** 履歴から 1 件消して出し直す。keep は消したあとに選んでおく行（キーボードで続けて消せるように。-1 は選ばない） */
  function forget(u, href, keep) {
    writeHistory(
      readHistory().filter(function (h) {
        return h.href !== href;
      }),
    );
    renderHistory(u);
    u.input.focus();
    if (keep >= 0 && u.items.length) move(u, Math.min(keep, u.items.length - 1));
  }
  function historyRow(h) {
    var a = el("a", "yn-gs-item");
    a.href = h.href;
    a.dataset.kind = h.kind || "";
    a.dataset.main = h.main;
    var main = el("span", "yn-gs-main", h.main);
    var kind = L["group_" + h.kind];
    if (kind) main.appendChild(el("span", "yn-gs-kind", kind));
    a.appendChild(main);
    if (h.sub) a.appendChild(el("span", "yn-gs-sub", h.sub));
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
  function showList(u, on) {
    u.list.hidden = !on;
    u.input.setAttribute("aria-expanded", on ? "true" : "false");
    if (u.panel) u.panel.hidden = !on && !u.status.textContent;
  }
  function renderHistory(u) {
    var hs = readHistory();
    u.list.replaceChildren();
    u.items = [];
    u.active = -1;
    u.input.removeAttribute("aria-activedescendant");
    u.status.textContent = "";
    if (hs.length === 0) {
      showList(u, false);
      return;
    }
    var sec = el("div", "yn-gs-group");
    sec.setAttribute("role", "group");
    var headRow = el("div", "yn-gs-head yn-gs-head-row");
    var head = el("span", "", L.history);
    head.id = u.id + "-h-history";
    sec.setAttribute("aria-labelledby", head.id);
    var clear = el("button", "yn-btn-link yn-gs-clear", L.clearHistory);
    clear.type = "button";
    // 押してもフォーカスを欄に残す（欄から外れて一覧が閉じないように）
    clear.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    clear.addEventListener("click", function () {
      writeHistory([]);
      renderHistory(u);
      u.input.focus();
    });
    headRow.appendChild(head);
    headRow.appendChild(clear);
    sec.appendChild(headRow);
    for (var i = 0; i < hs.length; i++) {
      var a = historyRow(hs[i]);
      a.id = u.id + "-o-" + u.items.length;
      u.items.push(a);
      // 1 件ずつ消す ×（行の右。リンクの外に置く）
      var row = el("div", "yn-gs-hrow");
      var x = el("button", "yn-gs-del", "×");
      x.type = "button";
      x.tabIndex = -1;
      x.dataset.href = hs[i].href;
      x.setAttribute("aria-label", L.removeHistory.replace("{name}", hs[i].main));
      x.title = L.removeHistoryTitle;
      row.appendChild(a);
      row.appendChild(x);
      sec.appendChild(row);
    }
    sec.addEventListener("mousedown", function (e) {
      if (e.target instanceof Element && e.target.closest(".yn-gs-del")) e.preventDefault();
    });
    sec.addEventListener("click", function (e) {
      var b = e.target instanceof Element ? e.target.closest(".yn-gs-del") : null;
      if (b) forget(u, b.dataset.href, -1);
    });
    u.list.appendChild(sec);
    showList(u, true);
  }
  function render(u) {
    var raw = u.input.value;
    var q = norm(raw);
    if (!q) {
      renderHistory(u);
      return;
    }
    data().then(function (d) {
      if (u.input.value !== raw) return;
      // 読み込みを待つ間に欄を離れていたら、ヘッダーの一覧を勝手に開かない
      if (u.panel && !u.panel.parentNode.contains(doc.activeElement)) return;
      u.list.replaceChildren();
      u.items = [];
      u.active = -1;
      u.input.removeAttribute("aria-activedescendant");
      if (!d) {
        u.status.textContent = L.loadError;
        showList(u, false);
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
        head.id = u.id + "-h-" + kind;
        sec.setAttribute("aria-labelledby", head.id);
        sec.appendChild(head);
        for (var k = 0; k < Math.min(LIMIT, hits.length); k++) {
          var a = rowOf(hits[k].e, day);
          a.id = u.id + "-o-" + u.items.length;
          u.items.push(a);
          sec.appendChild(a);
        }
        var mh = hits.length > LIMIT ? moreHref(kind, raw.trim()) : "";
        if (mh) {
          var more = el("a", "yn-gs-more", L.more.replace("{n}", String(hits.length - LIMIT)));
          more.href = mh;
          more.setAttribute("role", "option");
          more.tabIndex = -1;
          more.id = u.id + "-o-" + u.items.length;
          u.items.push(more);
          sec.appendChild(more);
        } else if (hits.length > LIMIT) {
          sec.appendChild(el("div", "yn-gs-rest", L.rest.replace("{n}", String(hits.length - LIMIT))));
        }
        u.list.appendChild(sec);
      }
      u.status.textContent = total === 0 ? L.none : L.count.replace("{n}", String(total));
      showList(u, total > 0);
      if (u.items.length > 0) move(u, 0);
    });
  }
  function move(u, i) {
    if (u.items.length === 0) return;
    if (u.active >= 0 && u.items[u.active]) u.items[u.active].removeAttribute("aria-selected");
    u.active = (i + u.items.length) % u.items.length;
    var a = u.items[u.active];
    a.setAttribute("aria-selected", "true");
    u.input.setAttribute("aria-activedescendant", a.id);
    a.scrollIntoView({ block: "nearest" });
  }
  function go(a, newTab) {
    remember(a);
    if (newTab) w.open(a.href, "_blank", "noopener");
    else w.location.href = a.href;
  }
  /** 欄・一覧・件数をつなぐ（ヘッダーの欄とダイアログで共通）。onEscape: Esc で閉じる処理 */
  function wire(u, onEscape) {
    var composing = false;
    u.items = [];
    u.active = -1;
    // IME の変換中は絞り込まない（変換を確定したときに絞り込む）
    u.input.addEventListener("compositionstart", function () {
      composing = true;
    });
    u.input.addEventListener("compositionend", function () {
      composing = false;
      render(u);
    });
    u.input.addEventListener("input", function () {
      if (!composing) render(u);
    });
    u.input.addEventListener("keydown", function (e) {
      if (e.isComposing || composing) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (u.list.hidden) render(u);
        else move(u, u.active + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        move(u, u.active - 1);
      } else if (e.key === "Enter" && u.active >= 0 && u.items[u.active] && !u.list.hidden) {
        e.preventDefault();
        go(u.items[u.active], e.ctrlKey || e.metaKey);
      } else if (e.key === "Delete" && !u.input.value && u.active >= 0 && u.items[u.active] && !u.list.hidden) {
        // 欄が空（履歴を出している）ときだけ: 選んでいる履歴を消す
        e.preventDefault();
        forget(u, u.items[u.active].getAttribute("href"), u.active);
      } else if (e.key === "Escape" && onEscape) {
        e.preventDefault();
        onEscape();
      }
    });
    u.list.addEventListener("mousemove", function (e) {
      var a = e.target instanceof Element ? e.target.closest("a") : null;
      var i = a ? u.items.indexOf(a) : -1;
      if (i >= 0 && i !== u.active) move(u, i);
    });
    // 押した項目を履歴に残す（中クリック・Ctrl＋クリックで新しいタブに開いたときも）
    function onPick(e) {
      var a = e.target instanceof Element ? e.target.closest("a.yn-gs-item") : null;
      if (a) remember(a);
    }
    u.list.addEventListener("click", onPick);
    u.list.addEventListener("auxclick", onPick);
    // 項目を押すときに欄からフォーカスが外れて一覧が閉じないように
    u.list.addEventListener("mousedown", function (e) {
      if (e.target instanceof Element && e.target.closest("a")) e.preventDefault();
    });
  }
  function makeParts(id, input) {
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", id + "-list");
    input.setAttribute("aria-autocomplete", "list");
    input.autocomplete = "off";
    input.spellcheck = false;
    var status = el("p", "yn-gs-status");
    status.setAttribute("role", "status");
    var list = el("div", "yn-gs-list");
    list.id = id + "-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", L.resultsLabel);
    list.hidden = true;
    return { id: id, input: input, status: status, list: list, panel: null };
  }
  function buildDialog() {
    dialog = el("dialog", "yn-gs");
    dialog.setAttribute("aria-label", L.title);
    var form = el("div", "yn-gs-box");
    var row = el("div", "yn-gs-row");
    var input = el("input", "yn-input yn-gs-input");
    input.type = "text";
    input.enterKeyHint = "search";
    input.setAttribute("aria-label", L.inputLabel);
    input.placeholder = L.placeholder;
    var close = el("button", "yn-btn yn-btn-sm yn-gs-close", L.close);
    close.type = "button";
    close.addEventListener("click", function () {
      dialog.close();
    });
    row.appendChild(input);
    row.appendChild(close);
    dlgUi = makeParts("yn-gs", input);
    form.appendChild(row);
    form.appendChild(dlgUi.status);
    form.appendChild(dlgUi.list);
    dialog.appendChild(form);
    // 枠の外（背景）を押したら閉じる
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog) dialog.close();
    });
    wire(dlgUi, null);
    doc.body.appendChild(dialog);
  }
  function openDialog() {
    if (!dialog) buildDialog();
    ui = dlgUi;
    if (dialog.open) {
      dlgUi.input.focus();
      return;
    }
    data();
    dialog.showModal();
    dlgUi.input.focus();
    dlgUi.input.select();
    render(dlgUi);
  }
  /** ヘッダーの検索欄（広い画面）。押すと下に一覧を出す */
  function buildInline(box) {
    var input = box.querySelector("input");
    if (!input) return;
    inline = makeParts("yn-gsi", input);
    var panel = el("div", "yn-gs-pop");
    panel.hidden = true;
    panel.appendChild(inline.status);
    panel.appendChild(inline.list);
    inline.panel = panel;
    box.appendChild(panel);
    // 一覧の見出し・余白・スクロールバーを押しても欄のフォーカスを保つ（一覧が閉じない）
    panel.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    function close() {
      inline.list.hidden = true;
      inline.status.textContent = "";
      panel.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
    wire(inline, function () {
      if (!panel.hidden) close();
      else input.blur();
    });
    input.addEventListener("focus", function () {
      ui = inline;
      place(box, panel);
      data();
      render(inline);
    });
    // 欄と一覧の外へフォーカスが移ったら閉じる
    box.addEventListener("focusout", function (e) {
      if (!(e.relatedTarget instanceof Node) || !box.contains(e.relatedTarget)) close();
    });
    input.addEventListener("pointerenter", data, { once: true });
    w.addEventListener("resize", function () {
      if (!panel.hidden) place(box, panel);
    });
    fit(box);
  }
  /** 広げた欄と一覧が画面の左右にはみ出さないよう、幅とずらす量を決める（縮めた欄は右端から左へ広がる） */
  function place(box, panel) {
    var vw = doc.documentElement.clientWidth;
    var r = box.getBoundingClientRect();
    box.style.setProperty("--yn-sb-max", Math.max(120, Math.floor(r.right - 12)) + "px");
    var pw = Math.min(520, vw - 24);
    var want = r.left + r.width / 2 - pw / 2;
    var left = Math.max(12, Math.min(want, vw - 12 - pw));
    panel.style.setProperty("--yn-gs-shift", Math.round(left - want) + "px");
  }
  /**
   * ヘッダーに入りきらない幅（単位の切り替えがある画面の 1024〜1279px など）では、欄を虫めがねの大きさに縮め、押すと広がる。
   * 縮めた形と縮めない形でヘッダーの高さを測り比べる（同じフレームの中で戻すのでちらつかない）
   */
  function fit(box) {
    var bar = box.closest(".yn-topbar");
    var ref = doc.querySelector(".yn-more-btn");
    var tabs = doc.querySelector(".yn-tabs");
    function measure() {
      if (!bar || !ref || box.offsetParent === null) return;
      // 縮めたほうがヘッダーが低くなる（段が減る）か、右上のボタンが別の段に落ちる・タブが入りきらない（横にスクロールする）なら縮める
      box.classList.add("is-compact");
      var low = bar.offsetHeight;
      var tabsFit = tabs ? tabs.scrollWidth - tabs.clientWidth : 0;
      box.classList.remove("is-compact");
      var wrapped = Math.abs(box.getBoundingClientRect().top - ref.getBoundingClientRect().top) > 8;
      var squeezed = tabs ? tabs.scrollWidth - tabs.clientWidth > tabsFit + 2 : false;
      box.classList.toggle("is-compact", wrapped || squeezed || bar.offsetHeight > low);
    }
    var queued = false;
    function later() {
      if (queued) return;
      queued = true;
      w.requestAnimationFrame(function () {
        queued = false;
        measure();
      });
    }
    measure();
    w.addEventListener("resize", later);
    // 単位の切り替えは後から差し込まれる
    var slot = doc.getElementById("yn-unit-slot");
    if (slot && w.MutationObserver) new w.MutationObserver(later).observe(slot, { childList: true, subtree: true });
    // 「今月の残り」・ベルも読み込みのあとで右上に足される
    var tools = bar ? bar.querySelector(".yn-tools") : null;
    if (tools && w.MutationObserver) new w.MutationObserver(later).observe(tools, { childList: true, subtree: true });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(later);
  }
  function inlineVisible() {
    return !!(inline && inline.input.offsetParent !== null);
  }
  function open() {
    if (inlineVisible()) {
      inline.input.focus();
      inline.input.select();
    } else openDialog();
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
    var box = doc.querySelector(".yn-search-box");
    if (box) buildInline(box);
    var btn = doc.querySelector(".yn-search-btn");
    if (!btn) return;
    btn.addEventListener("click", openDialog);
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
