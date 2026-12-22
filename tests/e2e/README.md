# E2E テスト（Playwright）

ビルド済みの `dist/` を静的サーバで配信し、Chromium（headless）で画面を検証する。
計算の期待値は `data/` から計算コア（`src/core`）で作った Model（`buildModel(dataset, {asOf: "2026-10-27"})`）なので、
**画面の数値は必ず core と一致**しなければならない。

```bash
npm run test:e2e                      # 全件 = playwright test -c tests/e2e/playwright.config.ts
npm run test:e2e:smoke                # 縮小版 = 上に --grep @smoke
```

## 縮小版（`@smoke`）

<!-- pkg:start -->
```mermaid
flowchart LR
  pr["Pull Request"] -->|"縮小版 @smoke"| s["約 40 件"]
  main["main へのマージ"] -->|"全件を 3 分割"| f["全件"]
  local["マージ前のローカル"] -->|"全件"| f
```

GitHub Actions の分数を節約するため、CI は Pull Request では縮小版、`main` への push（マージ）では全件を 3 分割（`--shard`）で並べて走らせる（`.github/workflows/ci.yml` の `e2e-full`。1 本だと 60 分を超えるため）。
<!-- pkg:end -->
<!-- own:start
全件は時間がかかるので、変更の途中では縮小版（`npm run test:e2e:smoke`）で確かめ、MR を出す前に全件（`npm run test:e2e`）を通す。
own:end -->
縮小版は `{ tag: "@smoke" }` を付けたテストだけ（約 40 件、ローカル 2 workers で 40 秒前後）:

- `smoke.spec.ts` のすべて（全ページがエラー 0 で開く、404）
- `screen-text.spec.ts` の各画面の説明文の量
- `fonts.spec.ts` の同梱フォントの読み込み
- 主要な操作の代表 1〜2 件ずつ: KPI の突合と単位の切替（numbers）、遷移と上部タブ（navigation）、計算根拠（breakdown）、顧客・メンバー・工数の画面、マスタ編集の追加とダウンロード（masters）、デモの保存 → マージ（gitlab-merge）、リソース計画の表示とセルの修正（plan / plan-cells）、検証の一覧から該当の行へ（issue-list）、テーマ（設定画面）（ui-controls）

画面幅・ダーク・モンキー・回帰などは全件だけで走る。全件はマージ前にローカルで通す。主要な画面・操作を足したら、その代表のテストに `@smoke` を付ける。

## 流れ

```mermaid
flowchart LR
  gs["global-setup.ts<br>基準日を固定して npm run build"] --> srv["serve.mjs が dist/ を配信"]
  srv --> spec["各 spec が画面を開く"]
  core["src/core で data/ から<br>期待値の Model を作る"] --> spec
  spec --> cmp{"画面の数値 ＝ core の値？<br>エラー 0？"}
  cmp -->|"はい"| pass["合格"]
  cmp -->|"いいえ"| fail["失敗（レポート・スクリーンショット）"]
```

1. `global-setup.ts` が `YOJITSU_AS_OF=2026-10-27 npm run build` を 1 回実行（`E2E_SKIP_BUILD=1` で省略。dist が無ければ結局ビルドする）。入力が変わっていればキャッシュは `npm run build` が捨てる（docs/DATA_LOADERS.md）
2. `webServer` が `node tests/e2e/serve.mjs dist 4173` を起動（cleanUrls: `/teams` → `teams.html`、無いものは 404、`/__health` は常に 200）
3. 各 spec が `http://127.0.0.1:4173` を開いて検証

## 環境変数

| 変数 | 意味 |
|---|---|
| `PW_CHROMIUM_PATH` | Chromium の実行ファイル。Playwright の版と同梱ブラウザの版がずれている環境（例: `/opt/pw-browsers/chromium`）で設定する。CI は `npx playwright install --with-deps chromium` 済みなので**未設定**でよい |
| `E2E_SKIP_BUILD=1` | ビルドを省略して既存の `dist/` を使う（ローカルで繰り返すとき） |
| `E2E_PORT` | 配信ポート（既定 4173） |
| `MONKEY_SEEDS` | モンキーテストのシード。`1,2,3`（既定）のような一覧か、`10` のような個数 |
| `MONKEY_ACTIONS` | モンキーテストの 1 ページあたりの操作回数（既定 150） |
| `CI` | 設定時: retries 1、workers 2、`test.only` 禁止、既存サーバの再利用なし |

例（この開発コンテナ）:

```bash
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run test:e2e
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium E2E_SKIP_BUILD=1 npx playwright test -c tests/e2e/playwright.config.ts numbers   # 1 ファイルだけ
```

## スイート

