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
  import type { UnlockState } from "./controllers/unlocks.ts";
  import Screen from "./Screen.svelte";

  const { app } = getAppContext();

  // svelte-ignore state_referenced_locally
  let granted = $state.raw<UnlockState>(app.unlocks.state());
  // Until the unlocks are known no chapter is marked and there is no banner.
  const known = $derived(granted.kind === "known" ? granted.unlocks : undefined);
  const chapters = $derived(chapterItems(known));

  onMount(() => {
    const stop = app.unlocks.onChange(() => (granted = app.unlocks.state()));
    void app.unlocks.refresh();
    return stop;
  });
</script>

<Screen id="rules">
  <RulesHomeView
    {chapters}
    showUnlock={known !== undefined && !known.base}
    onOpen={(id) => void goto(`/rules/${encodeURIComponent(id)}`)}
    onUnlock={() => void goto("/unlock")}
  />
</Screen>
