/**
 * 確認が必要な実績の通知（SPEC §157）
 * - データ確認と同じ判定（mapWorklogs の unmapped）を人・月に分けるだけ。理由 → 種類（案件が見つからない・終了した案件・期間外）
 * - 契約ID が無い・不備で除外中は通知しない（管理する人が直すもの）
 * - 今月を含む直近 NOTICE_MONTHS か月だけ。見られる範囲は本人＋同じチーム＋率いるチームの配下。不在の人は出さない
 * - 吹き出し（noticeBell）: 同じ案件は 1 行にまとめ、閲覧した月の範囲だけ数える。0 件ならベルを出さない
 */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildNotices, mapWorklogs, noticeClosingDates, NOTICE_MONTHS, type Contract, type TeamRecord, type UnmappedWorklogGroup, type Worklog } from "../../src/core/index.js";
import { noticeBell } from "../../src/components/notice-bell.js";
import { T } from "../../src/i18n/index.js";
import { member } from "./fixtures.js";

const contract = (contractId: string, projectName: string, startMonth: string, endMonth: string): Contract =>
  ({ contractId, projectId: "", customerName: "顧客A", projectName, teamId: "T1", startMonth, endMonth, totalAmount: 1200000, note: "" }) as unknown as Contract;
const wl = (date: string, memberId: string, projectName: string, hours = 1): Worklog =>
  ({ date, memberId, memberName: memberId, customerName: "顧客A", projectName, task: "保守", hours }) as unknown as Worklog;
const rule = (projectName: string, contractId: string) => ({ customerName: "顧客A", projectName, contractId }) as never;

const team = (teamId: string, parentTeamId: string | null, leaderMemberId: string | null = null): TeamRecord => ({ teamId, name: teamId, parentTeamId, effectiveFrom: "2000-01", leaderMemberId });

describe("mapWorklogs の unmappedByMember", () => {
  it("未紐付けのまとまりを人・月に分ける（時間・件数の合計はまとまりと一致）", () => {
    const r = mapWorklogs([wl("2026-08-03", "M1", "旧案件", 2), wl("2026-09-01", "M1", "旧案件", 1.5), wl("2026-09-02", "M2", "旧案件", 1), wl("2026-09-02", "M2", "知らない案件", 3)], [rule("旧案件", "C1")], [contract("C1", "旧案件", "2025-04", "2026-03")]);
    const sum = (g: number) => r.unmappedByMember.filter((x) => x.group === g).reduce((s, x) => s + x.hours, 0);
    r.unmapped.forEach((g, i) => expect(sum(i)).toBe(g.hours));
    const old = r.unmapped.findIndex((g) => g.projectName === "旧案件");
    expect(r.unmappedByMember.find((x) => x.memberId === "M1" && x.month === "2026-09")!.days).toEqual([{ date: "2026-09-01", task: "保守", hours: 1.5 }]);
    expect(r.unmappedByMember.filter((x) => x.group === old).map((x) => [x.memberId, x.month, x.hours, x.count])).toEqual([
      ["M1", "2026-08", 2, 1],
      ["M1", "2026-09", 1.5, 1],
      ["M2", "2026-09", 1, 1],
    ]);
  });

  it("作業コードでまとめたまとまりは、人ごとに書いた案件名を持つ（最初の行の名前を他の人に付けない）", () => {
    const code = (date: string, memberId: string, projectName: string) => ({ ...wl(date, memberId, projectName), taskCode: "W-01" }) as unknown as Worklog;
    const r = mapWorklogs([code("2026-09-01", "M1", "案件甲"), code("2026-09-02", "M2", "案件乙")], [{ worklogCustomerName: "", worklogProjectName: "", taskCode: "W-01", contractId: "C1" } as never], [contract("C1", "旧案件", "2025-04", "2026-03")]);
    expect(r.unmapped).toHaveLength(1);
    expect(r.unmappedByMember.map((x) => [x.memberId, x.projectName])).toEqual([
      ["M1", "案件甲"],
      ["M2", "案件乙"],
    ]);
  });
});

