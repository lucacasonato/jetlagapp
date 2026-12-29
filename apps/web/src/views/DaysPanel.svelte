<!--
  The game days part of the Game tab (03 §8.1, §8.4, §8.6): when the day and
  the game end, the note that times are the room's, the pause control and the
  log of pauses. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    GameDayTimer,
    type GamePauseReason,
    Heading,
    List,
    ListItem,
    PAUSE_REASON_KEYS,
    PauseControl,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { DayTimerProps, PauseLogProps, ZoneNoteProps } from "./types.ts";

  interface Props {
    timers: readonly DayTimerProps[];
    zone: ZoneNoteProps | undefined;
    /** The game clock is running, so it can be paused. */
    canPause: boolean;
    pause: "idle" | "sending" | "notDelivered" | "rejected";
    log: readonly PauseLogProps[];
    onDismissZone: () => void;
    onPause: (reason: GamePauseReason, note: string | undefined) => void;
    onRetryPause: () => void;
  }

  const {
    timers,
    zone,
    canPause,
    pause,
    log,
    onDismissZone,
    onPause,
    onRetryPause,
  }: Props = $props();
</script>

<div class="page" data-testid="days-panel">
  <Stack gap="500" padding="400">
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

    <Stack gap="200">
      <Heading msg={ref("game.pause.log.title")} level={2} />
      {#if log.length === 0}
        <Text
          msg={ref("game.pause.log.empty")}
          role="body"
          tone="secondary"
        />
      {:else}
        <div data-testid="pause-log">
          <List label={ref("game.pause.log.title")}>
            {#each log as entry (entry.id)}
              <ListItem
                title={entry.name}
                subtitle={entry.length === undefined
                ? ref("game.pause.log.open", { at: entry.at })
                : ref("game.pause.log.closed", {
                  at: entry.at,
                  length: entry.length,
                })}
              >
                {#snippet trailing()}
                  <Text
                    msg={{ key: PAUSE_REASON_KEYS[entry.reason] }}
                    role="callout"
                    tone="secondary"
                  />
                {/snippet}
              </ListItem>
            {/each}
          </List>
        </div>
      {/if}
    </Stack>
  </Stack>
</div>

<style>
  .page {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }

  .timers {
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }
</style>
