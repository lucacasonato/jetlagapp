<!--
  "Hiding period over. Where are you?" (03 §5.2, G21): blocks the hider until a
  station is declared, because the zone is centred on it. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import { Sheet, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import StationPicker from "./StationPicker.svelte";
  import type { DeclareView, StationsView } from "./types.ts";

  interface Props {
    open: boolean;
    stations: StationsView;
    declare: DeclareView;
    onDeclare: (stationId: string) => void;
    onRetryStations: () => void;
  }

  const { open, stations, declare, onDeclare, onRetryStations }: Props =
    $props();
</script>

<Sheet
  {open}
  title={ref("game.station.confirm.title")}
  size="large"
  blocking
  dismissible={false}
>
  <div data-testid="station-sheet">
    <Stack gap="300">
      <Text
        msg={ref("game.station.confirm.body")}
        role="body"
        tone="secondary"
      />
      <StationPicker
        {stations}
        {declare}
        {onDeclare}
        onRetry={onRetryStations}
      />
    </Stack>
  </div>
</Sheet>
