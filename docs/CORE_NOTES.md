# 計算コア 実装メモ（SPEC の解釈と決定事項）

`src/core/` の実装にあたって SPEC.md が曖昧だった点と、採った決定。SPEC を更新する際の参考。

`src/core/` は npm パッケージ `yojitsu-navi` で import できる計算コアのソースでもあります（SPEC §43・§84）。`src/core/` の中から読んでよいのは `src/core/` と `src/i18n/`（`index.js`・`ja.js`）だけです（ほかを読むとパッケージに入りません。`tests/integration/app-package.test.ts` が検査）。`index.ts` の公開 API を消す・引数を変えるときはパッケージの版（ルートと `packages/app/package.json`）の 1 桁目を上げます。

## 解釈・決定事項
## 計算の流れ

```mermaid
flowchart LR
  csv["CSV の文字列"] -->|"parseDataset"| ds["Dataset<br>＋ 読み込みの問題"]
  ds -->|"validateDataset"| issues["検証の問題<br>error / warning"]
  ds -->|"buildModel(dataset, { asOf })"| model["Model"]
  subgraph inside["buildModel の中"]
    b["budget.ts<br>月の予算"]
    m["mapping.ts<br>作業時間の紐付け"]
    c["cost.ts<br>実績（時間 × 単価）"]
    s["月の状態"]
    f["forecast.ts<br>着地見込み"]
    m --> c --> f
    b --> f
  end
  model -->|"aggregate(model, scope)"| totals["Totals<br>期間・チームの合計"]
  model -->|"forecastTotals"| fc["着地の合計"]
  model -->|"setForecastPeriod"| model
```


