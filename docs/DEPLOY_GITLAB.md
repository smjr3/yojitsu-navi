# GitLab への展開手順

予実ナビを GitLab に置き、GitLab Pages でプロジェクトのメンバーだけに公開する手順です。
GitLab 側の構成・権限はこの文書の「推奨構成」に合わせてください（迷ったときの正はここです。SPEC §39）。
パイプラインの中身は [`.gitlab-ci.yml`](../.gitlab-ci.yml) の冒頭コメントにあります。

## 推奨構成

```text
<GitLab>
└─ グループ yojitsu-navi（Private）          … メンバーはここに追加する（プロジェクトに引き継がれる）
   └─ プロジェクト yojitsu-navi（Private）    … コード・データ（CSV）・CI・Pages を 1 つにまとめる
      ├─ main                               … 保護ブランチ（直接プッシュ = No one、マージ = Maintainers）。Pages に公開
      ├─ masters/<日時>-<ユーザー>           … マスタ編集・リソース計画の保存で画面が作る MR のブランチ（マージで自動削除）
      └─ data/<種類>-<日時>                  … 作業時間・人事の定期取り込みが作る MR のブランチ（自動マージ）
```

変更がどの道を通って公開されるか:

```mermaid
flowchart LR
  subgraph proj["プロジェクト yojitsu-navi（Private）"]
    m1["masters/&lt;日時&gt;-&lt;ユーザー&gt;<br>画面の保存"] -->|"MR → リーダーが承認"| main["main<br>保護ブランチ"]
    d1["data/&lt;種類&gt;-&lt;日時&gt;<br>定期取り込み"] -->|"MR → 検証が通れば自動マージ"| main
    u1["update-&lt;版&gt;<br>版上げ"] -->|"MR → Maintainer がマージ"| main
  end
  main -->|"pages ジョブ"| pages["GitLab Pages<br>メンバーだけが見られる"]
```

**1 プロジェクトにまとめる理由**: 画面の保存（MR）→ CI の検証 → マージ → Pages の更新が 1 本のパイプラインで完結し、トークンも 1 種類で済みます。データを別プロジェクトに分けると、プロジェクトをまたぐトリガーとトークンの管理が増えるだけで、閲覧制限は Pages 側で十分にかけられます。

**main を「直接プッシュ不可」にする理由**: 本体に入る変更はすべて MR を通り、CI の検証（データだけの MR は `validate`、プログラムの MR は `build` のデータ検証とビルド）が通ったものだけになります。画面の保存も定期取り込みも MR を作るので、この設定のまま動きます。

### ファイルの置き場と、誰がどう変えるか

| 置き場 | 中身 | 変える人 | 変え方 |
|---|---|---|---|
| `data/masters/`（members・rates・teams）・`data/contracts.csv`・`data/targets.csv`・`data/holidays.csv`・`data/settings.csv` | メンバー・単価・組織・案件（期間・金額・担当チーム・メモ・契約書と原価試算表の場所）・目標・祝日・環境の設定（作業時間の登録先・ほかのシステムへのリンク・金額の単位の既定・1 日の実働時間・確認が必要な実績を通知する期間。SPEC §175・§183・§188） | 編集者・リーダー | 画面 `/masters` で編集 → 保存で MR → リーダーがマージ |
| `data/assignments.csv`・`data/outside-plans.csv` | リソース計画・運用保守以外の予定 | 編集者・リーダー | 画面 `/plan` で編集（同上） |
| `data/mapping.csv`・`task-types.csv`（・`contracts.csv` の行の追加と顧客名・案件名） | 名称の対応・作業種別・案件の行 | 編集者・リーダー | GitLab の画面（Web IDE）でブランチを作って編集 → MR |
| `data/worklogs/` | 作業時間 | 取り込みの自動処理 | 定期取り込み（本番 API の確認後。下の「将来」） |
| `config.json` | 計算の設定・取り込み元・マスタ編集の接続先 | 管理者 | MR |
| `.gitlab-ci.yml`・`src/`・`scripts/` など | 画面・CI | 管理者 | 新しい版のパッケージで `yojitsu-navi update`（下の「新しい版にする」）。プロジェクトで直さない |
| `.gitlab-ci.local.yml`・`.npmrc` | プロジェクト独自の CI・npm の設定（ランナーのタグ・npm のミラー・証明書） | 管理者 | MR（下の「独自の設定の置き場」。`update` は上書きしない） |
| `.yojitsu-navi.json` | 入れた版とファイルの記録 | （コマンドが書く） | 手で編集しない |
| `.yojitsu-navi-backup/` | `update` が上書き・削除する前のファイル | （コマンドが書く） | git に入れない。要らなければ消す |

マスタ編集の接続先（`config.json` の `masterEdit.gitlab.apiBaseUrl`・`projectId`）は空のままで構いません。CI の build・pages ジョブが、このプロジェクト（`CI_API_V4_URL`・`CI_PROJECT_PATH`）を自動で入れます。

### 権限（ロール）

```mermaid
flowchart LR
  g["Guest<br>Pages を見るだけ"] --> d["Developer<br>＋ 申請（MR を作る）・<br>自分の申請の取り下げ"]
  d --> m["Maintainer<br>＋ 承認（マージ）"]
  m --> o["Owner<br>＋ 設定・トークン・CI/CD 変数"]
```

| 人 | ロール | できること |
|---|---|---|
| 閲覧だけの人（経営層・メンバー） | **Guest** | Pages の閲覧だけ。ソース・CSV・MR は見えない |
| 編集する人 | **Developer** | 上に加えて、ブランチの作成・push・MR の作成（画面からの保存も MR）・自分の MR の取り下げ。`main` には push もマージもできない |
| マージするリーダー層 | **Maintainer** | 上に加えて、画面の「申請中の変更」での承認（マージ） |
| 管理者（1〜2 人） | **Owner** | グループ・プロジェクトの設定、トークン・CI/CD 変数の管理 |

**パートナー（協力会社の人）はどのロールでもメンバーにしません。** 画面は全員の単価・金額をまとめたデータを読んで表示するので、Guest でも画面に出ていない値まで読めます（SPEC §172）。`gitlab-setup` は、メンバーマスタで区分がパートナーの人（`gitlab_username`）がメンバーにいると ✗ にします。

Premium 以上なら、保護ブランチの「Allowed to merge」に特定のグループを指定でき、リーダーを Maintainer にしなくても済みます（Free 版は Maintainers で運用）。

### トークン

| 用途 | 種類 | ロール・scope | 置き場 |
|---|---|---|---|
| 画面からの保存・マージ（各自） | Personal Access Token | scope **`api`**（`read_api` では保存できない）。有効期限は組織の上限 | 各自のブラウザ（設定画面）。サーバー・リポジトリには置かない |
| 定期取り込みの MR（将来） | Project Access Token | role **Maintainer**（自動マージに必要）、scope **`write_repository`** | CI/CD 変数 `GIT_PUSH_TOKEN`（**Protected・Masked**） |
| 初期設定スクリプト（一度だけ） | Personal Access Token | Owner か Maintainer の人の scope `api` | 実行時の環境変数 `GITLAB_TOKEN`。終わったら失効させる |

### 本番運用の標準構成

本番で運用を始めたら、次の形を標準にします（SPEC §104）。どれも上の表の設定で成り立ち、`yojitsu-navi gitlab-setup`（プロジェクトの中では `npm run gitlab:setup`）で確かめられます。

```mermaid
flowchart TD
  a["マスタ・計画・設定<br>Developer"] --> mr["MR"]
  b["版上げ<br>決めた管理者が手で upgrade"] --> mr
  c["取り込みのデータ<br>スケジュール（自動）"] --> mr
  mr --> pl{"パイプライン<br>検証・ビルドが緑？"}
  pl -->|"いいえ"| fix["MR は開いたまま<br>理由を直す"]
  pl -->|"はい・人の変更"| mt["Maintainer がマージ"]
  pl -->|"はい・取り込みのデータ"| auto["自動でマージ"]
  mt & auto --> main["main → Pages"]
```

