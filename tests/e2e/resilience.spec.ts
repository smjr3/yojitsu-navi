/**
 * 一時的な失敗からの回復（SPEC §203）
 * - データの読み込みが 1 回失敗しても、やり直して画面が開く（毎回失敗するときは今までどおりエラーを出す）
 * - 計算根拠の明細の読み込みが 1 回失敗しても開く
 * - GitLab の読み込み（申請中の一覧）が 1 回失敗しても出る
 * - 申請の途中で応答だけ届かなかったとき、保存が済んでいれば申請済みにする（同じ変更を二重に申請させない）
 * - 2 つのタブで編集しても下書きが消えない（別のタブの変更・申請・取り消しに合わせる）
 */
import type { Page, Route } from "@playwright/test";
import { test, expect, gotoPage, tableByCaption, headerIndex, col, cell } from "./helpers/app.js";

const GITLAB = "https://gitlab.test/api/v4";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, PUT, OPTIONS", "content-type": "application/json" };
const cfg = { mode: "gitlab", gitlab: { apiBaseUrl: GITLAB, projectId: "grp/yn", targetBranch: "main", commitMode: "mr" } };

/** わざと失敗させた通信の記録は、テスト終了時の「エラー 0 件」の確認から外す */
function forgive(errors: { console: string[]; failedRequests: string[] }): void {
  errors.failedRequests.length = 0;
  errors.console.splice(0, errors.console.length, ...errors.console.filter((s) => !/Failed to load resource|net::ERR_|status of 50\d/.test(s)));
}

/** パターンに合う要求を、URL ごとに最初の n 回だけ失敗させる */
async function failFirst(page: Page, pattern: RegExp, how: "abort" | 503, n = 1): Promise<Map<string, number>> {
  const seen = new Map<string, number>();
  await page.route(pattern, async (route: Route) => {
    const url = route.request().url();
    const count = (seen.get(url) ?? 0) + 1;
    seen.set(url, count);
    if (count > n) return route.fallback();
    return how === "abort" ? route.abort("connectionreset") : route.fulfill({ status: 503, body: "busy" });
  });
  return seen;
}

