<!--
  The slim chip over the full-screen map (03 §2.9.1): the one thing about the
  run that must be glanceable there, as a button that opens the Game tab,
  where the run's panel and actions are. Outside the hiding zone it is a
  warning. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Countdown, Icon, RunClock, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { MapStatus } from "../lib/controllers/map-status.ts";

  interface Props {
    status: MapStatus;
    onOpen: () => void;
  }

  const { status, onOpen }: Props = $props();
</script>

<button
  type="button"
  class="chip"
  data-testid="map-status"
  data-kind={status.kind}
  onclick={onOpen}
>
  {#if status.kind === "outside"}
    <Icon name="ui.warning" size="sm" />
    <Text
      msg={ref("game.map.outsideZone", { distance: { metres: status.metres } })}
      role="label"
      tone="inherit"
    />
  {:else if status.kind === "hiding" || status.kind === "move"}
    <Countdown
      kind={status.kind === "hiding" ? "hidingPeriod" : "generic"}
      label={ref(
        status.kind === "hiding"
          ? "game.hiding.countdown.label"
          : "game.move.countdown",
      )}
      deadline={status.timer.deadline}
      startedAt={status.timer.startedAt}
      remainingAtPause={status.timer.remainingAtPause}
      pausedAt={status.timer.pausedAt}
      size="chip"
    />
  {:else if status.kind === "clock"}
    <RunClock
      state={status.clock.state}
      elapsed={status.clock.elapsed}
      runningSince={status.clock.runningSince}
      variant="compact"
    />
  {:else if status.kind === "ending"}
    <Text msg={ref("game.map.status.ending")} role="label" tone="inherit" />
  {:else}
    <Text
      msg={ref(
        status.hider ? "game.map.status.planningHider" : "game.map.status.planning",
      )}
      role="label"
      tone="inherit"
    />
  {/if}
  <span class="chevron"><Icon name="ui.chevronRight" size="sm" /></span>
</button>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    max-inline-size: 100%;
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-400) var(--wp-space-300);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  /* The text is centred by its letters, not by its line box. A line box
     holds the font's ascent and descent, and a display face in capitals and
     the tabular figures of another sit high in theirs (most on Android), so
     the chip's text was a pixel or two above the middle of the pill. Each run
     of text is a block with a line the size of its font, and where the
     browser can (`text-box`) its box is trimmed to the capitals' height. */
  .chip :global(.text) {
    display: block;
    line-height: 1;
  }

  @supports (text-box: trim-both cap alphabetic) {
    .chip :global(.text) {
      text-box: trim-both cap alphabetic;
    }
  }

  .chip[data-kind="outside"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .chip:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .chevron {
    display: inline-flex;
    flex: none;
    color: var(--wp-sys-text-secondary);
  }
</style>
