<!--
  A compact timer for lists and strips (04 §5.5): the Countdown in miniature,
  with the same states, the same clock basis and the same rules for pauses and
  moved deadlines. The state shows as an icon and a frame, and the accessible
  name carries the words.
-->
<script lang="ts">
  import type { TextContent } from "../msg.ts";
  import Countdown from "./Countdown.svelte";
  import type { ClockBasis, CountdownKind, PauseReason, Thresholds } from "./countdown.ts";

  interface Props {
    kind: CountdownKind;
    label: TextContent;
    deadline: Temporal.Instant;
    basis?: ClockBasis | undefined;
    startedAt?: Temporal.Instant | undefined;
    remainingAtPause?: Temporal.Duration | undefined;
    pausedAt?: Temporal.Instant | undefined;
    pausedReason?: PauseReason | undefined;
    doneAt?: Temporal.Instant | undefined;
    thresholds?: Thresholds | undefined;
    overdueBehaviour?: "countUp" | "stop" | undefined;
    now?: Temporal.Instant | undefined;
    /** A wait nobody is racing: no warning colours, no announcements. */
    calm?: boolean;
  }

  const props: Props = $props();
</script>

<Countdown {...props} size="chip" />
