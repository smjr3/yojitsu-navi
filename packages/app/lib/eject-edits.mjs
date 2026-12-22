// 切り離し（eject。SPEC §210）で外す節・消すファイル・個別の置き換え。lib/eject.mjs が使う

/** 仕様書（docs/SPEC.md）のうち、パッケージの組み立て・公開・導入・更新だけを書いた節 */
export const SPEC_DROP_SECTIONS = [38, 43, 44, 82, 83, 84, 85, 91, 93, 94, 104, 121, 151, 159, 210, 212];

/** 切り離したプロジェクトから消すファイル（パッケージで導入・更新するためだけのもの） */
export const REMOVE_FILES = ["LICENSE", "docs/RELEASE.md", "docs/PROJECT_HANDOVER.md", "scripts/lib/config-migrate.mjs"];

/**
 * どのファイルにも当てる置き換え（コマンドの名前を出していたメッセージ・コメント。テストの期待値も同じ文になるように全ファイルに当てる）
 * @type {[string, string][]}
 */
export const GLOBAL_EDITS = [
  ["。yojitsu-navi update か yojitsu-navi migrate-ci で直ります", "。中身を書くか、その行を消してください"],
  ["差分は yojitsu-navi update --dry-run", "差分は git diff"],
  ["（yojitsu-navi migrate-config --apply で ${node.renamedTo} に移せます）", "（${node.renamedTo} に書き換えてください）"],
  ["（yojitsu-navi migrate-config --apply が値を移す。SPEC §104）", ""],
  ["yojitsu-navi migrate-contracts で開始日・終了日（start_date・end_date）の列に", "開始日・終了日（start_date・end_date）の列に"],
  ["yojitsu-navi migrate-ci", "migrate-ci"],
  ["依存込みのパッケージ（yojitsu-navi-<版>-with-deps.tgz）で作ったプロジェクトは", "vendor/npm-cache のあるプロジェクトは"],
  ["依存込みのパッケージで作ったプロジェクト（vendor/npm-cache がある）は", "vendor/npm-cache のあるプロジェクトは"],
  ["依存込みで作ったプロジェクトは vendor/npm-cache から入れる", "vendor/npm-cache のあるプロジェクトはそこから入れる"],
  ["外に出ない。SPEC §44）", "外に出ない）"],
  ["0.2.0〜0.2.1 のひな形", "中身の無い項目"],
];

/** その行ごと消す */
const dropLine = (re) => [new RegExp(`^.*${re}.*\\n`, "gm"), ""];

/**
 * ファイルごとの置き換え（[元の文, 置き換える文]。元は文字列か正規表現）。目印（pkg / own）を書けない文書以外のファイルと、
 * 文の途中だけを変える箇所に使う。tests/unit/eject.test.ts が、元の文が今のファイルにあることを確かめる
 * @type {Record<string, [string | RegExp, string][]>}
 */