| 箇所 | 曖昧点 | 決定 |
|---|---|---|
| §4.2 手順 2 | 完全一致 `(顧客, 案件)` ルールはあるが、その契約が全部期間外のとき `(顧客, "")` にフォールバックするか | **しない**。完全一致ルールが存在すればそれを使い、期間外なら `OUT_OF_PERIOD`。フォールバックは「ルールが無いとき」だけ |
| §4.2 手順 3 | 同じキーのルールが複数行あり別契約を指す場合 | 同じキーの全ルールの契約を候補にし、期間で絞る（2 件以上なら `MAPPING_AMBIGUOUS`） |
| §4.2 手順 5 | 同じキーが存在する契約と存在しない契約の両方を指す | 存在しない契約は `MAPPING_UNKNOWN_CONTRACT` を出して候補から外し、残りで通常の判定。候補が 0 件になった場合だけ `UNKNOWN_CONTRACT` |
| §2 / §4.2 | `CONTRACT_INVALID` / 重複で除外した契約を指すルール | 「存在しない契約」と同じ扱い（`MAPPING_UNKNOWN_CONTRACT`） |
| §4.2 | `UNMAPPED_WORKLOG` 警告の粒度 | 未紐付けグループ `(顧客名, 案件名, 理由)` ごとに 1 件（時間・件数・期間を持つ）。`model.unmapped` と同じ粒度 |
| §178 | 日付が asOf より後の行 | `buildModel` の入口で `withoutFutureWorklogs(dataset, asOf)` が除く（元の配列は変えない。該当が無ければ同じ Dataset）。Model・日別・メンバー別・工数の明細・未紐付け・作業コードの点検のどれにも入らない。画面で asOf を進めても（§75）足し直さず、次のビルドで入る。データ確認の中身の点検も `validateDataset(dataset, { asOf })` で同じ行を除く（日付・時間の不正は全行） |
| §192 | 先の日付の行（計画の材料） | `buildModel` が元の行から今月以降だけを実績と同じ規則で紐付け直し（`futureWorkOf`）、先の日付の分がある人 × 月の契約ごとの時間を `model.futureWork` に入れる（今月は今日までの分も合計。`future` = その契約に先の分があるか。月の途中で切り替わる案件の前の契約の分も合わせるため、先の分が無い契約も `false` で出し、画面が案件ごとに見る。紐付かない分・運用保守以外は入らない）。`model.json` からは外し `data/future-work.json` で配る。計画に書く人月は `raisedAllocation(current, share, hours, monthHours)`（今の計画より多いときだけ。小数 2 桁に切り上げ） |
| §199 | 営業の利益 | `usableProfit`（1 以上の整数）の案件だけ、`budgetSchedule` に `profitAmount` を総額として渡して月の `profit` を作る（予算と同じ按分）。`forecastForMonths` は利益のある案件だけ `targetProfit`・`isLoss`（`残予算 + targetProfit < 0`）・`isProfitShort`（`isDeficit && !isLoss`）を付ける。`forecastTotals.lossContractIds` は `isLoss` だけ、`profitShortContractIds` は `isProfitShort ?? isDeficit`（利益の無い案件は赤字見込みにせず、予算を超えれば予実超過）。不正な値は検証で確認要求にして計算では 0（付けない）。表示の切り替えは画面側（`profitView()`）だけで、core は常に計算する |
| §4.2 | hours 不正・日付不正の行 | 警告なしで無視。`MappingResult.ignoredCount` に件数だけ持つ（validate では warning `WORKLOG_INVALID_HOURS` / `WORKLOG_INVALID_DATE` として件数を表示） |
| §97 | 作業名の案件名が同じ契約を複数指す（顧客の違う同じ案件名など） | 顧客名では絞らない。期間で絞り、2 件以上なら従来どおり `MAPPING_AMBIGUOUS`（契約ID昇順の先頭）。未紐付けのまとめは `(顧客名, 抜き出した案件名, 理由)`（`UnmappedWorklogGroup.fromTask`） |
| §97 | 同じ別名が複数の案件名を指す | 照合に使わず（未登録の案件）、検証で `ALIAS_DUPLICATE`（error） |
| §6 手順 4 | 未登録メンバーで個人単価も無い場合に `RATE_MISSING` も出すか | 出さない。`UNKNOWN_MEMBER`（メンバーごと 1 件）だけ。`CostLine.rateMissing` は true |
| §6 | メンバーの `title` が空 | 役職検索はせず `rateMissing` |
| §7 | `WorklogEntry.amount` の丸め | 作業時間 1 行ごとに `round(hours × rate)`。`CostLine.amount` は行（メンバー×月）単位で `round(Σhours × rate)` なので、両者の合計は最大 0.5 円/件ずれうる。原価（`cost`）は **CostLine の合計**が正 |
| §7 | `CostLine.memberName` | 当月のメンバーマスタの名前を優先、無ければ作業時間の `member_name` |
| §10 | 平均 × 残り月数 が整数にならない | `remainingCost = Math.round(平均 × 残り月数)`。`averageMonthlyCost` は丸めない値を内訳に持つ |
| §10 assignment | アサインはあるが残り月に 1 件も掛からない | `noAssignments = false`、明細 0 件、残り原価 0（`noAssignments` は「契約にアサインが 1 件も無い」の意味に限定） |
| §8 | `lastFinalMonth` | 契約月の有無に関係なく暦から決める（前月の確定日 <= asOf なら前月、そうでなければ前々月）。`StatusContext.dataThrough`（作業時間を最後に取り込んだ日。`dataThroughOf(worklogFetchedAt)`）があれば asOf と小さい方で比べる（取り込みが止まった月は確定にしない。§136） |
| §11 | `teamTree` の表示順 | teams ファイルでの初出順（最上位・子ともに） |
| §11 | 循環参照の切り方 | 循環に含まれるチームのうち **ID が最小** のものの親リンクを切り最上位にする（決定的） |
| §11 | `Totals.contractCount` | 期間内に 1 か月以上 `ContractMonth` を持つ契約の数（期間外の契約は数えない） |
| §11 | `MonthlyPoint.status` | SPEC どおり asOf 基準で計算。`outside` は返さない（契約の無い月も `final/preliminary/future`） |
| §11 | 未設定グループ | `UNASSIGNED_TEAM_ID = "__unassigned__"` を `contractsForTeam` に渡すと、`teamId` が空か木に無い契約を返す |
| §14 | 重複契約の `row` | 2 回目以降の行を報告。エラー `code` は SPEC に無いので `CONTRACT_PERIOD_INVERTED` / `CONTRACT_AMOUNT_INVALID` / `ASSIGNMENT_UNKNOWN_MEMBER` などを新設（`ValidationIssue.code` は string） |
| §14 | アサインの月合計 > 1.0 | 浮動小数の誤差（0.3+0.7）を許容するため `> 1 + 1e-9` で判定。警告（保存を止めない）で、同じ人の続いた月は 1 件（§40） |
| `meta.generatedAt` | 決定性との両立 | `buildModel(dataset, { asOf, generatedAt? })`。省略時は現在時刻。テストでは固定する。それ以外の出力は完全に決定的 |
| `meta.minMonth/maxMonth` | 契約 0 件のとき | `asOfMonth` |
| CSV | 数値セル | NFKC 正規化 → カンマ除去 → `^[+-]?(\d+\.?\d*|\.\d+)$` のみ許可。それ以外（空・`abc`・`1e3`）は `NaN` にして検証でエラー |
| CSV | `parseDataset().issues` | 必須列の欠落（`MISSING_COLUMN`）に加えて `validateDataset` の結果も含める（呼び出し側が二度呼ばなくてよい） |
| CSV | `members.kind` | 小文字化してから格納（`Employee` → `employee`）。それ以外の値は `MEMBER_KIND_INVALID` |

