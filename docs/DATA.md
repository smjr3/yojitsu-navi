# データファイル定義

すべて UTF-8（BOM可）の CSV。1行目ヘッダ。列名は下記のとおり（順不同、余分な列は無視）。
年月は `YYYY-MM`、日付は `YYYY-MM-DD`、金額は円の整数、時間は小数可。

ファイル同士のつながり（線の文字は、どの列で相手を指すか）:

```mermaid
erDiagram
  CONTRACTS ||--o{ MAPPING : "contract_id"
  CONTRACTS ||--o{ ASSIGNMENTS : "contract_id"
  CONTRACTS ||--o{ EXPENSES : "contract_id"
  CONTRACTS ||--o{ EXPENSE_BUDGETS : "contract_id"
  CONTRACTS }o--o| PROJECTS : "project_id"
  CONTRACTS }o--o| TEAMS : "team_id（担当チーム）"
  CUSTOMER_TEAMS }o--|| TEAMS : "team_id（顧客の既定）"
  MEMBERS ||--o{ ASSIGNMENTS : "member_id"
  MEMBERS ||--o{ OUTSIDE_PLANS : "member_id"
  MEMBERS }o--o| TEAMS : "team_id（所属）"
  TEAMS }o--o| TEAMS : "parent_team_id"
  RATES }o--o| MEMBERS : "key = member_id か役職"
  WORKLOGS }o--o{ MAPPING : "顧客名・案件名・作業コード"
  WORKLOGS }o--o| MEMBERS : "member_id"
  TARGETS }o--o| CONTRACTS : "target_id（案件）"
  TARGETS }o--o| TEAMS : "target_id（チーム）"
  WORKLOGS }o--o| TASK_TYPES : "作業名"
```

| 図の名前 | ファイル |
|---|---|
| CONTRACTS | `data/contracts.csv` |
| PROJECTS | `data/projects.csv` |
| MAPPING | `data/mapping.csv` |
| ASSIGNMENTS | `data/assignments.csv` |
| OUTSIDE_PLANS | `data/outside-plans.csv` |
| TARGETS | `data/targets.csv` |
| EXPENSE_BUDGETS・EXPENSES | `data/expense-budgets.csv`・`data/expenses.csv` |
| TEAMS・MEMBERS・RATES | `data/masters/teams.csv`・`members.csv`・`rates.csv` |
| CUSTOMER_TEAMS | `data/customer-teams.csv` |
| SETTINGS | `data/settings.csv` |
| TASK_TYPES | `data/task-types.csv` |
| WORKLOGS | `data/worklogs/*.csv` |

誰がどのファイルを書くか:

```mermaid
flowchart LR
  subgraph auto["取り込み（コマンド・定期実行）"]
    f1["npm run fetch"] --> wl[("worklogs/*.csv")]
    f2["npm run fetch:members"] --> mem[("masters/members.csv<br>変わった人の行を足す")]
    f3["npm run fetch:projects"] --> pj[("projects.csv")]
    f3 --> ct[("contracts.csv<br>顧客名・案件名")]
  end
  subgraph screen["画面（申請 → 承認）"]
    me["マスタ編集"] --> mst[("masters/*.csv・contracts.csv・<br>targets.csv・holidays.csv・customer-teams.csv・<br>expense-budgets.csv・expenses.csv")]
    pl["リソース計画"] --> as[("assignments.csv・outside-plans.csv")]
  end
  subgraph hand["人が GitLab で直す"]
    mp[("mapping.csv・task-types.csv・<br>project-aliases.csv")]
  end
```

