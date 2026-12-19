/**
 * 確認が必要な実績の通知（SPEC §157）: ヘッダー右上のベルと吹き出し
 *
 * runMyHours（my-hours.js）が、本人（GitLab のユーザー名 → 社員番号）と data/my-month.json を読んだあとに呼ぶ。
 * その場で文字列化して実行するので、外の変数・import を参照しないこと（my-hours.js と同じ）。
 *
 * @param {Document} doc
 * @param {{ months?: number, items?: Record<string, Array<{ kind: string, customerName: string, projectName: string, month: string, hours: number, count: number }>>, names?: Record<string, string>, teams?: Record<string, Record<string, string[]>> }} notices
 * @param {{ id: string | null, name?: string, month: string, months: number, today?: string, dataCheckHref?: string, only?: boolean, token?: { days: number, date: string, href: string } | null, entryUrl?: string }} me  only = メンバー別の画面用（その人の行だけを返す）。token = トークンの期限の知らせ（§167。期限が近いときだけ）。id が null（マスタに無い人）でも token があれば出す。entryUrl = 作業時間を登録するシステム（config.json の worklogEntryUrl）
 * @param {Record<string, string>} L 文言（T.notices）
 * @returns {{ button: HTMLButtonElement, pop: HTMLElement, count: number } | { list: HTMLElement, count: number } | null} 通知もトークンの知らせも無ければ null（ベルを出さない）
 */
