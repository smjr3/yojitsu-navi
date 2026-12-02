/**
 * 確認が必要な実績の通知（SPEC §157）: ヘッダー右上のベルと吹き出し
 *
 * runMyHours（my-hours.js）が、本人（GitLab のユーザー名 → 社員番号）と data/my-month.json を読んだあとに呼ぶ。
 * その場で文字列化して実行するので、外の変数・import を参照しないこと（my-hours.js と同じ）。
 *
 * @param {Document} doc
 * @param {{ months?: number, items?: Record<string, Array<{ kind: string, customerName: string, projectName: string, month: string, hours: number, count: number }>>, names?: Record<string, string>, teams?: Record<string, Record<string, string[]>> }} notices
 * @param {{ id: string, name: string, month: string, months: number, dataCheckHref: string }} me
 * @param {Record<string, string>} L 文言（T.notices）
 * @returns {{ button: HTMLButtonElement, pop: HTMLElement, count: number } | null} 通知が無ければ null（ベルを出さない）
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
      var key = it.kind + "\u0000" + it.customerName + "\u0000" + it.projectName;
      var row = byKey[key];
      if (!row) {
        row = { kind: it.kind, customerName: it.customerName, projectName: it.projectName, months: [], hours: 0 };
        byKey[key] = row;
        out.push(row);
      }
      row.months.push(it.month);
      row.hours += it.hours;
    }
    return out;
  }
  // その月に在籍していない人（終了・一時不在）は teams に載らない。本人の分も出さない
  if (!Object.prototype.hasOwnProperty.call(teamsAt, me.id)) return null;
  var mine = listOf(me.id);
  var team = [];
  var others = teamsAt[me.id] || [];
  for (var t = 0; t < others.length; t++) {
    var l = listOf(others[t]);
    if (l.length > 0) team.push({ id: others[t], name: names[others[t]] || others[t], list: l });
  }
  var count = mine.length;
  for (var c = 0; c < team.length; c++) count += team[c].list.length;
  if (count === 0) return null;

  var nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 });
  function kindLabel(kind) {
    return kind === "ended" ? L.kindEnded : kind === "outOfPeriod" ? L.kindOutOfPeriod : L.kindNotFound;
  }
  function rowsOf(list) {
    var ul = el("ul", "yn-notice-list");
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      var li = el("li", "yn-notice-item is-" + it.kind);
      var main = el("span", "yn-notice-main");
      main.appendChild(el("span", "yn-notice-kind", kindLabel(it.kind)));
      var name = el("span", "yn-notice-project", it.projectName || L.noProject);
      name.title = it.customerName ? (it.projectName || L.noProject) + "（" + it.customerName + "）" : it.projectName || L.noProject;
      main.appendChild(name);
      if (it.customerName) main.appendChild(el("span", "yn-notice-customer", it.customerName));
      li.appendChild(main);
      var ms = it.months.slice().sort();
      var mt = [];
      for (var m = 0; m < ms.length; m++) mt.push(String(Number(ms[m].slice(5, 7))));
      li.appendChild(el("span", "yn-notice-when", L.when.replace("{months}", mt.join("・")).replace("{hours}", nf.format(Math.round(it.hours * 100) / 100))));
      ul.appendChild(li);
    }
    return ul;
  }

  var btn = el("button", "yn-icon-btn yn-notice-btn");
  btn.type = "button";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "yn-notice-pop");
  btn.setAttribute("aria-label", L.button.replace("{n}", String(count)));
  btn.title = L.title;
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-1.7 1.7a1 1 0 0 0 .7 1.7h16a1 1 0 0 0 .7-1.7L19 16z"/></svg>';
  var badge = el("span", "yn-notice-badge" + (mine.length > 0 ? " is-mine" : ""), count > 99 ? "99+" : String(count));
  badge.setAttribute("aria-hidden", "true");
  btn.appendChild(badge);

  var pop = el("div", "yn-notice-pop");
  pop.id = "yn-notice-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", L.title);
  pop.hidden = true;
  pop.appendChild(el("div", "yn-notice-title", L.title));
  if (mine.length > 0) {
    var sec = el("section", "yn-notice-me");
    var head = el("div", "yn-notice-who");
    head.appendChild(el("span", "yn-notice-name", me.name));
    head.appendChild(el("span", "yn-notice-count", L.count.replace("{n}", String(mine.length))));
    sec.appendChild(head);
    sec.appendChild(rowsOf(mine));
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
      d.appendChild(rowsOf(team[k].list));
      ts.appendChild(d);
    }
    pop.appendChild(ts);
  }
  var a = el("a", "yn-notice-link", L.toDataCheck);
  a.href = me.dataCheckHref;
  pop.appendChild(a);
  return { button: btn, pop: pop, count: count };
}
