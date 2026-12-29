<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getMessagesContext } from "@jetlag/ui";
  import { correctionActions } from "#lib/correction-actions.ts";
  import CurseScreen from "#lib/CurseScreen.svelte";
  import { getGameRuntime } from "#lib/game-runtime.ts";
  import Screen from "#lib/Screen.svelte";
  import { fill } from "#lib/screens.ts";

  const runtime = getGameRuntime();
  const messages = getMessagesContext();
  // Ask for a correction of this curse (03 §5.13).
  const trailing = $derived(
    correctionActions(
      runtime,
      { kind: "curse", id: page.params["curseId"] ?? "" },
      (r) => messages.resolve(r),
      () => void goto(fill("/games/:gameId/corrections", page.params)),
    ),
  );
</script>

<Screen id="gameCurse" {trailing}>
  {#key page.params["curseId"]}
    <CurseScreen curseId={page.params["curseId"] ?? ""} />
  {/key}
</Screen>
