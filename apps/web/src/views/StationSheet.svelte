<!--
  "Hiding period over. Where are you?" (03 §5.2, G21): blocks the hider until a
  station is declared, because the zone is centred on it. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import { Sheet, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import StationPicker from "./StationPicker.svelte";
  import type {
    DeclareView,
    StationSearchView,
    StationsView,
  } from "./types.ts";

  interface Props {
    open: boolean;
    stations: StationsView;
    declare: DeclareView;
    search: StationSearchView;
    onQuery: (query: string) => void;
    /** The window of a Move ended without a station, not the hiding period. */
    afterMove?: boolean;
    onDeclare: (stationId: string) => void;
    onRetryStations: () => void;
  }

  const {
    open,
    stations,
    declare,
    search,
    onQuery,
    afterMove = false,
    onDeclare,
    onRetryStations,
  }: Props = $props();
</script>

<Sheet
  {open}
  title={ref(
    afterMove ? "game.station.confirm.moveTitle" : "game.station.confirm.title",
  )}
  size="large"
  blocking
  dismissible={false}
>
  <div data-testid="station-sheet">
    <Stack gap="300">
      <Text
        msg={ref(
          afterMove
            ? "game.station.confirm.moveBody"
            : "game.station.confirm.body",
        )}
        role="body"
        tone="secondary"
      />
      <StationPicker
        {stations}
        {declare}
        {search}
        {onQuery}
        {onDeclare}
        onRetry={onRetryStations}
      />
    </Stack>
  </div>
</Sheet>
