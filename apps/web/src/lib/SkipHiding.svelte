<!--
  "Skip the hiding period" for testers (controller). Local and staging builds
  only: `GameTab.svelte` imports this behind the build flag, so a production
  bundle does not have it, and the server refuses `TestSkipHiding` unless its
  `APP_ENV` is not production.

  It shows once this device knows the hider team has confirmed its station:
  the declaration only reaches the hider team's streams, so a seeker's device
  never shows it. The action is online-only; the server judges it and ends the
  period by the same rules as the clock does.
-->
<script lang="ts">
  import SkipHidingEntry from "../views/SkipHidingEntry.svelte";
  import { getGameRuntime } from "./game-runtime.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;
  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const run = $derived(
    ready === undefined || ready.ended ? undefined : ready.model.run,
  );
  const available = $derived(
    run?.phase === "hiding_period" && run.station != null,
  );

  let pending = $state(false);
  let rejected = $state(false);

  async function skip(): Promise<void> {
    if (run === undefined || pending) return;
    pending = true;
    rejected = false;
    try {
      await controller.submit({
        type: "TestSkipHiding",
        payload: {},
        subject: run.id,
      });
    } catch (error) {
      console.error(error);
      rejected = true;
    } finally {
      pending = false;
    }
  }
</script>

{#if available}
  <SkipHidingEntry {pending} {rejected} onSkip={() => void skip()} />
{/if}
