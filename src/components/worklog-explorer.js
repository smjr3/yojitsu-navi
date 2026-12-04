/**
 * 作業時間（元データ）の表と、作業種別から作業時間をたどる内訳（SPEC §187）。
 * - worklogSection: 案件詳細・メンバー詳細・チーム詳細の「作業時間（元データ）」。押したときだけ案件ごとのファイルを読む
 * - workTaskDetailSpec: 「作業種別の内訳」の時間を押すと、その作業を誰が・いつ・どの案件で何時間したか
 * 作業時間の明細は案件ごとのファイル（data/worklogs/<案件>.json）なので、読むのは対象の案件の分だけ。
 */
import { html } from "htl";
import { T, fmt } from "../i18n/index.js";
import { monthStatusFromMeta } from "../core/index.js";
import { h } from "./dom.js";
import * as bd from "./breakdown.js";
import { contractLabelOf } from "./breakdown.js";
import { dataTable, PREVIEW_ROWS } from "./table.js";
import { sectionTitle } from "./layout.js";
import { worklogMemberNamer } from "./analysis.js";
import { keyOrder, peopleOrder, thenBy, largestFirst } from "./order.js";
import { memberHref, contractHref } from "./links.js";
import { STATUS_LABELS, EMPTY_VALUE, formatHours, integer, monthJa, periodJa } from "./format.js";

/** 対象の案件の作業時間を読み、期間・人で絞る（今日より先の月は出さない。状態は今日に合わせた月の状態 §75） */
export async function loadWorklogEntries(model, { contractIds, period, memberIds = null, task = null, month = null, keep = null }) {
  const members = memberIds ? new Set(memberIds) : null;
  const nameOf = worklogMemberNamer(model);
  const files = await Promise.all([...new Set(contractIds)].map((id) => bd.fetchWorklogs(id)));
  const out = [];
  for (const data of files) {
    for (const m of data.months) {
      if (m.month < period.from || m.month > period.to || m.month > model.meta.asOfMonth) continue;
      if (month && m.month !== month) continue;
      const status = monthStatusFromMeta(m.month, model.meta);
      for (const w of m.worklogs) {
        // 今日より先の日付は数えない（§178）
        if (w.date > model.meta.asOf) continue;
        if (members && !members.has(w.memberId)) continue;
        // 作業種別の内訳と同じ表記で照合する（分類表の「含む」・作業名からの抜き出しでは元の作業名と違う）
        if (task !== null && (w.taskLabel ?? w.task) !== task) continue;
        if (keep && !keep(w, m.month, data.contractId)) continue;
        out.push({ ...w, contractId: w.contractId ?? data.contractId, memberName: nameOf(w), month: m.month, status });
      }
    }
  }
  return out;
}

/**
 * 「作業時間（元データ）」の欄。contractIds が複数なら案件の列を出す。
 * memberIds を渡すとその人たちの分だけ（メンバー詳細）
 */
export function worklogSection({ model, contractIds, period, unit, exportName, memberIds = null, showContract = contractIds.length > 1, title = T.contract.worklogTitle, hint = T.contract.worklogHint }) {
  const holder = html`<div class="yn-worklog-holder"></div>`;
  const loadBtn = html`<button type="button" class="yn-btn">${T.breakdown.loadWorklogs}</button>`;
  const status = html`<p class="yn-note" aria-live="polite" hidden></p>`;
  async function load() {
    loadBtn.disabled = true;
    loadBtn.textContent = T.common.loading;
    try {
      const entries = await loadWorklogEntries(model, { contractIds, period, memberIds });
      const fetchedAt = (await Promise.all(contractIds.slice(0, 1).map((id) => bd.fetchWorklogs(id))))[0]?.worklogFetchedAt;
      status.hidden = false;
      status.textContent = fmt(T.contract.worklogStatus, { n: integer(entries.length), period: periodJa(period), fetchedAt: fetchedAt ?? "—" });
      loadBtn.remove();
      holder.replaceChildren(worklogExplorer(model, entries, { unit, exportName, showContract }));
    } catch (error) {
      status.hidden = false;
      status.textContent = fmt(T.contract.worklogFailed, { error: error?.message ?? error });
      status.setAttribute("role", "alert");
      loadBtn.disabled = false;
      loadBtn.textContent = T.contract.retry;
    }
  }
  loadBtn.addEventListener("click", load);
  if (contractIds.length === 0) return null;
  return html`<section class="yn-worklog-section">${sectionTitle(title, `${hint}${T.contract.worklogLazyNote}`)}${status}${loadBtn}${holder}</section>`;
}

