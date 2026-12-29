<!--
  A rulebook chapter (controller): binds the article texts to the values of
  the reader's unit system and game size, and checks that they may read the
  chapter. Outside a game the reader picks both; the units start from the
  account's.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import ErrorFrame from "../views/ErrorFrame.svelte";
  import RuleChapterView from "../views/RuleChapterView.svelte";
  import type { RuleSize, RuleUnits } from "../views/rules.ts";
  import { getAppContext } from "./context.ts";
  import {
    articleTitles,
    chapterView,
    findChapter,
    needOf,
  } from "./controllers/rules.ts";
  import { gateOf, type UnlockState } from "./controllers/unlocks.ts";
  import Screen from "./Screen.svelte";
  import { ref } from "./screens.ts";

  interface Props {
    slug: string;
  }

  const { slug }: Props = $props();

  const { app } = getAppContext();

  // The pictures of the rulebook, by their path in the repository.
  const pictures = import.meta.glob<string>(
    "../../../../rules/images/*.png",
    { eager: true, query: "?url", import: "default" },
  );
  const imageUrl = (path: string): string => {
    const url = pictures[`../../../../${path}`];
    if (url === undefined) throw new Error(`no picture ${path}`);
    return url;
  };

  // svelte-ignore state_referenced_locally
  let unlocks = $state.raw<UnlockState>(app.unlocks.state());
  // The account's units once read, else the device's measurement system.
  // svelte-ignore state_referenced_locally
  let units = $state<RuleUnits>(app.account.units ?? app.deviceUnits);
  let size = $state<RuleSize>("all");

  const chapter = $derived(findChapter(slug));
  const gate = $derived(
    gateOf(chapter === undefined ? undefined : needOf(chapter.access), unlocks),
  );
  const locked = $derived(gate.kind === "locked" ? gate.need : undefined);
  const waiting = $derived(
    gate.kind === "loading" || gate.kind === "offline" ? gate.kind : undefined,
  );
  const view = $derived(
    chapter === undefined || gate.kind !== "open"
      ? undefined
      : chapterView(chapter, {
        size: size === "all" ? undefined : size,
        units,
        imageUrl,
      }),
  );
  const articles = $derived(
    view !== undefined
      ? view.articles
      : chapter === undefined
      ? []
      : articleTitles(chapter).map((article) => ({ ...article, blocks: [] })),
  );

  function load(): void {
    unlocks = app.unlocks.state();
    void app.unlocks.refresh();
  }

  onMount(() => {
    const stop = app.unlocks.onChange(() => (unlocks = app.unlocks.state()));
    void app.unlocks.refresh();
    void (async () => {
      // The units of the account, when there is one.
      if ((await app.http.auth.state()).kind !== "signed_in") return;
      await app.account.profile().then((profile) => {
        units = profile.defaultUnits;
      }).catch(() => {});
    })();
    return stop;
  });
</script>

<Screen
  id="ruleArticle"
  title={chapter === undefined ? undefined : { key: chapter.title }}
>
  {#if chapter === undefined}
    <ErrorFrame
      title={ref("rules.chapter.missingTitle")}
      body={ref("rules.chapter.missingBody")}
      exitLabel={ref("rules.chapter.toRules")}
      onExit={() => void goto("/rules")}
    />
  {:else}
    <RuleChapterView
      {articles}
      {locked}
      {waiting}
      onRetry={load}
      {units}
      {size}
      onUnits={(value) => (units = value)}
      onSize={(value) => (size = value)}
      onUnlock={(need) => void goto(need === "exp1" ? "/unlock/expansion" : "/unlock")}
    />
  {/if}
</Screen>
