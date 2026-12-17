/**
 * マスタ編集「環境の設定」タブ（SPEC §175）
 * - 5 つの入力欄（作業時間の登録先 URL・ほかのシステムへのリンク・金額の単位の既定・1 日の実働時間・通知する期間）に settings.csv の値が入る
 * - 確認が必要な実績を通知する期間（§188）は 1〜12 か月から選ぶ。空は既定（3 か月）
 * - 1 日の実働時間は過去の月の計画が変わるので、確かめてから書く（§183）
 * - 1 人月の標準時間・月の確定日・計画とのずれの目安（§189）: 選ぶ欄・数の欄。数はそろえて書き、読めない値は知らせる
 * - 変えると「変更」のしるし、読めない値は欄の下に知らせる。CSV の編集にも切り替えられる
 * - 登録先 URL があれば、ベルに「作業時間の登録へ」（メンバー詳細には出さない。§184）、コピーの文の最後に URL
 * - 390px・ダークで横スクロールしない
 */
import type { Page } from "@playwright/test";
import { test, expect, gotoPage, useDarkTheme } from "./helpers/app.js";
import { getModel } from "./helpers/core.js";
import { ROOT_DIR } from "./constants.js";
import { loadDataset } from "../../scripts/lib/load.js";
import { gitlabUsernameIndex } from "../../src/core/index.js";
import { T } from "../../src/i18n/index.js";

const ENTRY = "https://example.com/worktime";
const model = getModel();
const demoMember = gitlabUsernameIndex(loadDataset(ROOT_DIR).dataset.members, model.meta.asOfMonth).get("demo-user")!;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("e2e-draft-cleared")) return;
    sessionStorage.setItem("e2e-draft-cleared", "1");
    localStorage.removeItem("yojitsu-navi:masters-draft:v1");
    sessionStorage.removeItem("yojitsu-navi:masters-draft-session");
  });
});

async function useDemoGitLab(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __YN_MY_HOURS_CONFIG__: unknown }).__YN_MY_HOURS_CONFIG__ = { enabled: true, demo: true, api: "" };
    try {
      sessionStorage.setItem("yojitsu-navi:gitlab-token", "demo");
    } catch {}
  });
}

test("環境の設定: 入力欄に今の値。変えると変更のしるし、読めない URL は知らせる", { tag: "@smoke" }, async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  await expect(page.getByRole("tab", { name: T.masterFiles.settings })).toHaveAttribute("aria-selected", "true");
  const url = page.locator("#yn-me-setting-worklog_entry_url");
  await expect(url).toHaveValue(ENTRY);
  await expect(page.locator("#yn-me-setting-links")).toHaveValue("勤怠 https://example.com/attendance\n案件管理 https://example.com/projects");
  const unit = page.locator("#yn-me-setting-default_unit");
  await expect(unit).toHaveValue("");
  await unit.selectOption("thousandYen");
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(1);
  await url.fill("not a url");
  await url.press("Tab");
  await expect(page.locator(".yn-me-setting-issue")).toHaveText([T.checks.settingInvalidUrl.replace(/^settings\.csv: /, "")]);
  // CSV の編集にも切り替えられ、値が入っている
  await page.locator('[data-fk="csvmode:settings:csv"]').click();
  await expect(page.locator("#yn-me-csv-settings")).toHaveValue(/default_unit,thousandYen/);
});

test("通知する期間（§188）: 既定は 3 か月。選ぶと settings.csv に月数で書く", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  const sel = page.locator("#yn-me-setting-notice_months");
  await expect(sel).toHaveValue("");
  await expect(sel.locator("option")).toHaveCount(14);
  await expect(sel.locator("option").first()).toHaveText(T.siteSettings.noticeMonthsDefault.replace("{n}", "3"));
  await sel.selectOption("6");
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(1);
  await page.locator('[data-fk="csvmode:settings:csv"]').click();
  await expect(page.locator("#yn-me-csv-settings")).toHaveValue(/notice_months,6/);
});