| ファイル | 列 |
|---|---|
| `data/contracts.csv` | `contract_id[, project_id], customer_name, project_name, team_id, start_date, end_date, total_amount, note[, updated_by, updated_at, document_path, cost_estimate_path, profit_amount]` （start_date・end_date = 契約期間の開始日・終了日（`YYYY-MM-DD`、両方必須。月の途中の端はその月の予算を期間内の営業日で按分。以前の `start_month`・`end_month` の列も読み、`npx yojitsu-navi migrate-contracts` で日付の列に変える。SPEC §181）。document_path = 契約書の場所（ファイルサーバーのパスか http(s) の URL。省略可・1 行に 1 つ。案件詳細に出してコピーできる。計算には使わない。マスタ編集で入れると列が末尾に足される。SPEC §180）。cost_estimate_path = 原価試算表の場所（document_path と同じ扱い。SPEC §193）。profit_amount = 利益（契約期間全体の円・税抜の整数。省略可・空 = 0。total_amount は工数・外注・仕入れなどの原価の見積り（画面の名前は「実行予算」）で利益を含まず、見積金額 = total_amount ＋ profit_amount。予算・実績は変わらず、設定で「利益を含めて見る」を入れた人に 予算 ＋ 利益 までの利益の層と赤字見込み・予実超過を出す。マスタ編集で入れると列が末尾に足される。SPEC §199）。updated_by・updated_at は assignments.csv と同じ（マスタ編集の「案件」で保存した人と保存日）。計算には使わない。project_id = 案件管理システムの正式な案件ID（省略可・空 = 未照合で保留。更新の前後の行は同じ ID でよい）。project_id のある行の顧客名・案件名は `npm run fetch:projects` が正式な案件の一覧の値に書き換える。期間・金額・担当チームは手入力が正（team_id は空でよい）。team_id が空なら customer-teams.csv の顧客の既定の担当チーム（SPEC §103.6）。登録済みの行でマスタ編集が直せるのは start_date・end_date・total_amount・profit_amount・team_id・note・document_path・cost_estimate_path。project_id の無い行は、正式な案件を選んで project_id を入れるか、customer_name・project_name を直せる（SPEC §137）。project_id のある行も、projects.csv があれば正式な案件を選び直せる（customer_name・project_name はその値。SPEC §152。取り込みに無い案件はマスタ編集の「＋ 新しい案件」で足せる。SPEC §103.3）。SPEC §80・§98） |
| `data/projects.csv` | `project_id, customer_name, project_name` （案件管理システムの正式な案件の一覧。省略可。`npm run fetch:projects` が取り込んだ一覧で置き換える（手で直さない）。あるときだけ contracts.csv と照合し、データ確認に「正式な案件IDの無い案件」「マスタに無い正式な案件」を出す。SPEC §98） |
| `data/mapping.csv` | `worklog_customer_name, worklog_project_name, contract_id[, task_include, task_exclude, task_code, start_month, end_month]` （案件名が空 = その顧客の全工数。task_code = 作業コード（書いた行は顧客名・案件名・キーワードを使わずコードで紐付ける。空の顧客名・案件名でよい）、start_month / end_month = その行を使う期間（作業日の月。片方だけ・省略可。省略 = 全期間）。同じ作業コードを契約の更新後も使うときは、新しい契約IDの行を足して期間で分ける（SPEC §92）。task_include / task_exclude = 作業名に含む／含むと除くキーワード、`\|` 区切りで複数、省略可。指定した案件では合致した作業だけが運用保守、合致しない作業は運用保守以外。SPEC §62。紐付けの判定の順序と契約の更新のときの書き方は SPEC §86。データ確認の未紐付けの「紐付け先を選ぶ」から画面で行を足せる（マスタ編集の案件のタブで申請。SPEC §201）） |
| `data/assignments.csv` | `member_id, contract_id, start_month, end_month, allocation[, updated_by, updated_at, start_date, end_date]` （人 × 契約 × 期間の配分人月。任意の列 `start_date` / `end_date` = 月の途中から・途中までのときの開始日・終了日（`start_month` / `end_month` の月の中の `YYYY-MM-DD`。その月は営業日で日割り。空・列なし = 月の初めから・終わりまで。月の初日・末日は書かない。SPEC §123）。updated_by・updated_at は保存した人の GitLab ユーザー名と保存日（YYYY-MM-DD）。画面が保存時に追加・変更した行へ書く。列なし・空欄 = 記録なし。SPEC §56。画面はリソース計画 `/plan`。途中で人月が変わるときは期間を分けた行になる。SPEC §36.3） |
| `data/outside-plans.csv` | `member_id, type, start_month, end_month, person_months, note[, updated_by, updated_at, start_date, end_date]` （運用保守以外の予定 = 提案・設計・会社業務など運用保守以外で使う見込みの人月。省略可。type = 運用保守以外の種別（task-types.csv の group か、受け皿の「その他」。空・列なし = 種別なし）、note 省略可。updated_by・updated_at は assignments.csv と同じ。start_date / end_date は assignments.csv と同じ（SPEC §123）。同じ人・同じ種別の同じ月に重なる行（日付が重なるもの）はエラー、一覧に無い種別は警告。予算・着地見込みには入らない。メンバー別で「運用保守以外を含む」にしたときの計画に入る。SPEC §36.4・§50） |
| `data/project-aliases.csv` | `alias, project_name` （案件名の別名。省略可。作業名から抜き出した案件名 `alias` を contracts.csv の `project_name` として扱う。config.json の `projectFromTask` を使うときだけ。同じ別名が複数の案件名を指すとエラー、案件名と同じ別名・contracts.csv に無い案件名は警告。SPEC §97） |
| `data/targets.csv` | `target_type, target_id, end_month, remaining_rate, start_month, note[, updated_by, updated_at]` （目標。省略可。target_type = `team` / `customer` / `project`、target_id = チームID / 顧客名 / 契約ID、end_month = 終了月、remaining_rate = 目標の残予算率（%。`20` = 20%、100 以下。超過を減らす目標はマイナス `-50`（`▲50` も可））、start_month = 開始月（空 = 終了月を含む年度の最初の月）、note 省略可。updated_by・updated_at は assignments.csv と同じ（保存した人と保存日。一覧の対象名の下に出す）。同じ対象・同じ終了月の重複はエラー、見つからない対象は警告。数値の計算には使わない。画面はマスタ編集の「目標」。SPEC §63） |
| `data/expense-budgets.csv`・`data/expenses.csv` | `contract_id, expense_type, start_date, end_date, amount, vendor, note[, updated_by, updated_at]` （工数以外の費用（外注費・部材費など）。どちらも省略可・列は同じ。expense-budgets.csv = 費用の予算枠（いつ・いくら使う予定か）、expenses.csv = 費用の実績。expense_type = 費用の種類（自由入力。既存の種類が候補に出る）。start_date = 日付（必須）。end_date が空ならその日の月に一括、入れると開始日〜終了日の営業日で月に按分（端数は最後の月）。amount = 円の整数（税抜）。vendor = 取引先名（省略可・閲覧者全員が読める）、note 省略可。実績は今日までの分だけを実績に数え、今日より先の日付の分は着地見込みにだけ足す（直近の平均では伸ばさない）。予算枠は案件の予算（契約総額）を増やさない内訳で、枠の無い種類の実績は「予定外」。契約ID・種類・日付・金額の不備と終了日が開始日より前はエラー、契約期間外の日付と枠の合計が契約総額を超える案件は確認要求。画面はマスタ編集の「費用の予算」「費用の実績」と案件詳細。SPEC §198） |
| `data/masters/teams.csv` | `team_id, name, parent_team_id, effective_from, level, leader_member_id` （level = 種別「課」「チーム」「班」など自由入力・省略可、leader_member_id = リーダーの社員番号・省略可。SPEC §21・§22） |
| `data/masters/members.csv` | `member_id, name, kind, title, division, department, section, team_id, effective_from, status[, status_date, gitlab_username]` （所属は division = 事業本部・department = 部・section = 課の 3 段。division は列ごと省略可（SPEC §60）。kind = employee / partner。status = 空（在籍）/ それ以外は何でも不在（`退職`・`休職` など。「休」「一時」を含む値は一時不在、ほかは終了。SPEC §155。その月の 1 日から不在（`status_date` があればその日から。SPEC §185））、列ごと省略可。SPEC §35。任意の列 `effective_date` = この行が効く日（`effective_from` の月の中の `YYYY-MM-DD`。異動・役職・在籍はこの日から。不在の行はこの日から不在、在籍の行（入社・復帰）はこの日から在籍。空なら月の 1 日から。旧名 `status_date` も読む（画面で保存した行は `effective_date` に移す）。画面では「適用開始日」の 1 欄で入れる。SPEC §119・§123・§186）。任意の列 `gitlab_username` = GitLab のユーザー名（ヘッダー右上の「今月の残り」で本人を見つける。SPEC §113） |
| `data/masters/rates.csv` | `key, hourly_rate, effective_from[, effective_date, provisional]` （effective_date = この単価が効く日（`effective_from` の月の中の `YYYY-MM-DD`、空なら月の 1 日から。実績は作業の日の単価。SPEC §186）。key = 役職名 または member_id。provisional = 動作確認用の仮の値なら `1`（`true`・`yes`・`仮` も可）、空・列なし = 本番の値。計算には使い、データ確認の「未設定・仮の値」とマスタ編集の「仮の単価」で分かるようにする。列が無ければ、マスタ編集で仮にした行を保存するときに足す。SPEC §103.5） |
| `data/customer-teams.csv` | `customer_name, team_id, note[, updated_by, updated_at]` （顧客の既定の担当チーム。省略可。contracts.csv の team_id が空の案件は、顧客名（正規化して完全一致）のこのチームとして集計する。案件に書いた team_id が優先。顧客名の空・重複・存在しないチームはエラー、案件の無い顧客は確認要求。画面はマスタ編集の「顧客」。SPEC §103.6） |
| `data/settings.csv` | `key, value` （環境の設定。省略可。1 行 = 1 項目。`worklog_entry_url` = 作業時間を登録するシステムの URL（http・https。確認が必要な実績のベルの入口とコピーの文）、`links` = ほかのシステムへのリンク（1 行に「名前 URL」。右上「⋯」に並ぶ）、`default_unit` = 金額の単位の既定（`yen`・`thousandYen`・`millionYen`。config.json の `currency.defaultUnit` より優先）。`hours_per_business_day` = 1 日の実働時間（例 `7.75`。0 より大きく 24 以下。config.json の `hoursPerBusinessDay` より優先。リソース計画の 1 人月の時間 = 営業日 × この時間。SPEC §183）。`notice_months` = 確認が必要な実績を通知する期間（今月を含む直近の月数。1〜12。空なら 3。SPEC §188。`closing` = 今月＋確定前の前月（前月の分は月の確定日まで）。SPEC §197）。`standard_hours_per_month` = 1 人月の標準時間（実績の人月の換算。config.json の `standardHoursPerMonth` より優先）、`closing_business_day` = 月の確定日（翌月の第 N 営業日、1〜10。config.json の `closingBusinessDay` より優先）、`plan_gap_ratio` = 計画とのずれの比率（%、1〜100。既定 30）、`plan_gap_min_hours` = 計画とのずれの時間差（時間。既定 16）。SPEC §189。空の項目は config.json の値のまま。読めない値は使わず確認要求。画面はマスタ編集の「環境の設定」（表ではなく入力欄）。SPEC §175） |
| `data/holidays.csv` | `date, name` （祝日・会社休日。行の無い年は国民の祝日を計算で補い、データ確認に `HOLIDAYS_AUTO` を出す。全体が空なら祝日なし。SPEC §49） |
| `data/task-types.csv` | `task, category, group[, match], note` （match = 空なら完全一致、`含む` なら作業名に task を含めば該当（完全一致が先、次にファイルの順）。作業種別の分類表。category = 運用保守 / 運用保守以外（旧表記の 契約内 / 契約外 も可）。group = 運用保守以外の種別（計画の単位。省略可、空なら task と同じ。分類を増やすときは行を足すだけ。どれにも当たらない運用保守以外の作業は「その他」。SPEC §50.6）。ファイルが無ければすべて運用保守。運用保守以外は顧客名が空でも数える。SPEC §30・§50） |
| `data/worklogs/*.csv` | `date, member_id, member_name, customer_name, project_name, task, hours[, task_code]` （月ごとに `YYYY-MM.csv`。アダプタが生成。task_code = 作業コード。その月に作業コードのある行があるときだけ付く。SPEC §92） |
| `data/worklogs/_meta.json` | `{ "fetchedAt": "ISO 8601", "adapter": "csv|http|dummy" }`。取得に失敗したときだけ `lastFailure: { at, message }`（SPEC §87） |
| `data/masters/_members-meta.json` | 人事の取り込みに失敗したときだけできる `{ "lastFailure": { at, message } }`。次に成功すると消える（SPEC §87） |
| `data/_projects-meta.json` | 正式な案件の一覧の取り込みに失敗したときだけできる `{ "lastFailure": { at, message } }`。次に成功すると消える（SPEC §98） |