test.describe("データの読み込み", () => {
  for (const path of ["/", "/contracts", "/contract?id=C001", "/customers", "/teams", "/members", "/workload", "/plan", "/masters", "/data-check"]) {
    for (const how of ["abort", 503] as const) {
      test(`${path}: 1 回目が失敗（${how === "abort" ? "回線が切れた" : "503"}）してもやり直して開く`, async ({ page, errors }) => {
        const seen = await failFirst(page, /\/_file\/.*\.json/, how);
        await gotoPage(page, path);
        await expect(page.locator(".yn-error")).toHaveCount(0);
        expect([...seen.values()].some((c) => c >= 2)).toBe(true);
        forgive(errors);
      });
    }
  }

  test("毎回失敗するときは、今までどおり読み込めなかったことを出す", async ({ page, errors }) => {
    await page.route(/\/_file\/data\/model\.[^/]*json/, (route) => route.abort("connectionreset"));
    await page.goto("/contracts");
    const box = page.locator("#page-skeleton .yn-error");
    await expect(box).toContainText("データを読み込めませんでした", { timeout: 20_000 });
    // 原因が分からないときは今までどおりの案内。「再読み込み」のボタンがある
    await expect(box.locator(".yn-load-cause")).toHaveAttribute("data-cause", "unknown");
    await expect(box).toContainText("最新のビルド");
    await expect(box.getByRole("button", { name: "再読み込み" })).toBeVisible();
    forgive(errors);
  });

  test("「再読み込み」を押すと読み直して開く", async ({ page, errors }) => {
    let fail = true;
    await page.route(/\/_file\/data\/model\.[^/]*json/, (route) => (fail ? route.abort("connectionreset") : route.fallback()));
    await page.goto("/contracts");
    const reload = page.locator("#page-skeleton .yn-error").getByRole("button", { name: "再読み込み" });
    await expect(reload).toBeVisible({ timeout: 20_000 });
    fail = false;
    await reload.click();
    await expect(page.locator(".yn-page-header").first()).toBeVisible();
    await expect(page.locator(".yn-error")).toHaveCount(0);
    forgive(errors);
  });

  test("開いたままのあいだにデータが公開し直されていたら、そう知らせる（内部のメッセージは出さない）", async ({ page, errors }) => {
    await page.route(/\/_file\/data\/model\.[^/]*json/, (route) => route.abort("connectionreset"));
    // 原因を調べる問い合わせ（このページを読み直す）には、別の日時にビルドしたページを返す
    await page.route(/\/contracts(\?.*)?$/, async (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      const res = await route.fetch();
      const body = (await res.text()).replace(/(<meta name="yn-build"[^>]*data-built-at=")[^"]*/, "$12099-01-01T00:00:00.000Z");
      await route.fulfill({ response: res, body });
    });
    await page.goto("/contracts");
    const box = page.locator("#page-skeleton .yn-error");
    await expect(box.locator(".yn-load-cause")).toHaveAttribute("data-cause", "stale", { timeout: 20_000 });
    await expect(box).toContainText("新しいデータが公開されました");
    await expect(box.locator("code")).toHaveCount(0);
    forgive(errors);
  });

  test("ネットワークにつながっていないときは、そう知らせる", async ({ page, errors }) => {
    await page.route(/\/_file\/data\/model\.[^/]*json/, (route) => route.abort("internetdisconnected"));
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => false }));
    await page.goto("/contracts");
    const box = page.locator("#page-skeleton .yn-error");
    await expect(box.locator(".yn-load-cause")).toHaveAttribute("data-cause", "offline", { timeout: 20_000 });
    await expect(box).toContainText("ネットワークにつながっていないようです");
    forgive(errors);
  });

  test("読み直しが通らないだけでは、回線の切断と決めつけない（配信側のログイン切れでも同じ失敗になる）", async ({ page, errors }) => {
    await page.route(/\/_file\/data\/model\.[^/]*json/, (route) => route.abort("connectionreset"));
    await page.route(/\/contracts(\?.*)?$/, (route) => (route.request().resourceType() === "document" ? route.fallback() : route.abort("connectionreset")));
    await page.goto("/contracts");
    const box = page.locator("#page-skeleton .yn-error");
    await expect(box.locator(".yn-load-cause")).toHaveAttribute("data-cause", "unknown", { timeout: 20_000 });
    await expect(box.getByRole("button", { name: "再読み込み" })).toBeVisible();
    forgive(errors);
  });

  test("計算根拠の明細が読めないときも、原因と「再読み込み」を出す", async ({ page, errors }) => {
    await page.route(/\/data\/worklogs\/[^/]+\.json/, (route) => route.fulfill({ status: 404, body: "" }));
    await gotoPage(page, "/contract?id=C008&unit=yen");
    const table = tableByCaption(page, "月ごとの予実");
    const h = await headerIndex(table);
    await cell(table.locator('tbody tr[data-key="2026-10"]'), col(h, "実績")).locator("button").click();
    const dlg = page.locator("dialog[open]").first();
    await dlg.getByRole("button", { name: "作業時間を読み込む" }).click();
    const note = dlg.locator(".yn-load-failed");
    await expect(note).toContainText("明細を読み込めませんでした");
    await expect(note.getByRole("button", { name: "再読み込み" })).toBeVisible();
    forgive(errors);
  });

  test("計算根拠の明細: 1 回目が 503 でも開く", async ({ page, errors }) => {
    const seen = await failFirst(page, /\/data\/worklogs\/[^/]+\.json/, 503);
    await gotoPage(page, "/contract?id=C008&unit=yen");
    const table = tableByCaption(page, "月ごとの予実");
    const h = await headerIndex(table);
    await cell(table.locator('tbody tr[data-key="2026-10"]'), col(h, "実績")).locator("button").click();
    const dlg = page.locator("dialog[open]").first();
    await dlg.getByRole("button", { name: "作業時間を読み込む" }).click();
    await expect(dlg.locator(".yn-bd-lazy table")).toBeVisible();
    expect([...seen.values()].some((c) => c >= 2)).toBe(true);
    await expect(dlg.locator(".yn-note-danger")).toHaveCount(0);
    forgive(errors);
  });
});