test("通知する期間: 「今月＋確定前の前月」（§197）を選ぶと notice_months,closing と書く", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  const sel = page.locator("#yn-me-setting-notice_months");
  await sel.selectOption({ label: T.siteSettings.noticeUntilClosing });
  await expect(sel).toHaveValue("closing");
  await page.locator('[data-fk="csvmode:settings:csv"]').click();
  await expect(page.locator("#yn-me-csv-settings")).toHaveValue(/notice_months,closing/);
  await page.getByRole("button", { name: "表で編集" }).click();
  await expect(page.locator("#yn-me-setting-notice_months")).toHaveValue("closing");
  await expect(page.locator(".yn-me-setting-issue")).toHaveCount(0);
});

test("通知する期間: CSV に「１２」と書いても 12 か月を選んだ状態で出す（既定に見せない）", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  await page.getByRole("button", { name: "CSV で編集" }).click();
  const area = page.locator("#yn-me-csv-settings");
  await area.fill(`${await area.inputValue()}notice_months,１２\n`);
  await page.getByRole("button", { name: "反映" }).click();
  await page.getByRole("button", { name: "表で編集" }).click();
  await expect(page.locator("#yn-me-setting-notice_months")).toHaveValue("12");
  await expect(page.locator(".yn-me-setting-issue")).toHaveCount(0);
});

test("欄を書き換えてすぐ別のタブを押しても、押した操作が効き、書いた値は残る", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  await page.locator("#yn-me-setting-worklog_entry_url").fill("https://example.com/changed");
  await page.getByRole("tab", { name: /祝日/ }).click();
  await expect(page.getByRole("tab", { name: /祝日/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: T.masterFiles.settings }).click();
  await expect(page.locator("#yn-me-setting-worklog_entry_url")).toHaveValue("https://example.com/changed");
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(1);
  // 欄を書き換えてすぐ押したボタンの操作にも、書き換えた値が入っている（CSV の編集に切り替えると新しい値）
  await page.locator("#yn-me-setting-worklog_entry_url").fill("https://example.com/again");
  await page.locator('[data-fk="csvmode:settings:csv"]').click();
  await expect(page.locator("#yn-me-csv-settings")).toHaveValue(/worklog_entry_url,https:\/\/example\.com\/again/);
});

test("1 日の実働時間（§183）: 7:45 で入れると過去の月への影響を確かめてから 7.75 で書く。キャンセルで元のまま", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  const hours = page.locator("#yn-me-setting-hours_per_business_day");
  await expect(hours).toHaveValue("");
  await expect(hours).toHaveAttribute("placeholder", "config.json のまま（8 時間）");
  await hours.fill("7:45");
  await hours.press("Tab");
  const apply = page.locator('[data-fk="setting:hours_per_business_day:apply"]');
  await expect(apply).toBeFocused();
  await expect(apply).toHaveText(/^適用する（過去 \d+ か月が変わります）$/);
  await expect(page.locator(".yn-me-setting-confirm .yn-me-impact")).toContainText(T.masterFiles.effectDayHours);
  // まだ書いていない
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(0);
  await page.locator('[data-fk="setting:hours_per_business_day:cancel"]').click();
  await expect(page.locator(".yn-me-setting-confirm")).toHaveCount(0);
  await expect(hours).toHaveValue("");
  await hours.fill("7:45");
  await hours.press("Tab");
  await apply.click();
  await expect(hours).toHaveValue("7.75");
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(1);
  await expect(page.locator(".yn-me-setting-confirm")).toHaveCount(0);
  // 読めない値は確かめずに書き、欄の下に知らせる
  await hours.fill("25");
  await hours.press("Tab");
  await expect(page.locator(".yn-me-setting-issue")).toHaveText([T.checks.settingInvalidHours.replace(/^settings\.csv: /, "")]);
});

