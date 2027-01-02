<!--
  The Long Shot guess (controller, 03 §5.10): while the guess window of the
  curse is open the seekers get a sheet over every tab of the game shell, like
  the other blocking sheets. The hider has no part in it: the server judges the
  guess at once.
-->
<script lang="ts">
  import { deriveLongShot } from "./controllers/expansion-model.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import LongShotSheet from "../views/LongShotSheet.svelte";

  const runtime = getGameRuntime();
  const { controller, desk } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const shot = $derived(
    ready === undefined || ready.model.role !== "seeker" || ready.ended
      ? undefined
      : deriveLongShot(ready.state, runtime.now),
  );
  const status = $derived(
    shot === undefined ? undefined : runtime.statusOf(shot.curseId),
  );
</script>

{#if ready !== undefined && ready.model.role === "seeker"}
  <LongShotSheet
    timer={shot?.timer}
    stations={ready.stations}
    sending={status?.pending.includes("GuessLongShotStation") ?? false}
    failure={status?.refused}
    onGuess={(id) => shot !== undefined && void desk.guessLongShot(shot.curseId, id)}
    onRetryStations={() => controller.retryStations()}
  />
{/if}
