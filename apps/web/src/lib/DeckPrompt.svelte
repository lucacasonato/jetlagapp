<!--
  The deck operations of the Prophet and the Empty Mind (controller, 03 §5.9):
  a sheet over every tab of the game shell, because the next question is held
  until the hider has put the cards in order or taken them. Seekers have no
  deck, so for them this draws nothing.
-->
<script lang="ts">
  import { deriveObligation } from "./controllers/expansion-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import DeckObligationSheet from "../views/DeckObligationSheet.svelte";

  const runtime = getGameRuntime();
  const { controller, desk } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const obligation = $derived(
    ready === undefined || ready.model.role !== "hider" || ready.ended
      ? undefined
      : deriveObligation(
        ready.state,
        ready.facts.settings.size,
        controller.items(),
      ),
  );
  const status = $derived(ready === undefined ? undefined : runtime.statusOf("deck"));
</script>

{#if ready !== undefined && ready.model.role === "hider"}
  <DeckObligationSheet
    {obligation}
    sending={(status?.pending.length ?? 0) > 0}
    failure={status?.refused}
    onReorder={(order) => void desk.reorderTop(order)}
    onPick={(ids) => void desk.searchPick(ids)}
  />
{/if}
