<!--
  Time to a server-authoritative deadline (04 §5.9.1; D4, D7). It renders from
  the deadline state the server sends: the `deadline` (already extended where
  the rules extend it), `remainingAtPause` and `pausedAt` while frozen. The
  clock only moves the digits. Server time comes from the `ClockProvider`
  (the server offset applied to the local clock), or from `now` for a fixed
  picture. Nothing here reads a host clock.

  States: scheduled, normal, attention, urgent, critical, overdue, paused and
  done. Each adds an icon and a word besides colour. A paused timer shows its
  frozen value at full contrast. `size="chip"` is the compact form used by
  TimerChip. Threshold crossings, a pause, a moved deadline and a missed
  deadline are announced once each.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { requireClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import CountdownRing from "./CountdownRing.svelte";
  import type { TextRole } from "../foundations/text-roles.ts";
  import type { TextContent } from "../msg.ts";
  import {
    BASIS_KEYS,
    type ClockBasis,
    countdownView,
    type CountdownState,
    type CountdownKind,
    countsUpByDefault,
    DEFAULT_BASIS,
    defaultThresholds,
    formatCountdown,
    PAUSE_REASON_KEYS,
    type PauseReason,
    STATE_KEYS,
    stateIcon,
    type Thresholds,
  } from "./countdown.ts";

  interface Props {
    kind: CountdownKind;
    /** Names what is counted, for example "Answer due". */
    label: TextContent;
    deadline: Temporal.Instant;
    startedAt?: Temporal.Instant | undefined;
    /** Defaults per kind (01 §3.1). Shown in the label of the timer. */
    basis?: ClockBasis | undefined;
    remainingAtPause?: Temporal.Duration | undefined;
    pausedAt?: Temporal.Instant | undefined;
    pausedReason?: PauseReason | undefined;
    /** When the response was accepted: the timer stops with its final time. */
    doneAt?: Temporal.Instant | undefined;
    size?: "xl" | "l" | "m" | "s" | "chip";
    showRing?: boolean;
    thresholds?: Thresholds | undefined;
    overdueBehaviour?: "countUp" | "stop" | undefined;
    /** Remaining times at which to announce. Default: the three thresholds. */
    announceAt?: readonly Temporal.Duration[] | undefined;
    /** The viewer's own response is still in the outbox. */
    deliveryPending?: boolean;
    /** Set when the rules moved the deadline later: shows by how much. */
    extendedBy?: Temporal.Duration | undefined;
    /** A fixed server time instead of the clock, for pictures and tests. */
    now?: Temporal.Instant | undefined;
    /** Hide the words under the digits (they stay in the accessible name). */
    compact?: boolean;
    /** Show the label above the digits. It wraps. The accessible name has it either way. */
    showLabel?: boolean;
    /**
     * For a wait nobody is racing, like a resend cooldown: the digits stay in
     * the normal state and nothing is announced on the way down.
     */
    calm?: boolean;
    /** The "Game time" caption under the digits. A screen that says it already can turn it off. */
    showBasis?: boolean;
  }

  const {
    kind,
    label,
    deadline,
    startedAt,
    basis,
    remainingAtPause,
    pausedAt,
    pausedReason,
    doneAt,
    size = "m",
    showRing = false,
    thresholds,
    overdueBehaviour,
    announceAt,
    deliveryPending = false,
    extendedBy,
    now: fixedNow,
    compact = false,
    showLabel = false,
    calm = false,
    showBasis = true,
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const announcer = getAnnouncer();

  const serverNow = $derived(fixedNow ?? clock.now());
  const marks = $derived(thresholds ?? defaultThresholds(kind));
  const effectiveBasis = $derived(basis ?? DEFAULT_BASIS[kind]);
  const counting = $derived(overdueBehaviour ?? (countsUpByDefault(kind) ? "countUp" : "stop"));

  const view = $derived(
    countdownView({
      now: serverNow,
      deadline,
      startedAt,
      remainingAtPause,
      pausedAt,
      doneAt,
      thresholds: marks,
      overdueBehaviour: counting,
    }),
  );

  // A calm timer never leaves normal for a warning state.
  const state = $derived<CountdownState>(
    calm && (view.state === "attention" || view.state === "urgent" || view.state === "critical")
      ? "normal"
      : view.state,
  );

  const digits = $derived(
    formatCountdown(messages.locale, view.shown, state === "overdue" ? "floor" : "ceil"),
  );
  const prefix = $derived(state === "overdue" && counting === "countUp" ? "+" : "");
  const digitsRef = $derived({
    key: "game.countdown.digits",
    params: { digits: `${prefix}${digits}` },
  });

  const accessibleName = $derived.by(() => {
    const labelText = messages.resolve(label);
    switch (state) {
      case "paused":
        return { key: "game.countdown.labelPaused", params: { label: labelText, remaining: view.shown } };
      case "scheduled":
        return { key: "game.countdown.labelScheduled", params: { label: labelText, until: view.shown } };
      case "done":
        return { key: "game.countdown.labelDone", params: { label: labelText, remaining: view.shown } };
      case "overdue":
        return counting === "countUp"
          ? { key: "game.countdown.labelOverdue", params: { label: labelText, over: view.shown } }
          : { key: "game.countdown.labelOverdueStopped", params: { label: labelText } };
      default:
        return { key: "game.countdown.label", params: { label: labelText, remaining: view.shown } };
    }
  });

  const numeralRole = $derived<TextRole>(
    size === "xl" ? "timerXl" : size === "l" ? "timerL" : size === "m" ? "timerM" : "timerS",
  );
  const stateWord = $derived(state === "normal" ? undefined : { key: STATE_KEYS[state] });
  // "Starts in" is read before the time it leads to.
  const leadWord = $derived(state === "scheduled" && size !== "chip" && !compact);
  const ring = $derived(showRing && (size === "l" || size === "xl") && view.progress !== undefined);

  // The ring is drawn round the digits, whatever their width (CountdownRing
  // measures its box); the stroke is a fixed width inside it.
  const stroke = $derived(size === "xl" ? 4 : 3);

  // Announcements. The first run only records what has already passed.
  const fired = new Set<string>();
  let lastState: CountdownState | undefined;
  let lastDeadline: Temporal.Instant | undefined;

  $effect(() => {
    const labelText = messages.resolve(label);
    const ready = lastState !== undefined;
    const left = view.shown;
    const running = state === "normal" || state === "attention" ||
      state === "urgent" || state === "critical";
    const list = announceAt ?? [marks.attention, marks.urgent, marks.critical];
    for (const mark of calm ? [] : list) {
      const id = mark.toString();
      const passed = running && Temporal.Duration.compare(left, mark) <= 0;
      if (!passed) {
        fired.delete(id);
        continue;
      }
      if (fired.has(id)) continue;
      fired.add(id);
      if (ready) {
        announcer.announce({
          key: "game.countdown.announce.threshold",
          params: { label: labelText, remaining: mark },
        });
      }
    }
    if (ready && state !== lastState) {
      if (state === "overdue") {
        announcer.announce({ key: "game.countdown.announce.overdue", params: { label: labelText } });
      } else if (state === "paused") {
        announcer.announce({ key: "game.countdown.announce.paused", params: { label: labelText } });
      }
    }
    if (lastDeadline !== undefined && Temporal.Instant.compare(deadline, lastDeadline) > 0 && extendedBy !== undefined) {
      announcer.announce({
        key: "game.countdown.announce.extended",
        params: { label: labelText, by: extendedBy },
      });
    }
    lastState = state;
    lastDeadline = deadline;
  });
</script>

<div
  class="countdown"
  role="timer"
  aria-label={messages.resolve(accessibleName)}
  data-state={state}
  data-size={size}
  data-basis={effectiveBasis}
  data-ring={ring || undefined}
  data-pending={deliveryPending || undefined}
>
  {#if showLabel && size !== "chip"}
    <span class="name"><Text msg={label} role="callout" tone="inherit" /></span>
  {/if}
  {#if leadWord && stateWord !== undefined}
    <span class="word lead">
      <Icon name={stateIcon(state)} size="sm" />
      <Text msg={stateWord} role="label" tone="inherit" />
    </span>
  {/if}
  <span class="numerals">
    {#if ring}
      <CountdownRing progress={view.progress ?? 0} {stroke} />
    {/if}
    {#if size === "chip" ||
        (compact && !calm && !(size === "xl" && state === "normal"))}
      <Icon name={stateIcon(state)} size="sm" />
    {/if}
    <span class="digits" data-frozen={state === "paused" || undefined}>
      <Text msg={digitsRef} role={numeralRole} tone="inherit" numeric />
    </span>
  </span>
  {#if size !== "chip" && !compact}
    <span class="meta">
      {#if stateWord !== undefined && !leadWord}
        <span class="word">
          <Icon name={stateIcon(state)} size="sm" />
          <Text msg={stateWord} role="label" tone="inherit" />
        </span>
      {/if}
      {#if state === "paused" && pausedReason !== undefined}
        <Text msg={{ key: PAUSE_REASON_KEYS[pausedReason] }} role="caption" tone="inherit" />
      {/if}
      {#if showBasis}
        <Text msg={{ key: BASIS_KEYS[effectiveBasis] }} role="caption" tone="inherit" />
      {/if}
      {#if !clock.online()}
        <span class="word">
          <Icon name="sync.cloudOff" size="sm" />
          <Text msg={{ key: "game.countdown.offline" }} role="caption" tone="inherit" />
        </span>
      {/if}
      {#if extendedBy !== undefined}
        <Text msg={{ key: "game.countdown.extended", params: { by: extendedBy } }} role="caption" tone="inherit" />
      {/if}
      {#if deliveryPending}
        <span class="pending">
          <Icon name="ui.warning" size="sm" />
          <Text msg={{ key: "game.countdown.notDelivered" }} role="label" tone="inherit" />
        </span>
      {/if}
    </span>
  {/if}
</div>

<style>
  .countdown {
    --fg: var(--wp-sys-text-primary);
    --bg: transparent;
    --frame: var(--wp-sys-border-subtle);
    --frame-width: 0px;
    --arc: var(--wp-accent);
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    padding: var(--wp-space-200) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background-color: var(--bg);
    color: var(--fg);
    box-shadow: inset 0 0 0 var(--frame-width) var(--frame);
    max-inline-size: 100%;
  }

  .countdown[data-size="chip"] {
    flex-direction: row;
    padding: var(--wp-space-050) var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
  }

  /* What is counted, when the screen shows it: centred, and it wraps. */
  .name {
    max-inline-size: 20rem;
    text-align: center;
    text-wrap: balance;
  }

  .numerals {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    gap: var(--wp-space-050) var(--wp-space-300);
  }

  .word,
  .pending {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .pending {
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
  }

  /* The ring is a circle round the digits: the box is square, as wide as
     the digits and a step of air on each side, and the stroke is drawn
     inside it. */
  .countdown[data-ring] .numerals {
    box-sizing: border-box;
    aspect-ratio: 1;
    padding-inline: var(--wp-space-600);
  }

  /* Normal: ink numerals. Colour is never the only change from here on:
     each state adds an icon, a word and a heavier frame. The warning inks
     are the state colour pulled toward the text colour, so the numerals
     read at 6:1 or better on their container. */
  .countdown[data-state="scheduled"] {
    --fg: var(--wp-sys-text-secondary);
  }

  .countdown[data-state="attention"] {
    --bg: var(--wp-sys-status-warning-container);
    --fg: color-mix(in srgb, var(--wp-sys-status-warning-fg) 80%, var(--wp-sys-text-primary));
    --frame: var(--wp-sys-status-warning-fg);
    --frame-width: var(--wp-border-frame-chip);
    --arc: var(--wp-sys-status-warning-fg);
  }

  .countdown[data-state="urgent"] {
    --bg: var(--wp-comp-countdown-urgent-bg);
    --fg: color-mix(in srgb, var(--wp-comp-countdown-urgent-fg) 70%, var(--wp-sys-text-primary));
    --frame: var(--wp-comp-countdown-urgent-fg);
    --frame-width: calc(var(--wp-border-frame-chip) * 2);
    --arc: var(--wp-comp-countdown-urgent-fg);
    animation: pulse calc(var(--wp-motion-duration-deliberate) * 2) ease-in-out infinite alternate;
  }

  .countdown[data-state="critical"] {
    --bg: var(--wp-sys-status-pending-urgent-solid);
    --fg: var(--wp-sys-status-pending-urgent-on-solid);
    --frame: var(--wp-sys-status-pending-urgent-outline);
    --frame-width: var(--wp-border-frame-chip);
    --arc: var(--wp-sys-status-pending-urgent-on-solid);
    animation: flash calc(var(--wp-motion-duration-deliberate) * 2) steps(1) infinite alternate;
  }

  /* Overdue and paused carry a fine hatch besides the icon and the word. It is
     faint on purpose: the numerals stay on a plain container. */
  .countdown[data-state="overdue"] {
    --bg: var(--wp-sys-status-danger-container);
    --fg: color-mix(in srgb, var(--wp-sys-status-danger-fg) 70%, var(--wp-sys-text-primary));
    --frame: var(--wp-sys-status-danger-fg);
    --frame-width: calc(var(--wp-border-frame-chip) * 2);
    background-image: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--wp-sys-status-danger-fg) 12%, transparent) 0 1.5px,
      transparent 1.5px 7px
    );
  }

  /* Paused: the numerals at full ink contrast (never faded). */
  .countdown[data-state="paused"] {
    --bg: var(--wp-sys-status-paused-container);
    --fg: var(--wp-sys-text-primary);
    --frame: var(--wp-sys-border-strong);
    --frame-width: var(--wp-border-frame-chip);
    background-image: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--wp-sys-text-primary) 10%, transparent) 0 1.5px,
      transparent 1.5px 7px
    );
  }

  .countdown[data-state="done"] {
    --fg: var(--wp-sys-status-success-fg);
    --arc: var(--wp-sys-status-success-fg);
  }

  .countdown[data-pending] {
    --frame: var(--wp-sys-status-pending-urgent-outline);
    --frame-width: calc(var(--wp-border-frame-chip) * 2);
  }

  /* The frame breathes. The numerals stay at full strength. */
  @keyframes pulse {
    from {
      box-shadow: inset 0 0 0 var(--frame-width) var(--frame);
    }
    to {
      box-shadow: inset 0 0 0 var(--frame-width) color-mix(in srgb, var(--frame) 40%, transparent);
    }
  }

  @keyframes flash {
    from {
      box-shadow: inset 0 0 0 calc(var(--wp-border-frame-chip) * 2) var(--frame);
    }
    to {
      box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--frame);
    }
  }
</style>
