<!--
  The game day timer (03 §8.1, §8.5): "Day 1 · ends 21:00 (0:28)". The header
  variant sits in the Game tab. The chip is for the active strip in the last
  30 minutes of a day, and for the hard out in its last two hours (the screen
  decides when to show it). The end is a scheduled time in the game's zone
  (the clock is the wall clock, not the game clock), so the time shown is the
  room's, and the countdown is a duration that no zone changes. At the end
  everything pauses.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Countdown from "../time/Countdown.svelte";

  interface Props {
    /** The game day, from 1. */
    day: number;
    /** When the day (or the game, for the hard out) ends. */
    endsAt: Temporal.ZonedDateTime;
    kind?: "dayEnd" | "hardOut";
    variant?: "header" | "chip";
    /** A fixed server time, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  const { day, endsAt, kind = "dayEnd", variant = "header", now }: Props = $props();

  const messages = getMessagesContext();
  // The last half hour is "soon", the last ten minutes "hurry".
  const thresholds = {
    attention: Temporal.Duration.from({ minutes: 30 }),
    urgent: Temporal.Duration.from({ minutes: 10 }),
    critical: Temporal.Duration.from({ minutes: 1 }),
  };
  const text = $derived(
    kind === "hardOut"
      ? { key: "game.day.hardOut", params: { at: endsAt } }
      : { key: "game.day.ends", params: { day, at: endsAt } },
  );
  const label = $derived<{ key: string }>({ key: kind === "hardOut" ? "game.day.hardOutLabel" : "game.day.endsLabel" });
</script>

<div class="timer" data-variant={variant} data-kind={kind} role="group" aria-label={messages.resolve(text)}>
  <span class="inner">
    <Icon name={kind === "hardOut" ? "ui.warning" : "time.clock"} size={variant === "chip" ? "sm" : "md"} />
    <span aria-hidden="true">
      <Text msg={text} role={variant === "chip" ? "label" : "bodyStrong"} tone="inherit" numeric />
    </span>
    <Countdown
      kind="gameDay"
      {label}
      deadline={endsAt.toInstant()}
      size={variant === "chip" ? "chip" : "s"}
      {now}
      {thresholds}
      overdueBehaviour="stop"
    />
  </span>
</div>

<style>
  .timer {
    display: inline-flex;
    box-sizing: border-box;
    max-inline-size: 100%;
  }

  .inner {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .timer[data-variant="chip"] .inner {
    padding: var(--wp-space-100) var(--wp-space-300);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
  }

  .timer[data-kind="hardOut"] .inner {
    color: var(--wp-sys-status-warning-fg);
  }
</style>