| 変更 | 誰が | 流れ |
|---|---|---|
| マスタ・計画・設定 | Developer | ブランチを作って push（画面の保存もブランチを作る）→ MR → パイプライン（検証・ビルド）が緑 → Maintainer がマージ |
| 版上げ | 管理者（決めた人だけ） | 手元で `yojitsu-navi upgrade` を実行（ブランチ `update-<版>` を作る）→ MR → パイプラインが緑 → Maintainer がマージ。自動では動かさない |
| `main` | Maintainer | MR のマージだけ（直接 push は誰も不可・force push 不可） |
| 定期取り込みのデータ | 自動（プロジェクトアクセストークン） | スケジュールのパイプラインが `data/<種類>-<日時>` を push して MR を作り、パイプラインが緑なら自動でマージ |

- 版上げは自動にしません（スケジュール・自動の MR では行わない）。新しい版のパッケージを npm のミラーから取る・`upgrade` を実行するのは決めた管理者だけにし、MR のマージは Maintainer が行います。自動の MR は取り込みのデータ（`data/`）だけです。
- 自動の MR のトークンは Project Access Token（role **Maintainer**・scope **`write_repository`**）を CI/CD 変数 `GIT_PUSH_TOKEN`（Protected・Masked）に入れます。人の PAT は使いません（異動・退職で止まらないように）。
- `gitlab-setup` は、`GIT_PUSH_TOKEN` を登録した・スケジュールがあるとき、条件に合うプロジェクトアクセストークン（有効・Maintainer 以上・`write_repository`）があるかと、期限が 30 日より先かも確かめます。期限が近ければ、作り直して `GIT_PUSH_TOKEN` を入れ替えます。

### プロジェクトの設定（`npm run gitlab:setup` が確認・適用する）

| 項目 | 値 |
|---|---|
| Project visibility | Private |
| Pages | Only Project Members |
| CI/CD | Only Project Members |
| 既定ブランチ | `main` |
| 保護ブランチ `main` | Allowed to merge = **Maintainers**、Allowed to push and merge = **No one**、force push 不可 |
| Merge checks | Pipelines must succeed（検証が通るまでマージできない） |
| マージ後 | ソースブランチを削除 |

<!-- pkg:start -->
## 展開の手順

```mermaid
flowchart LR
  s0["0. パッケージを<br>用意する"] --> s1["1. グループ・プロジェクト<br>を作って push"]
  s1 --> s2["2. gitlab-setup で<br>設定を確認・適用"]
  s2 --> s3["3. メンバーを追加"]
  s3 --> s4["4. Runner と<br>CI/CD 変数"]
  s4 --> s5["5. 公開と接続を確認"]
```

### 0. 導入に使うもの

予実ナビは npm パッケージ（`.tgz` のファイル 1 つ）で導入します。中身は画面・計算・データローダ・CI 定義・運用のテスト・文書の一式と、試す用のサンプルデータ、展開用のコマンド `yojitsu-navi` です（SPEC §44・§93）。
開発元だけで使うもの（パッケージの組み立て・公開のスクリプト、計算・画面・ダミーデータ・性能・E2E などのテスト）は入っていません。
パッケージには GitLab の URL や個人・会社の情報は入っていません。接続先は手順 1 で入れます。

| ファイル | 大きさ | 使う場面 |
|---|---|---|
| `yojitsu-navi-<版>.tgz` | 約 8 MB | npm のミラー（Nexus・Artifactory など）がある。CI/CD 変数 `NPM_CONFIG_REGISTRY` を設定する（手順 4） |
| `yojitsu-navi-<版>-with-deps.tgz` | 約 64 MB | npm のミラーが無い。依存（npm のキャッシュ）を `vendor/npm-cache/` に入れ、CI は外に出ずに `npm ci --offline` する。Linux x64・Windows x64 の Runner と PC で使える |

```mermaid
flowchart LR
  q{"npm のミラーがある？"} -->|"ある"| a["yojitsu-navi-&lt;版&gt;.tgz<br>＋ CI/CD 変数 NPM_CONFIG_REGISTRY"]
  q -->|"ない"| b["yojitsu-navi-&lt;版&gt;-with-deps.tgz<br>CI は npm ci --offline"]
```

どちらも、開発元のリポジトリで `npm run app:pack`（依存込みは `npm run app:pack -- --with-deps`）を実行すると `packages/app/` にできます。
使う PC には Node.js 20 以上と git が要ります。パッケージ自体は依存を持たないので、入れるときに外部へ接続しません。

### 1. グループ・プロジェクトを作って push する

1. GitLab で **グループ** `yojitsu-navi`（Private）を作り、その中に空の **プロジェクト** `yojitsu-navi`（Private）を作る。
2. 受け取った `.tgz` のあるフォルダで、コマンドを入れてプロジェクトのフォルダを作り、push する。この時点ではまだ `main` が保護されていないので push できます。

```sh
npm install -g ./yojitsu-navi-<版>.tgz
yojitsu-navi init yojitsu-navi --gitlab https://<GitLab> --project yojitsu-navi/yojitsu-navi
cd yojitsu-navi
git push -u origin main
```

- `init` は一式を写し、`--gitlab`・`--project` の接続先を `config.json`（`masterEdit.gitlab`）と `git remote` に入れて、`main` に最初のコミットを作ります。省くとその場で聞かれます（空のまま進めても、CI が接続先を自動で補います）。
- `npm install -g` ができない PC では、`npx --yes ./yojitsu-navi-<版>.tgz init …` でも同じです（以下の `yojitsu-navi …` も `npx --yes ./yojitsu-navi-<版>.tgz …` に読み替え）。
- `data/` は空（各 CSV は見出しの行だけ。祝日 `holidays.csv` と作業種類 `task-types.csv` は既定のもの）で作ります。本番のデータの入れ方は [DATA.md](DATA.md)。空のままでもビルド・公開はできます（画面は 0 件）。
- 試すだけならサンプル（架空の会社のデータ。作業時間 約 13 MB）入りで作れます: `yojitsu-navi init <フォルダ> --sample`。本番のプロジェクトでは使わないでください（本番のデータと混ざると集計を誤ります）。
- git の履歴は新しく始まるので、開発元のアカウント名などは入りません。
- 最後に、CI（`.gitlab-ci.yml`）が使うファイルがそろってコミットされているかを確かめます。足りないと一覧が出て止まります（SPEC §85）。

<!-- pkg:end -->
<!-- own:start
## 設定を確かめ直す手順

動いているプロジェクトの設定を確かめ直すとき・別のグループやサーバへ移すときの手順です。

```mermaid
flowchart LR
  s2["2. gitlab:setup で<br>設定を確認・適用"] --\> s3["3. メンバーを追加"]
  s3 --\> s4["4. Runner と<br>CI/CD 変数"]
  s4 --\> s5["5. 公開と接続を確認"]
```

own:end -->
### 2. プロジェクトの設定を確認・適用する

手順 1 のフォルダで実行します。トークンは Owner か Maintainer の人の Personal Access Token（scope `api`）で、実行するとその場で聞かれます（画面には出ません。環境変数 `GITLAB_TOKEN` でも渡せます）。

```sh
yojitsu-navi gitlab-setup
yojitsu-navi gitlab-setup --apply
```

