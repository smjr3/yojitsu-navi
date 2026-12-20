# 機能を足すときの手引き

画面・データ・取り込み元などを足すときに、どこを直すかの一覧です（SPEC §158）。
決まった場所への登録を忘れると「一部の画面だけ動かない」「保存はできるが検証されない」になるので、登録の漏れは `tests/unit/extension-registry.test.ts` が `npm run check` で止めます。
文書の直し方・テスト・文言の置き場の決まりは [CONTRIBUTING.md](../CONTRIBUTING.md) に従います（この手引きはその上で「どこに足すか」だけを書きます）。

## 目次

```mermaid
flowchart TD
  q{"何を足す？"}
  q -->|"画面"| a["1. src/&lt;名前&gt;.md ＋ nav-items.js ＋ 文言 ＋ 使い方"]
  q -->|"画面で編集するデータ"| b["2. masterEdit.ts の MASTER_FILES ＋ load.ts ＋ csv.ts ＋ 検証 ＋ タブ"]
  q -->|"画面で編集しないデータ"| c["3. load.ts ＋ csv.ts ＋ DATA.md"]
  q -->|"作業時間の取り込み元"| d["4. adapters の ADAPTERS ＋ config-schema"]
  q -->|"実績の種類"| e["5. costTypes ＋ cost.ts の CostProvider"]
  q -->|"運用保守以外の分類"| f["6. task-types.csv の group だけ"]
  q -->|"データ確認・ベルの項目"| g["7. validate.ts ＋ 文言（＋ notices.ts）"]
  q -->|"設定項目"| h["8. config-schema.mjs ＋ テスト"]
  a & b & c & d & e & g & h --> t["npm run check<br>extension-registry.test.ts が登録漏れを止める"]
```

