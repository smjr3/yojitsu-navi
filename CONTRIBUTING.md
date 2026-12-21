# 変更の決まり
<!-- own:start

開発の環境の作り方・テストの動かし方・依存の更新は [docs/MAINTENANCE.md](docs/MAINTENANCE.md) にあります。ここは変更するときに守ることの一覧です。
own:end -->

## ドキュメントは同じ変更の中で直す（必須）

画面・データ・計算・手順・用語を変えたら、**同じ PR（MR）の中で** README と docs を実装に合わせて直します。
古い説明・もう無い機能の説明・古い件数やファイル名を残さないでください。後回しにすると誰も直しません。

PR を出す前に確認すること:

- [ ] `git diff main --stat` で触った領域を確認し、関係する文書を直した
  - 画面 → README「画面」、[docs/UI_NOTES.md](docs/UI_NOTES.md)
  - 計算・仕様 → [docs/SPEC.md](docs/SPEC.md)、[docs/CORE_NOTES.md](docs/CORE_NOTES.md)。`src/core/index.ts` の公開 API を変えたら、パッケージ `yojitsu-navi` の版（ルートと `packages/app/package.json`）も上げる（SPEC §84）
<!-- pkg:start -->
  - 公開する版を作るとき → `npm run version:bump -- patch|minor|major`（ルートと `packages/app/package.json` の `version` をそろえ、[CHANGELOG.md](CHANGELOG.md) の「## 次の版」を「## <版>」にする）。npmjs.com へは、その PR を main にマージすれば `publish-npm` が公開・タグ・リリースまで行う（SPEC §121、[docs/RELEASE.md](docs/RELEASE.md)）。`.tgz` が要るときは `npm run app:pack`（SPEC §44）
  - 導入先のプロジェクトに届く変更 → [CHANGELOG.md](CHANGELOG.md) の「## 次の版」に書く。導入先で設定・CI/CD 変数・手順を変える必要がある、テストや CI の前提（動くジョブ・既定値・止まる条件）が変わる、のどちらかなら「更新後に行うこと」「テスト・CI の前提」「新しい設定と推奨値」に必ず書く（`yojitsu-navi update` がそのまま表示する。SPEC §91.2）
<!-- pkg:end -->
<!-- own:start
  - 利用者・運用に届く変更 → [CHANGELOG.md](CHANGELOG.md) の「## 次の版」に書く。設定・CI/CD 変数・手順を変える必要があるなら、何をするかも書く（[docs/MAINTENANCE.md](docs/MAINTENANCE.md#版と変更履歴)）
own:end -->
  - データの列・ファイル → [docs/DATA.md](docs/DATA.md)
  - `config.json` の項目を足す・変える → `scripts/lib/config-schema.mjs`（互換確認。SPEC §96）にも足す。新しい項目は既定値のある任意の項目にする（必須にすると導入先の版上げが止まる）。名前を変える・やめるときは `deprecated` に移し方を書く（名前だけを変えるなら `renamedTo` に新しい項目も書く。`yojitsu-navi migrate-config --apply` が値を移す。SPEC §104）。`tests/unit/config-schema.test.ts` の `fullConfig()` にも足す
  - ダミーデータ → [docs/DUMMY_DATA.md](docs/DUMMY_DATA.md)（規模・警告の件数の表）
  - 画面の文言 → [docs/TEXTS.md](docs/TEXTS.md)
  - ビルド・ローダ → [docs/DATA_LOADERS.md](docs/DATA_LOADERS.md)
  - 設定・運用・公開 → [docs/OPERATIONS.md](docs/OPERATIONS.md)、[docs/DEPLOY_GITLAB.md](docs/DEPLOY_GITLAB.md)、npmjs.com への公開 → [docs/RELEASE.md](docs/RELEASE.md)
  - テスト → [tests/e2e/README.md](tests/e2e/README.md)