- 接続先は `config.json`、それも空なら `git remote` の `origin` から読みます。違うプロジェクトを見るときは `--api https://<GitLab>/api/v4 --project <グループ/プロジェクト>`。
- 1 回目（`--apply` なし）は何も変えず、推奨構成との違いを ✓／✗ で出します。
- `--apply` で、プロジェクトの設定と保護ブランチを推奨値に直し、もう一度確かめて結果を出します。何度実行しても同じ結果です。
- `→` の付いた ✗（メンバー・CI/CD 変数）は手で直します。直し方が `→` の後ろに出ます。
- 独自の証明書でエラーになるときは `NODE_EXTRA_CA_CERTS=<独自のCAのPEM>` か `NODE_USE_SYSTEM_CA=1` を付けて実行します（[独自の証明書](#独自の証明書)）。
- `npm ci` 済みのフォルダなら `npm run gitlab:setup -- …` でも同じです。Node.js を使えない場合は、上の「プロジェクトの設定」の表どおりに GitLab の画面（Settings > General、Settings > Repository > Protected branches、Settings > Merge requests）で設定してください。

### 3. メンバーを追加する

グループ `yojitsu-navi` の Manage > **Members** で、上の「権限」の表のロールで追加します。
部署のグループがあれば、グループごと招待（Invite a group）すると異動や入社のたびに触らずに済みます。ただし、パートナーが入っているグループは招待しません（上の「権限」）。

### 4. Runner と CI/CD 変数

**Runner**: Settings > CI/CD > Runners で、このプロジェクトに使える Runner（緑の丸）があることを確認します。
Runner は **Windows・Linux のどちらでも**動きます（SPEC §79。`.gitlab-ci.yml` の各ジョブは `node scripts/ci/*.mjs` と `npm run` だけで、シェルの違いに左右されません）。
- **shell executor**（Windows の Runner に多い）: Runner のマシンに Node.js 22（20 以上）と Git を入れておきます。`image:` は使われません。
- **Docker（または Kubernetes）executor**: `image:` の `node:22` を使います。Windows コンテナの Runner では、Windows 用の Node のイメージを `NODE_IMAGE` で指定します。
- テスト（`test` ジョブ）は既定で動きません（アプリ本体の確認はパッケージの公開前に済ませている。SPEC §79.2）。入っているテストは運用に要るもの（取り込み・データ検証・CI のスクリプト）だけで、本番の `config.json`・`data/` を使いません（SPEC §93）。プロジェクトの Runner で動かしたいときは CI/CD 変数 `YOJITSU_RUN_TESTS=1`。遅くてタイムアウトするときの設定は [OPERATIONS.md](OPERATIONS.md#テストを-windows-で動かすrunnerpc)。
- Runner にタグが付いていてタグなしのジョブを受けない設定なら、`.gitlab-ci.local.yml` に `default: tags: [...]` を書きます（下の「独自の設定の置き場」）。`.gitlab-ci.yml` に足すと、次の `update` で止まります。

**パイプラインの流れ**: 変わったファイルを見て、要るジョブだけが動きます（SPEC §102.3）。
- MR: プログラム（パッケージの更新）なら `build`、データ（`data/`・`config.json`。画面の保存・定期取り込みの MR）だけなら `validate`、それ以外（文書・CI の設定）だけなら `ci-check`。どの MR にもジョブが 1 つあるので、「Pipelines must succeed」のままマージできます。
- `main` へのマージ: プログラム・データ・CI の設定のどれかが変わっていれば `pages`（検証・ビルド・公開を 1 つのジョブで。SPEC §128）。文書だけなら何も動きません。
- 依存（`node_modules/`）は、Runner が作業フォルダを使い回すときは残し、`package-lock.json`・Node の版・OS が同じなら `npm ci` を飛ばします。必ず入れ直すときは CI/CD 変数か Run pipeline で `YOJITSU_FRESH_INSTALL=1`。
- `build`・`pages` は増分ビルドです。ローダのキャッシュを `cache:` で使い回し、データだけが変わったときは変わった出力だけを作り直します（SPEC §102）。
- データだけの MR でもビルドまで確かめたいときは CI/CD 変数 `YOJITSU_MR_BUILD=1`、キャッシュを使わずに作り直したいときは Run pipeline で `YOJITSU_FULL_BUILD=1`。

**CI/CD 変数**（Settings > CI/CD > Variables）は、外部に接続できないときだけ設定します（依存込みのパッケージで作ったプロジェクトは `NPM_CONFIG_REGISTRY` が要りません）。

| 変数 | いつ必要か | 例 |
|---|---|---|
| `NPM_CONFIG_REGISTRY` | `npm ci` が registry.npmjs.org に接続できない | `https://nexus.example.local/repository/npm/` |
| `NODE_IMAGE` | Runner が Docker Hub から `node:22` を取れない | `registry.example.local/mirror/node:22` |
| `NODE_EXTRA_CA_CERTS` | 独自の証明書で `npm ci` が `SELF_SIGNED_CERT_IN_CHAIN` などになる | 種類 **File** にして独自の CA の PEM を貼る（下の「独自の証明書」） |
| `NODE_USE_SYSTEM_CA` | 同上。Windows の shell executor で、独自の CA が Windows の証明書ストアに入っている | `1`（下の「独自の証明書」） |

作業時間 API 用の変数（`WORKLOG_API_TOKEN`・`GIT_PUSH_TOKEN` など）は、本番 API の確認が済むまで不要です（下の「将来」）。

#### 独自の証明書

プロキシ・ミラーが独自の CA の証明書を使っていると、`npm ci`・取り込み・`gitlab-setup` が `SELF_SIGNED_CERT_IN_CHAIN`・`UNABLE_TO_GET_ISSUER_CERT_LOCALLY` で失敗します。Node（npm も Node で動く）に独自の CA を信頼させる方法は 2 つで、両方を一緒に使っても構いません（Node 同梱の CA に足されます）。

| 方法 | 向いている環境 | 設定 |
|---|---|---|
| `NODE_EXTRA_CA_CERTS` | どこでも（Docker の Runner・Linux・Windows） | 独自の CA の PEM ファイルのパス。CI/CD 変数なら種類 **File** にして PEM の中身を貼る |
| `NODE_USE_SYSTEM_CA=1` | Windows の shell executor の Runner と導入先の PC（独自の CA が Windows の証明書ストアに配られている） | `1`。PEM を用意しなくてよく、独自の CA が入れ替わっても OS の配布に任せられる |

- `NODE_USE_SYSTEM_CA` は Node 22.19 以降（24 系は 24.6 以降）で使えます。古い Node では何も起きないので、`node --version` を確かめてください。
- Windows では Windows の証明書ストア、Linux では OpenSSL の既定の場所（`/etc/ssl/certs/` など）を読みます。Docker の Runner はコンテナの中の証明書を見るので、独自の CA が入ったイメージでなければ `NODE_EXTRA_CA_CERTS` を使います。
- PC の Git Bash では `NODE_USE_SYSTEM_CA=1 npm ci` のように前に付けるか、ユーザーの環境変数に登録します。PowerShell では `$env:NODE_USE_SYSTEM_CA = "1"` を実行してから `npm ci`。
- 効いたかは `npm ping`（レジストリに届くか）で確かめます。

### 5. 公開と接続を確認する

1. 手順 1 の push で CI/CD > Pipelines にパイプラインが出る。`pages`（ビルドと公開）が緑になるのを待つ（手順 2 より前に終わっていてもよい）。
2. Deploy > **Pages** に公開 URL が出る（例: `https://yojitsu-navi.pages.<ドメイン>/yojitsu-navi/`。「Use unique domain」が有効なら `https://yojitsu-navi-xxxx.pages.<ドメイン>/`。どちらでも動きます）。
3. 下の「導入時に確認すること」を順に確かめる。

<!-- pkg:start -->
## 新しい版にする

開発元から新しい版の `.tgz` を受け取ったら、手順 1 のフォルダ（`main` を最新にしたもの）で実行します。

```sh
npm install -g ./yojitsu-navi-<新しい版>.tgz
git switch main && git pull
yojitsu-navi upgrade
git push -u origin update-<新しい版>
```

`yojitsu-navi upgrade` は、CI と同じ確かめ方を手元で 1 回に行います（SPEC §94）。失敗したところで止まり、最後に結果の要約を出します。

```mermaid
flowchart TD
  u1["1. update<br>ブランチ update-&lt;版&gt; にコミット"] --> u2["2. 設定の互換確認"]
  u2 --> u3["3. 依存を入れる<br>変わったときだけ"]
  u3 --> u4["4. check<br>CI が使うファイル"]
  u4 --> u5["5. データ検証"]
  u5 --> u6["6. テスト<br>手を加えたコードがあるときだけ"]
  u6 --> u7["7. ビルド"]
  u7 --> ok["要約を出す → push して MR"]
  u1 & u2 & u3 & u4 & u5 & u6 & u7 -.->|"失敗"| stop["そこで止まる<br>直して upgrade をやり直す"]
```

| 順 | すること | 中身 |
|---|---|---|
| 1 | ファイルを新しい版にする | `yojitsu-navi update`（下）。ブランチ `update-<版>` を作って自動でコミットする |
| 2 | 設定の互換確認 | 本番の `config.json` が新しい版でそのまま動くか（下の「本番固有の部分とパッケージの部分」）。直すところがあれば止まる |
| 3 | 依存を入れる | `node scripts/ci/install.mjs`（CI と同じ `npm ci`。依存込みなら `vendor/npm-cache/` から）。`package-lock.json`・Node の版・OS が前に入れたときと同じなら入れ直さない（`--install` で必ず入れる） |
| 4 | CI が使うファイルの確認 | `yojitsu-navi check` |
| 5 | データ検証 | `npm run validate` |
| 6 | テスト | `npm run typecheck`・`npm test`。プロジェクトで手を加えたコード（`--keep-local` で残したファイル、プロジェクトで足した `src/`・`scripts/`・`tests/` のファイルなど）があるときだけ動かす。`--test`・`YOJITSU_RUN_TESTS=1` で必ず、`--no-test`・`YOJITSU_RUN_TESTS=0` で動かさない |
| 7 | ビルド | `npm run build` |

- 先に `yojitsu-navi upgrade --dry-run` で、何も変えずに「止まらずに進めるか」を確かめられます。止まる理由（プロジェクトで変えたパッケージのファイル・`config.json` のエラー）があれば、一覧と直し方を出して終了コード 2 で終わります。依存を入れ直すか・テストを動かすか・`config.json` に無い新しい設定の数も出ます。
- 画面には要約だけを出し、全部の出力（ファイルの一覧・変更履歴・npm の出力）は `.yojitsu-navi-log/upgrade-<日時>.log`（UTF-8。git には入りません）に残します。置き場を変えるときは `--log <ファイル>`。失敗したときは、その手順の最後の出力も画面に出します。
- `--overwrite`・`--keep-local`・`--no-commit`・`--force` は `update` と同じです。直してからもう一度 `upgrade` を実行すれば、済んだところは何も変わらずに進みます。
- 1 つずつ行うときは、上の表の順に実行します。

結果はブランチ `update-<版>` にコミットされ、「【自動でコミットしました】ブランチ … に …」と出ます（同じ名前のブランチがあれば `update-<版>-2`）。MR を作り、パイプラインが緑になったらリーダーがマージします。コミットしたくないときは `--no-commit`（ブランチを作らず、`git add` までにします。MR にする手順を表示します）。

- PowerShell で「このシステムではスクリプトの実行が無効」と出たら、`yojitsu-navi` の代わりに `yojitsu-navi.cmd` と打ちます（npm が入れた `.ps1` が実行ポリシーで止まるため）。
- プロジェクトの中の `npx yojitsu-navi@<版> …` は 0.2.1 までのプロジェクトでは動きません（プロジェクトの名前がコマンドと同じ `yojitsu-navi` だったため「could not determine executable to run」。0.2.2 から `yojitsu-navi-site`）。`npm install -g` で入れたコマンドを使います。
- CI の設定だけを確かめるときは、プロジェクトの中で `npm run ci:check`（`yojitsu-navi check` と同じ。コマンドを入れていない PC でも動く）。

### 本番固有の部分とパッケージの部分

本番で決めた設定・データはすべて「本番固有」の置き場にあり、`update`・`upgrade` は触りません（SPEC §96）。版上げのたびに見直す必要はなく、`upgrade` の「設定の互換確認」が通ればそのまま MR・CI に進めます。

```mermaid
flowchart LR
  subgraph own["本番固有（update は触らない）"]
    c1["config.json"]
    c2["data/ 以下"]
    c3[".gitlab-ci.local.yml・.npmrc"]
    c4["CI/CD 変数"]
  end
  subgraph pkg["パッケージ（update が新しい版にする）"]
    p1[".gitlab-ci.yml・package.json"]
    p2["src/・scripts/・docs/ など"]
  end
  new["新しい版の .tgz"] --> pkg
```

| 区分 | 置き場 | 中身 |
|---|---|---|
| 本番固有 | `config.json` | 作業時間 API の設定（`worklogSource`: 接続先・列名・作業コードの列・ページング `stopWhen`・取得する人 `members`）、人事の取り込み（`memberSource`）、案件管理システムの正式な案件の一覧（`projectSource`）、作業コードの点検（`taskCodeCheck`）、計算の設定 |
| 本番固有 | `data/masters/members.csv` | メンバーマスタ（作業時間を取得する人もここから作る） |
| 本番固有 | `data/contracts.csv`・`data/mapping.csv` など `data/` 以下 | 手入力の契約情報（期間・金額・担当チーム）・対応表・計画。取り込んだ作業時間 |
| 本番固有 | `.gitlab-ci.local.yml` | Runner のタグ・独自のジョブ・変数 |
| 本番固有 | `.gitignore` の目印「`# プロジェクトで足したもの…`」の下の行 | プロジェクトで git から外すもの（証明書の鍵・独自のツールの出力など）。`update` は新しい版の後ろに残す |
| 本番固有 | `.npmrc`、CI/CD 変数 `NPM_CONFIG_REGISTRY`・`NPM_AUTH_TOKEN` | npm のミラーと認証 |
| 本番固有 | CI/CD 変数 `NODE_EXTRA_CA_CERTS`・`NODE_USE_SYSTEM_CA`（かプロジェクトで足した `certs/`） | 独自の証明書 |
| 本番固有 | CI/CD 変数 `WORKLOG_API_TOKEN`・`MEMBER_API_TOKEN`・`PROJECT_API_TOKEN`・`GIT_PUSH_TOKEN`・`MEMBER_FETCH_ENABLED`・`PROJECT_FETCH_ENABLED` | 各 API・取り込みの MR のトークン、定期取り込みの有効化 |
| パッケージ | 上以外（`.gitlab-ci.yml`・`package.json`・`src/`・`scripts/`・`docs/` など） | `update` が新しい版にする（プロジェクトで変えていたら止まる。下の「上書きするファイルと残すファイル」） |

「設定の互換確認」は、新しい版で `config.json` に必須の項目が増えた・型や決まった値が変わったものだけをエラーにします（直すまで `upgrade` も CI の build も止まる）。この版で使わない項目・名前が変わった項目は注意として出すだけで止めません。新しい任意の項目は書かなくても既定値で動きます（推奨値は「新しい設定と推奨値」に出ます）。書き足すときは `yojitsu-navi migrate-config`（下の「新しい設定を書き足す」）。プロジェクトの中では `npm run config:check` で同じ確かめができ、`npm run validate` も含みます。

### 新しい設定を書き足す

```sh
yojitsu-navi migrate-config                                   # 何も変えずに、config.json に無い新しい設定（ひな形の値つき）と名前が変わった項目を出す
yojitsu-navi migrate-config --apply --add projectFromTask     # 選んだ項目だけをひな形の値で書き足す（名前が変わった項目は値を移す）
```

- 今ある値・ほかの行の書式・メモ（`_` の項目）は変えません。前の `config.json` は `.yojitsu-navi-backup/<日時>/` に写し、コミットはしません（値を確かめて MR に入れる）。
- 無い項目は既定値で動くので、選ばなければ足しません。ひな形の値は既定値と同じとは限らないので、足したら値を本番に合わせて直します（推奨値は CHANGELOG.md「新しい設定と推奨値」）。

### 案件の契約期間を日付の列にする

```sh
yojitsu-navi migrate-contracts --dry-run   # 何も変えずに、変わる行数と年月でない値を出す
yojitsu-navi migrate-contracts             # data/contracts.csv の start_month・end_month を start_date・end_date にする
```

- 開始月はその月の 1 日、終了月はその月の末日になります（予算の数字は変わりません）。他の列・行の順・引用符・改行コードは変えず、前のファイルは `.yojitsu-navi-backup/<日時>/` に写します。コミットはしません（MR に入れる）。
- 年月でない値は変えずに残して件数を出します。画面のデータ確認で直します。もう日付の列なら何もしません（SPEC §181）。
- 名前が変わった項目は、`--apply` で値を新しい名前へ移します（動きは変わりません）。新しい名前もあれば移さずに知らせます。

### 手を加えたプロジェクトの版を上げる順番

```mermaid
flowchart TD
  a["1. 新しい版を入れる"] --> b["2. main を最新に・変更なしを確かめる"]
  b --> q{".gitlab-ci.yml を<br>プロジェクトで直していた？"}
  q -->|"はい"| c["3. migrate-ci で<br>.gitlab-ci.local.yml に移してコミット"]
  q -->|"いいえ"| d
  c --> d["4. upgrade"]
  d --> e["5. 更新後に行うこと・新しい設定を<br>update-&lt;版&gt; でコミット"]
  e --> f["6. push → MR → 緑ならマージ"]
```

`.gitlab-ci.yml` にランナーのタグなどを書いていた、`.gitlab-ci.local.yml`・`config.json` をプロジェクトで直している、といったプロジェクトは次の順に進めます。独自の設定ファイルを作る・直すのは手順 3 からにします（`git pull` の前に作ったものは `git status` で確かめます。`.gitlab-ci.local.yml` だけは残っていても止まらず、更新のコミットに入ります）。

1. `npm install -g yojitsu-navi@<新しい版>`（依存込みなら `npm install -g ./yojitsu-navi-<新しい版>-with-deps.tgz`）
2. `git switch main && git pull`。`git status` で変更が無いことを確かめる
3. `.gitlab-ci.yml` をプロジェクトで直していたら、`yojitsu-navi migrate-ci --dry-run` → `yojitsu-navi migrate-ci` でランナーのタグ・変数・独自のジョブを `.gitlab-ci.local.yml` に移し、表示のとおりコミットする（下の「独自の設定の置き場」）。「自動で移せないもの」は表示のとおり CI/CD 変数などに移してから、もう一度 `migrate-ci`
4. `yojitsu-navi upgrade`（または上の表の順に 1 つずつ）。手順 3 で移した `.gitlab-ci.yml` は止まらずに新しい版になる（前のものは `.yojitsu-navi-backup/<日時>/`）。先に `yojitsu-navi update --dry-run --summary` で確かめてもよい
5. 表示された「更新後に行うこと」「新しい設定と推奨値」を、ブランチ `update-<版>` の中で `config.json`（`yojitsu-navi migrate-config --apply --add <項目>` で書き足せる）・CI/CD 変数に入れてコミットする
6. `git push -u origin update-<版>` → MR → パイプラインが緑になったらマージ

最後に、今の版から新しい版までの [CHANGELOG.md](../CHANGELOG.md) の「更新後に行うこと」「テスト・CI の前提」「新しい設定と推奨値」を表示します。設定は `config.json` の今の値を添えて「項目 今: … / 推奨: …」の形で出るので、要るものを MR の中で `config.json` に書きます（`update` は `config.json` を変えません）。`--dry-run` でも同じものを出します。

`update` はほかに次のものを一覧で知らせます（どれも消しません）。

- サンプルのまま残っているデータ（下の「サンプルのデータを消す」）
- パッケージに無いファイル（プロジェクトで足したもの。プロジェクトで足したテスト用のデータが使われないまま残っていないかなど。要らなければ消して MR に入れる）

### 出力が長いとき・文字化けするとき

```sh
yojitsu-navi update --dry-run --summary --log update.log   # 画面には件数とプロジェクトで変えたファイルだけ。一覧・差分・変更履歴は update.log に
```

- `--summary`: 画面には件数と、プロジェクトで変えたファイルの一覧など判断に要るものだけを出します。
- `--log <ファイル>`: 出力を UTF-8（BOM 付き）のファイルにも書きます。`update`・`check`・`reset-data` で使えます（`upgrade` は指定しなくても書きます）。止まったときのメッセージも入ります。
- Windows の PowerShell で日本語が化けるとき: ログのファイルをメモ帳・VS Code で開くか、先に `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` を実行してから動かします（コマンドの出力を変数・パイプで受けたときに化けやすい）。Git Bash ではそのままで化けません。

### 独自の設定の置き場

独自の設定を `.gitlab-ci.yml`・`package.json` に書くと、毎回の `update` で「プロジェクトで変えたファイル」として止まり、`--overwrite` すると消えます。次の置き場に書けば `update` は触りません（SPEC §91.1）。

| 設定 | 置き場 |
|---|---|
| Runner のタグ（全ジョブ） | `.gitlab-ci.local.yml` に `default:` → `tags: [windows]` |
| ジョブごとのタグ・独自のジョブ・新しい変数 | `.gitlab-ci.local.yml`（例 `build:` → `tags: [large]`） |
| npm のミラー（Nexus・JFrog Artifactory など） | CI/CD 変数 `NPM_CONFIG_REGISTRY`、または `.npmrc` に `registry=https://…` |
| レジストリの認証 | `.npmrc` に `//<レジストリのホスト>/<パス>/:_authToken=${NPM_AUTH_TOKEN}`、値は CI/CD 変数 `NPM_AUTH_TOKEN`（Masked）。トークンそのものは書かない |
| 独自の証明書 | CI/CD 変数 `NODE_EXTRA_CA_CERTS`（種類 File）か `NODE_USE_SYSTEM_CA=1`（Windows の証明書ストア。[独自の証明書](#独自の証明書)）。リポジトリに置くなら `certs/` などに置き、`.gitlab-ci.local.yml` の `variables:` で `NODE_EXTRA_CA_CERTS: "$CI_PROJECT_DIR/certs/ca.pem"` |
| Node のイメージ | CI/CD 変数 `NODE_IMAGE` |
| テストを動かす・並列数 | CI/CD 変数 `YOJITSU_RUN_TESTS`・`VITEST_MAX_FORKS` |

- GitLab は include したファイルと `.gitlab-ci.yml` を合わせます。同じ項目は `.gitlab-ci.yml` が勝つので、`.gitlab-ci.yml` にある項目（`variables:` の `NODE_IMAGE`、ジョブの `script:`・`rules:` など）は `.gitlab-ci.local.yml` では変えられません。変数は CI/CD 変数にすれば勝ちます。どうしても `.gitlab-ci.yml` の中身を変えるときは `--keep-local`（下）。
- `.gitlab-ci.local.yml` は中身が空だと GitLab が失敗にするので、ひな形の何もしない項目（`.yojitsu-navi-local:` と、その下の変数 `YOJITSU_NAVI_LOCAL`）は消さないでください。中身の無い項目（`.yojitsu-navi-local: {}`・`build:` だけの行など）も GitLab が「`jobs:<名前> config can't be blank`」で失敗にします。0.2.0・0.2.1 のひな形はこの形だったので、`update` がその行だけ直します（SPEC §91.3）。書いたら `npm run ci:check` で確かめられます。
- プロジェクトで足したほかのファイル（`certs/` など）も、パッケージに無ければ `update` は触りません。
- 前の版で `.gitlab-ci.yml` に独自の設定を書いていたら: `yojitsu-navi migrate-ci` が、もとの版（前の `init`・`update` が入れたもの。git の履歴から探す）と比べて、ランナーのタグ（`default:`・ジョブの `tags:`）・新しい変数（全体・ジョブの `variables:`）・独自のジョブを `.gitlab-ci.local.yml` に移します。`.gitlab-ci.yml` は変えません。`.gitlab-ci.yml` にもともとある変数の値の変更・ジョブの `script:` などの変更・消したジョブは `.gitlab-ci.local.yml` では変えられないので「自動で移せないもの」に出ます（変数は CI/CD 変数にすれば勝ちます）。移し終えると `.gitlab-ci.local.yml` の最後に印（`# yojitsu-navi migrate-ci: …`）が付き、次の `update` はそのときの `.gitlab-ci.yml` を止まらずに新しい版にします（そのあと `.gitlab-ci.yml` をまた変えたら止まります）。自動で移せないものが要らない変更なら `migrate-ci --force`（SPEC §91.4）。

### 上書きするファイルと残すファイル

```mermaid
flowchart TD
  f["ファイル"] --> q1{"config.json・data/ 以下・<br>.gitlab-ci.local.yml・.npmrc？"}
  q1 -->|"はい"| keep["残す"]
  q1 -->|"いいえ"| q2{"パッケージに入っている？"}
  q2 -->|"いいえ・前の版にも無い"| keep2["触らない<br>（プロジェクトで足したもの）"]
  q2 -->|"いいえ・前の版にはあった"| del["消す"]
  q2 -->|"はい"| q3{"プロジェクトで変えていた？"}
  q3 -->|"いいえ"| over["上書き"]
  q3 -->|"はい"| stop["止まる<br>--overwrite か --keep-local を選ぶ"]
```

| 区分 | ファイル | `update` での扱い |
|---|---|---|
| 残す（プロジェクトのもの） | `config.json`・`data/` 以下すべて（`mapping.csv`・`task-types.csv`・`masters/`・`worklogs/` など） | 足しも消しもしない。新しい版で増えた設定の項目・データのファイルは一覧で知らせる（無くても既定値で動く）。サンプルのまま残っているデータも一覧で知らせる（下の「サンプルのデータを消す」） |
| 残す（プロジェクト独自の CI・npm の設定） | `.gitlab-ci.local.yml`・`.npmrc` | 上書きも削除もしない。`.gitlab-ci.local.yml` が無いときだけひな形を足す（`.gitlab-ci.yml` が include するので、無いと CI が動かない）。`.npmrc` はパッケージに入っていない |
| 残す（プロジェクトで足したもの） | パッケージに無く、前の版の記録（`.yojitsu-navi.json`）にも無いファイル | 触らない |
| 新しい版にしてプロジェクトの行を残す | `.gitignore` | 新しい版にし、プロジェクトで足した行を目印「`# プロジェクトで足したもの（yojitsu-navi update はこの下の行を残します）`」の下に残す（止まらない）。プロジェクトの行は目印の下に足す |
| 上書き | 上以外でパッケージに入っているもの（`.gitlab-ci.yml`・`.gitlab/`・`.gitattributes`・`package.json`・`package-lock.json`・`observablehq.config.js`・`src/`・`scripts/`・`tests/`・`docs/`・`README.md` など） | 新しい版にする。**プロジェクトで変えていたら止まる**（下） |
| 削除 | 前の版の記録にあって新しい版に無いもの（0.2.0 までに入っていた開発元だけのテスト・スクリプトなど。SPEC §93） | 消す。プロジェクトで変えていたら止まる |
| 入れ替え | `vendor/npm-cache/` | 依存込みのパッケージのとき丸ごと入れ替える |
| コマンドのもの | `.yojitsu-navi.json`・`.yojitsu-navi-backup/` | コマンドが書く |

### プロジェクトで変えたファイルがあるとき

```mermaid
flowchart LR
  stop["update が止まる"] --> dry["update --dry-run<br>差分を見る"]
  dry --> q{"プロジェクトの変更は<br>まだ要る？"}
  q -->|"要らない"| ow["--overwrite<br>新しい版に（前のものはバックアップ）"]
  q -->|"要る"| kl["--keep-local<br>プロジェクトの版を残す（新しい直しは入らない）"]
```

上書き・削除するファイルをプロジェクトで変えていると（前の版の記録と中身が違う・記録に無いのに同じ名前のファイルがある）、**何も変えずに止まり**、そのファイルの一覧が出ます。改行が CRLF になっただけのものは変えたことにしません。無くなっていたファイル（git の除外設定でコミットされなかったものなど）は止まらずに入れ直します。

```sh
yojitsu-navi update --dry-run      # 何も変えずに、変わるファイルの一覧と、プロジェクトで変えたファイルの差分（- がプロジェクトの今、+ が新しい版）を出す
yojitsu-navi update --overwrite    # プロジェクトの変更も新しい版にする（前のものはバックアップに残る）
yojitsu-navi update --keep-local   # プロジェクトで変えたファイルはプロジェクトの版のまま残す（次の update でも残す。--overwrite で新しい版に戻せる）
```

- `--keep-local` で残したファイルには新しい版の直しが入りません。`.gitlab-ci.yml` や `package.json` を残すと CI が動かなくなることがあるので、`--dry-run` の差分で確かめ、プロジェクトの変更を新しい版に入れ直す（`--overwrite` のあと MR で手直し）ほうが安全です。
- 上書き・削除する前のファイルは、毎回 `.yojitsu-navi-backup/<日時>/`（`年月日-時分秒`）に写します。前の版の記録（`.yojitsu-navi.json`）も入ります。git には入りません（`.gitignore`）。要らなくなったら消してください。
- 依存込みで作ったプロジェクトは、依存込みのパッケージ（`-with-deps.tgz`）で更新します（`vendor/npm-cache/` も入れ替わります）。
- コミットしていない変更があるとき・今より古い版のときは止まります（`--force` で続ける。プロジェクトで変えたファイルの確認は `--force` でも飛ばしません）。ただし `.gitlab-ci.local.yml` は、変更履歴の手順どおり `update` の前に作った・直したものとして止めず、`update` のコミットに入れます。`.npmrc` は npm のミラーのトークンが入ることがあるので、コミットしていなければ止まります（コミットするか、`.npmrc` を使わず CI/CD 変数にする）。
- 0.2.0 以前から更新すると、開発元だけのテスト（`tests/e2e/`・`tests/property/`・`tests/fuzz/`・`tests/integration/app-package.test.ts` など）とスクリプトが消えます。テストを CI から外すためにプロジェクトで変えたファイル（`vitest.config.ts` など）があると止まるので、`--dry-run` で確かめてから `--overwrite` にしてください（除外の設定は要らなくなります）。
- 前の版で欠けていた CI のファイルも入れ直します。最後に `init` と同じく CI のファイルを確かめます。今のプロジェクトだけを確かめるときは `yojitsu-navi check`。

### サンプルのデータを消す

`update` は `data/` にサンプルと同じ中身のまま残っているファイルを一覧で出します（消しはしません）。消すのは `yojitsu-navi reset-data` で行えます。0.2.0 以前の `init` はサンプル入りで作っていたので、本番のデータに入れ替えたつもりでも、取り込んでいない月の作業時間（`data/worklogs/<年月>.csv`）などがサンプルのまま残っていることがあります。本番のデータと混ざると集計を誤るので、一覧のファイルは次のように直して MR にします。

- `data/worklogs/` の月のファイル・`_meta.json`: 消す（取り込みで作り直されます。過去の月は Run pipeline で `FETCH_FROM`・`FETCH_TO` を入れて取り直す。[OPERATIONS.md](OPERATIONS.md)）
- そのほかの CSV（`contracts.csv`・`masters/members.csv` など）: 本番のものに置き換える。まだ無いものは見出しの行だけを残す（消すとビルドが止まるものがあります）

```sh
yojitsu-navi reset-data --dry-run   # 何も変えずに、直すファイルと直し方の一覧を出す
yojitsu-navi reset-data             # 上のとおりに直す（作業時間の月のファイル・_meta.json は消し、ほかの CSV は見出しの行だけにする）
```

`reset-data` が変えるのは、パッケージのサンプルと中身が同じファイルだけです（本番のデータに置き換えたもの・プロジェクトで直したもの・`config.json` は触りません）。変える前のファイルは `.yojitsu-navi-backup/<日時>/` に写します。コミットはしないので、本番のデータを入れて `npm run validate` で確かめてから MR にします。

## パッケージから切り離して自分たちで保守する

プロジェクトを、パッケージの新しい版を待たずに自分たちで直していくリポジトリに変えられます（SPEC §210）。行うのは 1 回だけで、以後は `update`・`upgrade` を使いません（元には戻せないので、ブランチの上で行い MR で確かめてから入れます）。

```mermaid
flowchart LR
  up["yojitsu-navi upgrade<br>この版にしておく"] --> dry["yojitsu-navi eject --dry-run<br>変わるものを確かめる"]
  dry --> ej["yojitsu-navi eject<br>--name・--title は任意"]
  ej --> chk["npm ci → npm run check<br>npm run test:e2e"]
  chk --> mr["コミット → MR → 承認"]
```

```sh
git switch -c own                                  # ブランチの上で行う
yojitsu-navi eject --dry-run                       # 何も変えずに、足す・書き換える・消すファイルと残る言い回しを出す
yojitsu-navi eject --name <名前> --title <画面に出す名前>   # 名前は省ける（省くと今のまま）
npm ci && npm run check && npm run test:e2e        # 見本のデータの写しで全部のテストが動く
git add -A && git commit -m "自分たちで保守する形にする"
```

| 変わるもの | 内容 |
|---|---|
| 足す | あとで新しい版を取り込むときのための記録（`.base-files.json`。版と、ファイルごとの中身の指紋だけ）、配っていなかったテスト一式（unit・property・integration・fuzz・E2E）、変更の決まり（`CONTRIBUTING.md`）、保守の手引き（`docs/MAINTENANCE.md`）、見本のデータ（`tests/sample/`）、見本のデータでテストを動かす `scripts/test-sample.mjs` |
| 書き換える | README・docs・コメントのうち、パッケージで導入・更新する前提の説明（この文書の「展開の手順 0・1」「新しい版にする」など）。`package.json` の名前とテストのコマンド。`.gitlab-ci.yml` の `test` ジョブ（見本のデータの写しで動かす）。`CHANGELOG.md` は切り離した版から書き始める |
| 消す | `.yojitsu-navi.json`（版の記録）、`LICENSE`、`.yojitsu-navi-log/`。`.yojitsu-navi-backup/` は `.backup-old/` に移す |
| 変えない | `data/`・`config.json`・`.npmrc`・`vendor/`。`.gitlab-ci.local.yml` は先頭の説明の 2 行だけ。画面の保存のキー（ブラウザに覚えた設定・トークン）と環境変数の名前（`YOJITSU_…`）もそのまま |

- 先に済ませておくこと: この版への `upgrade`、`migrate-ci`・`migrate-config`・`migrate-contracts`（切り離した後は使えません）。
- `--name` は `package.json` の名前と文書の中の名前、`--title` は画面・文書に出るアプリの名前を付け替えます。
- 最後に、パッケージで導入した前提の言い回しが残っていないかを全ファイルで確かめ、残っていれば場所を出します（終了コード 3。プロジェクトで足したファイルも見ます）。
- 依存（外部のパッケージ）とそのライセンスの表記（`package-lock.json`・`node_modules/`・`src/fonts/OFL.txt`）は変えません。
- git の過去のコミットは変わりません。

### 切り離したあとで、パッケージの新しい版の変更を取り込む

切り離したあとも、パッケージの新しい版の変更だけを取り込めます（SPEC §212）。取り込むかどうかは任意です。プロジェクトの名前・文書は切り離した形のままで、パッケージの記録は足しません。

```sh
npm install -g yojitsu-navi@<新しい版>     # コマンドを新しい版にする（プロジェクトの外に入る）
git switch -c take-in                      # ブランチの上で行う
yojitsu-navi eject-update --dry-run        # 何も変えずに、書き換える・足す・消す・そのままにするファイルを出す
yojitsu-navi eject-update
npm ci && npm run check && npm run test:e2e
```

| ファイルの状態 | 取り込みでどうなるか |
|---|---|
| 切り離したあと変えていない | 新しい版の中身にする（新しい版で無くなったものは消す、増えたものは足す） |
| プロジェクトで変えた（新しい版では変わっていない） | そのまま |
| プロジェクトで変えた（新しい版でも変わった） | そのままにして、新しい版の中身を `.incoming/` の同じ場所に置く。見比べて、要る変更を手で写す |
| `data/`・`config.json`・`.gitlab-ci.local.yml`・`.npmrc`・`CHANGELOG.md` | 変えない。この取り込みで入る変更の一覧は `.incoming/CHANGELOG.md` に置く |

- 変えたかどうかは、切り離したとき（前に取り込んだとき）の記録 `.base-files.json` の指紋と比べて決めます。このファイルを消すと取り込めなくなります。
- 名前（`--name`・`--title`）は記録から読むので、渡し直しません。
- `.incoming/` は git に入りません。写し終えたら消します（残っているあいだは、次の取り込みは止まります）。コミットはしません（MR で確かめてから入れます）。
- 設定の移し替え（`migrate-config` など）は使えません。新しい設定は `.incoming/CHANGELOG.md` を見て手で足します。

<!-- pkg:end -->
## 導入時に確認すること（チェックリスト）

開発環境では確認できない項目です。上から順に、手順と期待結果を確かめてください。

- [ ] **Pages の閲覧制限**
  - 手順: (1) メンバー（Guest）でブラウザから Pages の URL を開く。(2) メンバーでない人（またはシークレットウィンドウ）で同じ URL を開く。
  - 期待: (1) 全体サマリーが出る。(2) GitLab のログイン画面か 404 になる。
  - だめなら: `npm run gitlab:setup` の「Pages の閲覧」が ✗ のままなら、GitLab 管理者に Pages のアクセス制御（`gitlab_pages['access_control']`）の有効化を依頼する。有効になるまでは公開しない。
- [ ] **パートナーがメンバーにいない**
  - 手順: `npm run gitlab:setup` の「区分がパートナーの人がプロジェクトのメンバーにいない」を見る（メンバーマスタに `gitlab_username` がある人だけ確かめられる）。
  - 期待: ✓。
  - だめなら: 表示されたユーザーを Manage > Members から外す（グループごと招待している場合は、そのグループからも）。
- [ ] **Pages のドメインを分ける**
  - 手順: Deploy > Pages の「Use unique domain」を確かめる。
  - 期待: 有効（URL が `https://yojitsu-navi-xxxx.pages.<ドメイン>/` の形）。トークンを覚えたブラウザの保存領域を、同じドメインで配信する別のサイトと分けるため。
  - だめなら: 有効にして `pages` を再実行する（URL が変わるので、ブックマークを案内し直す）。
- [ ] **トークン**
  - 手順: 設定画面の「トークンを作成 ↗」で GitLab の Personal Access Token を作る画面を開く。
  - 期待: 作成画面が開き（404 にならない）、名前 `yojitsu-navi` と scope `api` が入っている。作成が許可されている。有効期限の上限を控えておく（期限が切れたら作り直して設定画面で登録し直す。期限の 2 週間前から画面右上のベルで知らせる。SPEC §167）。
  - だめなら: 404 なら `config.json` の `masterEdit.gitlab.tokenUrl` に GitLab の作成画面のパス（古い版は `/-/profile/personal_access_tokens`）か URL を入れる。会社で PAT が禁止なら、管理者にグループアクセストークン等の代わりを相談する。決まるまでは `masterEdit.mode` を `"download"`（CSV をダウンロードして GitLab の画面でアップロード）にする。
- [ ] **CORS（画面から GitLab API を呼べるか）**
  - 手順: Developer の人が Pages の画面右上の「⋯」の「設定」（設定画面）でトークンを登録する（登録すると自動で「接続を確認」が走る）。
  - 期待: 「接続できました」と、ユーザー名・権限（Developer）・「マージはリーダー（Maintainer）が行います」が出る。
  - だめなら: 「GitLab に接続できませんでした」なら、リバースプロキシ／WAF が `OPTIONS`（プリフライト）や `PRIVATE-TOKEN` ヘッダーを止めていないかを管理者に確認する（通らなければ `mode: "download"`）。
- [ ] **保護ブランチと権限**
  - 手順: (1) Maintainer の人が設定画面で「接続を確認」を押す。(2) Developer の人がマスタ編集で 1 行変えて保存する。(3) Developer の人の画面の「申請中の変更」を見る。(4) Maintainer の人がその変更を「承認」する（MR がマージされる）。
  - 期待: (1)「承認できる立場です」と出て、「GitLab の設定に N 件の不足があります」が **出ない**（出たら、その項目を手順 2 で直す）。(2) MR ができる。(3) 承認ボタンが出ず「承認はリーダーが行います」と出る。(4) パイプラインの成功後に承認でき、数分後に画面の数値が変わる。
- [ ] **マージ後の反映**
  - 手順: (4) のあと CI/CD > Pipelines を見る。
  - 期待: `main` のパイプライン（pages。ビルドと公開を 1 つのジョブで）が走り、MR の一覧に「検証: 成功」などのパイプライン状態が出る。ヘッダー右端の「⋯」の件数バッジが減る（取得は 1 分ごと）。

設定画面の「接続を確認」は、次の不足を見つけると「GitLab の設定に N 件の不足があります」と一覧で出します（直し方は手順 2）。

| 画面の表示 | 意味 |
|---|---|
| トークンに scope「api」がありません | `read_api` などで作ったトークン。保存・マージができない |
| プロジェクトが Private ではありません | CSV（単価など）を見られる人が広がる |
| Pages を誰でも見られる設定です | Pages の閲覧制限がかかっていない |
| main が保護ブランチではありません／main に直接プッシュできる人がいます／Developer も main にマージできます | 保護ブランチが推奨値と違う（この 3 つは Maintainer の人にだけ出る） |

<!-- pkg:start -->
## 計算コアをほかのプロジェクトで使う

計算コア（`src/core/`）は npm パッケージ `yojitsu-navi` に入っていて、ほかのプロジェクトから同じ計算・型で `import { buildModel, formatYen } from "yojitsu-navi"` のように使えます（SPEC §84。パッケージは 1 つだけ）。npmjs.com から入れるか、npmjs.com に接続できなければ手順 0 の `.tgz` を `npm install ./yojitsu-navi-<版>.tgz` で入れます。組織の Package Registry への公開ジョブはありません。

<!-- pkg:end -->
## 困ったとき

| 症状 | 原因と対処 |
|---|---|
| `npm ci` が `ETIMEDOUT` / `ENOTFOUND registry.npmjs.org` | 外部に出られない。`NPM_CONFIG_REGISTRY` に npm のミラーを設定するか、依存込みのパッケージで作り直す |
| `npm ci --offline` が `ENOTCACHED` | `package-lock.json` と `vendor/npm-cache/` の版が合っていない（プロジェクトで依存を足した・依存込みでないパッケージで update した）。依存込みのパッケージで `yojitsu-navi update` し直す |
| `yojitsu-navi update` が「依存込みです」で止まる | 依存込みで作ったプロジェクトを依存なしのパッケージで更新しようとした。`-with-deps.tgz` を使う |
| `yojitsu-navi update` が「プロジェクトで変えたファイルがあるので止めました」 | 一覧のファイルをプロジェクトで変えていた（何も変わっていない）。`--dry-run` で差分を見て、`--overwrite`（新しい版にする）か `--keep-local`（プロジェクトの版を残す）を付けて実行し直す |
| パイプラインが作られず「`jobs:.yojitsu-navi-local config can't be blank`」などと出る | `.gitlab-ci.local.yml`（か `.gitlab-ci.yml`）に中身の無い項目がある。0.2.0・0.2.1 のひな形 `.yojitsu-navi-local: {}` が原因。`yojitsu-navi update`（か `migrate-ci`）が直す。手で直すなら `{}` を消して次の行に `  variables:`、その次に `    YOJITSU_NAVI_LOCAL: "1"` を書く。`npm run ci:check` で確かめられる |
| プロジェクトの中で `npx yojitsu-navi …` が「could not determine executable to run」 | 0.2.1 までのプロジェクトは名前がコマンドと同じ。`npm install -g` で入れた `yojitsu-navi` を使う（0.2.2 から直る） |
| `yojitsu-navi update` が「コミットしていない変更があります」 | 一覧のファイルをコミットするか取り消す（`.gitlab-ci.local.yml` は止まらない。`.npmrc` は止まる）。`--force` でも続けられるが、MR の差分にプロジェクトの変更が混ざる |
| `yojitsu-navi upgrade` が「… で止まりました」 | 要約の「失敗」の手順を直してから、もう一度 `upgrade`。手順の全部の出力は要約の下に出る `.yojitsu-navi-log/upgrade-<日時>.log` にある |
| PowerShell で日本語が化ける | `--log <ファイル>` で書いた UTF-8 のファイルを開くか、`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` を実行してから動かす（「出力が長いとき・文字化けするとき」） |
| CI が `Cannot find module …scripts/ci/….mjs` などで失敗する・`init`／`update` が「CI（.gitlab-ci.yml）が使うファイル…」で止まる | ファイルがコミットされていない（PC の git の除外設定に当たった）か、古い版で作った。新しい版で `yojitsu-navi update` すると入れ直してコミットする。`yojitsu-navi check`（`npm run ci:check`）で足りないファイルが一覧で出る |
| `npm ci` が `… vulnerabilities` と出る | 依存の脆弱性の報告。残っているもの（`xlsx` と Framework 経由の `deepmerge`）は使い方の上で影響しないことを確かめてある（一覧・理由・予定は [SPEC.md](SPEC.md) §84.2）。`npm audit fix --force` は Framework を古い版に下げるので実行しない |
| `npm ci` が `npm warn deprecated …`（`inflight`・`glob@8`・`whatwg-encoding`）と出る | Framework が使う部品の古い版の知らせ。動きには影響しない。Framework の新しい版で消える（[SPEC.md](SPEC.md) §84.2） |
| `npm ci` が `install scripts blocked because they are not covered by allowScripts`（`esbuild`） | npm 12 から、依存のインストールスクリプトは `package.json` の `allowScripts` で許可したものだけ動く。この版から `esbuild` を許可済み（`update` で入る）。前の版のままでも、`esbuild` はスクリプトなしで動くのでビルドは通る（[SPEC.md](SPEC.md) §84.3） |
| `yojitsu-navi init` が「空ではありません」 | 同じ名前のフォルダがある。別の名前にするか、今あるプロジェクトなら `update` |
| ジョブが `pull access denied` / イメージ取得で失敗 | Docker Hub に出られない。`NODE_IMAGE` に使えるレジストリのイメージを設定 |
| ジョブが `pending` のまま | 使える Runner が無い。Settings > CI/CD > Runners を確認し、管理者に依頼 |
| `build` が `npm run validate` で失敗 | データ（CSV）の誤り。ジョブのログに行番号と理由が出るので、該当 CSV を直して MR |
| build が `registry.npmjs.org` への接続で失敗 | Framework の更新で問い合わせ先が増えた。エラーに出た `npm:<名前>` を `scripts/seed-npm-cache.mjs` の一覧に足す |
| Pages の URL が 404 | `pages` ジョブは既定ブランチでだけ動く。既定ブランチ名と、`pages` ジョブが成功しているかを確認 |
| メンバーでない人も見られる | Pages のアクセス制御が無効。チェックリストの「Pages の閲覧制限」 |
| `git push` が `protected branch` で拒否される | 想定どおり（直接プッシュ不可）。ブランチに push して MR を作る |
| 画面でマージすると「今はマージできません」 | パイプラインが終わっていない・失敗した。MR のパイプラインを確認（失敗ならログの理由を直す） |
| `gitlab:setup` が「保護ブランチを読めません」 | トークンの人が Maintainer 未満。Owner か Maintainer のトークンで実行 |
| 一部の画面だけ 404 | 公開直後の反映待ちのことがある。数分おいて再読み込み |

## 将来: 作業時間の定期取り込み（今は設定しない）

`.gitlab-ci.yml` には、スケジュール実行時だけ動く `fetch-worklogs`（作業時間 API）・`fetch-members`（人事データ、既定は無効）・`fetch-projects`（案件管理システムの正式な案件の一覧、既定は無効。CI/CD 変数 `PROJECT_FETCH_ENABLED=1`・`PROJECT_API_TOKEN`。SPEC §98）のジョブがすでに入っています。
スケジュールを登録しない限り動かないので、今は何もしなくて構いません。

本番 API の仕様（列名・認証）を dry-run で確認したあとに、次を行います。

```mermaid
flowchart LR
  a["1. worklogSource を<br>本番 API に合わせる"] --> b["2. GIT_PUSH_TOKEN・<br>WORKLOG_API_TOKEN を登録"]
  b --> c["3. スケジュールを登録<br>平日朝・対象 main"]
  c --> d["4. gitlab:setup で<br>GIT_PUSH_TOKEN が ✓"]
```

1. `config.json` の `worklogSource` を本番 API に合わせる（[DATA.md](DATA.md)）
2. Project Access Token（role **Maintainer**、scope **`write_repository`**）を作り、CI/CD 変数 `GIT_PUSH_TOKEN` に登録する。`WORKLOG_API_TOKEN` も登録する。どちらも **Protected・Masked** をオン（Protected の変数は保護ブランチ `main` のスケジュールでだけ渡る）
3. Build > Pipeline schedules で平日朝（例 `0 6 * * 1-5`、Asia/Tokyo、対象 `main`）を登録
4. `npm run gitlab:setup` で `GIT_PUSH_TOKEN` の行が ✓ になることを確認

取り込み結果は `data/<種類>-<日時>` ブランチの MR になり、パイプラインが成功すると自動でマージされます（`scripts/ci/fetch-data.mjs` → `push-data-mr.mjs`。`main` は直接プッシュ不可のため）。
マージで `main` のパイプラインが走り、Pages まで更新されます。検証で失敗した MR は開いたまま残るので、ログの理由を直すか、MR を閉じてください（翌日の取り込みは最新の `main` から作り直します）。
取得そのものが途中で失敗したときは CSV を書き換えず、失敗の記録（`data/worklogs/_meta.json` などの `lastFailure`）だけを MR にしてジョブを失敗で終えます。データ確認画面に警告で出て、次に成功すると消えます（SPEC §87）。

`config.json` の `taskCodeCheck` を `stop` にしていると、未登録の作業コード・作業名の変更が見つかった日は取り込みを失敗で終え、データ確認画面に理由が出ます。直し方は [OPERATIONS.md](OPERATIONS.md)「作業コードの点検」（作業名の変更は Run pipeline の変数 `FETCH_ACCEPT_TASK_CHANGES=1` で取り込む。SPEC §92）。

過去の期間を取り直すとき（退職・異動した人の実績を含む）は、Build > Pipelines > Run pipeline で対象 `main`、変数 `FETCH_FROM`・`FETCH_TO`（`YYYY-MM`）を入れて実行します。特定の人だけなら `FETCH_MEMBERS`（社員番号をカンマ区切り）も入れます。手順は [OPERATIONS.md](OPERATIONS.md)「取得する人をメンバーマスタから決める」。
