---
title: リソース計画
---

<div id="page-skeleton" class="yn-skeleton" aria-busy="true" aria-label="読み込み中">
  <div class="yn-skel-line yn-skel-title"></div>
  <div class="yn-skel-line"></div>
  <div class="yn-skel-block"></div>
</div>

```js
import { T } from "./i18n/index.js";
import { pageHeader, errorState, loadModel } from "./components/layout.js";
import { mastersEditor, PLAN_VIEWS } from "./components/masters.js";
import { savedState } from "./components/state.js";
import { UNASSIGNED_TEAM_ID } from "./core/index.js";
```

```js
const model = await loadModel(FileAttachment("./data/model.json"), { skeleton: "page-skeleton" });
const mastersData = model ? await FileAttachment("./data/masters.json").json().catch((error) => ({ error })) : null;
```

```js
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
      // URL に組織が無ければ、ほかの画面で選んでいる組織を引き継ぐ（メンバー指定のときはその人の組織）
      initialTeam: params.get("team") || (params.get("member") || params.get("contract") ? null : ((t) => (t && t !== UNASSIGNED_TEAM_ID ? t : null))(savedState(model).team)),
      initialMember: params.get("member") || null,
      initialContract: params.get("contract") || null,
      initialJump: params.get("jump"),
    }),
  );
}
```