## 型について（types.ts は変更していない）

- `Model` に `holidays` も `dataset` も無いため、画面側で月の状態を再計算できない。`monthStatusFromMeta(month, meta)` を用意し、`meta.asOfMonth` と `meta.lastFinalMonth` から同じ判定を復元している（`monthlySeries` で使用）。SPEC §11 の `teamTreeAt(model.dataset, month)` は `Model` に `dataset` が無いので、画面側で `Dataset` を別に保持して `teamTreeForMonth(dataset, month)` を呼ぶ必要がある。将来 `ModelMeta` に `holidays: ISODate[]` を、あるいは `Model` に `teams: TeamRecord[]` を加えると画面側が楽になる。
- `Warning` に `row`（元ファイルの行番号）が無い。`MAPPING_UNKNOWN_CONTRACT` では `ref.row` に入れている。
- `MonthlyPoint.status` に `outside` を入れる場面が無い（SPEC §11 の指示どおり asOf 基準）。`MonthStatus` から `outside` を外すか、`monthlySeries` の仕様を「スコープ内に契約月が無ければ outside」に変えるかは画面側の都合で決める。
- `Config.worklogSource.http.columns` は `Record<keyof Worklog, string>` で、計算コアでは使わない。
- `Contract.note?` / `Dataset.worklogFetchedAt?` は `exactOptionalPropertyTypes` のため `undefined` を代入できない。CSV 読み込みでは値が無いときキー自体を省略している。

## 拡張ポイント

- 原価の種類: `CostProvider { costType, compute(contractId, month) }` を `buildModel(dataset, { extraProviders })` で追加できる。`config.costTypes` に ID を足せば `costs` のキーに現れる。
- 工数以外の費用（§198）: `expenses.ts`。人に付かないので `costLines` には入れず、`ContractMonth.otherCost`（今日までの実績）・`otherScheduled`（今日より先も含む）・`expenseLines`・`expenseBudgets` に持つ。`costs` には `expense:<種類>` で足す。閲覧時の今日の置き換え（`rebaseModel`）で今日までの分を数え直す。
- 性能: 作業時間は `(契約ID, 月)` で索引化（`indexWorklogs`）、マスタは `(キー → effectiveFrom 昇順)` で二分探索。5 万件 × 100 契約で 0.5 秒程度（`tests/unit/perf.test.ts`）。
- `isValidISODate`・`normalizeName` は結果が引数の文字列だけで決まるので、文字列 → 結果を覚えて使い回す（上限 `MEMO_MAX` 件で作り直し。中身は `〜Uncached`。SPEC §129）。設定やデータで結果が変わる処理に同じことをしない。

## 取り込みアダプタの設定化（api-adapter, SPEC §20）の決定事項

実装は `scripts/adapters/http-source.ts`（作業時間 http アダプタとメンバー取り込みで共有）、`scripts/adapters/http.ts`、`scripts/adapters/members.ts`、`scripts/lib/members-merge.ts`。

