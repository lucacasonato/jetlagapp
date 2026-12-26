<!--
  The hider's hiding time for the current run (04 §5.9.2; D7). It shows the
  hider clock the rules derive from the event log, and adds the time since
  `runningSince` while the run is going. The clock always starts when the
  hiding period ends (V2-3).

  Variants: `hero` (hider home, on the navy badge field), `compact` (the role
  banner) and `seekerView` (elapsed seeking time, never the hider's bonuses).
  The bonuses are shown only to the hider: for any other viewer or in the
  seeker view they are dropped here, whatever the caller passed in.
  States: `notStarted`, `running`, `paused`, `stopped`, and `doubled` (the
  Seventh Seal) as a flag on top of those.
-->
<script lang="ts">
  import { requireClockContext } from "../context/clock.ts";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatCountdown, PAUSE_REASON_KEYS, type PauseReason } from "./countdown.ts";
  import {
    type RunBonuses,
    type RunClockState,
    runClockTotal,
    type RunClockVariant,
    visibleBonuses,
  } from "./runclock.ts";

  interface Props {
    state: RunClockState;
    elapsed: Temporal.Duration;
    runningSince?: Temporal.Instant | undefined;
    pauseReason?: PauseReason | undefined;
    variant?: RunClockVariant;
    bonuses?: RunBonuses | undefined;
    /** Hider: show elapsed plus the bonuses in hand as a projected total. */
    showProjected?: boolean;
    /** Seventh Seal applied. */
    doubled?: boolean;
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    now?: Temporal.Instant | undefined;
  }

  const {
    state,
    elapsed,
    runningSince,
    pauseReason,
    variant = "hero",
    bonuses,
    showProjected = false,
    doubled = false,
    viewer,
    now: fixedNow,
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const game = getGameContext();

  const who = $derived<ViewerRole>(viewer ?? game?.viewerRole ?? "seeker");
  const seeking = $derived(variant === "seekerView");
  const total = $derived(
    runClockTotal({ state, elapsed, runningSince, now: fixedNow ?? clock.now() }),
  );
  const bonus = $derived(visibleBonuses(who, variant, bonuses));
  const digits = $derived(formatCountdown(messages.locale, total, "floor"));
  const digitsRef = $derived({ key: "game.countdown.digits", params: { digits } });
  const title = $derived({
    key: seeking ? "game.runClock.title.seeking" : "game.runClock.title.hiding",
  });
  const projected = $derived(
    showProjected && bonus !== undefined
      ? total.add(bonus.inHand).round({ largestUnit: "hour" })
      : undefined,
  );

  const name = $derived.by(() => {
    const titleText = messages.resolve(title);
    switch (state) {
      case "notStarted":
        return { key: "game.runClock.label.notStarted" };
      case "paused":
        return { key: "game.runClock.label.paused", params: { title: titleText, elapsed: total } };
      case "stopped":
        return { key: "game.runClock.label.stopped", params: { title: titleText, elapsed: total } };
      default:
        if (seeking) return { key: "game.runClock.label.seeking", params: { elapsed: total } };
        return bonus === undefined
          ? { key: "game.runClock.label.hiding", params: { elapsed: total } }
          : { key: "game.runClock.label.hidingBonus", params: { elapsed: total, bonus: bonus.inHand } };
    }
  });
</script>

<div class="clock" role="group" data-variant={variant} data-state={state} aria-label={messages.resolve(name)}>
  <span class="banner"><Text msg={title} role="banner" tone="inherit" /></span>
  <span class="digits" aria-hidden="true">
    <Text msg={digitsRef} role={variant === "hero" ? "timerXl" : "timerS"} tone="inherit" numeric />
  </span>
  <span class="notes" aria-hidden="true">
    {#if state === "notStarted"}
      <Text msg={{ key: "game.runClock.notStarted" }} role="callout" tone="inherit" />
    {:else if state === "paused"}
      <span class="note">
        <Icon name="time.pause" size="sm" />
        <Text msg={{ key: "game.runClock.paused" }} role="label" tone="inherit" />
        {#if pauseReason !== undefined}
          <Text msg={{ key: PAUSE_REASON_KEYS[pauseReason] }} role="caption" tone="inherit" />
        {/if}
      </span>
    {:else if state === "stopped"}
      <span class="note">
        <Icon name="ui.check" size="sm" />
        <Text msg={{ key: "game.runClock.stopped" }} role="label" tone="inherit" />
      </span>
    {/if}
    {#if doubled}
      <Text msg={{ key: "game.runClock.doubled" }} role="label" tone="inherit" />
    {/if}
    {#if bonus !== undefined}
      <Text msg={{ key: "game.runClock.inHand", params: { bonus: bonus.inHand } }} role="callout" tone="inherit" />
    {/if}
    {#if projected !== undefined}
      <Text msg={{ key: "game.runClock.projected", params: { total: projected } }} role="callout" tone="inherit" />
    {/if}
  </span>
</div>

<style>
  .clock {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: 100%;
    color: var(--wp-sys-text-primary);
  }

  /* The hero sits on the badge field: navy with an off-white frame. */
  .clock[data-variant="hero"] {
    padding: var(--wp-space-400);
    border: var(--wp-sys-border-frame-badge) solid var(--wp-sys-surface-badge-frame);
    border-radius: var(--wp-shape-badge-outer-radius);
    background: var(--wp-sys-surface-badge-field);
    color: var(--wp-sys-surface-badge-frame);
  }

  .banner {
    padding: var(--wp-space-050) var(--wp-space-300);
    background: var(--wp-sys-brand-highlight);
    color: var(--wp-sys-brand-on-highlight);
    border-radius: var(--wp-shape-banner-radius);
  }

  .clock[data-variant="compact"],
  .clock[data-variant="seekerView"] {
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--wp-space-200) var(--wp-space-300);
  }

  .clock[data-variant="compact"] .banner,
  .clock[data-variant="seekerView"] .banner {
    background: none;
    color: inherit;
    padding: 0;
  }

  .notes {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-050);
  }

  .clock[data-variant="compact"] .notes,
  .clock[data-variant="seekerView"] .notes {
    flex-direction: row;
    gap: var(--wp-space-200);
  }

  /* "Paused" and its reason share one line height, so they line up. */
  .note {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .note > :global(.text) {
    line-height: 1.25rem;
  }

  /* Paused numerals stay at full contrast; the hatch marks the state. */
  .clock[data-state="paused"] .digits {
    text-decoration: underline;
    text-decoration-style: dashed;
    text-underline-offset: 0.15em;
  }
</style>