function worklogExplorer(model, entries, { unit, exportName, showContract }) {
  const known = new Set(model.members.map((m) => m.memberId));
  const contractName = (id) => contractLabelOf(model, id) || id;
  // 月・メンバー・作業内容などの絞り込みは表の見出しから（SPEC §70。日付は以降〜以前・年のボタン。§109）
  const columns = [
    { key: "date", label: T.breakdown.colDate, type: "text" },
    // 人・案件は詳細へ（§187）
    { key: "memberName", label: T.breakdown.colMember, type: "text", render: (r) => (known.has(r.memberId) ? h("a", { href: memberHref(r.memberId) }, r.memberName) : r.memberName), memberTip: (r) => r.memberId },
    ...(showContract ? [{ key: "contractName", label: T.breakdown.colContract, type: "text", render: (r) => h("a", { href: contractHref(r.contractId), title: r.contractName }, r.contractName) }] : []),
    { key: "task", label: T.breakdown.colTask, type: "text" },
    { key: "hours", label: T.columns.hours, type: "hours" },
    { key: "hourlyRate", label: T.breakdown.colRate, type: "moneyYen" },
    { key: "amount", label: T.breakdown.colAmount, type: "moneyYen" },
    { key: "status", label: T.columns.status, type: "text", render: (r) => STATUS_LABELS[r.status], exportValue: (r) => STATUS_LABELS[r.status] ?? "", hideOnPhone: true },
    // 「列」で選べる列（§106.1）
    { key: "month", label: T.charts.colMonth, type: "text", optional: true },
    { key: "taskCode", label: T.dataCheck.colTaskCode, type: "text", optional: true },
  ];
  const rows = entries.map((e, i) => ({ ...e, key: i, contractName: showContract ? contractName(e.contractId) : "" }));
  const summary = (shown) => {
    const sum = shown.reduce((s, r) => ({ hours: s.hours + r.hours, amount: s.amount + r.amount }), { hours: 0, amount: 0 });
    return { name: fmt(T.contracts.totalRow, { n: integer(shown.length) }), hours: sum.hours, amount: sum.amount, date: null, memberName: null, contractName: null, task: null, hourlyRate: null, status: null };
  };
  return html`<div class="yn-worklog">${dataTable({ columns, rows, unit, caption: T.contract.worklogCaption, exportName, order: thenBy(keyOrder((r) => r.date), peopleOrder(model, model.meta.asOfMonth)), sort: { key: "date", dir: "asc" }, maxHeight: 480, previewRows: PREVIEW_ROWS, summary })}</div>`;
}

/**
 * 作業種別の内訳の時間（行の合計・月の列）を押したとき: その作業の人ごとの時間（すぐ出る）と、日ごとの明細（作業時間を読む）。
 * rows はその表の WorkRow（期間・人・案件で絞ったもの）。month を渡すとその月だけ
 */
export function workTaskDetailSpec({ model, rows, task, category, month = null, period, subtitle = null }) {
  const target = rows.filter((r) => r.task === task && r.category === category && (!month || r.month === month));
  const byMember = new Map();
  for (const r of target) {
    const a = byMember.get(r.memberId) ?? { memberId: r.memberId, name: r.memberName, hours: 0 };
    a.hours += r.hours;
    byMember.set(r.memberId, a);
  }
  const known = new Set(model.members.map((m) => m.memberId));
  const people = [...byMember.values()].sort(thenBy(largestFirst((a) => a.hours), peopleOrder(model, model.meta.asOfMonth)));
  const total = target.reduce((s, r) => s + r.hours, 0);
  const contractIds = [...new Set(target.map((r) => r.contractId).filter(Boolean))];
  const label = task === "" ? T.work.emptyTask : task;
  const span = month ? monthJa(month) : periodJa(period);
  return {
    title: fmt(T.work.taskDetailTitle, { task: label, span }),
    subtitle,
    rows: [{ label: T.work.colHours, value: formatHours(total), emphasis: true }],
    sections: [
      {
        title: T.breakdown.byMember,
        table: {
          columns: [{ label: T.breakdown.colMember }, { label: T.breakdown.colHours, align: "num" }],
          rows: people.map((p) => [known.has(p.memberId) ? h("a", { href: memberHref(p.memberId) }, p.name) : p.name, formatHours(p.hours)]),
        },
      },
      // 運用保守の作業だけ作業時間の明細がある（運用保守以外は案件に紐付かない）
      ...(category === "contract" && contractIds.length
        ? [
            {
              title: T.work.taskDetailDays,
              lazyLabel: T.breakdown.loadWorklogs,
              lazy: async () => {
                const memberIds = [...byMember.keys()];
                const p = month ? { from: month, to: month } : period;
                // 表で絞った人・案件・月の組み合わせだけ（チームで絞ったとき、応援の人の他チームの案件などを混ぜない）
                const combos = new Set(target.map((r) => `${r.memberId}\u0000${r.contractId}\u0000${r.month}`));
                const keep = (w, wm, cid) => combos.has(`${w.memberId}\u0000${w.contractId ?? cid}\u0000${wm}`);
                const entries = (await loadWorklogEntries(model, { contractIds, period: p, memberIds, task, keep })).sort((a, b) => a.date.localeCompare(b.date));
                if (entries.length === 0) return html`<p class="yn-note">${T.breakdown.noWorklogsInRange}</p>`;
                const limit = 500;
                const nameOf = (e) => (known.has(e.memberId) ? h("a", { href: memberHref(e.memberId) }, e.memberName) : e.memberName);
                const sum = entries.reduce((s, e) => s + e.hours, 0);
                return html`<div>${bd.renderTable({
                  columns: [{ label: T.breakdown.colDate }, { label: T.breakdown.colMember }, { label: T.breakdown.colContract }, { label: T.breakdown.colHours, align: "num" }],
                  rows: entries.slice(0, limit).map((e) => [e.date, nameOf(e), h("a", { href: contractHref(e.contractId) }, contractLabelOf(model, e.contractId) || EMPTY_VALUE), formatHours(e.hours)]),
                  foot: [T.breakdown.total, fmt(T.breakdown.countSpaced, { n: integer(entries.length) }), "", formatHours(sum)],
                })}${entries.length > limit ? html`<p class="yn-note">${fmt(T.breakdown.showingFirst, { limit: integer(limit), total: integer(entries.length) })}</p>` : null}</div>`;
              },
            },
          ]
        : []),
    ],
  };
}