1. [画面を足す](#1-画面を足す)
2. [マスタ（画面で編集するデータ）を足す](#2-マスタ画面で編集するデータを足す)
3. [画面で編集しないデータのファイルを足す](#3-画面で編集しないデータのファイルを足す)
4. [作業時間の取り込み元を足す](#4-作業時間の取り込み元を足す)
5. [実績の種類（外注費など）を足す](#5-実績の種類外注費などを足す)
6. [運用保守以外の分類（提案・導入など）を足す](#6-運用保守以外の分類提案導入などを足す)
7. [データ確認・ベルの項目を足す](#7-データ確認ベルの項目を足す)
8. [設定項目を足す](#8-設定項目を足す)

## 1. 画面を足す

| 直す場所 | 内容 |
| --- | --- |
| `src/<名前>.md` | 画面本体。表・グラフは既存の部品（`src/components/table.js`・`layout.js`・`filters.js`）を使う |
| `observablehq.config.js` | `pages` に足す（詳細画面は不要） |
| `src/components/nav-items.js` | 上部のタブ（`NAV`）・右上（`TOOLS`）・「⋯」（`MORE`）のどれかに足す。詳細画面は一覧のタブの `match` に足す |
| `src/i18n/ja.js` | タブの名前（`app.nav`）・見出し・文言 |
| `src/i18n/guide/*.txt`・`src/components/guide-links.js` | 使い方（画面の見方と、行える操作すべての手順）と、画面の「?」から使い方の節へのリンク（`GUIDE_LINKS`）。無いとテストで止まる（SPEC §195） |
| `src/data/<名前>.json.ts` | 画面だけが使う重いデータがあるとき。全画面が読む `model.json` に足すと全画面が遅くなるので、画面ごとのファイルに分ける（[DATA_LOADERS.md](DATA_LOADERS.md)） |
| `scripts/lib/preload-data.ts` | 開いた直後に必ず読むデータなら、先読みの対象（`ALWAYS`・`BY_PAGE`）に足す。足さなくても動く（部品を読み終えてから取りに行くだけ）。指定と実際の読み込みのずれは `tests/e2e/preload-data.spec.ts` で止まる（SPEC §204） |

- 検査: どこからも行けない画面（タブに足し忘れ）は止まる。
- 画面の状態（表／図の切り替えなど）は URL に持つ（戻る・リンクで同じ表示になる。§133）。
- 条件によって何も出さないセル（`if (…) display(…)` だけのセル）は、条件の前に `display(nothing())`（`src/components/layout.js`）を呼ぶ。セルの表示は `display` を呼んで初めて消えるので、呼ばないと条件が外れても前の注意書き・表が残る（SPEC §206）。書き忘れは `tests/unit/cell-display.test.ts` で止まる。
- 表（`dataTable`）には基本の順 `order` を必ず渡す（人 `peopleOrder`・案件 `contractOrder`・組織 `teamOrder`・月や日付 `keyOrder`。`src/components/order.js`）。予実の表は開いたときの並び `sort` を実績の大きい順にする（SPEC §168）。渡し忘れはテストで止まる。

## 2. マスタ（画面で編集するデータ）を足す

マスタ編集のタブ、またはリソース計画で編集する CSV を足すとき。

| 直す場所 | 内容 |
| --- | --- |
```mermaid
flowchart LR
  def["masterEdit.ts<br>MASTER_FILES に定義"] --> load["load.ts<br>DATA_FILES"]
  load --> csv["csv.ts<br>読み込み・必須の列"]
  csv --> val["validate.ts<br>検証"]
  def --> ui["master-views.js・masters.js<br>タブ・入力欄・並び"]
  ui --> txt["ja.js<br>タブの名前・説明"]
  csv --> doc["DATA.md・ダミーデータ"]
```

| `src/core/masterEdit.ts` | `MasterFileId` に ID を足し、`MASTER_FILES` に定義を 1 件足す（パス・列・履歴の種類・キー列・編集する画面 `page`・変更者を書くか `stamped`・列ごとの「変わる内容」`effects`・同じ値が 2 つあると error になる列の組 `uniqueColumns`。申請中の変更との重複を保存の前に止める。SPEC §160。自分のタブを持たず別のタブの中で編集するなら `view` にそのタブ。例 作業時間の紐付け `mapping` は案件のタブ。SPEC §201）。ID の一覧・変更者を書くファイル・検証の結び付け・画面のリンクはこの定義から作られる |
| `scripts/lib/load.ts` | `DATA_FILES` にパスを足す（ビルド・検証で読む） |
| `src/core/csv.ts` | `DatasetFiles` に項目を足し、`REQUIRED_COLUMNS` に必須の列、`parseDataset` に読み込みを足す |
| `src/core/types.ts` | 読み込んだ行の型と `Dataset` の項目 |
| `src/core/validate.ts` | 値の検証（エラーと確認要求の区別は §103） |
| `src/components/master-views.js` | 台帳のタブなら `LEDGER_VIEWS`（並び）と `FILE_HELP`（説明） |
| `src/components/masters.js` | 入力欄の種類が既存（`MasterColumnDef.input`）に無いときだけ、その入力欄。表の基本の順（`ledgerOrder`、SPEC §168）にそのファイルの並べ方を足す（足さないと並びが決まらない） |
| `src/i18n/ja.js` | `masterFiles`（タブの名前・列の見出し）・`masters`（説明） |
| [DATA.md](DATA.md)・[DUMMY_DATA.md](DUMMY_DATA.md)・`scripts/generate-dummy.ts` | 列の説明とダミーデータ |

- 省略可のファイル（`optional: true`）にすれば、導入先にファイルが無くても動き、最初の保存で作られる（導入先の作業が要らない）。
- 検査: パスと `DATA_FILES` の食い違い、必須の列が編集の列に無い、タブ・説明の足し忘れ、キー列などの列名の誤りは止まる。

## 3. 画面で編集しないデータのファイルを足す

取り込みで置き換えるファイルや、Git で直接直すファイル（例: 正式な案件の一覧・作業種類の分類）。

| 直す場所 | 内容 |
| --- | --- |
| `scripts/lib/load.ts` | `DATA_FILES` にパスを足す（無いファイルは空として渡る） |
| `src/core/csv.ts` | `DatasetFiles`（省略可の項目にする）・`REQUIRED_COLUMNS`・`parseDataset` |
| [DATA.md](DATA.md) | 列の説明（検査: `DATA_FILES` のファイルが DATA.md に無ければ止まる） |

- 取り込むなら `scripts/fetch-<名前>.ts` と `package.json` の `fetch:<名前>`。失敗したときは既存のファイルを上書きしない（`scripts/lib/atomic.ts`・`fetch-status.ts`。§87）。設定は `config.json` の `<名前>Source`（8 を参照）。

## 4. 作業時間の取り込み元を足す

手順は `scripts/adapters/index.ts` の先頭に書いてあります（アダプタを作り `ADAPTERS` に登録、`src/core/types.ts` の `WorklogSourceConfig.adapter` に名前を足す）。
加えて `scripts/lib/config-schema.mjs` の `worklogSource.adapter` の候補にも足します。

- 検査: `ADAPTERS` と設定の検査で選べる名前が違えば止まる。

## 5. 実績の種類（外注費など）を足す

外注費・部材費など、日付と金額で登録する費用は、コードの変更なしに足せます。マスタ編集の「費用の予算」「費用の実績」で新しい種類名を入れるだけです（`expense:<種類>` として実績の種類に入る。SPEC §198）。

作業時間のように別のデータから計算する種類（例: 間接経費を率で積む）は、`src/core/cost.ts` の `CostProvider` で足します。

| 直す場所 | 内容 |
| --- | --- |
| `config.json` の `costTypes` | 種類を足す（例: `{ "id": "outsourcing", "label": "外注費" }`）。2 種類以上あると、一覧の「列」に種類ごとの実績の列が出る |
| `src/core/cost.ts` | その種類の `CostProvider`（案件・月 → 金額の行）を作る |
| `src/data/_shared.ts` | `buildModelFromData` が呼ぶ `buildModel` の `extraProviders` で渡す |
| 元のデータ | 3（または画面で直すなら 2）でファイルを足す |

- 作るときに決めること: 月ごとの増減が大きい種類は、着地見込みの「直近の平均」がぶれる（§54。工数以外の費用は平均に入れず、登録済みの額を足している §198）。用語（画面の「予算」「残予算」の意味）を変えるなら `src/i18n/ja.js` と [SPEC.md](SPEC.md) 冒頭の用語の表も。

## 6. 運用保守以外の分類（提案・導入など）を足す

コードの変更は要りません。`data/task-types.csv` の運用保守以外の行の `group` に分類名を書けば、リソース計画・メンバー別・メンバー詳細に分類ごとの行が出ます（§50.1・§50.6）。分類の無い作業は「その他」にまとまります。

## 7. データ確認・ベルの項目を足す

| 直す場所 | 内容 |
| --- | --- |
| `src/core/validate.ts` | 検証の問題（`code`・`severity`）。error は公開を止め、warning は確認要求（§103） |
| `src/i18n/ja.js` | 文（`checks`・`calcWarnings`） |
| `src/data-check.md` | 独立した表で見せるときは `sections` に節を足す |
| `src/core/notices.ts` | ヘッダー右上のベル（§157）に出すとき |

## 8. 設定項目を足す

[CONTRIBUTING.md](../CONTRIBUTING.md)「`config.json` の項目を足す・変える」のとおり（`scripts/lib/config-schema.mjs`・`tests/unit/config-schema.test.ts`。新しい項目は既定値のある任意の項目にする）。導入先で設定が要るなら [CHANGELOG.md](../CHANGELOG.md) の「更新後に行うこと」に書く。