`config.json` の項目は `src/core/types.ts` の `Config` を参照。

`config.json` が今の版で動くかは `npm run config:check`（`npm run validate`・`yojitsu-navi upgrade`・`update` も同じ確かめをする。SPEC §96）で確かめる。必須の項目が無い・型や値が違うとエラー（CI の build が止まる）、この版で使わない項目・廃止された項目は注意（止めない）。`_` で始まる項目（`"_comment"` など）はメモとして見ない。開発元で項目を足す・変えるときは `scripts/lib/config-schema.mjs` も直す。

`worklogEntryUrl`（作業時間を登録するシステムの URL。省略可。`data/settings.csv` の `worklog_entry_url` が優先。SPEC §175）: 確認が必要な実績のベルに「作業時間の登録へ」を出し、コピーの文に URL を足す。http・https だけ使う。

`taskCodeCheck`（作業コードの点検。省略 = 点検しない。SPEC §92）: `include`（運用保守の作業名に含むキーワード）、`exclude`（含むと対象外）、`onUnregistered`（未登録の作業コードを見つけたとき `warn` = 警告だけ・既定 / `stop` = 取り込みを失敗にする）、`onChange`（作業名の変更・キーワードの一致の変化を見つけたとき。`warn` / `stop`。`stop` で止まったら確かめて `FETCH_ACCEPT_TASK_CHANGES=1` で取り込む）。