describe("buildNotices", () => {
  const groups: UnmappedWorklogGroup[] = [
    { customerName: "顧客A", projectName: "終わった案件", hours: 0, count: 0, firstDate: "2026-09-01", lastDate: "2026-09-01", members: [], reason: "OUT_OF_PERIOD", contracts: [{ contractId: "C1", projectName: "終わった案件", startMonth: "2025-04", endMonth: "2026-03" }] },
    { customerName: "顧客A", projectName: "これから", hours: 0, count: 0, firstDate: "2026-09-01", lastDate: "2026-09-01", members: [], reason: "OUT_OF_PERIOD", contracts: [{ contractId: "C2", projectName: "これから", startMonth: "2027-01", endMonth: "2027-12" }] },
    { customerName: "顧客B", projectName: "無い案件", hours: 0, count: 0, firstDate: "2026-09-01", lastDate: "2026-09-01", members: [], reason: "UNREGISTERED_PROJECT" },
    { customerName: "顧客B", projectName: "除外中", hours: 0, count: 0, firstDate: "2026-09-01", lastDate: "2026-09-01", members: [], reason: "EXCLUDED_CONTRACT" },
  ];
  const byMember = [
    { group: 0, memberId: "M1", month: "2026-09", hours: 2, count: 1, lastDate: "2026-09-10" },
    { group: 1, memberId: "M1", month: "2026-10", hours: 1, count: 1, lastDate: "2026-10-01" },
    { group: 2, memberId: "M2", month: "2026-10", hours: 3, count: 2, lastDate: "2026-10-02" },
    { group: 3, memberId: "M2", month: "2026-10", hours: 5, count: 1, lastDate: "2026-10-02" },
    // 古い月（直近 3 か月の外）
    { group: 2, memberId: "M2", month: "2026-07", hours: 4, count: 1, lastDate: "2026-07-02" },
    { group: 2, memberId: "M3", month: "2026-10", hours: 1, count: 1, lastDate: "2026-10-02" },
    { group: 2, memberId: "M4", month: "2026-10", hours: 1, count: 1, lastDate: "2026-10-02" },
    { group: 2, memberId: "M5", month: "2026-10", hours: 1, count: 1, lastDate: "2026-10-02" },
  ] as const;
  const members = [
    member({ memberId: "M1", name: "一郎", teamId: "T11" }),
    member({ memberId: "M2", name: "二郎", teamId: "T11" }),
    member({ memberId: "M3", name: "三郎", teamId: "T12" }),
    member({ memberId: "M4", name: "四郎", teamId: "T11", status: "left", leave: "permanent", effectiveFrom: "2026-01" }),
    member({ memberId: "M5", name: "五郎", teamId: "T2" }),
    member({ memberId: "M9", name: "部長", teamId: "T1" }),
  ];
  const teams = [team("T1", null, "M9"), team("T11", "T1"), team("T12", "T1"), team("T2", null)];
  const build = (viewers: string[]) =>
    buildNotices({ asOfMonth: "2026-10", months: ["2026-10", "2026-11"], viewers: { "2026-10": viewers, "2026-11": viewers }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members, teams });

  it("理由 → 種類。契約ID が無い・除外中は出さない。直近 3 か月だけ", () => {
    expect(NOTICE_MONTHS).toBe(3);
    const n = build(["M1", "M2"]);
    expect(n.months).toBe(NOTICE_MONTHS);
    expect(n.items.M1!.map((i) => [i.kind, i.projectName, i.month])).toEqual([
      ["outOfPeriod", "これから", "2026-10"],
      ["ended", "終わった案件", "2026-09"],
    ]);
    expect(n.items.M2!.map((i) => [i.kind, i.projectName, i.month, i.hours, i.count])).toEqual([["notFound", "無い案件", "2026-10", 3, 2]]);
    // 終わった月・始まる月
    expect(n.items.M1!.find((i) => i.kind === "ended")!.endMonth).toBe("2026-03");
    expect(n.items.M1!.find((i) => i.kind === "outOfPeriod")!.startMonth).toBe("2027-01");
  });

  it("通知する期間は環境の設定で変えられる（§188）。4 か月なら 7 月の分も出る", () => {
    const n = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M2"] }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members, teams, noticeMonths: 4 });
    expect(n.months).toBe(4);
    expect(n.items.M2!.map((i) => i.month)).toEqual(["2026-10", "2026-07"]);
    const one = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M1"] }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members, teams, noticeMonths: 1 });
    expect(one.items.M1!.map((i) => i.month)).toEqual(["2026-10"]);
  });

  it("今月＋確定前の前月（§197）: 前月の確定日（閲覧した日で判定）までは前月の分も出す", () => {
    const closing = noticeClosingDates(["2026-10", "2026-11"], { closingBusinessDay: 3 }, []);
    expect(closing).toEqual({ "2026-10": "2026-10-05", "2026-11": "2026-11-04" });
    // 祝日の行が無い年（holidays.csv が今年までのとき）は国民の祝日を補う（1/1 元日。月の状態 §8・§49 と同じ）
    expect(noticeClosingDates(["2027-01"], { closingBusinessDay: 3 }, [{ date: "2026-11-03", name: "文化の日" }])).toEqual({ "2027-01": "2027-01-06" });
    const n = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M1"] }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members, teams, noticeMonths: 1, closing });
    expect(n.closing).toEqual(closing);
    // ビルドは前月の分も持つ（閲覧した日で画面が絞る）
    expect([...new Set(n.items.M1!.map((i) => i.month))]).toEqual(["2026-10", "2026-09"]);
    const L = T.notices as unknown as Record<string, string>;
    const months = (today?: string) => {
      const b = noticeBell(document, n, { id: "M1", name: "一郎", month: "2026-10", months: n.months, ...(today ? { today } : {}), only: true }, L);
      return b ? b.count : 0;
    };
    const onlyNow = n.items.M1!.filter((i) => i.month === "2026-10").length;
    expect(months("2026-10-05")).toBeGreaterThan(onlyNow);
    expect(months("2026-10-06")).toBe(onlyNow);
    // 閲覧した日が分からないときは今月だけ（出しすぎない）
    expect(months()).toBe(onlyNow);
    // 月数の設定（closing なし）は今までどおり
    const plain = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M1"] }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members, teams, noticeMonths: 1 });
    expect(plain.closing).toBeUndefined();
  });

  it("対応表の期間外は、契約の期間外と言わない（種類を分ける）", () => {
    const g: UnmappedWorklogGroup[] = [{ customerName: "顧客A", projectName: "続く案件", hours: 0, count: 0, firstDate: "2026-10-01", lastDate: "2026-10-01", members: [], reason: "RULE_OUT_OF_PERIOD" }];
    const n = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M1"] }, unmapped: g, unmappedByMember: [{ group: 0, memberId: "M1", month: "2026-10", hours: 1, count: 1, lastDate: "2026-10-01", days: [{ date: "2026-10-01", task: "保守", hours: 1 }] }], members, teams });
    expect(n.items.M1!.map((i) => i.kind)).toEqual(["ruleOutOfPeriod"]);
    const b = noticeBell(document, n, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, T.notices as unknown as Record<string, string>)!;
    expect(b.pop.querySelector(".yn-notice-msg")!.textContent).toBe("「続く案件」は2026年10月は対応表の期間外です");
  });

  it("本人＋同じチーム。率いるチームは配下も。終了した人・他のチームは出さない。誰も見ない人の分は持たない", () => {
    const n = build(["M1", "M9"]);
    expect(n.teams["2026-10"]).toEqual({ M1: ["M2"], M9: ["M1", "M3", "M2"].sort((a, b) => n.names[a]!.localeCompare(n.names[b]!, "ja")) });
    expect(Object.keys(n.items).sort()).toEqual(["M1", "M2", "M3"]);
    expect(n.names.M2).toBe("二郎");
  });

  it("同じ月の行がファイルで日付の順でなくても、月末の所属で振り分ける（§186）", () => {
    const rows = [...members, member({ memberId: "M2", name: "二郎", teamId: "T2", effectiveFrom: "2026-10", effectiveDate: "2026-10-20" }), member({ memberId: "M2", name: "二郎", teamId: "T11", effectiveFrom: "2026-10", effectiveDate: "2026-10-10" })];
    const n = buildNotices({ asOfMonth: "2026-10", months: ["2026-10"], viewers: { "2026-10": ["M1", "M5"] }, unmapped: groups, unmappedByMember: byMember.map((x) => ({ ...x, days: [] })), members: rows, teams });
    expect(n.teams["2026-10"]!.M5).toContain("M2");
    expect(n.teams["2026-10"]!.M1 ?? []).not.toContain("M2");
  });

  it("終了した人は、本人がユーザー名を持っていても自分の分を出さない（teams に載らない）", () => {
    const n = build(["M4", "M1"]);
    expect(n.teams["2026-10"]).not.toHaveProperty("M4");
    expect(n.teams["2026-10"]!.M1).toEqual(["M2"]);
    expect(n.items).not.toHaveProperty("M4");
  });
});

