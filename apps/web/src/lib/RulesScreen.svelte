<!--
  The Rules tab (controller): the chapters, with the ones the player has not
  unlocked marked. The text is in the app, so the tab works without a
  connection.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import RulesHomeView from "../views/RulesHomeView.svelte";
  import { getAppContext } from "./context.ts";
  import { chapterItems } from "./controllers/rules.ts";
  import { NOTHING, type Unlocks, unlocksOrNothing } from "./controllers/unlocks.ts";
  import Screen from "./Screen.svelte";

  const { app } = getAppContext();

  let unlocks = $state.raw<Unlocks>(NOTHING);
  const chapters = $derived(chapterItems(unlocks));

  onMount(() => {
    void unlocksOrNothing(app).then((read) => (unlocks = read));
  });
</script>

<Screen id="rules">
  <RulesHomeView
    {chapters}
    showUnlock={!unlocks.base}
    onOpen={(id) => void goto(`/rules/${encodeURIComponent(id)}`)}
    onUnlock={() => void goto("/unlock")}
  />
</Screen>