| 箇所 | 決定 |
|---|---|
| 列の探し方 | まず列名そのまま（`a.b` という名前の CSV 列も引ける）、無ければドット区切りで入れ子をたどる。配列は複数候補で、「値がある」（null・空文字・空白だけを除く）最初の列を使う |
| 列が無いエラー | 応答の**最初の1行**に、設定した列（候補のどれか・filters の列を含む）が無ければ止める。列名一覧（入れ子は `a.b` 形式の葉まで）だけを出し、値は出さない。応答が 0 行なら確かめようがないので通す |
| 後方互換 | `dateFormat` 無し = 自動判定。`YYYY-MM-DD…`（先頭 10 文字。時刻付きでも従来どおり先頭 10 文字）→ `YYYY/M/D` → `YYYYMMDD` → 12 桁以上の数字は epochMillis、の順。どれでもなければ従来どおり先頭 10 文字を返し validate に任せる。時間が空のとき 0、数値でないとき NaN も従来どおり |
| dateFormat 指定 | 読めない値は `N 行目: 日付を … として読めません` で止める（値は出さない）。`ISO8601` はタイムゾーン無しを JST とみなし、あれば JST に換算した日付。`epochMillis` も JST の日付 |
| hoursUnit | `minutes` は ÷60、`seconds` は ÷3600（丸めは CSV 書き出し時の小数 2 桁） |
| ページング | `page` / `offset` は既定（`stopWhen: "short"`）で返った行数が size / limit 未満（0 含む）で終了、`stopWhen: "empty"` なら 0 行で終了。`sizeParam` / `limitParam` を省くと件数のパラメータを付けない（SPEC §90。設定の検査は `pagingPlan`）。`link` は `Link: rel="next"`（相対 URL 可）。`cursor` は JSON 応答の `cursorPath` が null・空で終了（CSV 応答では使えない）。`link` は **別オリジンの next には従わない**（トークン漏えい防止） |
| 無限ループ防止 | 上限ページ数 `maxPages`（既定 5000、1 以上の整数、超えたらエラーでファイルを書かない）。同じカーソル・同じ Link URL の繰り返し、2 行以上のページが以前のページと完全に同じ内容（ページ指定が効いていない）でエラー |
| トークン | ヘッダにだけ載せる。ログは URL のオリジン+パスだけ。例外メッセージ・ログ・4xx 本文の先頭 200 文字のすべてに `redact`（トークンとその URL エンコード形を `***` に置換）を通す |
| 文字コード | `encoding` は CSV 応答だけ。`auto` は UTF-8 として厳密に読めなければ Shift_JIS（既存の `decodeAuto`）。JSON は常に UTF-8 |
| `--dry-run` | 取得とマッピングは実際に行い、ファイル（月 CSV・`_meta.json`・members.csv）を一切書かない。列の対応表（使う列・見つからない列）、応答行数、filters 除外数、先頭 N 行（`--sample=N`、既定 5）を表示 |
| memberSource の列 | `memberId` / `name` は必須。`kind` / `title` / `division` / `department` / `section` は省略可で、**省略した項目は取り込まず現在の値を引き継ぐ**（新規メンバーは kind=employee、他は空）。`kindMap` で人事側の区分値を employee/partner に読み替え（未知の区分値はエラー）。`filters` は csv・http 共通で `memberSource` 直下 |
| memberSource の http | トークンは `MEMBER_API_TOKEN`（作業時間とは別）。`{from}` `{to}` には実行月が入る |
| members.csv の追記 | 「現在の有効レコード」= `effective_from <= 実行月` で最新の行（無ければ最新の行）。取り込んだ項目に差がある人だけ `effective_from = 実行月` の行を追加し、他の列（team_id など）は現在の有効レコードから引き継ぐ。**その人の実行月の行が既にあれば追加せず更新**（同じ月に 2 行にしない）。取り込み元に無い人は削除せず件数だけ表示。取り込み元にいて members.csv に居ない人は team_id 空で追加。社員番号重複は先頭を採用、社員番号空の行は除外（件数をログ）。変化が無いときはファイルを書き換えない |
| 別オーナーとの共有 | `Config` に `memberSource?` を追加（`masterEdit` は別担当が追加）。`WorklogSourceConfig.http.columns` の値は `string \| string[]`（`string` のみの既存設定はそのまま型が通る） |

