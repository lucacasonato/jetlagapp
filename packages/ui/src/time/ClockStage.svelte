<!--
  Story harness for the time components: a ClockProvider on a fake clock that
  moves only when the scrubber is used, so a story looks the same every time.
  The scrubber moves the clock forwards and backwards in fixed steps.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { FakeClock } from "@jetlag/time";
  import Stack from "../foundations/Stack.svelte";
  import ClockProvider from "../providers/ClockProvider.svelte";
  import ClockScrubber from "./ClockScrubber.svelte";

  interface Props {
    start: Temporal.Instant;
    /** Show the scrubber. */
    scrub?: boolean;
    /** The steps of the scrubber. */
    steps?: readonly Temporal.Duration[];
    /** Server minus local clock. */
    offset?: Temporal.Duration | undefined;
    online?: boolean;
    children: Snippet;
  }

  const {
    start,
    scrub = true,
    steps = [
      Temporal.Duration.from({ seconds: 10 }),
      Temporal.Duration.from({ minutes: 1 }),
    ],
    offset,
    online = true,
    children,
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  const clock = new FakeClock(start);
</script>

<ClockProvider {clock} {offset} {online} ticking="manual">
  <Stack gap="400">
    {@render children()}
    {#if scrub}
      <ClockScrubber {clock} {steps} />
    {/if}
  </Stack>
</ClockProvider>
