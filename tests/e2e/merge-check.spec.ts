/**
 * 別々の申請が同じ ID の行を足しても、承認の前に止める（SPEC §160）
 * - 保存: 申請中の変更と同じ値の行（uniqueColumns の組。単価なら役職と適用開始月）を足すと、その行に error を出して申請できない
 * - 新しい案件の案件ID の続き番号は、申請中の変更で使っている ID を飛ばす
 * - 承認の直前: 申請を本体の今の内容に当てた結果を検証し、承認すると新しく error が起きるなら承認しない（行の競合にならない重複）
 */
import type { Page, Route } from "@playwright/test";
import { test, expect, gotoPage } from "./helpers/app.js";
import { ROOT_DIR } from "./constants.js";
import { buildMastersPayload } from "../../src/data/_masters.js";
import { MASTER_FILES, MASTER_FILE_IDS } from "../../src/core/masterEdit.js";

const PAYLOAD = buildMastersPayload(ROOT_DIR);

async function patchMasters(page: Page, masterEdit: unknown): Promise<void> {
  await page.route(/\/_file\/data\/masters\.[^/]*json/, async (route) => {
    try {
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({ response: res, body: JSON.stringify({ ...json, masterEdit, headCommit: null }), headers: { ...res.headers(), "content-type": "application/json" } });
    } catch (e) {
      if (!/disposed|Target closed|has been closed/i.test(String((e as Error)?.message ?? e))) throw e;
    }
  });
}

const DEMO = { mode: "demo", gitlab: { apiBaseUrl: "https://gitlab.demo.invalid/api/v4", projectId: "demo/yojitsu-navi", targetBranch: "main", commitMode: "mr" } };

async function useDemo(page: Page): Promise<void> {
  await patchMasters(page, DEMO);
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem("__init")) {
        sessionStorage.setItem("__init", "1");
        localStorage.setItem("yojitsu-navi:gitlab-demo-role", "leader");
        sessionStorage.setItem("yojitsu-navi:gitlab-token", "demo");
      }
    } catch {}
  });
}

/** 単価の CSV に 1 行足して反映する */
async function addRateViaCsv(page: Page, line: string): Promise<void> {
  await gotoPage(page, "/masters?view=rates");
  await page.getByRole("button", { name: "CSV で編集" }).click();
  const area = page.getByRole("textbox", { name: "単価 の CSV" });
  await area.fill((await area.inputValue()) + line + "\n");
  await page.getByRole("button", { name: "反映", exact: true }).click();
  await expect(page.locator(".yn-me-csv-result")).toContainText("追加 1・変更 0・削除 0");
}

test.describe("デモ: 保存の前に止める", () => {
  test("申請中の変更と同じ役職・適用開始月の単価を足すと、その行に理由を出して申請できない", async ({ page }) => {
    await useDemo(page);
    await addRateViaCsv(page, "部長,14000,2026-11");
    await page.getByRole("button", { name: "変更を申請する" }).click();
    await expect(page.locator(".yn-me-outcome.is-ok")).toContainText("変更を申請しました");
    await expect(page.locator(".yn-mr .yn-mr-item")).toHaveCount(1);

    await addRateViaCsv(page, "部長,15000,2026-11");
    await expect(page.locator(".yn-mr[aria-busy=\"false\"]")).toHaveCount(1);
    await expect(page.getByText(/申請中の変更（.* さん: マスタ更新: 単価）でも追加されています/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "変更を申請する" })).toBeDisabled();
  });

  test("新しい案件の案件ID は、申請中の変更で使っている ID を飛ばす", async ({ page }) => {
    await useDemo(page);
    const url = "/masters?view=contracts&new=1&customer_name=" + encodeURIComponent("新しい顧客") + "&project_name=" + encodeURIComponent("新しい保守") + "&start_date=2026-08-01";
    await gotoPage(page, url);
    let dialog = page.locator("dialog[open]");
    const first = await dialog.locator("#yn-me-f-contract_id").inputValue();
    expect(first).toMatch(/^C\d+$/);
    await dialog.locator("#yn-me-f-end_date").fill("2027-03-31");
    await dialog.locator("#yn-me-f-total_amount").fill("1200000");
    await dialog.locator("[data-role=submit]").click();
    const confirm = dialog.locator(".yn-me-confirm:not([hidden])");
    await expect.poll(async () => (await page.locator("dialog[open]").count()) === 0 || (await confirm.count()) > 0).toBe(true);
    if ((await page.locator("dialog[open]").count()) > 0) await dialog.locator("[data-role=submit]").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await page.getByRole("button", { name: "変更を申請する" }).click();
    await expect(page.locator(".yn-me-outcome.is-ok")).toContainText("変更を申請しました");

    // 本体はまだ変わっていない（承認前）が、次の番号は申請中の ID を避ける
    await gotoPage(page, url.replace("新しい保守", "別の保守"));
    await expect(page.locator(".yn-mr[aria-busy=\"false\"]")).toHaveCount(1);
    await page.locator("dialog[open]").getByRole("button", { name: "キャンセル" }).click().catch(() => {});
    await page.getByRole("button", { name: /新しい案件/ }).click();
    // まず正式な案件から探す画面（§195）。ここでは正式な案件に無い案件として入力する
    await page.locator('dialog[open] [data-role="manual"]').click();
    dialog = page.locator("dialog[open]");
    const second = await dialog.locator("#yn-me-f-contract_id").inputValue();
    expect(second).toMatch(/^C\d+$/);
    expect(second).not.toBe(first);
  });
});