export const EDITS = {
  ".gitlab-ci.local.yml": [
    ["yojitsu-navi update は上書きも削除もしません（無いときだけ、このひな形を足します）。", "ランナーのタグ・独自のジョブなど、この環境だけの CI の設定を書きます。"],
    [".gitlab-ci.yml に書いていた独自の設定は yojitsu-navi migrate-ci で移せます。", ""],
    [/^# \.gitlab-ci\.yml を直すと update が「プロジェクトで変えたファイル」として止まるので、独自の設定はここと CI\/CD 変数に書きます。\n/m, "# .gitlab-ci.yml と分けておくと、どれがこの環境だけの設定かが分かります。\n"],
    [/^# 置き場の一覧は docs\/DEPLOY_GITLAB\.md「独自の設定の置き場」。\n/m, ""],
  ],
  ".gitlab-ci.yml": [
    ["型チェック + 運用のテスト（取り込み・データ検証・CI のスクリプト。SPEC §93）。既定は動かさない", "型チェック + テスト（unit / property / integration / fuzz）。既定は動かさない"],
    [/^#\s+アプリ本体のテスト（計算・画面・パッケージ・性能など）は開発元で公開前に済ませていて、このプロジェクトには入っていない。\n/m, ""],
    [/^#\s+導入先で変わるのはデータと config\.json だけで、それは build（データ検証を含む）と取り込みで確かめる（SPEC §79\.2）。\n/m, "#                データと config.json の変更は build（データ検証を含む）と取り込みで確かめる（SPEC §79.2）。\n"],
    ["テストは本番の config.json・data/ を使わない（設定はテストの中、データは tests/fixtures/）", "テストは本番の config.json・data/ を使わず、見本のデータの写しで動かす（scripts/test-sample.mjs、docs/MAINTENANCE.md）"],
    ["は .gitlab-ci.local.yml に書く。update はそのファイルを上書きしない（SPEC §91.1）。", "は .gitlab-ci.local.yml に書く。"],
    [/^# このファイルに書いてしまった独自の設定は yojitsu-navi migrate-ci で移せる。書いたら npm run ci:check で確かめる（SPEC §91\.3・§91\.4）\n/m, "# 書いたら npm run ci:check で確かめる\n"],
    [/^#   アプリ本体の確認はパッケージの公開前に済ませている。プロジェクトの Runner で本体を確かめたいとき（版を上げた直後など）に使う\n/m, "#   プログラムを変えた MR で、Runner でも確かめたいときに使う（PC では npm run test）\n"],
    ["  # プログラム（パッケージの更新で変わるもの）", "  # プログラム"],
    ["    - npm run typecheck\n    # JUnit 形式のレポートも出して GitLab のテスト結果タブに表示する\n    - npx vitest run --reporter=default --reporter=junit --outputFile=test-results/junit.xml\n", "    # 見本のデータの写しで型チェックとテストを動かし、JUnit 形式のレポートも出して GitLab のテスト結果タブに表示する\n    - npm run test:ci\n"],
  ],
  "scripts/ci/check.mjs": [[/^\/\/ yojitsu-navi check と同じ確かめを、コマンドを入れていない PC・Runner でもプロジェクトの中から動かせるようにしたもの。/m, "// "]],
  "scripts/lib/ci-files.mjs": [
    ["// init・update・npm run app:build・yojitsu-navi check・npm run ci:check がこれで確かめ、足りなければ止める（CI が「ファイルが無い」で落ちるのを導入する前に見つける）", "// npm run ci:check がこれで確かめ、足りなければ止める（CI が「ファイルが無い」で落ちるのを push の前に見つける）"],
    dropLine("yojitsu-navi コマンドには npm run app:build が packages/app/lib に写す"),
  ],
  "scripts/generate-dummy.ts": [
    ['outDir: "data" };', 'outDir: "tests/sample/data" };'],
    ["[--out data]", "[--out tests/sample/data]"],
    ["リポジトリの data/ は E2E の基準日", "見本のデータ（tests/sample/data/）は E2E の基準日"],
  ],
  "docs/DUMMY_DATA.md": [["[--out data]", "[--out tests/sample/data]"]],
  "scripts/gitlab-setup.ts": [["（パッケージでは依存なしの 1 ファイルにするため、src/core を読まない）", "（依存なしの 1 ファイルで動くように、src/core を読まない）"]],
  "scripts/lib/config-schema.mjs": [
    ["Node の標準機能だけで動く（upgrade・update が依存を入れる前にも動かすため）", "Node の標準機能だけで動く（依存を入れる前にも動かせる）"],
    ["導入先の config.json が新しい版で動くかだけを見る:", "config.json が今のプログラムで動くかだけを見る:"],
    ["必須の項目を足すと既存の導入先が止まるので、", "必須の項目を足すと今の config.json のままでは止まるので、"],
  ],
  "scripts/lib/ci-local.d.mts": [[/export function ciHash[\s\S]*$/, ""]],
  "tests/unit/ci-local.test.ts": [
    ["開発元の .gitlab-ci.yml と", "今の .gitlab-ci.yml と"],
    [" * （.gitlab-ci.yml からの移し替えは ci-migrate.test.ts）\n", ""],
  ],
  "scripts/lib/ci-local.mjs": [
    ["の点検と、.gitlab-ci.yml からの移し替え（SPEC §91.3・§91.4）。", "の点検。"],
    dropLine("^//   - migrateCi: "),
    ["（.gitlab-ci.yml の書き方の範囲）。読めない書き方は「手で移すもの」に回す", "（.gitlab-ci.yml の書き方の範囲）"],
    [/\n\/\*\* migrate-ci が移したときの[^\n]*\nconst MARKER = [^\n]*\n/, "\n"],
    [/\n\/\*\* 改行を LF にした中身の SHA-256[\s\S]*$/, "\n"],
    ['import { createHash } from "node:crypto";\n', ""],
    ["// プロジェクトの npm run ci:check（scripts/ci/check.mjs）と、yojitsu-navi コマンド（packages/app/lib に写して使う）の両方が使う", "// npm run ci:check（scripts/ci/check.mjs）が使う"],
  ],
  "scripts/lib/install-stamp.mjs": [
    ["（scripts/ci/install.mjs）と yojitsu-navi upgrade が同じ印を使う", "（scripts/ci/install.mjs）が使う"],
    dropLine("yojitsu-navi コマンドには npm run app:build が packages/app/lib に写す"),
  ],
  "scripts/lib/image-detect.mjs": [
    ["// 画像ファイルの判定（拡張子と先頭のバイト）。リポジトリ全体の検査（tests/unit/docs-links.test.ts）と\n// npm パッケージを作るとき（scripts/build-app.mjs・build-core.mjs）で同じものを使う", "// 画像ファイルの判定（拡張子と先頭のバイト）。リポジトリ全体の検査（tests/unit/docs-links.test.ts）が使う"],
    ["ここ以外の画像はリポジトリにも npm パッケージにも入れない。\n * npm パッケージの中では template/ の下に入る", "ここ以外の画像はリポジトリに入れない。"],
    ["（リポジトリ内のパス、または npm パッケージ内の template/ のパス）", "（リポジトリ内のパス）"],
  ],
  "src/core/csv.ts": [["移行（yojitsu-navi migrate-contracts）を促す警告を出す", "日付の列に直すよう促す警告を出す"]],
  "tests/unit/install-stamp.test.ts": [["（scripts/lib/install-stamp.mjs。CI の scripts/ci/install.mjs と yojitsu-navi upgrade が使う。SPEC §128）", "（scripts/lib/install-stamp.mjs。CI の scripts/ci/install.mjs が使う。SPEC §128）"]],
  "tests/unit/contract-dates.test.ts": [['expect(issues[0]!.message).toContain("migrate-contracts");', 'expect(issues[0]!.message).toContain("start_date");']],
  "tests/unit/diagrams.test.ts": [[/\n  it\("npm のページに出る README には図を入れない[\s\S]*?\n  \}\);\n/, "\n"]],
  "tests/unit/no-fixed-year.test.ts": [['"packages/app/bin", "packages/app/lib", ".github", ', ""]],
  "tests/unit/docs-links.test.ts": [
    ["（画面を変えるたびに古くなり、npm パッケージも無駄に大きくなるため）", "（画面を変えるたびに古くなるため）"],
    ["npm パッケージの検査と共通。", ""],
    [/\/\*\* 切り離した後だけに出す説明[^\n]*\nconst visible = [^\n]*\n/, ""],
    ["const prose = (text: string) => visible(text).replace(", "const prose = (text: string) => text.replace("],
    ['...visible(readFileSync(join(ROOT, file), "utf-8")).matchAll(', '...readFileSync(join(ROOT, file), "utf-8").matchAll('],
  ],
  "tests/e2e/diagrams.spec.ts": [["（GitHub・GitLab で描けないまま残さない）", "（GitLab で描けないまま残さない）"]],
  "README.md": [
    dropLine("\\| `npm run app:pack` \\| "),
    [/^\| \[docs\/RELEASE\.md\]\(docs\/RELEASE\.md\) \|.*\n/m, "| [docs/MAINTENANCE.md](docs/MAINTENANCE.md) | 保守の手引き（開発の環境・変更の流れ・テスト・依存の更新・版と変更履歴） |\n"],
    dropLine("^packages/app/ "),
    dropLine("^  build-app\\.mjs "),
    ["（純粋関数。画面に依存しない。npm パッケージ yojitsu-navi の import 先）", "（純粋関数。画面に依存しない）"],
    ["tests/                   unit / property / integration / fuzz / e2e", "tests/                   unit / property / integration / fuzz / e2e。見本のデータは tests/sample/（scripts/test-sample.mjs が写しを作って動かす）"],
    ["変更の決まり（**PR ごとにドキュメントも直す**・テスト）", "変更の決まり（**MR ごとにドキュメントも直す**・テスト）"],
  ],
  "CONTRIBUTING.md": [
    ["**同じ PR（MR）の中で**", "**同じ MR の中で**"],
    ["`src/core/index.ts` の公開 API を変えたら、パッケージ `yojitsu-navi` の版（ルートと `packages/app/package.json`）も上げる（SPEC §84）", "`src/core/index.ts` の公開 API は、ほかから使われる前提で、安易に変えない"],
    ["（必須にすると導入先の版上げが止まる）", "（必須にすると、今の `config.json` のままではビルドが止まる）"],
    ["（名前だけを変えるなら `renamedTo` に新しい項目も書く。`yojitsu-navi migrate-config --apply` が値を移す。SPEC §104）", "（名前だけを変えるなら `renamedTo` に新しい項目も書く）"],
    ["、npmjs.com への公開 → [docs/RELEASE.md](docs/RELEASE.md)", ""],
    ["（画面を変えるたびに古くなり、npm パッケージも大きくなるため。", "（画面を変えるたびに古くなるため。"],
    ["npm のページに出る `packages/app/README.md` には図を入れない（npm は Mermaid を描かない）。", ""],
    ["GitHub Actions は Pull Request では E2E の縮小版（`npm run test:e2e:smoke`）しか走らせないので、全件はマージ前にローカルで通す（`main` へのマージ後に CI が全件を 3 分割で走らせる）", "CI はテストを既定で動かさないので、MR を出す前に PC で通す"],
  ],
  ".gitlab/merge_request_templates/Default.md": [["（全件。CI の Pull Request では縮小版だけ）", "（全件）"]],
  "docs/CORE_NOTES.md": [
    [/`src\/core\/` は npm パッケージ `yojitsu-navi` で import できる計算コアのソースでもあります（SPEC §43・§84）。/, "`src/core/` は、ほかのプログラムからも使える形（画面に依存しない純粋な関数）に保ちます。"],
    ["（ほかを読むとパッケージに入りません。`tests/integration/app-package.test.ts` が検査）", ""],
    [/`index\.ts` の公開 API を消す・引数を変えるときはパッケージの版（ルートと `packages\/app\/package\.json`）の 1 桁目を上げます。/, "`index.ts` の公開 API を消す・引数を変えるときは、使っている側を確かめてから行います。"],
  ],
  "docs/DATA.md": [
    ["以前の `start_month`・`end_month` の列も読み、`npx yojitsu-navi migrate-contracts` で日付の列に変える。", "以前の `start_month`・`end_month` の列も読む。"],
    ["（`npm run validate`・`yojitsu-navi upgrade`・`update` も同じ確かめをする。SPEC §96）", "（`npm run validate` も同じ確かめをする。SPEC §96）"],
    ["開発元で項目を足す・変えるときは", "項目を足す・変えるときは"],
  ],
  "docs/UI_NOTES.md": [
    ["画面を変えるたびに古くなり、npm パッケージも大きくなるため）", "画面を変えるたびに古くなるため）"],
    ["以外を落とす。`npm run app:pack` も画像が入ると失敗する。", "以外を落とす。"],
  ],
  "docs/OPERATIONS.md": [
    ["（依存込みのパッケージで作ったプロジェクトは不要。[DEPLOY_GITLAB.md](DEPLOY_GITLAB.md) 手順 0）", "（`vendor/npm-cache/` に依存を持っているプロジェクトは不要）"],
    [/開発元のリポジトリの性能テスト（(`tests\/unit\/perf\.test\.ts`・`members\.perf\.test\.ts` など)。導入先のプロジェクトには入っていない）は/, "性能テスト（$1）は"],
    ["| 開発の PC・GitHub Actions |", "| 開発の PC |"],
  ],
  "docs/DEPLOY_GITLAB.md": [
    ["新しい版のパッケージで `yojitsu-navi update`（下の「新しい版にする」）。プロジェクトで直さない |", "MR で直す（[MAINTENANCE.md](MAINTENANCE.md)）。`npm run check` と `npm run test:e2e` を通してから |"],
    ["`yojitsu-navi gitlab-setup`（プロジェクトの中では `npm run gitlab:setup`）で確かめられます。", "`npm run gitlab:setup` で確かめられます。"],
    [/^\| 版上げ \| 管理者（決めた人だけ） \| .*\n/m, "| プログラムの変更 | 管理者（決めた人だけ） | ブランチで直す → `npm run check`・`npm run test:e2e` → MR → パイプラインが緑 → Maintainer がマージ。自動では動かさない |\n"],
    [/^- 版上げは自動にしません（スケジュール・自動の MR では行わない）。.*\n/m, "- プログラムの変更は自動にしません。直すのは決めた管理者だけにし、MR のマージは Maintainer が行います。自動の MR は取り込みのデータ（`data/`）だけです。\n"],
    ["手順 1 のフォルダで実行します。トークンは", "プロジェクトのフォルダ（`npm ci` 済み）で実行します。トークンは"],
    ["```sh\nyojitsu-navi gitlab-setup\nyojitsu-navi gitlab-setup --apply\n```", "```sh\nnpm run gitlab:setup\nnpm run gitlab:setup -- --apply\n```"],
    ["- `npm ci` 済みのフォルダなら `npm run gitlab:setup -- …` でも同じです。Node.js を使えない場合は、", "- Node.js を使えない場合は、"],
    [/- テスト（`test` ジョブ）は既定で動きません（アプリ本体の確認はパッケージの公開前に済ませている。SPEC §79\.2）。入っているテストは運用に要るもの（取り込み・データ検証・CI のスクリプト）だけで、本番の `config\.json`・`data\/` を使いません（SPEC §93）。プロジェクトの Runner で動かしたいときは/, "- テスト（`test` ジョブ）は既定で動きません（SPEC §79.2）。テストは本番の `config.json`・`data/` を使わず、見本のデータの写しで動きます（[MAINTENANCE.md](MAINTENANCE.md#テスト)）。Runner で動かしたいときは"],
    ["- MR: プログラム（パッケージの更新）なら `build`、", "- MR: プログラムの変更なら `build`、"],
    ["（依存込みのパッケージで作ったプロジェクトは `NPM_CONFIG_REGISTRY` が要りません）", "（`vendor/npm-cache/` に依存を持っているプロジェクトは `NPM_CONFIG_REGISTRY` が要りません）"],
    ["1. 手順 1 の push で CI/CD > Pipelines にパイプラインが出る。", "1. `main` への push（MR の承認）で CI/CD > Pipelines にパイプラインが出る。"],
    ["`NPM_CONFIG_REGISTRY` に npm のミラーを設定するか、依存込みのパッケージで作り直す |", "`NPM_CONFIG_REGISTRY` に npm のミラーを設定する |"],
    ["（プロジェクトで依存を足した・依存込みでないパッケージで update した）。依存込みのパッケージで `yojitsu-navi update` し直す |", "（依存を足した・更新した）。`vendor/npm-cache/` を作り直すか、`NPM_CONFIG_REGISTRY` で npm のミラーから取る |"],
    [/^\| `yojitsu-navi (?:update|upgrade|init)` が.*\n/gm, ""],
    dropLine("^\\| `\\.yojitsu-navi\\.json` \\| "),
    dropLine("^\\| プロジェクトの中で `npx yojitsu-navi …` が"),
    ["0.2.0・0.2.1 のひな形 `.yojitsu-navi-local: {}` が原因。`yojitsu-navi update`（か `migrate-ci`）が直す。手で直すなら `{}` を消して", "`{}` だけの項目なら、`{}` を消して"],
    [/^\| CI が `Cannot find module …scripts\/ci\/….mjs` などで失敗する.*\n/m, "| CI が `Cannot find module …scripts/ci/….mjs` などで失敗する | ファイルがコミットされていない（PC の git の除外設定に当たった）。`npm run ci:check` で足りないファイルが一覧で出るので、`git add -f` で入れる |\n"],
  ],
  "docs/SPEC.md": [
    ["性能テストは開発元だけにある（§93。導入先の `test` ジョブには入らない）。", ""],
    [/^テスト（型チェック・ユニット・結合・性能）はアプリ本体の確認で、このリポジトリで公開前に済ませている。導入先で変わるのはデータと `config\.json` だけなので、/m, "テスト（型チェック・ユニット・結合・性能）はプログラムの確認なので、データと `config.json` だけを変える"],
    ["`yojitsu-navi check`（CI が使うファイルの不足）は `init`・`update` で動く。", "CI が使うファイルの不足は `npm run ci:check` で確かめる。"],
    ["で 3 ファイルを作り直す（開発元だけ。利用環境には配らない）。", "で 3 ファイルを作り直す。"],
    [/、`yojitsu-navi update`（`--dry-run` も。新しい版で動くかを出す）、.*$/m, "。"],
    ["  - 開発元: 項目を足すときはスキーマにも足し、既定値のある任意の項目にする（必須にすると導入先の版上げが止まる）。", "  - 項目を足すときはスキーマにも足し、既定値のある任意の項目にする（必須にすると、今の `config.json` のままではビルドが止まる）。"],
    [/`packages\/app\/lib\/project\.mjs` の `applyGitlabTarget` は[^\n]*?ため）。/, ""],
    ["開発元で測ると、ビルド", "測ると、ビルド"],
    ["開発元でダミーデータ（作業時間 約 10 万行）を使い", "ダミーデータ（作業時間 約 10 万行）を使い"],
    [/印は `yojitsu-navi upgrade` と同じもの（`scripts\/lib\/install-stamp\.mjs`。[^）]*）。/, "印の作り方は `scripts/lib/install-stamp.mjs`。"],
    ["（`upgrade` が入れるときもこれを付けるので、`--install` は印があっても入れ直す）", ""],
    ["文書（GitHub・GitLab が図を描く）", "文書（GitLab が図を描く）"],
    dropLine('npm\\["packages/app/README\\.md<br>（npm のページ）"\\]'),
    ["・DEPLOY_GITLAB・RELEASE・EXTENDING・", "・DEPLOY_GITLAB・EXTENDING・"],
    ["・DUMMY_DATA・PROJECT_HANDOVER）", "・DUMMY_DATA）"],
    [/GitHub・GitLab は図として描く。npm のページに出る `packages\/app\/README\.md` には入れない（[^）]*）。/, "GitLab は図として描く。"],
    [/^  - 移行: `npx yojitsu-navi migrate-contracts \[フォルダ\] \[--dry-run\]`。.*$/m, "  - 前の形式のファイルは、見出しの 2 つの名前を変え、開始月をその月の 1 日・終了月をその月の末日に書き換えると日付の列になる。"],
  ],
};