## チーム詳細（`core/team-detail.ts`）— 決定事項

| 関数 | 決定 |
|---|---|
| `teamOrgChanges(teams, teamId, period)` | 期間内（両端含む）に発効した、そのチーム自身の改名・付け替え・新設と、直下に入った／出た他チームの付け替え・新設を月順に返す。`relation` = self / in / out。新設は全履歴の最古の `effectiveFrom` より後に初めて現れたものだけ（初期登録は変更ではない）。名前も親も同じ再登録は変更ではない。親 `""` と null は同じ。同じ月・同じチームの複数行は後の行を採用。改名と付け替えが同月なら 2 件（改名 → 付け替え）。孫以下の変更・子の改名は含めない |
| `teamPath(tree, teamId)` | 最上位から自分まで。木に無ければ空。循環しても止まる |
| `teamMemberCosts(model, contractIds, period, teamScope?)` | CostLine を人ごとに合算（所属は問わない）。原価の大きい順、同額は memberId 順。合計は `aggregate().cost`（原価の種類が labor のみのとき）と一致。`teamScope` を渡すと所属がその外（所属なし含む）の時間・原価を `outside*` に数える。構成比は合計 0 のとき null |

## 顧客別（SPEC §17）決定事項

実装は `src/core/customers.ts`（`customerKey` / `groupByCustomer`）。

| 箇所 | 曖昧点 | 決定 |
|---|---|---|
| キー | `normalizeName` の結果が `__none__` など予約キーと衝突 | 正規化結果が `__` で始まるときは `_` を 1 つ足す（単射。足したキーは `___` 始まりで予約キー `__none__` と別）。通常の顧客名は正規化結果そのまま |
| 顧客名なし | 空・空白・法人格だけ | キー `__none__`、表示名「顧客名なし」。並びは末尾 |
| 表示名 | 同じキーの契約の表記ゆれ | 契約ID昇順（文字コード順。`C10` は `C2` の前）で最初の契約の `customerName` をそのまま |
| 順序 | 入力順への依存 | グループはキー順（コード単位）・契約IDは昇順。入力の並び・重複契約IDに依らず決定的 |
| 合計 | 顧客の合計と全体 | 全契約がちょうど 1 顧客に属するので、顧客ごとの `aggregate` / `forecastTotals` の合計は全体と一致（プロパティ・結合テストで確認） |

## メンバー別（SPEC §18.1）— `src/core/members.ts`

`buildModel` が `Model.memberMonths: MemberMonth[]`（メンバー×月、`byContract[]` に契約別の内訳）を作る。画面は `aggregateMembers(model, scope)`（期間・メンバー・契約・所属チームで合算）と `memberMonthlySeries(model, memberId, period, contractIds?)` を使う。単価は §6 の `rateFor` をそのまま使い、計画と実績で同じ単価になる（重複実装なし）。