`taskFromName`（作業名の括弧内をタスクにする。省略 = 使わない。SPEC §101）: `markers`（目印の配列。省略すると `projectFromTask.marker`）、`enabled`（`false` で止める。既定 `true`）。目印の直後の括弧内を作業種別の内訳のタスクにする。括弧が無い・期間の表記だけなら「タスク分類なし」（時間は運用保守として数え、未分類の警告にしない）。括弧内が task-types.csv に無くても未分類にしない。

`projectFromTask`（作業名から案件名を抜き出して紐付ける。省略 = 使わない。SPEC §97）: `marker`（運用保守の目印。作業名の最初の目印より前を案件名とし、contracts.csv の `project_name` と完全一致する案件へ紐付ける。全角半角・空白は区別しない）、`enabled`（`false` で止める。既定 `true`）。mapping.csv の行がある作業はそちらが先。目印も mapping.csv の行も無い作業は運用保守以外。表記揺れは `data/project-aliases.csv` に別名を登録する（曖昧一致はしない）。

## 取り込み元の設定（config.json の `worklogSource.http`・`memberSource`・`projectSource`）

コードを変えずに本番 API の列名・形式へ合わせるための設定。手順は [OPERATIONS.md](OPERATIONS.md)「本番 API への合わせ方」。トークンは環境変数だけ（`WORKLOG_API_TOKEN`、メンバーは `MEMBER_API_TOKEN`、正式な案件の一覧は `PROJECT_API_TOKEN`）。