describe("noticeBell", () => {
  const L = T.notices as unknown as Record<string, string>;
  const notices = {
    months: 3,
    items: {
      M1: [
        { kind: "ended", customerName: "顧客A", projectName: "終わった案件", month: "2026-10", hours: 1, count: 1, endMonth: "2026-03", days: [{ date: "2026-10-14", task: "監視", hours: 1 }] },
        { kind: "ended", customerName: "顧客A", projectName: "終わった案件", month: "2026-09", hours: 2, count: 1, endMonth: "2026-03", days: [{ date: "2026-09-02", task: "調査", hours: 2 }] },
        { kind: "outOfPeriod", customerName: "顧客C", projectName: "これから", month: "2026-10", hours: 1, count: 1, startMonth: "2027-01", days: [{ date: "2026-10-01", task: "", hours: 1 }] },
        { kind: "notFound", customerName: "顧客B", projectName: "古い", month: "2026-06", hours: 2, count: 1, days: [{ date: "2026-06-01", task: "x", hours: 2 }] },
      ],
      M2: [{ kind: "notFound", customerName: "顧客B", projectName: "無い案件", month: "2026-10", hours: 3, count: 2, days: [{ date: "2026-10-05", task: "保守", hours: 3 }] }],
    },
    names: { M1: "一郎", M2: "二郎" },
    teams: { "2026-10": { M1: ["M2"] } },
  };
  it("何が問題かを言い切り、日付・作業名・時間を新しい日から並べる。同じ案件は 1 つにまとめる。範囲外の月は数えない", () => {
    const b = noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, L)!;
    expect(b.count).toBe(3);
    expect(b.button.getAttribute("aria-label")).toBe(L.button!.replace("{n}", "3"));
    const mine = [...b.pop.querySelectorAll(".yn-notice-me .yn-notice-item")];
    expect(mine.map((li) => li.querySelector(".yn-notice-msg")!.textContent)).toEqual(["「終わった案件」は2026年3月で終了しています", "「これから」は2027年1月からです"]);
    const days = [...mine[0]!.querySelectorAll(".yn-notice-days > li")].map((li) => [...li.children].map((c) => c.textContent));
    expect(days).toEqual([
      ["10月14日", "監視", "1h"],
      ["9月2日", "調査", "2h"],
    ]);
    expect(mine[1]!.querySelector(".yn-notice-task")!.textContent).toBe(L.noTask);
    const team = b.pop.querySelector(".yn-notice-person")!;
    expect(team.querySelector(".yn-notice-name")!.textContent).toBe("二郎");
    expect(team.querySelector(".yn-notice-msg")!.textContent).toBe("「無い案件」という案件がありません");
  });
  it("トークンの期限（§167）: 件数に 1 足し、実績の行より上に 1 行。在籍していない・マスタに無い人もトークンだけ出す", () => {
    const token = { days: 3, date: "2026-12-05", href: "./settings" };
    const b = noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check", token }, L)!;
    expect(b.count).toBe(4);
    expect(b.button.getAttribute("aria-label")).toBe(`${L.button!.replace("{n}", "3")}、${L.tokenTitle}`);
    const first = b.pop.firstElementChild!;
    expect(first.classList.contains("yn-notice-token")).toBe(true);
    expect(first.querySelector(".yn-notice-msg")!.textContent).toBe("トークンの期限まであと3日（12月5日）");
    expect(b.pop.querySelector(".yn-notice-title")).not.toBeNull();
    const none = noticeBell(document, notices, { id: null, name: "", month: "2026-10", months: 3, dataCheckHref: "./data-check", token }, L)!;
    expect(none.count).toBe(1);
    expect(none.pop.querySelectorAll(".yn-notice-item")).toHaveLength(0);
    expect(noticeBell(document, notices, { id: "M9", name: "", month: "2026-10", months: 3, dataCheckHref: "./data-check", token: null }, L)).toBeNull();
  });
  it("メンバー別の画面（only）: その人の行だけ。ベルの中にコピーは置かず、コピーの文は誰の・何が問題か・どの日のどの作業かを含む", async () => {
    const b = noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, L)!;
    expect(b.pop.querySelector(".yn-notice-copy")).toBeNull();
    // チームに載っていない人（teams に無い）でも、メンバー別の画面では出す
    const n = noticeBell(document, notices, { id: "M2", name: "二郎", month: "2026-10", months: 3, only: true } as never, L) as unknown as { list: HTMLElement; count: number; copy: HTMLButtonElement };
    expect(n.count).toBe(1);
    expect(n.list.querySelector(".yn-notice-msg")!.textContent).toBe("「無い案件」という案件がありません");
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (t: string) => ((copied = t), Promise.resolve()) }, configurable: true });
    n.copy.click();
    await Promise.resolve();
    expect(copied).toBe(["二郎さん、次の作業時間の確認をお願いします。", "・「無い案件」という案件がありません（顧客B）", "　10月5日　保守　3h"].join("\n"));
    await Promise.resolve();
    expect(n.copy.textContent).toBe(L.copied);
    expect(noticeBell(document, notices, { id: "M9", month: "2026-10", months: 3, only: true } as never, L)).toBeNull();
  });
  it("作業時間の登録先（§175）: URL があればベルにリンク（メンバー詳細には出さない。§184）、コピーの文の最後に URL。http(s) 以外は使わない", async () => {
    const url = "https://example.com/worktime";
    const b = noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check", entryUrl: url } as never, L)!;
    const a = b.pop.querySelector<HTMLAnchorElement>(".yn-notice-entry")!;
    expect(a.getAttribute("href")).toBe(url);
    expect(a.target).toBe("_blank");
    expect(a.rel).toContain("noopener");
    expect(noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, L)!.pop.querySelector(".yn-notice-entry")).toBeNull();
    expect(noticeBell(document, notices, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check", entryUrl: "javascript:alert(1)" } as never, L)!.pop.querySelector(".yn-notice-entry")).toBeNull();
    const n = noticeBell(document, notices, { id: "M2", name: "二郎", month: "2026-10", months: 3, only: true, entryUrl: url } as never, L) as unknown as { copy: HTMLButtonElement; entry?: unknown };
    expect(n.entry).toBeUndefined();
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (t: string) => ((copied = t), Promise.resolve()) }, configurable: true });
    n.copy.click();
    await Promise.resolve();
    expect(copied.split("\n").at(-1)).toBe(L.copyEntry!.replace("{url}", url));
  });
  it("ベルの中は 1 行に 3 日まで（残りは「ほか n 日」）。メンバー詳細では全部", () => {
    const many = { months: 3, items: { M1: [{ kind: "notFound", customerName: "顧客B", projectName: "無い", month: "2026-10", hours: 5, count: 5, days: [1, 2, 3, 4, 5].map((d) => ({ date: `2026-10-0${d}`, task: "x", hours: 1 })) }] }, names: { M1: "一郎" }, teams: { "2026-10": { M1: [] } } };
    const b = noticeBell(document, many, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, L)!;
    const lis = [...b.pop.querySelectorAll(".yn-notice-days > li")].map((li) => li.textContent);
    expect(lis).toHaveLength(4);
    expect(lis[3]).toBe("ほか2日");
    const n = noticeBell(document, many, { id: "M1", name: "一郎", month: "2026-10", months: 3, only: true } as never, L) as unknown as { list: HTMLElement };
    expect(n.list.querySelectorAll(".yn-notice-days > li")).toHaveLength(5);
  });
  it("閲覧した月の範囲に何も無ければ出さない", () => {
    expect(noticeBell(document, notices, { id: "M1", name: "一郎", month: "2027-03", months: 3, dataCheckHref: "./data-check" }, L)).toBeNull();
    expect(noticeBell(document, {}, { id: "M1", name: "一郎", month: "2026-10", months: 3, dataCheckHref: "./data-check" }, L)).toBeNull();
  });
});
