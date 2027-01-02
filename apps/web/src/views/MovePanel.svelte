<!--
  The Move window (03 §5.8, G32). The hider has a countdown to reach a new
  station and declares it from the list; their clock waits. The seekers are
  frozen, told where the hider was, and may not ask. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import { Banner, Countdown, Heading, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import StationPicker from "./StationPicker.svelte";
  import type {
    DeclareView,
    MovePanelView,
    StationSearchView,
    StationsView,
  } from "./types.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    move: MovePanelView;
    stations: StationsView;
    declare: DeclareView;
    search: StationSearchView;
    onQuery: (query: string) => void;
    onDeclare: (stationId: string) => void;
    onRetryStations: () => void;
  }

  const {
    role,
    move,
    stations,
    declare,
    search,
    onQuery,
    onDeclare,
    onRetryStations,
  }: Props = $props();
</script>

<div data-testid="move-panel" data-role={role}>
  <Stack gap="400" role="group">
    <div class="timer" data-testid="move-countdown">
      <Countdown
        kind="move"
        label={ref("game.move.countdown")}
        deadline={move.timer.deadline}
        startedAt={move.timer.startedAt}
        remainingAtPause={move.timer.remainingAtPause}
        pausedAt={move.timer.pausedAt}
        pausedReason={move.timer.remainingAtPause === undefined
        ? undefined
        : "game"}
        size="xl"
        showLabel
        showBasis={false}
      />
    </div>

    {#if role === "hider"}
      <Stack gap="100">
        <Heading msg={ref("game.move.hider.title")} level={2} />
        <Text msg={ref("game.move.hider.body")} role="body" tone="secondary" />
        <Text
          msg={ref("game.move.hider.clockNote")}
          role="callout"
          tone="secondary"
        />
      </Stack>
      <Stack gap="200">
        {#if move.declared !== undefined}
          <div data-testid="move-declared">
            <Text
              msg={ref("game.move.hider.declared", { name: move.declared })}
              role="bodyStrong"
            />
          </div>
        {/if}
        <StationPicker
          {stations}
          {declare}
          {search}
          {onQuery}
          {onDeclare}
          onRetry={onRetryStations}
        />
      </Stack>
    {:else}
      <Banner
        tone="warning"
        title={ref("game.move.seeker.title")}
        body={ref("game.move.seeker.body")}
      />
      <Stack gap="100">
        <div data-testid="move-original">
          <Text
            msg={move.original === undefined
            ? ref("game.move.seeker.originalUnnamed")
            : ref("game.move.seeker.original", { name: move.original })}
            role="bodyStrong"
          />
        </div>
        <Text
          msg={ref("game.move.seeker.curses")}
          role="callout"
          tone="secondary"
        />
      </Stack>
    {/if}
  </Stack>
</div>

<style>
  .timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-100);
  }
</style>