### `worklogSource.http`

| 項目 | 意味 | 既定 |
|---|---|---|
| `url` | 取得 URL。`{from}` `{to}`（`YYYY-MM`）、`{fromDate}` `{toDate}`（`YYYY-MM-DD`、月初・月末）を置換 | 必須 |
| `authHeader` / `authScheme` | トークンを載せるヘッダ名 / 値の接頭辞 | `Authorization` / `Bearer`（他のヘッダ名なら接頭辞なし） |
| `method` | `GET` / `POST` | `GET` |
| `dataPath` | JSON 応答で配列が入っているキー（`data.items`） | 応答全体が配列 |
| `columns.<項目>` | 取得元の列名。`member.id` で入れ子、`["a","b"]` で複数候補（最初に値があるもの）。項目: `date, memberId, memberName, customerName, projectName, task, hours`（必須）、`taskCode`（作業コード。省略可。設定すると応答のどれか 1 行にその列が要る。SPEC §92） | 必須 |
| `dateFormat` | `YYYY-MM-DD` / `YYYY/MM/DD` / `YYYYMMDD` / `ISO8601`（JST に変換） / `epochMillis` | 自動判定 |
| `hoursUnit` | `hours` / `minutes` / `seconds` | `hours` |
| `pagination` | `{type:"none"}` / `{type:"page", pageParam, sizeParam, size, startPage, stopWhen}` / `{type:"offset", offsetParam, limitParam, limit, stopWhen}` / `{type:"link"}` / `{type:"cursor", cursorPath, cursorParam}`。どれも `maxPages`（既定 5000）を付けられる。`page` / `offset` は `sizeParam` / `limitParam` を省くと件数のパラメータを付けない。`stopWhen` は `short`（既定。`size` / `limit` 未満の行数で終了）か `empty`（0 行で終了。`size` / `limit` は件数を付けるときだけ必要）。例: ページ番号だけの API は `{type:"page", pageParam:"page", stopWhen:"empty"}` | `none` |
| `query` | 追加のクエリ文字列（固定値）。`{from}` `{to}` `{fromDate}` `{toDate}` を置換 | なし |
| `filters` | 取り込まない行の条件 `[{ "column": "state", "notEquals": "cancelled" }]`（`equals` / `notEquals` / `in`。すべてに合う行だけ取り込む） | なし |
| `encoding` | CSV 応答の文字コード `auto` / `utf-8` / `shift_jis` | `auto` |
| `refetchMonths` | 直近何か月を取り直すか | 3 |
| `members` | 取得対象の社員番号を API に渡す（SPEC §87）。`param`（パラメータ名）、`style`（`join` = `param=A,B` / `repeat` = `param=A&param=B`）、`separator`（既定 `,`）、`chunkSize`（1 回の人数、既定 50）。`url`・`query` に `{members}` と書けばそこに入る。社員番号はメンバーマスタの在籍者から作るので設定には書かない | なし（渡さない） |