test.describe("GitLab との通信", () => {
  async function patchMasters(page: Page): Promise<void> {
    await page.route(/\/_file\/data\/masters\.[^/]*json/, async (route) => {
      try {
        const res = await route.fetch();
        const json = await res.json();
        await route.fulfill({ response: res, body: JSON.stringify({ ...json, masterEdit: cfg, headCommit: null }), headers: { ...res.headers(), "content-type": "application/json" } });
      } catch (e) {
        if (!/disposed|Target closed|has been closed/i.test(String((e as Error)?.message ?? e))) throw e;
      }
    });
  }

  interface Fault {
    /** 申請中の一覧の最初の n 回を 503 にする */
    listFails?: number;
    /** コミットは受け付けるが、応答を返さず回線を切る */
    dropCommitReply?: boolean;
    /** MR は作るが、応答を返さず回線を切る */
    dropMrReply?: boolean;
  }

  async function mock(page: Page, fault: Fault) {
    const calls: Array<{ method: string; url: string }> = [];
    const branches = new Map<string, string>();
    const mrs: Array<Record<string, unknown>> = [];
    let listSeen = 0;
    await page.route(`${GITLAB}/**`, async (route: Route) => {
      const req = route.request();
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      const url = req.url();
      const method = req.method();
      calls.push({ method, url });
      const json = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, body: JSON.stringify(body) });
      if (url.endsWith("/user")) return json(200, { username: "sato", name: "佐藤" });
      if (method === "POST" && url.endsWith("/repository/commits")) {
        const body = JSON.parse(req.postData()!) as { branch: string };
        branches.set(body.branch, "c0ffee");
        return fault.dropCommitReply ? route.abort("connectionreset") : json(201, { id: "c0ffee" });
      }
      if (method === "GET" && url.includes("/repository/branches/")) {
        const name = decodeURIComponent(url.split("/repository/branches/")[1]!);
        return branches.has(name) ? json(200, { name, commit: { id: branches.get(name) } }) : json(404, { message: "404 Branch Not Found" });
      }
      if (method === "POST" && url.endsWith("/merge_requests")) {
        const body = JSON.parse(req.postData()!) as { source_branch: string; title: string };
        const mr = { iid: mrs.length + 1, title: body.title, source_branch: body.source_branch, target_branch: "main", state: "opened", author: { username: "sato", name: "佐藤" }, created_at: "2026-10-27T01:00:00Z", web_url: `https://gitlab.test/grp/yn/-/merge_requests/${mrs.length + 1}` };
        mrs.push(mr);
        return fault.dropMrReply ? route.abort("connectionreset") : json(201, mr);
      }
      if (method === "GET" && url.includes("/merge_requests?")) {
        if (url.includes("source_branch=")) {
          const b = new URL(url).searchParams.get("source_branch");
          return json(200, mrs.filter((m) => m.source_branch === b));
        }
        if (++listSeen <= (fault.listFails ?? 0)) return route.fulfill({ status: 503, headers: CORS, body: "busy" });
        return json(200, mrs);
      }
      const one = /\/merge_requests\/(\d+)$/.exec(url);
      if (method === "GET" && one) return json(200, { ...mrs[Number(one[1]) - 1], user: { can_merge: false }, diff_refs: { base_sha: "b0", head_sha: "h1" }, has_conflicts: false });
      if (url.includes("/diffs?")) return json(200, []);
      return json(404, { message: "404" });
    });
    return { calls, mrs, count: (method: string, part: string) => calls.filter((c) => c.method === method && c.url.includes(part)).length };
  }

  async function open(page: Page, fault: Fault) {
    await patchMasters(page);
    const m = await mock(page, fault);
    await page.addInitScript(() => {
      sessionStorage.setItem("yojitsu-navi:gitlab-token", "glpat-x");
      if (!sessionStorage.getItem("__init")) {
        sessionStorage.setItem("__init", "1");
        localStorage.removeItem("yojitsu-navi:masters-draft:v1");
      }
    });
    await gotoPage(page, "/masters?view=rates");
    return m;
  }

  async function editAndApply(page: Page): Promise<void> {
    await page.getByRole("button", { name: "CSV で編集" }).click();
    const area = page.getByRole("textbox", { name: "単価 の CSV" });
    await area.fill((await area.inputValue()) + "部長,14000,2026-11\n");
    await page.getByRole("button", { name: "反映", exact: true }).click();
    await expect(page.locator(".yn-me-csv-result")).toContainText("追加 1");
    await page.getByRole("button", { name: "変更を申請する" }).click();
  }

  test("申請中の一覧: 1 回目が 503 でもやり直して出る", async ({ page, errors }) => {
    const m = await open(page, { listFails: 1 });
    await expect(page.locator(".yn-mr")).toBeVisible();
    await expect(page.locator(".yn-mr .yn-note-warn")).toHaveCount(0);
    await expect.poll(() => m.count("GET", "/merge_requests?")).toBeGreaterThanOrEqual(2);
    forgive(errors);
  });

  test("コミットの応答だけ届かなかった: 保存済みと確かめて申請済みにする（コミットは 1 回・下書きは消える）", async ({ page, errors }) => {
    const m = await open(page, { dropCommitReply: true });
    await editAndApply(page);
    await expect(page.locator(".yn-me-outcome.is-ok")).toContainText("変更を申請しました");
    expect(m.count("POST", "/repository/commits")).toBe(1);
    expect(m.count("POST", "/merge_requests")).toBe(1);
    expect(m.mrs).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem("yojitsu-navi:masters-draft:v1"))).toBeNull();
    forgive(errors);
  });

  test("MR の作成の応答だけ届かなかった: できている申請を使う（二重に作らない）", async ({ page, errors }) => {
    const m = await open(page, { dropMrReply: true });
    await editAndApply(page);
    await expect(page.locator(".yn-me-outcome.is-ok")).toContainText("変更を申請しました");
    expect(m.count("POST", "/merge_requests")).toBe(1);
    expect(m.mrs).toHaveLength(1);
    forgive(errors);
  });
});

