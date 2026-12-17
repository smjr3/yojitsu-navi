/**
 * 工数（SPEC §30）: /workload と詳細画面の「作業種別の内訳」
 *   - KPI・軸ごとの表・作業種別の表が core（workTotals / aggregateWork / workByTask）と一致
 *   - 契約外は案件の実績に入らない（案件詳細の内訳の合計 = 案件の実績）
 *   - 軸の切替が URL に残る、内訳パネル、チーム絞り込み、Excel、ダーク・390px で横スクロールなし
 */
import { aggregateWork, compareWorkPlan, confirmedPeriodOf, elapsedMonthCount, filterWorkRows, memberLeaveKindAt, memberLeftAt, memberTeamsAt, ownTeamScope, personMonths, workByTask, workGuests, workPlanRows, workTeamOf, workTotals, type WorkRow } from "../../src/core/index.js";
import { test, expect, useDarkTheme, gotoPage, tableByCaption, dataRows, headerIndex, col, cellText, kpiValue, dialog, dialogRow, query, showAllRows } from "./helpers/app.js";
import { fiscalPeriod, getModel, treeAt, aggregate, teamContractIds } from "./helpers/core.js";

const model = getModel();
const FY = fiscalPeriod(model);
const STD = model.config.standardHoursPerMonth;
// 既定は時間（§163）。表のセルは数字だけ（10h 以上は整数）、KPI は「h」付き
const hNum = (h: number) => new Intl.NumberFormat("ja-JP", { maximumFractionDigits: Math.abs(h) >= 10 ? 0 : 1 }).format(h);
const hText = (h: number) => `${hNum(h)}h`;
const hSigned = (h: number, unit = true) => (Math.abs(h) < 0.05 ? (unit ? hText(0) : hNum(0)) : `${h > 0 ? "+" : "−"}${unit ? hText(Math.abs(h)) : hNum(Math.abs(h))}`);
const pmText = (h: number) => `${new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Math.round(personMonths(h, STD) * 100) / 100)}人月`;
const hoursText = (h: number) => `${new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 }).format(h)}h`;
const rows: WorkRow[] = model.workRows;
const axisBtn = (page: import("@playwright/test").Page, axis: string) => page.locator(`.yn-work-axis button[data-axis="${axis}"]`);
const inFy = filterWorkRows(rows, { period: FY });
const totals = workTotals(inFy, elapsedMonthCount(FY, model.meta.asOfMonth));
// 運用保守の計画（§150）と、確定した月
const plansFy = workPlanRows(model.memberMonths).filter((p) => p.month >= FY.from && p.month <= FY.to);
const judged = confirmedPeriodOf(model.meta, FY);
const BASE = FY.to < model.meta.asOfMonth ? FY.to : model.meta.asOfMonth;
const pmSignedText = (h: number) => (Math.abs(personMonths(h, STD)) < 0.005 ? pmText(0) : `${h > 0 ? "+" : "−"}${pmText(Math.abs(h))}`);
// メンバー別で既定で出す人（基準月に不在の人は隠す。§138・§150）
// 終了した人だけ隠す（一時不在の人は出す。§155）
const shownMembers = (list: ReturnType<typeof aggregateWork>) => list.filter((g) => memberLeftAt(model, g.key, BASE) === null || memberLeaveKindAt(model, g.key, BASE) === "temporary");

