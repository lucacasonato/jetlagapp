<!--
  Story harness: buttons that move a fake clock and tell the ClockProvider to
  read it again. Must sit inside the provider.
-->
<script lang="ts">
  import { scrubBack, scrubForward } from "@jetlag/fixtures/messages";
  import type { FakeClock } from "@jetlag/time";
  import Button from "../actions/Button.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import Inline from "../foundations/Inline.svelte";

  interface Props {
    clock: FakeClock;
    steps: readonly Temporal.Duration[];
  }

  const { clock, steps }: Props = $props();

  const ctx = requireClockContext();

  function move(by: Temporal.Duration): void {
    clock.advance(by);
    ctx.refresh();
  }
</script>

<Inline gap="200" wrap>
  {#each steps as step (step.toString())}
    <Button label={scrubBack(step)} variant="secondary" onPress={() => move(step.negated())} />
    <Button label={scrubForward(step)} variant="secondary" onPress={() => move(step)} />
  {/each}
</Inline>