- [ ] README・docs に画像（スクリーンショット・バッジ）を載せていない・リポジトリに画像ファイルを置いていない（画面を変えるたびに古くなり、npm パッケージも大きくなるため。画面は `npm run dev` で確かめる）。どうしても必要な画像だけ `tests/unit/docs-links.test.ts` の `IMAGE_ALLOWLIST` に理由つきで足す（今は 0 件）
- [ ] 流れ・手順・判断の分かれ道・ファイルや数値の関係は、文章に加えて Mermaid の図（` ```mermaid ` のコードブロック）でも示した（SPEC §170）。図はテキストなので画像の禁止に当たらない。文章は消さずに残し、図と食い違わないように両方直す。npm のページに出る `packages/app/README.md` には図を入れない（npm は Mermaid を描かない）。アプリの使い方・計算ルール（`src/i18n/guide/*.txt`・`rules.txt`）にも同じ書き方で図を置ける（画面が開いたときだけ図の部品を読む）
- [ ] 文書の中のリンク・ファイル名・コマンドが今も存在する
- [ ] PR の説明に「ドキュメント: 何を直したか」を書いた（直す必要が無ければ理由）

画面・マスタ・データのファイル・取り込み元などを**足す**ときに直す場所は [docs/EXTENDING.md](docs/EXTENDING.md)（登録の漏れは `tests/unit/extension-registry.test.ts` が止める。SPEC §158）。

```mermaid
flowchart LR
  code["画面・データ・計算・手順を変える"] --> docs["同じ PR で README・docs・<br>使い方・SPEC・CHANGELOG を直す"]
  docs --> check["npm run check<br>npm run test:e2e（全件）"]
  check --> pr["PR（テンプレートに沿う）"]
  pr --> review["レビュー対応"]
  review --> merge["マージ"]
```

## テスト

- `npm run check`（型・データ検証・unit / property / integration）と `npm run test:e2e`（Playwright 全件）が通ること。GitHub Actions は Pull Request では E2E の縮小版（`npm run test:e2e:smoke`）しか走らせないので、全件はマージ前にローカルで通す（`main` へのマージ後に CI が全件を 3 分割で走らせる）
- 主要な画面・操作を足したら、その代表のテストに `{ tag: "@smoke" }` を付けて縮小版に入れる（[tests/e2e/README.md](tests/e2e/README.md)）
<!-- pkg:start -->
- 導入先のプロジェクトに配るテストは運用に要るもの（取り込み・データ検証・CI のスクリプト）だけ。足すときは `packages/app/lib/template-files.mjs` の `USER_TESTS` に入れ、プロジェクトの `config.json`・`data/` を読まない（設定は `tests/fixtures/project.ts` の `testConfig()`、データは `tests/fixtures/project/data/`。SPEC §93）。ほかのテスト・開発元だけのスクリプトは配らない
<!-- pkg:end -->
<!-- own:start
- テストは本番の `config.json`・`data/` を読まない。見本のデータ（`tests/sample/`）の写しで動く（`scripts/test-sample.mjs`、[docs/MAINTENANCE.md](docs/MAINTENANCE.md#テスト)）。取り込み・データ検証・CI のスクリプトのテストは、設定を `tests/fixtures/project.ts` の `testConfig()`、データを `tests/fixtures/project/data/` から読む
own:end -->
- 画面を変えたら、実際に操作して確かめる: 画面幅 390 / 768 / 1024 / 1280px、ライト / ダーク、極端な値（0・とても大きい金額・長い名前）、はみ出し
- 操作の手数・待ち・迷いも見る（分かりにくい・手間が多いものは直すか、PR に書く）

## コミット

<!-- pkg:start -->
- 作者・コミッター・`Co-authored-by` のアドレスは Claude・GitHub の noreply だけ（一覧は `scripts/check-commit-authors.mjs` の `ALLOWED`）。仮の名前（`git -c user.name=x` など）や個人のアドレスで作らない（スカッシュマージで main に残り、GitHub の Contributors に知らない人として出る）。`npm run check` と PR の CI（`commit-authors.yml`）で止まる。止まったら設定を直してそのコミットを作り直す（SPEC §151）
<!-- pkg:end -->
- テストで一時リポジトリにコミットするときは、そのリポジトリの中だけで設定する（`--global` で設定しない）

## そのほか

- 表の行・マスなど数の多い部品は `h()`（`src/components/dom.js`）で作る（`` html`` `` は呼ぶたびに HTML を解析するので重い。SPEC §107）
- ダイアログを閉じた後の片付けは `onDialogClose()`（`src/components/dom.js`）で付ける（close イベントは遅れて届くので、直接つなぐと開き直した中身を消す。SPEC §176）
- 画面のデータは `readJson(FileAttachment(…))`、あとから読むファイルは `fetchRetry()`（`src/components/retry.js`）で読む（一時的な失敗をやり直す。SPEC §203）。GitLab の書き込み（POST・PUT）は自動でやり直さない
- 検索・絞り込みの文字の欄は `onTextInput()`（`src/components/text-input.js`）で反映する（日本語の変換中に描き直すと文字が確定される。SPEC §105）
- 画面の文言は `src/i18n/ja.js`・`src/i18n/rules.txt`・`src/i18n/guide/*.txt` に集める（[docs/TEXTS.md](docs/TEXTS.md)）。**行える操作すべてに、このアプリを初めて使う人が読んで操作できる使い方があること**: 画面・操作を変えたら「使い方」（`guide/*.txt`）と「?」からのリンク（`src/components/guide-links.js`）も同じ PR で直す（SPEC §195。`tests/unit/guide-pages.test.ts`・`tests/e2e/guide-links.spec.ts` が検査）
- Windows・Linux のどちらでも動かす（本番の Runner は Windows。SPEC §79）: `.gitlab-ci.yml` の `script` にシェルの構文を書かず `scripts/ci/*.mjs` に入れる。`bash`・`grep` などに頼らない、パスは `path` で扱う、文字列の並べ替えは言語を指定する、npm は `scripts/lib/npm.mjs` で起動する。テストのタイムアウトは `scaled()`、性能の判定は `measure()`、長く待つ別プロセスは `runAsync()`（`tests/test-env.ts`。SPEC §79.1）
- ビルドは必ず `npm run build`（`npx observable build` を直接使わない。[docs/DATA_LOADERS.md](docs/DATA_LOADERS.md)）
<!-- pkg:start -->
- 文書・コメント・設定に個人のアカウント名や外部サービスのアカウント情報を書かない（例外は `packages/app/package.json` の `repository.url` だけ。npm の trusted publishing に要る。SPEC §121）
<!-- pkg:end -->
<!-- own:start
- 文書・コメント・設定に個人のアカウント名・トークン・パスワードを書かない（接続先は `config.json` と CI/CD 変数で渡す）
own:end -->
<!-- pkg:start -->
- パッケージで導入・更新するときだけの説明（`yojitsu-navi …` のコマンド・版上げ・公開）は、文書では HTML のコメントの目印 `pkg:start`〜`pkg:end` で囲む。切り離したプロジェクト（`yojitsu-navi eject`）だけに出す説明は `own:start`〜`own:end` のコメントの中に書く（中の図の矢印は `--\>`）。目印を書けないファイル・文の途中は `packages/app/lib/eject-edits.mjs` の置き換えの表に足す。表の元の文を変えたら表も直す（SPEC §208。`tests/unit/eject.test.ts` が、置き換えの漏れと言い回しの残りを止める）
- 文書・コマンドの表示・画面の文言に「社内」「持ち込む」を書かない（導入先に依存しない言い方にする。パッケージと対になる側は「プロジェクト」、導入する環境は「導入先」。SPEC §159。`tests/unit/neutral-wording.test.ts` が検査）
<!-- pkg:end -->