test("作業時間の登録先: ベルにリンク（メンバー詳細には無い）、コピーの文に URL", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await useDemoGitLab(page);
  await gotoPage(page, "/");
  await page.locator(".yn-notice-btn").click();
  const link = page.locator(".yn-notice-pop .yn-notice-entry");
  await expect(link).toHaveText(T.notices.toEntry);
  await expect(link).toHaveAttribute("href", ENTRY);
  await expect(link).toHaveAttribute("target", "_blank");

  await gotoPage(page, `/member?id=${demoMember}`);
  await expect(page.locator("#yn-member-notices")).toBeVisible();
  // ヘッダーのベル（閉じた吹き出し）には残るので、節と枠の中だけを見る
  await expect(page.locator("#yn-member-notices .yn-notice-entry, .yn-notice-panel .yn-notice-entry")).toHaveCount(0);
  await page.locator(".yn-notice-panel .yn-notice-copy").click();
  await expect(page.locator(".yn-notice-panel .yn-notice-copy")).toHaveText(T.notices.copied);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.split("\n").at(-1)).toBe(T.notices.copyEntry.replace("{url}", ENTRY));
});

test("390px・ダーク: 環境の設定が収まり、横スクロールしない", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await useDarkTheme(page);
  await gotoPage(page, "/masters?view=settings");
  await expect(page.locator("#yn-me-setting-links")).toBeVisible();
  const box = (await page.locator("#yn-me-setting-links").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const { sw, cw } = await page.evaluate(() => ({ sw: document.scrollingElement!.scrollWidth, cw: document.scrollingElement!.clientWidth }));
  expect(sw).toBeLessThanOrEqual(cw + 1);
});

test("1 人月の標準時間・月の確定日・計画とのずれの目安（§189）", async ({ page }) => {
  await gotoPage(page, "/masters?view=settings");
  const L = T.siteSettings;
  const closing = page.locator("#yn-me-setting-closing_business_day");
  await expect(closing.locator("option:checked")).toHaveText(L.closingFromConfig.replace("{n}", String(model.config.closingBusinessDay)));
  await expect(closing.locator("option")).toHaveCount(11);
  await closing.selectOption("5");
  const ratio = page.locator("#yn-me-setting-plan_gap_ratio");
  await expect(ratio.locator("option:checked")).toHaveText(L.gapRatioDefault.replace("{n}", "30"));
  await ratio.selectOption("50");
  const std = page.locator("#yn-me-setting-standard_hours_per_month");
  await expect(std).toHaveAttribute("placeholder", L.hoursFromConfig.replace("{hours}", String(model.config.standardHoursPerMonth)));
  await std.fill("１５０");
  await std.press("Tab");
  await expect(std).toHaveValue("150");
  const gapHours = page.locator("#yn-me-setting-plan_gap_min_hours");
  await gapHours.fill("x");
  await gapHours.press("Tab");
  await expect(page.locator(".yn-me-setting-issue")).toHaveText([T.checks.settingInvalidGapHours.replace(/^settings\.csv: /, "")]);
  await expect(page.locator(".yn-me-setting.is-changed")).toHaveCount(4);
  await page.locator('[data-fk="csvmode:settings:csv"]').click();
  const csv = page.locator("#yn-me-csv-settings");
  await expect(csv).toHaveValue(/closing_business_day,5/);
  await expect(csv).toHaveValue(/plan_gap_ratio,50/);
  await expect(csv).toHaveValue(/standard_hours_per_month,150/);
  // CSV に選択肢に無い読める値（25%）を書いても、欄はその値を選んだまま（既定に戻して見せない）
  await csv.fill((await csv.inputValue()).replace("plan_gap_ratio,50", "plan_gap_ratio,25"));
  await page.locator('[data-fk="csv:apply:settings"]').click();
  await page.locator('[data-fk="csvmode:settings:table"]').click();
  await expect(page.locator("#yn-me-setting-plan_gap_ratio option:checked")).toHaveText(L.gapRatioOption.replace("{n}", "25"));
});
