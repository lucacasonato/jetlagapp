<!--
  "A curse blocks you" (controller, 03 §5.10, §1.3): while a curse that blocks
  questions or transit is live, the seekers get its card and what clears it in
  a sheet over every tab of the game shell. Like the other blocking sheets
  (StationPrompt) it cannot be dismissed, can be lowered to look at the map or
  the feed, and there is only ever one of it. The hider has no sheet: their
  cards say what is blocked, and a claim waits on the curse's page.
-->
<script lang="ts">
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { curseActions, curseDetail } from "./curse-actions.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import CurseBlockSheet from "../views/CurseBlockSheet.svelte";

  const { app } = getAppContext();
  const runtime = getGameRuntime();

  let pictures = $state(0);
  onMount(() => app.media.onChange(() => pictures++));

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const blocking = $derived(runtime.curses?.blocking);
  // The curse's own page says the same: no second copy over it.
  const onPage = $derived(
    page.params["curseId"] !== undefined &&
      page.params["curseId"] === blocking?.id,
  );
  const detail = $derived.by(() => {
    void pictures;
    return ready === undefined || blocking === undefined ||
        ready.model.role !== "seeker"
      ? undefined
      : curseDetail(runtime, ready, blocking, app.media);
  });
  const open = $derived(detail !== undefined && !onPage && !ready?.ended);
</script>

{#if detail !== undefined}
  <CurseBlockSheet
    {open}
    {detail}
    actions={curseActions(runtime, detail.id)}
  />
{/if}
