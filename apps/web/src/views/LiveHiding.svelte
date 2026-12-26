<!--
  The hiding period on a live card: the hider sees how long is left to hide,
  a seeker how long until the hider's team is out of the hiding period. It
  counts down on the server's clock, and stands still while the game clock is
  stopped. A view: the deadline comes in as a prop.
-->
<script lang="ts">
  import {
    formatCountdown,
    getMessagesContext,
    requireClockContext,
    Text,
  } from "@jetlag/ui";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    /** `next`: the planning break before the next run, the same for both sides. */
    kind?: "hide" | "next";
    deadline: Temporal.Instant;
    /** Set while the game clock is stopped: what is left. */
    remainingAtPause?: Temporal.Duration | undefined;
  }

  const { role, kind = "hide", deadline, remainingAtPause }: Props = $props();

  const clock = requireClockContext();
  const messages = getMessagesContext();

  const none = Temporal.Duration.from({ seconds: 0 });
  const left = $derived.by(() => {
    const value = remainingAtPause ?? deadline.since(clock.now());
    return Temporal.Duration.compare(value, none) < 0 ? none : value;
  });
  const time = $derived(formatCountdown(messages.locale, left));
</script>

<span data-testid="live-hiding">
  <Text
    msg={{
      key: kind === "next"
        ? "games.home.live.nextRun"
        : role === "hider"
        ? "games.home.live.hideLeft"
        : "games.home.live.released",
      params: { time },
    }}
    role="bodyStrong"
    numeric
  />
</span>
