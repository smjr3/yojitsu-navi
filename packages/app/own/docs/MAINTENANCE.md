# 保守の手引き

このリポジトリのプログラム（画面・計算・取り込み・CI）を直す人のための入口です。
何がどこにあるか、直すときの流れ、テストの動かし方、依存の更新、版と変更履歴をまとめています。
細かい仕様は [SPEC.md](SPEC.md)、変更するときに守ることは [CONTRIBUTING.md](../CONTRIBUTING.md) にあります。

## 目次

1. [このリポジトリにあるもの](#このリポジトリにあるもの)
2. [開発の環境を作る](#開発の環境を作る)
3. [変更の流れ](#変更の流れ)
4. [テスト](#テスト)
5. [どこを直すか](#どこを直すか)
6. [依存の更新](#依存の更新)
7. [版と変更履歴](#版と変更履歴)
8. [困ったとき](#困ったとき)
9. [文書の一覧](#文書の一覧)

## このリポジトリにあるもの

1 つのリポジトリに、プログラムと本番のデータの両方が入っています。直す人が違うので、分けて考えます。

| 種類 | 場所 | 誰がどう変えるか |
|---|---|---|
| 本番のデータ | `data/` | 画面のマスタ編集・リソース計画（申請 → 承認）と、定期取り込みの MR。手で直すのは例外 |
| 本番の設定 | `config.json`・`.gitlab-ci.local.yml`・`.npmrc`・CI/CD 変数 | 管理者が MR で直す（[OPERATIONS.md](OPERATIONS.md)） |
| プログラム | `src/`・`scripts/`・`.gitlab-ci.yml`・`package.json` など | 開発する人が MR で直す（この文書） |
| テスト | `tests/`（見本のデータは `tests/sample/`） | プログラムと同じ MR で直す |
| 文書 | `README.md`・`docs/`・`CONTRIBUTING.md`・`CHANGELOG.md`、画面の使い方（`src/i18n/guide/`） | プログラムと同じ MR で直す |

`.base-files.json` は、プログラムの各ファイルを基準の版から変えたかどうかを確かめるための記録です。手で直しません。

プログラムの中身は 4 つの層に分かれています。下の層は上の層を知りません。

```mermaid
flowchart TB
  data[("data/ の CSV・config.json")] --> load["読み込み・取り込み<br>scripts/（Node）"]
  load --> core["計算コア src/core/<br>純粋な TypeScript。画面にも Node にも依存しない"]
  core --> loaders["データローダ src/data/<br>ビルドのときに計算して JSON にする"]
  loaders --> pages["画面 src/*.md・src/components/<br>ブラウザで動く"]
  core --> pages
  text["文言 src/i18n/"] --> core
  text --> pages
```

- **計算コア（`src/core/`）**: 予算・実績・残予算・着地見込みの計算と型。数字を変える修正はここです（[CORE_NOTES.md](CORE_NOTES.md)）。画面とビルドの両方が同じ関数を使うので、片方だけ数字が違うことは起きません。
- **データローダ（`src/data/`）**: ビルドのときに `data/` を読んで計算し、画面が読む JSON を作ります（[DATA_LOADERS.md](DATA_LOADERS.md)）。
- **画面（`src/*.md`・`src/components/`）**: Observable Framework のページと部品（[UI_NOTES.md](UI_NOTES.md)）。
- **スクリプト（`scripts/`）**: ビルド・データ検証・取り込み・CI のジョブ。Windows と Linux の両方で動かします（SPEC §79）。

サーバはありません。ビルドした静的なファイル（`dist/`）を GitLab Pages が配るだけです。マスタ編集は、ブラウザから GitLab の API を呼んで MR を作ります（SPEC §24〜§29・§126）。

## 開発の環境を作る

要るもの: Node.js 20 以上（CI は 22）、git、Chromium（E2E を動かすとき）。

```bash
git clone <このリポジトリ>
cd <フォルダ>
npm ci                       # 依存を入れる（npm のミラーは .npmrc か NPM_CONFIG_REGISTRY）
npm run validate             # 本番のデータの検証（CI と同じ）
npm run dev                  # http://localhost:3000 で本番のデータの画面
```

見本のデータ（架空の会社。作業時間 約 10 万行）の画面で確かめたいとき:

```bash
npm run test:sample -- sync  # .test-work/ に、data/ と config.json を見本に入れ替えた写しを作る
cd .test-work
npm run dev
```

- `.test-work/` は git に入りません。消しても `sync` で作り直せます。
- `.test-work/` の中のプログラムは写しです。直すのは必ず元のフォルダで、直したら `sync` し直します。
- E2E のブラウザは `npx playwright install chromium` で入れます。外に出られない PC では、入っている Chromium の場所を環境変数 `PW_CHROMIUM_PATH` に入れます（[tests/e2e/README.md](../tests/e2e/README.md)）。

## 変更の流れ

```mermaid
flowchart LR
  br["ブランチを作る"] --> edit["プログラム・テスト・文書を<br>同じブランチで直す"]
  edit --> chk["npm run check<br>npm run test:e2e"]
  chk -->|"失敗"| edit
  chk -->|"成功"| mr["MR を出す"]
  mr --> ci["パイプライン<br>データ検証 → ビルド"]
  ci --> ok["Maintainer が承認"]
  ok --> pages["GitLab Pages に公開"]
```

1. `main` からブランチを作る。
2. プログラムを直す。**同じブランチで**テスト・文書・画面の使い方・`CHANGELOG.md` も直す（[CONTRIBUTING.md](../CONTRIBUTING.md)）。
3. `npm run check` と `npm run test:e2e` を通す。画面を変えたら実際に操作して確かめる（幅 390 / 768 / 1024 / 1280px、ライト / ダーク、極端な値・長い名前）。
4. MR を出す。パイプライン（データ検証とビルド）が緑になったら Maintainer が承認する。
5. `main` に入ると `pages` ジョブが公開する。設定画面のバージョン情報（版・コミット・ビルド日時）で反映を確かめられる（SPEC §59）。

`main` は保護されていて、直接 push できません（[DEPLOY_GITLAB.md](DEPLOY_GITLAB.md)）。

## テスト

本番の `data/`・`config.json` は日々変わるので、テストの期待値（件数・金額）には使えません。
テストは、見本のデータ（`tests/sample/`）に入れ替えた作業用の写し（`.test-work/`）の中で動きます。本番のデータは読むだけで、書き換えません。

```mermaid
flowchart LR
  root["このフォルダ<br>プログラム ＋ 本番のデータ"] -->|"プログラムだけ写す"| work[".test-work/"]
  sample["tests/sample/<br>見本のデータと設定"] -->|"data/・config.json として入れる"| work
  work --> run["型チェック・vitest・Playwright"]
```

| コマンド | 内容 | 目安 |
|---|---|---|
| `npm run validate` | 本番のデータの検証（CI の `build` と同じ） | 数秒 |
| `npm run test` | 型チェック ＋ unit / property / integration / fuzz（見本のデータ） | 数分 |
| `npm run check` | 型チェック ＋ `validate` ＋ `test` | 数分 |
| `npm run test:e2e:smoke` | 画面の E2E の縮小版（全ページが開く・主要な操作） | 1 分前後 |
| `npm run test:e2e` | 画面の E2E 全件（約 1,000 件。画面幅・ダーク・回帰を含む） | 数十分 |

- 一部だけ動かす: `npm run test -- tests/unit/budget.test.ts`、`npm run test:e2e -- tests/e2e/plan.spec.ts`、`npm run test:e2e -- --grep "リソース計画"`。
- 直しながら繰り返すときは、失敗したテストだけを動かし、最後に全部を通します。
- E2E は最初に写しの中で `npm run build` をします。ビルドを飛ばすには `E2E_SKIP_BUILD=1`（プログラムを変えていないときだけ）。
- 見本のデータの計算の基準日は固定です（`tests/e2e/constants.ts` の `AS_OF`）。見本のデータの作り直しは [DUMMY_DATA.md](DUMMY_DATA.md)（作り直すとテストの期待値も変わります。ふつうは作り直しません）。
- 取り込み・データ検証・CI のスクリプトのテストは、`tests/fixtures/` の専用の設定とデータを使います。
- CI の `test` ジョブは既定で動きません。Runner でも動かすなら CI/CD 変数 `YOJITSU_RUN_TESTS=1`（`npm run test:ci` が同じ写しで動かす）。Windows の Runner での設定は [OPERATIONS.md](OPERATIONS.md#テストを-windows-で動かすrunnerpc)。
- テストを飛ばす・消すことで通さないでください。期待値を変えるときは、仕様が変わったことを SPEC に書きます。

テストの種類:

| 置き場 | 何を確かめるか |
|---|---|
| `tests/unit/` | 計算コア・部品・スクリプトの 1 つずつの動き。文書のリンク切れ・画面の文言の量・年度を固定で書いていないか、などの決まりも |
| `tests/property/` | でたらめな入力を大量に作っても成り立つ性質（合計が合う、並べ替えても同じ、など） |
| `tests/integration/` | 取り込み・ビルド・データ検証を実際のファイルで通す |
| `tests/fuzz/` | 壊れた CSV・極端な値で落ちないこと |
| `tests/e2e/` | ビルドした画面をブラウザで開き、画面の数字が計算コアの値と合うこと・操作・見た目の崩れ |

## どこを直すか

| やりたいこと | 直す場所 | 読む文書 |
|---|---|---|
| 計算のしかたを変える | `src/core/` | [SPEC.md](SPEC.md)、[CORE_NOTES.md](CORE_NOTES.md) |
| 画面の言葉を変える | `src/i18n/ja.js`（画面）、`rules.txt`（計算ルール）、`guide/*.txt`（使い方） | [TEXTS.md](TEXTS.md) |
| 画面・部品を変える、画面を足す | `src/*.md`・`src/components/` | [UI_NOTES.md](UI_NOTES.md)、[EXTENDING.md](EXTENDING.md) |
| マスタ（画面で編集するデータ）を足す | `src/core/masterEdit.ts` ほか | [EXTENDING.md](EXTENDING.md) |
| データの列・ファイルを足す | `src/core/csv.ts`・`scripts/lib/load.ts` | [DATA.md](DATA.md)、[EXTENDING.md](EXTENDING.md) |
| 取り込み元（API）を変える・足す | `config.json`（設定だけで合わせられる範囲）、`scripts/adapters/` | [OPERATIONS.md](OPERATIONS.md)、[EXTENDING.md](EXTENDING.md) |
| 設定の項目を足す | `scripts/lib/config-schema.mjs`・`config.json` | [CONTRIBUTING.md](../CONTRIBUTING.md)、[DATA.md](DATA.md) |
| CI のジョブを変える | `.gitlab-ci.yml`・`scripts/ci/`（環境だけの設定は `.gitlab-ci.local.yml`） | [DEPLOY_GITLAB.md](DEPLOY_GITLAB.md)、SPEC §79・§128 |
| GitLab の権限・保護ブランチ | GitLab の画面か `npm run gitlab:setup` | [DEPLOY_GITLAB.md](DEPLOY_GITLAB.md) |

足すときの登録の漏れ（画面・マスタ・データのファイル・使い方のリンクなど）は、テストが止めます（`tests/unit/extension-registry.test.ts`・`guide-pages.test.ts`）。

変えるときに気をつけること:

- **マスタの列名・ID・ファイルの形は、ほかから読まれている前提で、安易に変えない**。変えるなら前の形も読めるようにし、移し方を `CHANGELOG.md` に書く。
- **ブラウザに覚えた設定のキー**（`localStorage` の名前）を変えると、利用者の表示の設定と GitLab のトークンが消えます。形を変えるときはキーの末尾の版（`:v1` など）を上げ、前の値を読み替えます（例 `src/components/state.js`）。
- **環境変数の名前**（`YOJITSU_…`）は CI/CD 変数に登録されています。変えるなら GitLab 側も同時に直します。
- 数字に関わる修正は、直す前に「今の数字」を E2E か結合テストで固定してから行います（数字が動いたことに気づけるように）。
- 表の行・マスのように数の多い部品は性能に効きます。作り方の決まりは [CONTRIBUTING.md](../CONTRIBUTING.md)「そのほか」。

## 依存の更新

依存（外部のパッケージ）は `package.json` と `package-lock.json` で版を固定し、`npm ci` で npm のミラーから入れます。ライセンスの表記は各パッケージの中（`node_modules/<名前>/LICENSE` など）と `package-lock.json` の `license` にあり、画面フォントは `src/fonts/OFL.txt` です。これらは消さないでください。

```bash
npm outdated                 # 新しい版があるもの
npm audit                    # 知られている脆弱性
npm install <名前>@<版>      # 1 つずつ上げる（package-lock.json も変わる）
npm run check && npm run test:e2e
```

- 上げるのは 1 つ（か関係する数個）ずつにし、そのたびに全部のテストを通します。
- `npm audit fix --force` は使いません（Observable Framework を古い版に下げてしまう）。
- `package.json` の `overrides` は、Framework が古い版を要求する間接の依存（`esbuild`・`glob`・`tar`）を、修正済みの版にするためのものです。消すと `npm audit` の件数が増えます。Framework を上げたら、要らなくなったものを外します。
- `xlsx` は `npm audit` に 1 件（high）残ります。細工した Excel を**読む**ときの問題で、このアプリは画面の Excel 出力（書くだけ）と、テストで自分が出したファイルを読むことにしか使いません。npm に修正版が無いため残しています。
- `npm warn deprecated`（`inflight`・`glob@8`・`whatwg-encoding`）は Framework が版を決めている間接の依存で、動きには影響しません。
- `package.json` の `allowScripts` は、インストールのときにスクリプトを動かしてよい依存の一覧です（`esbuild` だけ）。スクリプトのある依存が増えたら、中身を確かめてから足します（`npm install-scripts ls`）。
- **Observable Framework を上げるとき**: ビルドが外部への問い合わせで失敗したら、エラーに出た `npm:<名前>` を `scripts/seed-npm-cache.mjs` の一覧に足します（外に出られない Runner でもビルドできるようにする仕組み）。画面の描き方の細かい違いは E2E 全件で確かめます。
- `vendor/npm-cache/` がある場合（npm のミラーを使わず、依存をリポジトリに持つ構成）は、依存を変えたらそのキャッシュも作り直します（`npm ci --cache vendor/npm-cache` を、Runner と同じ OS で）。

## 版と変更履歴

- 版は `package.json` の `version`（設定画面のバージョン情報に出ます）。利用者に届く変更をまとめて入れるときに上げます（`npm version <patch|minor|major> --no-git-tag-version`。`package-lock.json` も変わる）。
  - patch: 不具合の修正。minor: 機能の追加・画面の変更。major: データや設定の形が前と合わなくなる変更。
- `CHANGELOG.md` の「## 次の版」に、利用者・運用に届く変更を 1 行ずつ足します。版を上げるときに見出しを版の番号にし、上に新しい「## 次の版」を作ります。
- データ・設定・CI/CD 変数・手順を変える必要がある変更は、「何を・いつ・誰がするか」も書きます。
- 仕様として決めたこと（なぜそうしたかを含む）は [SPEC.md](SPEC.md) に節を足します。節の番号はコメントやテストから参照しているので、変えません（「欠番」の節は今は使っていない仕組みの番号です）。

## 困ったとき

| 症状 | 原因と直し方 |
|---|---|
| `npm run test` が「tests/sample/ に見本のデータがありません」 | `tests/sample/` が欠けている。git から戻す |
| テストが古いプログラムで動いているように見える | `.test-work/` は実行のたびに写し直す。手で `.test-work/` の中を直していないか確かめ、`.test-work/` を消して動かし直す |
| Windows で `.test-work/node_modules` が作れない | 前の実行の途中で止まった。`.test-work/` を消して動かし直す |
| ビルドが古い数字を出す | 必ず `npm run build` を使う（`npx observable build` を直接使わない。[DATA_LOADERS.md](DATA_LOADERS.md)） |
| Windows でテストがタイムアウトする | [OPERATIONS.md](OPERATIONS.md#テストを-windows-で動かすrunnerpc) の `VITEST_MAX_FORKS`・`YOJITSU_TEST_TIMEOUT_SCALE` |
| E2E が「browser not found」 | `npx playwright install chromium` か `PW_CHROMIUM_PATH` |
| パイプラインが「ファイルが無い」で落ちる | `npm run ci:check` で足りないファイルを確かめ、コミットする |
| `npm ci` が外部への接続で失敗 | `.npmrc` か CI/CD 変数 `NPM_CONFIG_REGISTRY` で npm のミラーを指す（[DEPLOY_GITLAB.md](DEPLOY_GITLAB.md#困ったとき)） |

## 文書の一覧

| 文書 | 内容 |
|---|---|
| [README.md](../README.md) | 全体の説明・画面の一覧・データの編集ルール |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | 変更するときに守ること |
| [SPEC.md](SPEC.md) | 計算と画面の仕様（実装の正） |
| [EXTENDING.md](EXTENDING.md) | 画面・マスタ・データ・取り込み元を足すときに直す場所 |
| [CORE_NOTES.md](CORE_NOTES.md) | 計算コアの実装メモ |
| [UI_NOTES.md](UI_NOTES.md) | 画面の構成・状態管理・部品 |
| [DATA.md](DATA.md) | データファイルの列と `config.json` の取り込み設定 |
| [DATA_LOADERS.md](DATA_LOADERS.md) | データローダとキャッシュの決まり |
| [TEXTS.md](TEXTS.md) | 画面の文言の書き換え方 |
| [DUMMY_DATA.md](DUMMY_DATA.md) | 見本のデータのシナリオと検証結果の期待値 |
| [OPERATIONS.md](OPERATIONS.md) | 運用と設定（CI/CD 変数・API・取り込み・マスタ編集） |
| [DEPLOY_GITLAB.md](DEPLOY_GITLAB.md) | GitLab の構成・権限・設定の確かめ方 |
| [tests/e2e/README.md](../tests/e2e/README.md) | E2E テストの構成 |