### `memberSource`（所属・役職の取り込み）

| 項目 | 意味 |
|---|---|
| `adapter` | `none`（既定。members.csv は手入力）/ `csv`（人事の CSV を置く）/ `http` |
| `csv.path`, `csv.encoding` | `adapter: "csv"` の CSV のパス（リポジトリ相対）と文字コード |
| `http` | `adapter: "http"` の接続設定（`url, authHeader, authScheme, method, dataPath, pagination, query, encoding`。`worklogSource.http` と同じ） |
| `columns` | 取り込み項目の取得元の列名。`memberId`, `name` は必須。`kind, title, division, department, section` は省略可（省略した項目は取り込まず現在の値を引き継ぐ）。既定は所属（`division, department, section`）を書かない＝所属は画面で直す（SPEC §81）。書いた列はマスタ編集で読み取り専用になる。入れ子・複数候補は上と同じ |
| `kindMap` | 区分値の読み替え。例 `{ "正社員": "employee", "委託": "partner" }` |
| `filters` | 取り込まない行の条件（退職者の除外など）。csv・http 共通 |

取り込みに失敗したときは CSV を書き換えず、失敗だけを `data/worklogs/_meta.json`（作業時間）・`data/masters/_members-meta.json`（人事）の `lastFailure` に書く。データ確認画面に警告で出て、次に成功すると消える（SPEC §87）。

`npm run fetch:members` で `data/masters/members.csv` を更新する。`team_id` は取り込まない。運用保守の案件をスポットで手伝う他部署（導入・設計・構築など）の人も取り込み対象に含める（`filters` で外さない）と、役職単価で実績に入り、`team_id` 空のまま「ヘルプ」として区別される（SPEC §72）。マスタに無い人の作業は単価 0 円で、データ確認に `UNKNOWN_MEMBER` が出る。変化した人だけ `effective_from = 実行月` の行を追加（`team_id` は引き継ぎ）、取り込み元に無い人は削除しない。何度流しても同じ結果。

### `projectSource`（正式な案件の一覧の取り込み。SPEC §98）

| 項目 | 意味 |
|---|---|
| `adapter` | `none`（既定。取り込まない）/ `csv`（書き出した CSV を置く）/ `http` |
| `csv.path`, `csv.encoding` | `adapter: "csv"` の CSV のパスと文字コード |
| `http` | `adapter: "http"` の接続設定（`url, authHeader, authScheme, method, dataPath, pagination, query, encoding`。`worklogSource.http` と同じ）。`pagination` を書かなければページングなし（1 回で全件。ページングに対応しない API 向け） |
| `columns` | `projectId`（正式な案件ID）・`customerName`・`projectName` の取得元の列名。3 つとも必須。入れ子・複数候補は上と同じ |
| `filters` | 取得した後で取り込む案件を絞る条件（すべてに合う行だけ）。サーバー側で絞り込めない API で、案件の種類・状態などで絞る。例 `[{ "column": "category", "equals": "保守" }, { "column": "active", "in": [1, "1", true] }]` |

`npm run fetch:projects` で `data/projects.csv` を置き換え、`project_id` のある契約の `customer_name`・`project_name` だけを一覧の値にする（期間・金額・担当チーム・メモは触らない。行は増やさない・消さない）。0 件・失敗のときはどちらのファイルも書き換えない。`--dry-run --sample=5` で列の対応表と変更内容だけを出す。移行用に `--id-from-note "<正規表現>"`（メモに書いていた案件 ID を project_id に移す）と `--link-exact`（案件名が 1 件だけ同じ案件の ID を入れる）がある（[OPERATIONS.md](OPERATIONS.md)「正式な案件の一覧を取り込む」）。

