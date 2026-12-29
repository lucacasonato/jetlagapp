<!--
  The game days part of the Game tab (03 §8.1, §8.4): when the day and the
  game end, the note that times are the room's and the pause control. It is
  one section of the tab and takes the tab's width and inset; the log of
  pauses is `PauseLog`. Nothing shows when there is none of it (a game that
  is over). A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    GameDayTimer,
    type GamePauseReason,
    PauseControl,
    Stack,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { DayTimerProps, ZoneNoteProps } from "./types.ts";

  interface Props {
    timers: readonly DayTimerProps[];
    zone: ZoneNoteProps | undefined;
    /** The game clock is running, so it can be paused. */
    canPause: boolean;
    pause: "idle" | "sending" | "notDelivered" | "rejected";
    onDismissZone: () => void;
    onPause: (reason: GamePauseReason, note: string | undefined) => void;
    onRetryPause: () => void;
  }

  const {
    timers,
    zone,
    canPause,
    pause,
    onDismissZone,
    onPause,
    onRetryPause,
  }: Props = $props();
</script>

{#if timers.length > 0 || zone !== undefined || canPause || pause !== "idle"}
  <div data-testid="days-panel">
    <Stack gap="300">
      {#if timers.length > 0}
        <div class="timers" data-testid="day-timers">
          <Stack gap="200">
            {#each timers as timer (timer.kind)}
              <GameDayTimer
                day={timer.day}
                endsAt={timer.endsAt}
                kind={timer.kind}
              />
            {/each}
          </Stack>
        </div>
      {/if}

      {#if zone !== undefined}
        <div data-testid="zone-note">
          <Banner
            tone="info"
            title={ref("game.day.zone.title", {
              zone: zone.room,
              device: zone.device,
            })}
            dismissible
            onDismiss={onDismissZone}
          />
        </div>
      {/if}

      {#if canPause || pause !== "idle"}
        <PauseControl status={pause} {onPause} onRetry={onRetryPause} />
      {/if}
    </Stack>
  </div>
{/if}

<style>
  .timers {
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }
</style>