| 項目 | 決定 |
|---|---|
| 行を作る（x, m） | アサインが掛かる月（契約期間内）か、CostLine がある月だけ。どちらも無い月は作らない（`memberMonthlySeries` は 0 で埋める） |
| 計画の対象 | `buildModel` の計算対象の契約（`CONTRACT_INVALID`・重複を除いた `model.contracts`）だけ。未知の契約ID・契約期間外の月・`allocation` が数値でないアサインは数えない（§10 assignment と同じ） |
| 丸め | 同じ（x, c, m）の `allocation` を合計してから `round(Σallocation × 基準時間 × 単価)` を 1 回。メンバー月の `plannedCost` は行の丸めた額の合計（全体で丸め直さない）。着地見込み assignment 方式はアサイン行ごとに丸めるので、同じ（x, c, m）にアサイン行が複数あると最大 0.5 円/行ずれる（ダミーデータでは一致することを結合テストで確認） |
| 実績 | 契約・月の CostLine のうち `memberId = x`。原価の種類を問わない（Σ メンバー実績 = Σ 契約原価 が常に成り立つ） |
| 未アサイン（unplanned） | （x, c, m）に掛かるアサイン行が **0 件** の実績。配分 0 のアサインは「アサインあり（計画 0）」として unplanned に入れない。`assignmentCount` で区別 |
| 所属・役職・区分（月ごと） | その月の有効レコード。空文字のチーム・役職は null |
| 名前 | 当月のマスタ名 → 作業時間の `member_name`（CostLine.memberName）→ ID |
| 未登録メンバー | `memberUnknown = true`。個人単価があれば使い、無ければ 0・`rateMissing`（§6 手順 4 と同じ） |
| 所属チームの基準月（集計） | `memberBaseMonth = min(period.to, asOfMonth)`（§11 の組織木と同じ。未来の組織で集計しない）。基準月に有効レコードが無ければ期間内の最後の MemberMonth の値 |
| `aggregateMembers` の `teamIds` | 基準月の所属チームがこの集合に入るメンバーだけ（配下を含めるなら呼び出し側が `descendantIds` を渡す）。`includeNoTeam` で未所属も含める |
| `contractIds` | byContract をその契約に絞って数える（チーム詳細の「このチームの案件に工数を付けた人」に使える） |
| `includesPreliminary` | 実績時間 > 0 の速報月を含むか |
| 並び | memberMonths は memberId → month 昇順、byContract は contractId 昇順。`aggregateMembers` の members は memberId 昇順 |
| 単価の変遷 | `memberRateHistory(dataset | MasterIndex, memberId, period)`。月ごとに `rateFor` を引き、単価・出どころ・役職が同じ月をまとめる。マスタにあるが入社前の月は飛ばす。`Model` は単価マスタを持たない（NaN 単価を Model に漏らさないため `Model.rates` は足さなかった）ので Dataset から計算する |

### model.json のサイズ

`memberMonths` は全ページが読む model.json に入れるとほぼ倍になるため、`src/data/model.json.ts` では `memberMonths: []` にし、`src/data/member-months.json.ts`（`{asOf, memberMonths, rateHistory}`）でメンバー別の画面とチーム一覧の体制図（§76）だけに配る（5 倍のダミーデータで model.json 約 3.1 MB・member-months.json 約 3.0 MB）。型（`Model.memberMonths`）は変えず、画面で `{...model, memberMonths}` に戻して core の関数にそのまま渡す。

### 性能

`tests/unit/members.perf.test.ts`: perf.test.ts と同じ規模（作業時間 5 万件 × 契約 100 件 × 200 人）＋アサイン 400 行で、memberMonths を含む Model 構築 2 秒以内（実測 約 0.6〜1 秒）、`buildMemberMonths` 単体 300ms 以内、`aggregateMembers` 200 回 ＋ 月次推移 200 人分で 2 秒以内。

## 計画と実績のずれ（SPEC §64）— `src/core/planGaps.ts`

`planGaps(model, { period, memberIds, includeOutside })` は、期間を `confirmedPeriodOf`（〜 `meta.lastFinalMonth`）で切ってから `aggregateMembers` の `byContract` を 1 行ずつ `planGapKindOf` で判定するだけ（計画・実績の計算は §18.1 と共有、重複実装なし）。メンバーの絞り込みは画面の `memberIdsInTeam` の結果を渡す（一覧と同じ母集団）。

## 目標の警告（SPEC §110）— `src/core/planTargets.ts`

`planTargetAlerts(model, after, { teamId, tree })` は、組織に関わる目標（終了月が基準月以降）を先に絞り、`after`（編集後のマスタとアサイン）があればその目標に入る案件だけ `assignmentPlanOf` で計画を作り直してから `evaluateTarget(…, "assignment")` を呼ぶ（判定は §63 と共有、重複実装なし）。未達見込みだけ返す。超える月は計画の明細（`assignmentPlan.lines`）の月ごとの額と、`ContractMonth.budget` ×（1 − 目標）を比べる。`after = null` なら Model の計画のまま（編集が無いときは作り直さない）。

## 金額と目標の上限（SPEC §122）— `src/core/planBudget.ts`

