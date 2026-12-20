---
title: リソース計画
---

<div id="page-skeleton" class="yn-skeleton" aria-busy="true" aria-label="読み込み中">
  <div class="yn-skel-line yn-skel-title"></div>
  <div class="yn-skel-line"></div>
  <div class="yn-skel-block"></div>
</div>

```js
import { readJson } from "./components/retry.js";
import { T } from "./i18n/index.js";
import { pageHeader, errorState, loadModel, nothing } from "./components/layout.js";
import { mastersEditor, PLAN_VIEWS } from "./components/masters.js";
import { savedState } from "./components/state.js";
import { UNASSIGNED_TEAM_ID } from "./core/index.js";
```

```js
// masters.json は model.json と並行して読む（読み終わるのを待ってから取りに行くと、その分だけ表示が遅れる。§190）
const mastersLoading = readJson(FileAttachment("./data/masters.json")).catch((error) => ({ error }));
// 先の日付まで登録された作業時間（§192）。読めなくても計画の編集はできるので、取り込みのボタンを出さないだけにする
const futureLoading = readJson(FileAttachment("./data/future-work.json")).catch(() => null);
const model = await loadModel(FileAttachment("./data/model.json"), { skeleton: "page-skeleton" });
const mastersData = model ? await mastersLoading : null;
const futureData = model ? await futureLoading : null;
```

```js
display(nothing());
if (model) {
  display(
    pageHeader({
      model: null,
      title: T.app.pages.plan,
      lead: T.plan.lead,
      breadcrumbs: [{ label: T.app.pages.plan }], // 全体サマリーの配下ではないので親を付けない（§69）
    }),
  );
}
```

```js
display(nothing());
if (model && mastersData?.error) {
  display(errorState({ title: T.mastersPage.loadFailed, error: mastersData.error }));
} else if (model && mastersData) {
  const params = new URLSearchParams(location.search);
  display(
    mastersEditor({
      data: mastersData,
      config: model.config,
      model,
      asOfMonth: model.meta.asOfMonth,
      minMonth: model.meta.minMonth,
      views: PLAN_VIEWS,
      futureWork: futureData?.items ?? null,
      // URL に組織が無ければ、ほかの画面で選んでいる組織を引き継ぐ（メンバー指定のときはその人の組織）
      initialTeam: params.get("team") || (params.get("member") || params.get("contract") ? null : ((t) => (t && t !== UNASSIGNED_TEAM_ID ? t : null))(savedState(model).team)),
      initialMember: params.get("member") || null,
      initialContract: params.get("contract") || null,
      initialJump: params.get("jump"),
    }),
  );
}
```
