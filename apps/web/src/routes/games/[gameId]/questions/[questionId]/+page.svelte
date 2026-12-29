<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getMessagesContext } from "@jetlag/ui";
  import { correctionActions } from "#lib/correction-actions.ts";
  import { getGameRuntime } from "#lib/game-runtime.ts";
  import QuestionScreen from "#lib/QuestionScreen.svelte";
  import Screen from "#lib/Screen.svelte";
  import { fill } from "#lib/screens.ts";

  const runtime = getGameRuntime();
  const messages = getMessagesContext();
  // Ask for a correction of this answer, or say it is wrong (03 §5.13).
  const trailing = $derived(
    correctionActions(
      runtime,
      { kind: "question", id: page.params["questionId"] ?? "" },
      (r) => messages.resolve(r),
      () => void goto(fill("/games/:gameId/corrections", page.params)),
    ),
  );
</script>

<Screen id="gameQuestion" {trailing}>
  {#key page.params["questionId"]}
    <QuestionScreen questionId={page.params["questionId"] ?? ""} />
  {/key}
</Screen>