`contractCapAt(model, row, month, tree)` は案件の月の目標を `targetForMonth`（§61 と共有）で案件 → 顧客 → 担当チームから上位の順に探し、上限 = 予算 ×（1 − 残予算率）。`contractPlanAmounts(model, inputs, ids, months)` は対象の案件だけ `assignmentPlanOf` で計画の明細を作り直す（基準月を表示する月の最初にして、過去の月も計画で数える）。`planBudgetChart` は組織の担当案件を顧客（`customerKey`）ごとに合計し、組織の上限は案件の上限の合計（目標の無い案件は予算）。`planRoomAt` はセルの編集欄の余力（上限 − 今の計画の額）。入力中の値の差は画面側でその人の 1 人月の額（`rateFor` × 月の稼働時間）を掛けて引く。

## 計画なしの人（SPEC §116）— `src/core/plan.ts`
- `planView` の行に `planNeededMonths`（月ごとに「計画が入っているべきか」）。在籍（不在の行でない）で、所属組織があり、その月に選んだ組織か配下に所属している月だけ true。応援の人（他組織から）・所属組織の無い人（他部署のヘルプ）・入社前（部長など上位の組織の直属は対象）・不在の月は false。
- 「今月以降」と「月の合計が 0」は画面側（運用保守以外の予定は編集中の値で足すため）。人ごとに、対象の月がすべて 0 のときだけ印を付ける（月ごとの空きで出すと、年度の切り替わりで次の年度の計画がまだ無い全員に付く）。

## 今月の残り時間（SPEC §113）— `src/core/myHours.ts`

`myHoursRows(memberMonth, projectName)` は `MemberMonth.byContract` を 1 行ずつ写すだけ（計画・実績の計算は §18.1 と共有）。運用保守以外の行も入れる（「運用保守以外を含む」のチェックに関係なく）。`gitlabUsernameIndex(members, month)` は各メンバーの月の有効な行（無ければいちばん早い行）の `gitlabUsername` を `normalizeGitlabUsername` で比べ、2 人以上に付いた名前は返さない。`buildMyHoursPayload` はユーザー名のある人だけ、基準月と翌月の行と、月ごとのユーザー名 → 社員番号（`users[月]`）を `data/my-month.json` にする。

`buildNotices`（`core/notices.ts`。§157）は `mapWorklogs` が数えた `unmappedByMember`（未紐付けのまとまり `unmapped` の添字 × 社員番号 × 月の時間・件数）を、まとまりの理由で種類（notFound / ended / outOfPeriod）に分け、基準月を含む直近 `NOTICE_MONTHS` か月（環境の設定の `notice_months` があればその月数。§188）から翌月までに絞る。「今月＋確定前の前月」（`notice_months` = `closing`。§197）は前月から持ち、`noticeClosingDates` が閲覧する月ごとの前月の確定日を `closing` に入れる。前月を出すかは画面（`noticeBell` の `me.today`）が閲覧した日で決める（ビルドの日で決めると確定日をまたいで食い違うため）。見られる範囲は月の有効な行の `teamId` と、`teamTreeAt` の `leaderMemberId` が閲覧する人のチームの `descendantIds`。判定はやり直さないので、データ確認と食い違わない。種類分けと期間の絞り込みは `noticeItemsByMember` にあり、メンバー別の画面用の全員分（`member-months.json` の `notices`）も同じ関数で作る。`unmappedByMember` の行は日・作業名ごとの時間 `days` も持つ（指摘を「◯月◯日のこの作業」まで絞るため）。

## 作業時間の計画との差（SPEC §150）— `src/core/workTypes.ts`

`workPlanRows(memberMonths)` は運用保守のアサイン（運用保守以外の予定を除く）を `{month, memberId, contractId, hours}` にし、`encodeWorkRows(rows, plans)` が `work-hours.json` の `p` に入れる（`decodeWorkPlans` で戻す）。`compareWorkPlan(plans, rows, judged)` は確定した月（`confirmedPeriodOf`）だけで計画・実績・差と `planGapKindOf`（§64）の判定を返す（月ごとの `byMonth` は速報の月も持ち `judged` で区別）。`groupWorkPlans(plans, keysOf)` はまとめ方ごとの束、チームは `teamAncestry` で上位にも足す。`workGuests` は §134 と同じ応援・ヘルプの判定。`bucketWork`（`timeBuckets.ts`）は稼働の月を日・週・四半期・年度にする（日・週は member-days の重み）。

