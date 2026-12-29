<!--
  The map's settings in the Game tab (03 §2.7, 04 §5.7): the layer list, the
  map rules (02 §1.14) and the legend. They used to sit on the map, where
  they took room from it; the map keeps only the buttons that move it.

  The layer list opens as a sheet on a phone and as a popover on the web. The
  legend is a card that opens in place. A view: props in, callbacks out
  (V2-17).
-->
<script lang="ts">
  import type { MapLayerId } from "@jetlag/map";
  import {
    Heading,
    Icon,
    LayerToggle,
    List,
    ListItem,
    MapLegend,
    Stack,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { MapSettingsView } from "./game-map.ts";

  interface Props {
    map: MapSettingsView;
    onLayers: (ids: readonly MapLayerId[], on: boolean) => void;
    onMapRules: () => void;
  }

  const { map, onLayers, onMapRules }: Props = $props();

  let layersOpen = $state(false);
  let anchor = $state<HTMLElement>();
  const ready = $derived(map.state === "ready");
</script>

<Stack gap="200">
  <Heading msg={ref("game.gamePanel.map")} level={2} />
  <div data-testid="map-settings" data-state={map.state} bind:this={anchor}>
    <List label={ref("game.gamePanel.map")}>
      <ListItem
        title={ref("game.gamePanel.layers")}
        subtitle={map.state === "loading"
        ? ref("game.map.loading")
        : map.state === "unavailable"
        ? ref("game.map.unavailable.title")
        : ref("game.gamePanel.layersHint")}
        disabled={!ready}
        onPress={() => (layersOpen = true)}
      >
        {#snippet leading()}
          <Icon name="map.layers" size="md" />
        {/snippet}
      </ListItem>
      <ListItem title={ref("game.map.rules")} onPress={onMapRules}>
        {#snippet leading()}
          <Icon name="ui.info" size="md" />
        {/snippet}
      </ListItem>
    </List>
  </div>
  {#if ready}
    <div data-testid="map-legend">
      <MapLegend sections={map.legend} placement="inline" />
    </div>
  {/if}
</Stack>

<LayerToggle
  groups={map.groups}
  values={map.visible}
  onChange={(id, on) => onLayers([id], on)}
  onGroup={onLayers}
  bind:open={layersOpen}
  {anchor}
/>