| ファイル | 内容 |
|---|---|
| `smoke.spec.ts` | 全ページがエラー 0・失敗リクエスト 0 で開き、h1 と今日（計算基準日）2026-10-27 がある（リソース計画・マスタ編集・設定は今日の表示が無いので h1 まで） |
| `numbers.spec.ts` | KPI・チーム行・契約行・案件詳細の月行が core と一致。単位の切替、期間プリセット、着地方式、チーム絞り込み、URL ⇄ 状態 |
| `breakdown.spec.ts` | 計算根拠パネル: 実績・作業時間の遅延読み込み・予算の月割り・消化率・着地見込み、Esc・フォーカス |
| `navigation.spec.ts` | 遷移・パンくず・木の折りたたみ・並べ替え・絞り込み・Excel 出力（読み戻して照合） |
| `customers.spec.ts` / `members.spec.ts` / `team-detail.spec.ts` / `workload.spec.ts` | 顧客別・メンバー別・チーム詳細・作業時間の各画面（数値の突合・遷移・Excel・狭幅・ダーク） |
| `workload-plan.spec.ts` | 作業時間の強化（§150）: 計画との差の色と根拠・不在を隠す・先頭 10 行・データ確認への導線・案件の開閉・月ごと・グラフの計画の線と単位と棒を押す・ダーク 390px |
| `detail-view.spec.ts` | 閲覧画面のレビュー指摘の回帰（明細は常に円、単価なしは赤くしない、顧客 → 案件一覧の絞り込み など） |
| `masters.spec.ts` / `gitlab-merge.spec.ts` | マスタ編集（追加・修正・削除・下書き・差分・保存方式）と GitLab へのマージ方式（デモ・API のモック） |
| `mr-pending.spec.ts` | マージ待ちの一覧の開閉・対応が必要なものを先に・競合ありのマージで載せ直してマージ・幅ごとのはみ出し（§126） |
| `plan-keyboard.spec.ts` | リソース計画のキーボード入力（数字で始める・F2/Delete・Enter で次の月へ・マウスでは残る・Home/End・名前との行き来・変換中の Enter・390px で名前の列に隠れない。SPEC §145） |
| `plan-fit.spec.ts` | リソース計画のワンクリック調整（載せると「編集」「合計1.0に」・吹き出しと重ならない・人の行は作業が 1 つの月だけ・超過を引く／不足を足す・引ききれなければ外す・編集欄のボタンと = キー・過去の月は確認・指で触れたときは出さない。SPEC §173） |
| `plan-future.spec.ts` | 先の作業時間を取り込む（計画より多い人・案件・月だけボタンと一覧に出る・選んで取り込む・今月は確認してから・その月だけ・取り込むと消える・キャンセル・取り込むものが無い組織では出さない・390/768px ダーク。SPEC §192） |
| `plan.spec.ts` / `plan-cells.spec.ts` | リソース計画（組織の配下・リーダー・セル編集・案件で選ぶ・候補から選ぶ入力欄・1.0 超は黄／1.0 未満は青系。SPEC §41） |
| `plan-groups.spec.ts` | リソース計画の人の行と作業の行の見分け・開閉（名前の開閉の印・作業の数・すべて開く／閉じる・開いた状態をタブで覚える・枝の線と区切り線。SPEC §112） |
| `disclosure.spec.ts` | 開閉の印（枠付きの四角）を全画面でそろえる・文字の大きさに追随・組織ツリーの印の外側でも開閉・折り返しの位置（SPEC §143） |
| `plan-empty.spec.ts` | リソース計画で計画が何も入っていない人の印・「なし」のセル・「計画なし n人」の絞り込み、計画を入れると外れる、対象外（不在・所属なし）、390px・ダーク（SPEC §116） |
| `plan-amount.spec.ts` | リソース計画のグラフの「金額」（顧客ごとの積み上げ・予算・目標の上限・上限超・覚える）とセルの編集欄の目標の上限までの余力（入力中の値で数え直す・作業を追加で選んだ案件。SPEC §122） |
| `plan-target-alerts.spec.ts` | リソース計画の目標の警告（未達見込みの目標・月の見出しの「!」・組織の配下・編集後の計画で出し直し。SPEC §110） |
| `notices.spec.ts` | 確認が必要な実績のベル（件数・本人の「終了した案件」・チームのメンバーは畳む・今月の残りと同時に開かない・トークン無しでは出ない・390/768px ダークで収まる・トークンの期限の 1 行から設定画面へ・設定画面の期限。SPEC §157・§167） |
| `my-hours.spec.ts` | 今月の残り時間（メンバー詳細・GitLab のトークンの持ち主にだけ出るヘッダー右上のボタンと吹き出し・トークン無しでは出ない・390/768px ダークで収まる・メンバー詳細は「運用保守以外を含む」に従う。SPEC §113・§136） |
| `issue-list.spec.ts` | 検証の一覧（1.0 超は警告・名前で示す・押すと該当の行へ（組織・年度・絞り込み・他画面）・8 件超・エラー赤／警告黄・各画面幅・ダーク）。SPEC §40 |
| `chart-zoom.spec.ts` | グラフの拡大表示（ダイアログで描き直す・開く・閉じる・はみ出さない・吹き出し。各画面幅・ライト/ダーク）。SPEC §33 |
| `fonts.spec.ts` | 画面フォント: 同梱の BIZ UDPゴシック（400・700）が各画面で読み込まれる・外部への通信がない・数字 0〜9 の幅がすべて同じ（ライト/ダーク）。SPEC §46 |
| `ui-controls.spec.ts` | テーマ切替・期間指定・「?」の吹き出し（各画面幅・ライト/ダーク） |
| `no-ids.spec.ts` | 閲覧画面（本文・ホバー・計算根拠のダイアログ・作業時間）に社員番号・チーム ID・案件 ID を出さないこと（マスタ編集・データ確認・設定は対象外）。SPEC §139 |
| `screen-text.spec.ts` | 画面の説明文の量（各画面の本文の文章は合計 120 文字・1 段落 70 文字まで。説明は「?」へ）と、GitLab のトークン入力が設定画面だけにあること。SPEC §37 |
| `colors.spec.ts` | 予算の線の太さ（§147）と色の意味（青＝予算・橙＝実績・赤＝超過・紫＝目標の上限・赤紫＝計画なし）が今月の進捗・金額のグラフ・消化率のメーター・体制図でそろう（ライト／ダーク）。SPEC §131 |
| `daily.spec.ts` | 今月の進捗（今月を含む期間だけ全体・チーム・顧客・案件に出る・KPI と表が core と一致・根拠の式・チーム詳細のメンバー×日の表と「超過」・役職の列・並べ替え・「列」・Excel（§124）・今月外で「null」を出さない・各画面幅・ダーク）。SPEC §61 |
| `monthly-prelim.spec.ts` | 月次推移の今月の速報（全体・チーム・メンバー詳細で斜線の棒・pattern の参照・凡例、ダーク、今月を含まない期間では出ない）。SPEC §125 |
| `chart-units.spec.ts` | グラフの単位の切り替え（月次推移の四半期・年度・週・日、日ごとの実績は選んだときだけ読む・1 回だけ、ブラウザに覚える、今月の進捗の今四半期・今年度と言葉（週は無い）、日・週は予算を出さない、メンバーごとの今月の時間は今月のまま、メンバー詳細、各画面幅・ダークではみ出さない）。SPEC §130 |
| `cost-split.spec.ts` | 実績を工数と費用に分けて見る（月次推移の「合計｜工数｜費用」。合計は 2 段、工数・費用はそれぞれの予算と比べる、工数 ＋ 費用 ＝ 合計、上の数字は変わらない、ブラウザに覚える、費用の無い案件には出さない、四半期・週）。SPEC §211 |
| `today.spec.ts` | 今日は開いた人の今日（日本時間）（SPEC §75）: 固定しないビルドの `model.json` を時計を進めて開くと、今日・今月の進捗の月・残りの営業日が今日になり、取り込みが止まっていれば取得日時が警告色。固定したビルドは変わらない |
| `version.spec.ts` | 設定画面のバージョン情報（package.json の version・ビルドしたコミット・ビルド日時、はみ出さない）。SPEC §59 |
| `diagrams.spec.ts` | 使い方・計算ルールの図（Mermaid）: すべて描ける・図の部品は図のある画面だけで 1 回読む・表示モード・テーマカラー・文字の大きさで描き直す・390px ダークではみ出さない・README と docs の図の記法も確かめる。SPEC §170 |
| `guide.spec.ts` | 使い方（「⋯」から開く・ページの一覧でページ・節へ移動・前後のページで通読・リンクがすべてアプリ内で開け行き先がある・スマホ幅ではみ出さず一覧は畳む・見取り図の番号と説明の対応）。SPEC §47・§195 |
| `guide-links.spec.ts` | 全画面・マスタ編集の全タブとダイアログ・リソース計画の「?」に「使い方で詳しく」があり、行き先の節がある。マウスで吹き出しのリンクへ動かせる、スマホ幅で押せる。SPEC §195 |
| `task-codes.spec.ts` | データ確認の「未登録の作業コード」「作業名が変わった作業コード」（SK-900・SK-004 の一致の変化・SK-005）、見出しの位置、390/768/1024/1280px・ダークではみ出しなし。SPEC §92 |
| `header-nav.spec.ts` | ヘッダーの並び（右上はリソース計画だけで大きめ、マスタ編集・使い方・データ確認・計算ルールは「⋯」のメニュー・開閉・選択状態・スマホ幅で 1 段）。SPEC §45・§52 |
| `scale-data.spec.ts` | 実運用規模のデータ: 不在の人（退職・育休など）の表示、すべて 0 のグラフ、長い名前で 390px からはみ出さない |
| `qa-regressions.spec.ts` | 実操作 QA で見つけた不具合の再発防止 |
| `org-chart.spec.ts` | 体制図（表 ⇄ 体制図の切り替えと URL・表示だけ・組織とメンバーと色が core と一致・＋／−・月送りとフォーカス・吹き出し・応援／ヘルプ・ずれは確定月だけ・各幅ダークではみ出さない）。SPEC §76 |
| `switch-position.spec.ts` | 表示の切り替え（表／体制図・色・表／期間・まとめ方）が見出しの下の左にそろう（1280px・390px ダーク、はみ出さない、「列」・Excel は右、まとめ方を変えても位置が残る）。SPEC §144 |
| `member-tip.spec.ts` | 氏名の吹き出し（合わせる・フォーカスで出て Esc で消える、吹き出しは 1 つだけ、ID・金額を出さない、不在、チーム詳細のリーダー・作業時間、指で触れたときは出さない）。SPEC §148 |
| `contract-timeline.spec.ts` | 案件一覧の「期間」（表 ⇄ 期間と URL・戻る、件数が表と同じ、期間外は既定で出さず終わった案件は薄く最後、まとめ方・並べ方を覚える・畳む、終了が近い、長い期間は中だけ横スクロールし今日が見える、各幅・ダークではみ出さず名前の列が残る）。SPEC §132 |
| `journeys.spec.ts` | 利用の流れ（画面をまたいで確かめる）: 単位・期間をタブと詳細で保つ、チーム詳細から絞ったままタブ・リソース計画へ、並べ替え・検索して詳細から戻ると元どおり、今月分が無いときに緑を出さない、異動してきた人に応援を付けない、リソース計画の他の組織の確認要求を畳む。SPEC §136 |
| `a11y.spec.ts` | Tab 到達、aria-sort、dialog の role、画像の代替、状態チップの文字、390px、ダーク、印刷 |
| `monkey.spec.ts` | シード付きランダム操作（クリック・キー・select・リサイズ・戻る/進む）。毎操作後に 例外 0・`NaN` 等の非表示・h1 あり・ダイアログが Esc で閉じる、を確認。候補の判定はページ内で 1 回にまとめている（5 倍データでボタンが数千あるため） |