## グラフの単位（SPEC §130）— `src/core/timeBuckets.ts`

`bucketMonths(series, "quarter"|"year", startMonth)` は月次推移の月を足す。`bucketDays(series, actuals, { unit, range, asOf, holidays })` は月の予算・見込み・目標の上限を `monthDayPool`（営業日。無い月は暦日）に配り、実績は `contractDailyActuals(model, history, contractIds, months)`（案件・月の実績を `data/daily-history.json` の日ごとの割合で配る。`spreadMonth` は足すと元の値）。`bucketMemberHours` はメンバーの時間（計画は `data/member-days.json` の重み `p`、無い月は営業日に均等）。どれも「足すと月の値」を `tests/unit/time-buckets.test.ts` で確かめる。祝日は配列ごとに 1 回だけ `HolidaySet`（行の無い年を国民の祝日で補う。Model と同じ数え方）にする。範囲の進捗は `progressOverRange`（`src/core/daily.ts`。今月の進捗の `progressFromDays` は変えていない）、範囲は `progressRangeOf`。

## 開始日・終了日（SPEC §123）— `src/core/periodDates.ts`

アサイン・運用保守以外の予定は月の列のまま、任意の `startDate` / `endDate` を持つ（`startDateOf` / `endDateOf` は月の中の日付で、月の初日・末日でないものだけ返す）。端の月の割合は `periodShareAt(p, month, holidays)`（期間外 0、日付のある端の月は営業日の割合、ほかは 1）。祝日の集合ごとに月の営業日をキャッシュするので、`holidays` は同じ `HolidaySet` を渡し回す（Model は `ForecastContext.holidays` と `buildMemberMonths` の最後の引数、画面の変更の影響・目標の警告は `holidaysOfInputs`、リソース計画画面は `holidayCache().set`）。`valueAt(rows, m, holidays)` は holidays を渡したときだけ日割り（「＋ 変更」の「今の値」は入れた値のまま）。編集系（`editMonthAllocation`・`replaceRange`・`mergeAdjacent`）は端の日付を元の行の端の月を持つ部分に残し、日付のある所ではまとめない。画面の日付 1 欄との変換は `splitPeriodDate`（月の初日・末日なら日付の列は空）。

ワンクリック調整（§173）の `fitAllocation(value, share, total, limit)`（`plan.ts`）は、1 つの作業の人月 `value` を `value + (limit − total) ÷ share` にする（`share` はその月の `periodShareAt`、`total` は日割り後の合計）。負になるなら 0、変わらない・`share` が 0 なら `null`。小数 10 桁で丸め、0.1 + 0.2 のような誤差で上限に届かない（色が残る）のを防ぐ。

## 月の稼働時間（SPEC §114）— `src/core/monthHours.ts`

`createMonthHours(holidays, hoursPerBusinessDay)` は「月 → 営業日数 × 1 日の時間」の関数を返す（月ごとにキャッシュ）。`holidays` は csv の行（`Holiday[]`）か作成済みの `HolidaySet`（行の無い年を国民の祝日で補う数え方を Model と揃える）。Model は `ForecastContext.monthHours` と `buildMemberMonths(…, monthHours)` に同じ関数を渡す。画面（変更の影響・目標の警告）は `PlanInputs.holidays`（編集中の祝日）があればそれで作り直す（`monthHoursOfInputs`）。リソース計画画面は編集中の `holidays` 文書から作り、文書が変わったときだけ作り直す。

マスタ編集で扱うファイル（§158）は `MASTER_FILES`（`core/masterEdit.ts`）の 1 件が定義のすべて。`MASTER_FILE_IDS`（定義の順 = 保存・検証の順）・`STAMPED_FILES`（`stamped`）・`validateEdited` が `parseDataset` に渡す項目（`datasetKey`）・行ごとの問題の入れ物・確認ダイアログの「変わる内容」（`effects`）はここから作る。`datasetKey` と `path` は `scripts/lib/load.ts` の `DATA_FILES` と同じであること、`csv.ts` の `REQUIRED_COLUMNS` の列を `columns` がすべて持つことは `tests/unit/extension-registry.test.ts` が確かめる。