test.describe("工数 /workload", () => {
  test("ダミーデータに契約外の工数がある（前提）", () => {
    expect(totals.outsideHours).toBeGreaterThan(0);
    expect(totals.contractHours).toBeGreaterThan(0);
  });

  test("KPI が core と一致し、タブ「作業時間」が選択される", { tag: "@smoke" }, async ({ page }) => {
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}`);
    await expect(page.getByRole("link", { name: "作業時間", exact: true }).first()).toHaveAttribute("aria-current", "page");
    await expect(kpiValue(page, 0)).toHaveText(hText(totals.contractHours));
    await expect(kpiValue(page, 1)).toHaveText(hSigned(compareWorkPlan(plansFy, inFy, judged).diffHours));
    await expect(kpiValue(page, 2)).toHaveText(hText(totals.outsideHours));
    await expect(kpiValue(page, 3)).toHaveText(`${totals.memberCount}人`);
    // 内訳: 契約外の行に作業種別ごとの時間が出る
    await kpiValue(page, 2).click();
    const d = dialog(page);
    await expect(d).toBeVisible();
    expect(await dialogRow(page, "運用保守以外")).toContain(hoursText(totals.outsideHours));
    for (const l of workByTask(inFy).filter((x) => x.category === "outside")) await expect(d).toContainText(l.task);
    await page.keyboard.press("Escape");
  });

  test("時間｜人月の切り替え: 既定は時間、人月にすると KPI・表の見出し・セル・グラフの軸が人月になり、再読み込みでも覚える（§163）", async ({ page }) => {
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}`);
    const btn = (u: string) => page.locator(`.yn-work-measure button[data-measure="${u}"]`);
    await expect(btn("hours")).toHaveAttribute("aria-pressed", "true");
    const table = tableByCaption(page, "所属チームごとの作業時間");
    await expect(table.locator("thead")).toContainText("運用保守（時間）");
    // セルに単位を繰り返さない
    await expect(table.locator("tbody")).not.toContainText("人月");
    await expect(table.locator("tbody")).not.toContainText(/\dh/);
    await expect(page.locator(".yn-kpi").nth(0).locator(".yn-kpi-sub")).toHaveText(pmText(totals.contractHours));
    await btn("pm").click();
    await expect(btn("pm")).toHaveAttribute("aria-pressed", "true");
    await expect(kpiValue(page, 0)).toHaveText(pmText(totals.contractHours));
    await expect(kpiValue(page, 1)).toHaveText(pmSignedText(compareWorkPlan(plansFy, inFy, judged).diffHours));
    await expect(table.locator("thead")).toContainText("運用保守（人月）");
    await expect(table.locator("tbody")).not.toContainText("人月");
    const h = await headerIndex(table);
    const tree = treeAt(BASE);
    const rootTeamIds = Object.values(tree).filter((n) => n.parentTeamId === null).map((n) => n.teamId);
    const g = aggregateWork(model, inFy, { period: FY, axis: "team", tree, rootTeamIds, unassignedLabel: "未所属" })[0]!;
    expect(await cellText(table.locator(`tbody tr[data-key="${g.key}"]`), col(h, "運用保守"))).toBe(pmText(g.totals.contractHours).replace("人月", ""));
    await expect(page.locator('[aria-label="所属チームごとの作業時間の分布（運用保守と運用保守以外の人月の横積み上げ棒）"]')).toBeVisible();
    // 覚える（時間に戻しておく）
    await page.reload();
    await expect(btn("pm")).toHaveAttribute("aria-pressed", "true");
    await btn("hours").click();
    await expect(kpiValue(page, 0)).toHaveText(hText(totals.contractHours));
  });

  test("所属チーム別: 木の各行が aggregateWork と一致", async ({ page }) => {
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}`);
    const tree = treeAt(FY.to < model.meta.asOfMonth ? FY.to : model.meta.asOfMonth);
    const rootTeamIds = Object.values(tree).filter((n) => n.parentTeamId === null).map((n) => n.teamId);
    const groups = aggregateWork(model, inFy, { period: FY, axis: "team", tree, rootTeamIds, unassignedLabel: "未所属" });
    const table = tableByCaption(page, "所属チームごとの作業時間");
    const h = await headerIndex(table);
    await expect(dataRows(table)).toHaveCount(groups.length);
    // 分布のグラフ: 末端の組織だけを並べる（上位は配下の合計で二重になるため）
    const chart = page.locator('[aria-label="所属チームごとの作業時間の分布（運用保守と運用保守以外の時間の横積み上げ棒）"]');
    await expect(chart).toBeVisible();
    // 末端が 20 を超えるときは合計の多い上位 20 件（長い名前は … で切れるので先頭 6 文字で照合）
    const leafGroups = groups.filter((g) => !g.hasChildren);
    const byTotal = [...leafGroups].sort((a, b) => b.totals.contractHours + b.totals.outsideHours - (a.totals.contractHours + a.totals.outsideHours));
    const shown = byTotal.slice(0, 20).map((g) => g.label);
    const labels = (await chart.locator("text").allTextContents()).join("\n");
    for (const name of shown) expect(labels, name).toContain([...name].slice(0, 6).join(""));
    if (leafGroups.length > 20) {
      await expect(page.locator(".yn-note", { hasText: "上位 20 件" })).toBeVisible();
      // 少ない方は出さない（上位 20 件と先頭 6 文字が重ならない名前で確かめる）
      const head = (n: string) => [...n].slice(0, 6).join("");
      const hidden = byTotal.slice(20).map((g) => g.label).filter((n) => !shown.some((s) => head(s) === head(n)));
      for (const name of hidden) expect(labels, name).not.toContain(head(name));
    }
    await expect(chart.locator("text", { hasText: "ソリューション事業本部" })).toHaveCount(0);
    for (const g of groups) {
      const row = table.locator(`tbody tr[data-key="${g.key}"]`);
      expect(await cellText(row, col(h, "運用保守"))).toBe(hNum(g.totals.contractHours));
      expect(await cellText(row, col(h, "運用保守以外"))).toBe(hNum(g.totals.outsideHours));
    }
  });

  test("軸の切替（顧客・メンバー）が URL に残り、戻っても復元される", async ({ page }) => {
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}`);
    await axisBtn(page, "customer").click();
    await expect(axisBtn(page, "customer")).toHaveAttribute("aria-pressed", "true");
    expect(query(page).get("axis")).toBe("customer");
    const byCustomer = aggregateWork(model, inFy, { period: FY, axis: "customer", unassignedLabel: "-" });
    const table = tableByCaption(page, "顧客ごとの作業時間");
    // 先頭 10 行だけ出している（§127・§150）
    await expect(dataRows(table)).toHaveCount(Math.min(byCustomer.length, 10));
    await showAllRows(table);
    await expect(dataRows(table)).toHaveCount(byCustomer.length);
    // 案件の無い顧客（契約外だけ）は詳細へのリンクにしない
    const onlyOutside = byCustomer.find((g) => g.totals.contractHours === 0);
    expect(onlyOutside).toBeTruthy();
    await expect(table.locator(`tbody tr[data-key="${onlyOutside!.key}"]`)).not.toHaveClass(/is-clickable/);

    await axisBtn(page, "member").click();
    expect(query(page).get("axis")).toBe("member");
    const byMember = aggregateWork(model, inFy, { period: FY, axis: "member", unassignedLabel: "-" });
    const mt = tableByCaption(page, "メンバーごとの作業時間");
    await showAllRows(mt);
    await expect(dataRows(mt)).toHaveCount(shownMembers(byMember).length);
    const h = await headerIndex(mt);
    const top = shownMembers(byMember).find((g) => g.totals.outsideHours > 0)!;
    expect(await cellText(mt.locator(`tbody tr[data-key="${top.key}"]`), col(h, "運用保守以外"))).toBe(hNum(top.totals.outsideHours));
    // 行クリックでメンバー詳細 → 戻ると軸が復元
    await mt.locator(`tbody tr[data-key="${top.key}"] th`).click();
    await expect(page).toHaveURL(/\/member\?/);
    await page.goBack();
    await expect(axisBtn(page, "member")).toHaveAttribute("aria-pressed", "true");
  });

  test("チームで絞ると、その所属の人＋チームの案件に入った応援・ヘルプ（案件の分だけ）になる", async ({ page }) => {
    const teamId = "T111";
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}&team=${teamId}`);
    const base = BASE;
    const tree = treeAt(base);
    const teams = memberTeamsAt(model, inFy, base);
    const teamOf = (id: string) => (teams.has(id) ? teams.get(id)! : workTeamOf(model, id, base));
    const people = new Set([...inFy.map((r) => r.memberId), ...plansFy.map((p) => p.memberId)]);
    const ids = new Set([...people].filter((id) => {
      const t = teamOf(id);
      return t !== null && tree[teamId]!.descendantIds.includes(t);
    }));
    const contractIds = new Set(teamContractIds(teamId, FY) ?? []);
    const guests = workGuests(model, inFy, plansFy, { ownIds: ids, contractIds, ownScope: ownTeamScope(tree, teamId), baseMonth: base });
    expect(guests.size, "前提: T111 の案件に他チームの人が入っている").toBeGreaterThan(0);
    const mine = inFy.filter((r) => ids.has(r.memberId) || (guests.has(r.memberId) && r.category !== "outside" && r.contractId !== null && contractIds.has(r.contractId)));
    const t = workTotals(mine, elapsedMonthCount(FY, model.meta.asOfMonth));
    await expect(kpiValue(page, 0)).toHaveText(hText(t.contractHours));
    await expect(kpiValue(page, 2)).toHaveText(hText(t.outsideHours));
    await expect(page.locator(".yn-kpi").nth(3)).toContainText(`うち応援・ヘルプ ${guests.size}人`);
    // メンバー別: 応援・ヘルプの人に印
    await axisBtn(page, "member").click();
    const mt = tableByCaption(page, "メンバーごとの作業時間");
    await showAllRows(mt);
    for (const [id, origin] of guests) {
      const r = mt.locator(`tbody tr[data-key="${id}"]`);
      if ((await r.count()) === 0) continue; // 計画だけ（実績なし）の人は表に出ない
      await expect(r.locator(`[data-origin="${origin}"]`)).toBeVisible();
    }
  });

  test("作業種別の表: 契約内の実績の合計 = 全案件の実績、契約外は「対象外」", async ({ page }) => {
    await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}&unit=yen`);
    const table = tableByCaption(page, "作業種別の内訳");
    const h = await headerIndex(table);
    const lines = workByTask(inFy);
    // 先頭 10 行だけ出している（§127）。合計行は全行
    await expect(dataRows(table)).toHaveCount(Math.min(lines.length, 10));
    await showAllRows(table);
    await expect(dataRows(table)).toHaveCount(lines.length);
    const foot = table.locator("tfoot tr");
    const all = aggregate(model, { period: FY });
    // 作業種別の内訳は作業時間の実績だけ（工数以外の費用は入らない §198）
    expect(await cellText(foot, col(h, "実績"))).toBe(new Intl.NumberFormat("ja-JP").format(all.costs.labor ?? 0));
    const outsideRow = table.locator(`tbody tr[data-key^="outside:"]`).first();
    expect(await cellText(outsideRow, col(h, "実績"))).toBe("対象外");
    // 時間・人月はセルに単位を付けず、見出しだけ（§165）。月の列は最初の月の見出しの下に「（時間）」
    await expect(table.locator("tbody")).not.toContainText(/\dh\b/);
    await expect(table.locator("tbody")).not.toContainText(/\d人月/);
    expect(await cellText(table.locator("tbody tr").first(), col(h, "時間"))).toBe(hNum(lines.filter((l) => l.category === "contract")[0]!.hours));
    await expect(table.locator('thead th[data-key^="m:"]').first()).toContainText("（時間）");
    await expect(table.locator('thead th[data-key^="m:"]').nth(1)).not.toContainText("（時間）");
  });

  test("ダーク・390px でも横スクロールしない", async ({ page }) => {
    await useDarkTheme(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const axis of ["team", "customer", "contract", "member"]) {
      await gotoPage(page, `/workload?from=${FY.from}&to=${FY.to}&axis=${axis}`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, axis).toBeLessThanOrEqual(0);
    }
  });
});