test.describe("2 つのタブで編集する", () => {
  const DRAFT_KEY = "yojitsu-navi:masters-draft:v1";
  const bar = (page: Page) => page.locator(".yn-me-bar");

  async function addCsvLine(page: Page, label: string, line: string): Promise<void> {
    await page.getByRole("button", { name: "CSV で編集" }).click();
    const area = page.getByRole("textbox", { name: `${label} の CSV` });
    await area.fill((await area.inputValue()) + line + "\n");
    await page.getByRole("button", { name: "反映", exact: true }).click();
    await expect(page.locator(".yn-me-csv-result")).toContainText("追加 1");
  }

  async function twoTabs(page: Page, second = "/masters?view=holidays"): Promise<Page> {
    await page.addInitScript((key) => {
      if (!sessionStorage.getItem("__init") && !localStorage.getItem("__cleared")) {
        localStorage.setItem("__cleared", "1");
        localStorage.removeItem(key);
      }
      sessionStorage.setItem("__init", "1");
    }, DRAFT_KEY);
    await gotoPage(page, "/masters?view=rates");
    const other = await page.context().newPage();
    await gotoPage(other, second);
    return other;
  }

  test("片方で編集するともう片方にも出て、両方の変更が残る（読み直しても消えない・聞かれない）", async ({ page }) => {
    const other = await twoTabs(page);
    await addCsvLine(page, "単価", "部長,14000,2026-11");
    await expect(bar(page)).toContainText("未申請の変更 1 件");
    // もう片方（祝日を開いたまま）にも同じ変更が出る
    await expect(bar(other)).toContainText("未申請の変更 1 件");
    await addCsvLine(other, "祝日", "2026-12-30,年末休み");
    await expect(bar(other)).toContainText("未申請の変更 2 件");
    await expect(bar(page)).toContainText("未申請の変更 2 件");
    const files = await page.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}").files ?? {}).sort(), DRAFT_KEY);
    expect(files).toEqual(["holidays", "rates"]);
    // 先に編集したタブを読み直しても、両方の変更がそのまま（復元するかも聞かれない）
    await page.reload();
    await expect(bar(page)).toContainText("未申請の変更 2 件");
    await expect(page.getByRole("button", { name: "下書きを復元する" })).toHaveCount(0);
    await other.close();
  });

  test("マスタ編集のタブで変えた内容が、リソース計画のタブにも出る", async ({ page }) => {
    const other = await twoTabs(page, "/plan");
    await addCsvLine(page, "単価", "部長,14000,2026-11");
    await expect(bar(other)).toContainText("未申請の変更 1 件");
    await other.close();
  });

  test("片方で「編集をすべて取り消す」と、もう片方の同じ変更も消える", async ({ page }) => {
    const other = await twoTabs(page);
    await addCsvLine(page, "単価", "部長,14000,2026-11");
    await expect(bar(other)).toContainText("未申請の変更 1 件");
    await other.getByRole("button", { name: "編集をすべて取り消す" }).first().click();
    await other.locator("dialog[open]").getByRole("button", { name: "すべて取り消す" }).click();
    await expect(bar(other)).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY)).toBeNull();
    await other.close();
  });

  test("待たせているあいだにダイアログの内容を確定したら、古い下書きで上書きしない", async ({ page }) => {
    const other = await twoTabs(page);
    await other.getByRole("button", { name: "＋ 新しい祝日" }).click();
    const d = other.locator("dialog.yn-me-dialog[open]");
    await addCsvLine(page, "単価", "部長,14000,2026-11");
    await d.locator("#yn-me-f-date").fill("2027-08-13");
    await d.locator("#yn-me-f-name").fill("夏季休暇");
    await d.locator('[data-role="submit"]').click();
    await expect(d).toHaveCount(0);
    await expect(bar(other)).toContainText("未申請の変更 1 件");
    // 待たせていた下書き（単価だけ）が後から当たって、確定した祝日が消えない
    await other.waitForTimeout(1500);
    await expect(other.locator(".yn-me-diff-table").first()).toContainText("夏季休暇");
    const files = await other.evaluate((key) => Object.keys(JSON.parse(localStorage.getItem(key) ?? "{}").files ?? {}), DRAFT_KEY);
    expect(files).toEqual(["holidays"]);
    // もう片方も、確定した内容に合う
    await expect(page.locator(".yn-me-diff-table").first()).toContainText("夏季休暇");
    await other.close();
  });

  test("ダイアログを開いているあいだは差し替えず、閉じてから合わせる", async ({ page }) => {
    const other = await twoTabs(page);
    await other.getByRole("button", { name: "＋ 新しい祝日" }).click();
    await expect(other.locator("dialog.yn-me-dialog[open]")).toBeVisible();
    await addCsvLine(page, "単価", "部長,14000,2026-11");
    await other.waitForTimeout(500);
    await expect(other.locator("dialog.yn-me-dialog[open]")).toBeVisible();
    await expect(bar(other)).toHaveCount(0);
    await other.keyboard.press("Escape");
    await expect(bar(other)).toContainText("未申請の変更 1 件");
    await other.close();
  });
});