## 失敗したとき

- レポート: `tests/e2e/report/index.html`（`npx playwright show-report tests/e2e/report`）。CI で保存するなら `tests/e2e/report/` をアーティファクトにする
- スクリーンショットとトレース: `tests/e2e/test-results/`（トレースは CI のリトライ時のみ `trace: on-first-retry`）
- モンキーの再現: `MONKEY_SEEDS=<seed> npx playwright test -c tests/e2e/playwright.config.ts monkey -g "seed=<seed>"`。エラーメッセージの trace が操作の順序

## 設計メモ

- セレクタは `docs/UI_NOTES.md` のもの（`.yn-kpi .yn-kpi-value`、`.yn-seg-btn[data-preset|data-unit]`、`#yn-filter-from/to/team/method`、`dialog.yn-dialog[open]`、`table tbody tr[data-key]`、`.yn-row-link`、`.yn-tree-toggle`、`.yn-table-toolbar .yn-export`、`#yn-f-*`、`.yn-forecast-card.is-selected`）。表の列は**見出しの文字**（予算・実績・残予算…）で引くので列の追加・並び替えに強い
- 単位: 画面の既定は円（SPEC §169。`DEFAULT_UNIT` は config の `currency.defaultUnit` から導出）。厳密に突き合わせるテストは URL に `unit=yen` を付けて円で比べ、既定単位の画面は `yen(v, DEFAULT_UNIT)` で比べる。計算根拠 dialog と Excel の金額は常に円（`yen(v, "yen")`）
- `helpers/app.ts` の `test` は auto フィクスチャで console.error / pageerror / 失敗リクエストを集め、テスト終了時に 0 件を要求する
- `helpers/core.ts` が `src/core` と `scripts/lib/load.ts` を直接 import する（Playwright の TS ローダが `.js` 拡張子の import を `.ts` に解決する）
