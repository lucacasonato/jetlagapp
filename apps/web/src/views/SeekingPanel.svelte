<!--
  Seeking, before the end game (03 §5.2): the hider's zone is locked and the
  hider clock runs. Until the hider confirms a station the seekers wait, for
  at most five minutes (01 E-1). `quiet` is for once the run is ending (the end
  game, a found claim): the introduction goes and both sides get the same
  small clock. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { Countdown, Heading, RunClock, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import HistoryList from "./HistoryList.svelte";
  import type { HistoryItem } from "./questions.ts";
  import type { RunClockProps } from "./types.ts";

  interface Props {
    role: "hider" | "seeker" | "spectator";
    clock: RunClockProps;
    /** The hider has not confirmed a station. */
    confirming: boolean;
    /** Seekers may ask anyway after this. */
    confirmUntil: Temporal.Instant | undefined;
    /** When the confirming wait began, for the countdown's ring. */
    startedAt: Temporal.Instant | undefined;
    /** The hider's zone, named. Only the hider's own state has it. */
    stationName: string | undefined;
    /** The run is ending: no introduction, a small clock for both sides. */
    quiet?: boolean;
    /**
     * The run's newest question. Once there is one it replaces the
     * introduction, so the panel says where the run stands.
     */
    latest?: HistoryItem | undefined;
    now?: Temporal.Instant | undefined;
    onOpenQuestion?: ((id: string) => void) | undefined;
  }

  const {
    role,
    clock,
    confirming,
    confirmUntil,
    startedAt,
    stationName,
    quiet = false,
    latest,
    now,
    onOpenQuestion,
  }: Props = $props();
</script>

{#snippet question(item: HistoryItem, at: Temporal.Instant)}
  <div data-testid="latest-question" data-state={item.state}>
    <HistoryList
      items={[item]}
      now={at}
      filter={undefined}
      onFilter={() => {}}
      onOpen={(id) => onOpenQuestion?.(id)}
    />
  </div>
{/snippet}

<div data-testid="seeking-panel" data-role={role}>
<Stack gap="400" role="group">
  {#if role === "hider"}
    <!-- What matters most first, compact: the map and the actions need the
         height (03 §2.9.1). The clock, the zone, then the run's status. -->
    <RunClock
      state={clock.state}
      elapsed={clock.elapsed}
      runningSince={clock.runningSince}
      variant="compact"
    />
    {#if stationName !== undefined && !quiet}
      <div data-testid="zone-station">
        <Text
          msg={ref("game.station.confirm.locked", { name: stationName })}
          role="bodyStrong"
        />
        <Text
          msg={ref("game.station.confirm.lockedBody")}
          role="callout"
          tone="secondary"
        />
      </div>
    {/if}
    {#if latest !== undefined && now !== undefined && !quiet}
      {@render question(latest, now)}
    {:else if !quiet}
      <Stack gap="100">
        <Heading msg={ref("game.seeking.hider.title")} level={3} />
        <Text msg={ref("game.seeking.hider.body")} role="body" tone="secondary" />
      </Stack>
    {/if}
  {:else}
    {#if !quiet && latest !== undefined && now !== undefined && !confirming}
      {@render question(latest, now)}
    {:else if !quiet}
      <Stack gap="100">
        <Heading
          msg={ref(
            role === "seeker"
              ? "game.seeking.seeker.title"
              : "game.seeking.spectator.title",
          )}
          level={2}
        />
        {#if confirming}
          <div data-testid="confirming">
            <Text
              msg={ref("game.seeking.seeker.confirming")}
              role="body"
              tone="secondary"
            />
          </div>
        {:else if role === "seeker"}
          <Text
            msg={ref("game.seeking.seeker.body")}
            role="body"
            tone="secondary"
          />
        {/if}
      </Stack>
    {/if}
    {#if confirming && confirmUntil !== undefined && role === "seeker"}
      <Countdown
        kind="generic"
        label={ref("game.seeking.seeker.confirmingTimer")}
        deadline={confirmUntil}
        {startedAt}
        size="l"
        calm
      />
    {/if}
    <RunClock
      state={clock.state}
      elapsed={clock.elapsed}
      runningSince={clock.runningSince}
      variant={quiet ? "compact" : "seekerView"}
    />
  {/if}
</Stack>
</div>
