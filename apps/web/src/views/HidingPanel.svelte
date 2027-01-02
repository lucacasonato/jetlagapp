<!--
  The hiding period (03 §5.2, G20). Both sides see the countdown on the game
  clock and the hider clock that has not started (V2-3). The hider also sees
  the station choice. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Countdown,
    Heading,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import StationPicker from "./StationPicker.svelte";
  import type {
    DeclareView,
    StationSearchView,
    StationsView,
    TimerView,
  } from "./types.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    team: string;
    timer: TimerView | undefined;
    stations: StationsView;
    declare: DeclareView;
    /** The declared station's name, once the list has it. */
    stationName: string | undefined;
    /** The station search, for the hider. */
    search: StationSearchView;
    onQuery: (query: string) => void;
    onDeclare: (stationId: string) => void;
    onRetryStations: () => void;
  }

  const {
    role,
    team,
    timer,
    stations,
    declare,
    stationName,
    search,
    onQuery,
    onDeclare,
    onRetryStations,
  }: Props = $props();
</script>

<div data-testid="hiding-panel" data-role={role}>
<Stack gap="400" role="group">
  {#if timer !== undefined}
    <div class="timer" data-testid="hiding-countdown">
      <Text
        msg={ref("game.hiding.countdown.label")}
        role="label"
        tone="secondary"
      />
      <Countdown
        kind="hidingPeriod"
        label={ref("game.hiding.countdown.label")}
        deadline={timer.deadline}
        startedAt={timer.startedAt}
        remainingAtPause={timer.remainingAtPause}
        pausedAt={timer.pausedAt}
        size="xl"
        compact
      />
    </div>
  {/if}

  {#if role === "hider"}
    <Stack gap="100">
      <Heading msg={ref("game.hiding.hider.title")} level={2} />
      <Text msg={ref("game.hiding.hider.body")} role="body" tone="secondary" />
      <Text
        msg={ref("game.hiding.hider.clockNote")}
        role="callout"
        tone="secondary"
      />
    </Stack>
    <Stack gap="200">
      <Heading msg={ref("game.hiding.station.title")} level={3} />
      {#if declare.declared !== undefined}
        <div data-testid="declared-station">
          <Text
            msg={stationName === undefined
              ? ref("game.hiding.station.declaredUnnamed")
              : ref("game.hiding.station.declared", { name: stationName })}
            role="bodyStrong"
          />
        </div>
        <Text msg={ref("game.hiding.station.declaredHint")} role="callout" tone="secondary" />
      {:else}
        <Text msg={ref("game.hiding.station.none")} role="callout" tone="secondary" />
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
    <Stack gap="100">
      <Heading msg={ref("game.hiding.seeker.title", { team })} level={2} />
      <Text msg={ref("game.hiding.seeker.body")} role="body" tone="secondary" />
    </Stack>
    <Stack gap="100">
      <Text msg={ref("game.hiding.seeker.stay")} role="callout" />
      <Text msg={ref("game.hiding.seeker.questions")} role="callout" />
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
