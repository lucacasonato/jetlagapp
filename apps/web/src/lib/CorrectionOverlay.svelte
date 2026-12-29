<!--
  The correction request sheet (controller, 03 §5.13, G33): it sits over every
  tab of the game shell, because a request starts from a question, a curse,
  a dispute or the Corrections screen and has to come back on whichever of
  them the player is on. It follows the correction desk's sheet and hands the
  design system's flow what it holds. On a wide window the sheet is the side
  panel.
-->
<script lang="ts">
  import { CorrectionFlow, getMessagesContext } from "@jetlag/ui";
  import { deriveKinds } from "./controllers/correction-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";

  const runtime = getGameRuntime();
  const { corrections } = runtime;
  const messages = getMessagesContext();

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const draft = $derived(runtime.correctionDraft);
  const status = $derived(runtime.correctionStatus);
  // What can be asked about changes only while the sheet is open.
  const kinds = $derived(
    ready === undefined || !draft.open
      ? []
      : deriveKinds(ready.state, ready.facts, (r) => messages.resolve(r)),
  );
</script>

{#if ready !== undefined}
  <CorrectionFlow
    {draft}
    {kinds}
    sending={status.sending}
    offline={status.offline}
    failure={status.failure}
    onSet={(patch) => corrections.set(patch)}
    onSend={() => void corrections.send()}
    onCancel={() => corrections.close()}
  />
{/if}
