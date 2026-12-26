<!--
  Story harness: the large synthetic map with a dozen players, and a button
  that measures the frame rate of the renderer on the device it runs on.
-->
<script lang="ts">
  import { frameRate, mapMessages, mapScale } from "@jetlag/fixtures/messages";
  import { type BenchmarkResult, defaultVisible, layerGroups } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import Text from "../foundations/Text.svelte";
  import { type StoryMap, storyCrowd, storyMapNow } from "../storydata-map.ts";
  import type { MapHandle } from "./map.ts";
  import MapView from "./MapView.svelte";

  interface Props {
    map: StoryMap;
  }

  const { map }: Props = $props();

  const groups = $derived(layerGroups(map.scene, { players: ["self", "team", "seekers"], zones: [] }));
  // The game layers on, and three kinds of places, as in a question about them
  // (places are off until a question needs them, 02 §7.3).
  const visible = $derived(
    new Set([...defaultVisible(groups), "pois:museum" as const, "pois:park" as const, "pois:hospital" as const]),
  );
  const crowd = $derived(storyCrowd(map, 12));

  let handle = $state<MapHandle>();
  let measuring = $state(false);
  let result = $state<BenchmarkResult>();

  async function measure(): Promise<void> {
    measuring = true;
    result = undefined;
    try {
      await handle?.idle();
      result = await handle?.benchmark(5000);
    } finally {
      measuring = false;
    }
  }
</script>

<div class="stack">
  <div class="map">
    <MapView scene={map.scene} {visible} players={crowd} now={storyMapNow()} bind:handle />
  </div>
  <div class="bar">
    <Button
      variant="secondary"
      label={measuring ? mapMessages.action.measuring : mapMessages.action.measure}
      loading={measuring}
      onPress={measure}
    />
    <Text
      msg={mapScale({
        stations: map.scene.counts.stations,
        pois: map.scene.pois.features.length,
        lines: map.scene.transit.features.length,
        players: crowd.length,
      })}
      role="caption"
      tone="secondary"
    />
    {#if result !== undefined}
      <span data-testid="frame-rate">
        <Text msg={frameRate(result.fps, result.worstFps, result.longestFrameMs)} role="callout" numeric />
      </span>
    {/if}
  </div>
</div>

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    block-size: 100%;
  }

  .map {
    position: relative;
    flex: 1;
    min-block-size: 30rem;
    border-radius: var(--wp-radius-md);
    overflow: hidden;
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200);
  }
</style>
