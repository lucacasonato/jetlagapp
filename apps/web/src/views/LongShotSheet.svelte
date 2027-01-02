<!--
  The Long Shot guess (03 §5.10): the seekers have a few minutes to name the
  station the hider is at, from the map's list. The server judges the guess at
  once: right, and the curse is done; wrong or too late, and the seekers are
  frozen. One guess, so it is a hold. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    Countdown,
    ErrorState,
    HoldToConfirm,
    PickList,
    Sheet,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import type { CurseTimer } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { StationsView } from "./types.ts";

  interface Props {
    /** The open guess window. Without it the sheet is closed. */
    timer: CurseTimer | undefined;
    stations: StationsView;
    sending: boolean;
    failure: TextContent | undefined;
    onGuess: (stationId: string) => void;
    onRetryStations: () => void;
  }

  const { timer, stations, sending, failure, onGuess, onRetryStations }:
    Props = $props();

  let chosen = $state<string | undefined>(undefined);
  const options = $derived(
    stations.kind === "ready"
      ? stations.list.map((s) => ({ value: s.id, label: s.name }))
      : [],
  );
  const name = $derived(options.find((o) => o.value === chosen)?.label);
</script>

<Sheet
  open={timer !== undefined}
  title={ref("game.longShot.title")}
  size="large"
  blocking
  dismissible={false}
>
  <div data-testid="long-shot-sheet">
    <Stack gap="300">
      <Text msg={ref("game.longShot.body")} role="body" tone="secondary" />
      {#if timer !== undefined}
        <Countdown
          kind={timer.kind}
          label={timer.label}
          deadline={timer.deadline}
          startedAt={timer.startedAt}
          remainingAtPause={timer.remainingAtPause}
          pausedAt={timer.pausedAt}
          pausedReason={timer.pausedReason}
          size="l"
        />
      {/if}
      {#if stations.kind === "unavailable"}
        <ErrorState
          title={ref("game.hiding.station.unavailableTitle")}
          body={ref("game.hiding.station.unavailableBody")}
          onRetry={onRetryStations}
          level={3}
        />
      {:else}
        <PickList
          label={ref("game.longShot.title")}
          {options}
          value={chosen}
          loading={stations.kind !== "ready"}
          onChange={(id) => (chosen = id)}
        />
      {/if}
      {#if failure !== undefined}
        <Banner tone="danger" title={ref("game.longShot.refused")} body={failure} />
      {/if}
      <div data-testid="guess-station">
      <HoldToConfirm
        label={name === undefined ? ref("game.longShot.guess") : ref("game.longShot.guessNamed", { name })}
        size="lg"
        fullWidth
        disabled={chosen === undefined || sending}
        disabledReason={chosen === undefined ? ref("game.longShot.choose") : undefined}
        onConfirm={() => chosen !== undefined && onGuess(chosen)}
      />
      </div>
    </Stack>
  </div>
</Sheet>