// ---- 本物の API 形式（page.route のモック） ----
const GITLAB = "https://gitlab.test/api/v4";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json" };
const CFG = { mode: "gitlab", gitlab: { apiBaseUrl: GITLAB, projectId: "grp/yn", targetBranch: "main", commitMode: "mr" } };
const CONTRACTS_PATH = PAYLOAD.files.contracts.repoPath ?? "data/contracts.csv";
const BASE = PAYLOAD.files.contracts.text;
const b64 = (t: string) => Buffer.from(t, "utf8").toString("base64");

/** 見出しに合わせた 1 行 */
function contractLine(v: Record<string, string>): string {
  const header = BASE.split(/\r?\n/)[0]!.split(",");
  return header.map((h) => v[h] ?? "").join(",");
}
const withRow = (line: string) => BASE.replace(/\n?$/, "\n") + line + "\n";

/** 申請 21（鈴木さん）: 案件 C900 を足す。本体には別の申請で C900 が先に入っている（行は離れているので GitLab では競合にならない） */
async function openWithDuplicate(page: Page, { latestHasDuplicate }: { latestHasDuplicate: boolean }): Promise<{ merges: string[]; others: string[] }> {
  const mine = contractLine({ contract_id: "C900", customer_name: "後の顧客", project_name: "後の保守", start_date: "2026-04-01", end_date: "2027-03-31", total_amount: "1000000" });
  const theirs = contractLine({ contract_id: latestHasDuplicate ? "C900" : "C901", customer_name: "先の顧客", project_name: "先の保守", start_date: "2026-04-01", end_date: "2027-03-31", total_amount: "2000000" });
  const merges: string[] = [];
  const others: string[] = [];
  await patchMasters(page, CFG);
  await page.route(`${GITLAB}/**`, async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = req.url();
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, body: JSON.stringify(body) });
    const summary = { iid: 21, title: "マスタ更新: data/contracts.csv", source_branch: "masters/21-suzuki", target_branch: "main", state: "opened", author: { username: "suzuki", name: "鈴木" }, created_at: "2026-11-21T01:00:00Z" };
    if (url.endsWith("/user")) return json(200, { username: "sato", name: "佐藤" });
    if (url.includes("/merge_requests?")) return json(200, [summary]);
    if (url.includes("/merge_requests/21/diffs")) return json(200, [{ old_path: CONTRACTS_PATH, new_path: CONTRACTS_PATH }]);
    if (/\/merge_requests\/21\/merge/.test(url)) {
      merges.push(url);
      return json(200, { ...summary, state: "merged" });
    }
    if (/\/merge_requests\/21$/.test(url)) return json(200, { ...summary, user: { can_merge: true }, diff_refs: { base_sha: "b0", head_sha: "h21" }, sha: "h21", head_pipeline: { status: "success" }, has_conflicts: false, detailed_merge_status: "mergeable" });
    const file = /\/repository\/files\/([^/?]+)(\/raw)?\?ref=([^&]+)/.exec(url);
    if (file && decodeURIComponent(file[1]!) === CONTRACTS_PATH) {
      const ref = file[3];
      const text = ref === "b0" ? BASE : ref === "h21" ? withRow(mine) : withRow(theirs);
      if (file[2]) return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/plain" }, body: text });
      return json(200, { encoding: "base64", content: b64(text), last_commit_id: "latest" });
    }
    // 申請で変わらないマスタは本体の今の中身（ファイル間の参照も今の内容で確かめる）
    const other = file ? MASTER_FILE_IDS.find((id) => (PAYLOAD.files[id].repoPath ?? MASTER_FILES[id].path) === decodeURIComponent(file[1]!)) : undefined;
    if (file && other && file[2] && PAYLOAD.files[other].exists !== false) {
      others.push(other);
      return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/plain" }, body: PAYLOAD.files[other].text });
    }
    if (file) return json(404, { message: "404 File Not Found" });
    return json(404, { message: "404" });
  });
  await page.addInitScript(() => sessionStorage.setItem("yojitsu-navi:gitlab-token", "glpat-x"));
  await gotoPage(page, "/masters?view=contracts");
  await expect(page.locator('.yn-mr[aria-busy="false"]')).toHaveCount(1);
  return { merges, others };
}

async function approve(page: Page): Promise<void> {
  const item = page.locator(".yn-mr-item").first();
  await item.getByRole("button", { name: /を承認$/ }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "承認する" }).click();
}

test.describe("承認の直前に最新の内容と合わせて確かめる", () => {
  test("先に入った変更と同じ案件ID を足す申請は、競合が無くても承認しない。理由を出す", async ({ page }) => {
    const { merges, others } = await openWithDuplicate(page, { latestHasDuplicate: true });
    await approve(page);
    const notice = page.locator(".yn-mr .yn-me-outcome.is-error");
    await expect(notice).toContainText("「マスタ更新: 案件」は承認しませんでした");
    await expect(notice).toContainText("C900");
    await expect(notice).toBeFocused();
    expect(merges).toEqual([]);
    await expect(page.locator(".yn-mr .yn-mr-item")).toHaveCount(1);
    // 申請で変わらないマスタも本体の今の中身を読んで確かめる
    expect(others).toContain("members");
  });

  test("重複しなければ、これまでどおり承認する", async ({ page }) => {
    const { merges } = await openWithDuplicate(page, { latestHasDuplicate: false });
    await approve(page);
    await expect(page.locator(".yn-mr .yn-me-outcome.is-ok")).toContainText("承認しました");
    expect(merges).toHaveLength(1);
  });
});
