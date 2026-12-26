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
    lockOf,
  } from "./controllers/rules.ts";
  import { NOTHING, type Unlocks, unlocksOrNothing } from "./controllers/unlocks.ts";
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

  let unlocks = $state.raw<Unlocks>(NOTHING);
  let units = $state<RuleUnits>("metric");
  let size = $state<RuleSize>("all");

  const chapter = $derived(findChapter(slug));
  const locked = $derived(
    chapter === undefined ? undefined : lockOf(chapter, unlocks),
  );
  const view = $derived(
    chapter === undefined || locked !== undefined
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

  onMount(() => {
    void (async () => {
      unlocks = await unlocksOrNothing(app);
      // The units of the account, when there is one.
      if ((await app.http.auth.state()).kind !== "signed_in") return;
      await app.account.profile().then((profile) => {
        units = profile.defaultUnits;
      }).catch(() => {});
    })();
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
      {units}
      {size}
      onUnits={(value) => (units = value)}
      onSize={(value) => (size = value)}
      onUnlock={(need) => void goto(need === "exp1" ? "/unlock/expansion" : "/unlock")}
    />
  {/if}
</Screen>