test.describe("詳細画面の作業種別の内訳", () => {
  test("案件詳細: 契約内の合計 = 案件の実績・時間、契約外は合計に入らない", async ({ page }) => {
    const id = "C002";
    await gotoPage(page, `/contract?id=${id}&from=${FY.from}&to=${FY.to}&unit=yen`);
    const table = tableByCaption(page, "作業種別の内訳");
    await expect(table).toBeVisible();
    const h = await headerIndex(table);
    const t = aggregate(model, { period: FY, contractIds: [id] });
    const foot = table.locator("tfoot tr");
    expect(await cellText(foot, col(h, "時間"))).toBe(hNum(t.hours));
    expect(await cellText(foot, col(h, "実績"))).toBe(new Intl.NumberFormat("ja-JP").format(t.costs.labor ?? 0));
    const outside = filterWorkRows(rows, { period: FY, contractIds: [id] }).filter((r) => r.category === "outside");
    expect(outside.length).toBeGreaterThan(0);
    // 契約外を実績に含めない旨は本文に出さず、見出しの「?」（§37）
    await expect(page.locator(".yn-note").filter({ hasText: "運用保守以外の合計" })).toHaveCount(0);
    await expect(page.locator(".yn-work-section .yn-tip-pop").first()).toContainText("運用保守以外は案件の実績");
  });

  test("メンバー・チーム・顧客の詳細にも出る", async ({ page }) => {
    for (const path of [`/member?id=M010`, `/team?id=T111`, `/customer?key=${encodeURIComponent("青葉物流")}`]) {
      await gotoPage(page, `${path}&from=${FY.from}&to=${FY.to}`);
      await expect(tableByCaption(page, "作業種別の内訳"), path).toBeVisible();
    }
  });
});