export function noticeBell(doc, notices, me, L) {
  function el(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  // 今月を含む直近 me.months か月（未来の月は出さない）
  function monthIndex(ym) {
    return Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
  }
  var to = monthIndex(me.month);
  var from = to - (me.months - 1);
  // 「今月＋確定前の前月」（§197）: 閲覧した日（me.today）が前月の確定日までなら前月も
  var closing = notices && notices.closing ? notices.closing[me.month] : null;
  if (closing && me.today && me.today <= closing) from = Math.min(from, to - 1);
  function inWindow(it) {
    var i = monthIndex(it.month);
    return i >= from && i <= to;
  }
  var items = (notices && notices.items) || {};
  var names = (notices && notices.names) || {};
  var teamsAt = (notices && notices.teams && notices.teams[me.month]) || {};
  // 同じ案件・同じ種類は 1 行にまとめ、月を並べる（新しい月の行の順のまま）
  function listOf(id) {
    var src = items[id] || [];
    var out = [];
    var byKey = {};
    for (var i = 0; i < src.length; i++) {
      var it = src[i];
      if (!inWindow(it)) continue;
      // 同じ言い方になるもの（同じ種類・案件・終わった月・始まる月）は 1 つにまとめ、日ごとの行を足す
      var key = [it.kind, it.customerName, it.projectName, it.endDate || it.endMonth || "", it.startDate || it.startMonth || "", (it.kind === "outOfPeriod" && !it.startMonth) || it.kind === "ruleOutOfPeriod" ? it.month : ""].join("\u0000");
      var row = byKey[key];
      if (!row) {
        row = { kind: it.kind, customerName: it.customerName, projectName: it.projectName, month: it.month, endMonth: it.endMonth, startMonth: it.startMonth, endDate: it.endDate, startDate: it.startDate, days: [] };
        byKey[key] = row;
        out.push(row);
      }
      var ds = it.days || [];
      for (var q = 0; q < ds.length; q++) row.days.push(ds[q]);
    }
    for (var r = 0; r < out.length; r++) {
      // 新しい日が上
      out[r].days.sort(function (a, b) {
        return a.date < b.date ? 1 : a.date > b.date ? -1 : a.task < b.task ? -1 : a.task > b.task ? 1 : 0;
      });
    }
    return out;
  }
  var BELL_DAYS = 3;
  var nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 });
  function ym(v) {
    return L.ym.replace("{y}", String(Number(v.slice(0, 4)))).replace("{m}", String(Number(v.slice(5, 7))));
  }
  // 契約の終了日・開始日（§181）があれば日付まで
  function ymd(v) {
    return L.ymd.replace("{y}", String(Number(v.slice(0, 4)))).replace("{m}", String(Number(v.slice(5, 7)))).replace("{d}", String(Number(v.slice(8, 10))));
  }
  // 何が問題かを言い切る（案件がありません・◯月で終了しています・◯月からです・◯月は期間外です）
  function messageOf(it) {
    var p = it.projectName || L.noProject;
    if (it.kind === "ended" && it.endMonth) return L.msgEnded.replace("{project}", p).replace("{month}", it.endDate ? ymd(it.endDate) : ym(it.endMonth));
    if (it.kind === "outOfPeriod" && it.startMonth) return L.msgNotStarted.replace("{project}", p).replace("{month}", it.startDate ? ymd(it.startDate) : ym(it.startMonth));
    if (it.kind === "ruleOutOfPeriod") return L.msgRuleOutOfPeriod.replace("{project}", p).replace("{month}", ym(it.month));
    if (it.kind === "outOfPeriod") return L.msgOutOfPeriod.replace("{project}", p).replace("{month}", ym(it.month));
    return L.msgNotFound.replace("{project}", p);
  }
  // データ確認の該当する節を、その人の分だけにして開く（§201）。契約期間外は「契約期間外の実績」、ほかは「未紐付けの作業時間」
  function checkHref(personId, it) {
    var base = me.dataCheckHref || "./data-check";
    var sec = it.kind === "ended" || it.kind === "outOfPeriod" ? "dc-outOfPeriod" : "dc-unmapped";
    return base + "?member=" + encodeURIComponent(personId) + "#" + sec;
  }
  function rowsOf(list, personId) {
    var ul = el("ul", "yn-notice-list");
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var li = el("li", "yn-notice-item is-" + it.kind);
      li.appendChild(el("div", "yn-notice-msg", messageOf(it)));
      if (it.customerName) li.appendChild(el("div", "yn-notice-customer", it.customerName));
      // どの日のどの作業か（日付・作業名・時間）
      var days = el("ul", "yn-notice-days");
      // ベルの中は混まないように新しい日から BELL_DAYS 日まで（残りは件数だけ。全部はメンバー詳細で見る）
      var shown = me.only ? it.days.length : Math.min(it.days.length, BELL_DAYS);
      for (var d = 0; d < shown; d++) {
        var x = it.days[d];
        var dl = el("li");
        dl.appendChild(el("span", "yn-notice-date", dateOf(x.date)));
        dl.appendChild(el("span", "yn-notice-task", x.task || L.noTask));
        dl.appendChild(el("span", "yn-notice-hours", nf.format(x.hours) + "h"));
        days.appendChild(dl);
      }
      if (shown < it.days.length) {
        var more = el("li", "yn-notice-more", L.moreDays.replace("{n}", String(it.days.length - shown)));
        days.appendChild(more);
      }
      li.appendChild(days);
      if (personId) {
        var go = el("a", "yn-notice-item-link", L.itemToDataCheck);
        go.href = checkHref(personId, it);
        li.appendChild(go);
      }
      ul.appendChild(li);
    }
    return ul;
  }

  function dateOf(v) {
    return L.date.replace("{m}", String(Number(v.slice(5, 7)))).replace("{d}", String(Number(v.slice(8, 10))));
  }
  // チャットにそのまま貼れる文（誰の・どの案件が何の問題か・どの日のどの作業か）。パートナーさんはこのアプリを見られないため
  function copyText(name, list) {
    var lines = [L.copyHead.replace("{name}", name)];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      lines.push(L.copyItem.replace("{msg}", messageOf(it)).replace("{customer}", it.customerName || ""));
      for (var d = 0; d < it.days.length; d++) {
        var x = it.days[d];
        lines.push(L.copyDay.replace("{date}", dateOf(x.date)).replace("{task}", x.task || L.noTask).replace("{hours}", nf.format(x.hours) + "h"));
      }
    }
    if (entryUrl) lines.push(L.copyEntry.replace("{url}", entryUrl));
    return lines.join("\n");
  }
  // 作業時間を登録するシステムの URL（config.json の worklogEntryUrl。http・https だけ。無ければリンクを出さない）
  var entryUrl = typeof me.entryUrl === "string" && /^https?:\/\/[^\s]+$/i.test(me.entryUrl.trim()) ? me.entryUrl.trim() : "";
  function entryLink() {
    var e = el("a", "yn-notice-link yn-notice-entry", L.toEntry);
    e.href = entryUrl;
    e.target = "_blank";
    e.rel = "noopener noreferrer";
    return e;
  }
  // メンバー詳細の節の枠の中、最後の行の下に置く（ベルの中には置かない。§184）
  function copyButton(name, list) {
    var b = el("button", "yn-btn yn-btn-sm yn-notice-copy", L.copy);
    b.type = "button";
    b.setAttribute("aria-label", L.copyLabel.replace("{name}", name));
    var text = copyText(name, list);
    b.addEventListener("click", function (ev) {
      ev.preventDefault();
      function done(ok) {
        b.textContent = ok ? L.copied : L.copyFailed;
        b.classList.toggle("is-done", ok);
        setTimeout(function () {
          b.textContent = L.copy;
          b.classList.remove("is-done");
        }, 1500);
      }
      function fallback() {
        var ta = el("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        doc.body.appendChild(ta);
        ta.select();
        var ok = false;
        try {
          ok = doc.execCommand("copy");
        } catch (e) {}
        doc.body.removeChild(ta);
        done(ok);
      }
      var nav = doc.defaultView && doc.defaultView.navigator;
      if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(function () { done(true); }, fallback);
      else fallback();
    });
    return b;
  }

  // メンバー別の画面（me.only）: その人の行だけ（閲覧する人・チームで絞らない）
  if (me.only) {
    var own = listOf(me.id);
    return own.length > 0 ? { list: rowsOf(own, me.id), count: own.length, copy: copyButton(me.name || me.id, own) } : null;
  }
  // その月に在籍していない人（終了・一時不在）は teams に載らない。本人の分も出さない
  // （トークンの期限の知らせ §167 は実績と関係なく出す）
  var inTeams = !!me.id && Object.prototype.hasOwnProperty.call(teamsAt, me.id);
  var mine = inTeams ? listOf(me.id) : [];
  var team = [];
  var others = inTeams ? teamsAt[me.id] || [] : [];
  for (var t = 0; t < others.length; t++) {
    var l = listOf(others[t]);
    if (l.length > 0) team.push({ id: others[t], name: names[others[t]] || others[t], list: l });
  }
  var nItems = mine.length;
  for (var c = 0; c < team.length; c++) nItems += team[c].list.length;
  var tok = me.token || null;
  var count = nItems + (tok ? 1 : 0);
  if (count === 0) return null;
  // 「確認が必要な実績 n件」「トークンの期限が近づいています」（どちらかだけのときはその片方）
  var label = [];
  if (nItems > 0) label.push(L.button.replace("{n}", String(nItems)));
  if (tok) label.push(L.tokenTitle);
  label = label.join("、");

  var btn = el("button", "yn-icon-btn yn-notice-btn");
  btn.type = "button";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "yn-notice-pop");
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-1.7 1.7a1 1 0 0 0 .7 1.7h16a1 1 0 0 0 .7-1.7L19 16z"/></svg>';
  var badge = el("span", "yn-notice-badge" + (mine.length > 0 || tok ? " is-mine" : ""), count > 99 ? "99+" : String(count));
  badge.setAttribute("aria-hidden", "true");
  btn.appendChild(badge);

  var pop = el("div", "yn-notice-pop");
  pop.id = "yn-notice-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", label);
  pop.hidden = true;
  // トークンの期限（§167）: 1 行と、作り直す設定画面への入口だけ
  if (tok) {
    var tk = el("section", "yn-notice-token");
    var when = dateOf(tok.date);
    tk.appendChild(el("div", "yn-notice-msg", tok.days > 0 ? L.tokenSoon.replace("{n}", String(tok.days)).replace("{date}", when) : L.tokenToday.replace("{date}", when)));
    var ta = el("a", "yn-notice-link", L.tokenRenew);
    ta.href = tok.href;
    tk.appendChild(ta);
    pop.appendChild(tk);
  }
  if (nItems > 0) pop.appendChild(el("div", "yn-notice-title", L.title));
  if (mine.length > 0) {
    var sec = el("section", "yn-notice-me");
    var head = el("div", "yn-notice-who");
    head.appendChild(el("span", "yn-notice-name", me.name));
    head.appendChild(el("span", "yn-notice-count", L.count.replace("{n}", String(mine.length))));
    sec.appendChild(head);
    sec.appendChild(rowsOf(mine, me.id));
    pop.appendChild(sec);
  }
  if (team.length > 0) {
    var ts = el("section", "yn-notice-team");
    ts.appendChild(el("div", "yn-notice-subtitle", L.team));
    for (var k = 0; k < team.length; k++) {
      var d = el("details", "yn-notice-person");
      var s = el("summary");
      s.appendChild(el("span", "yn-disc"));
      s.appendChild(el("span", "yn-notice-name", team[k].name));
      s.appendChild(el("span", "yn-notice-count", L.count.replace("{n}", String(team[k].list.length))));
      d.appendChild(s);
      d.appendChild(rowsOf(team[k].list, team[k].id));
      ts.appendChild(d);
    }
    pop.appendChild(ts);
  }
  if (nItems > 0) {
    // 下の入口: データ確認と、作業時間を登録するシステム（URL があるときだけ）
    var links = el("div", "yn-notice-links");
    var a = el("a", "yn-notice-link", L.toDataCheck);
    a.href = me.dataCheckHref;
    links.appendChild(a);
    if (entryUrl) links.appendChild(entryLink());
    pop.appendChild(links);
  }
  return { button: btn, pop: pop, count: count };
}
