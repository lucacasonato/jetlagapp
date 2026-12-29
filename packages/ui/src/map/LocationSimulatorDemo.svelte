<!--
  Story harness: the simulator's chip and keys over a map, wired the way the
  Map tab wires them. It keeps the mode and the made-up position, and draws the
  player at the position, and writes it out below. Without a map (`map` left
  out) a plain pad stands in for it, so the keys and the chip can be tried
  where WebGL does not run. It is not part of the design system.
-->
<script lang="ts">
  import type { Position } from "@jetlag/map";
  import { defaultVisible, layerGroups } from "@jetlag/map";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import { storyMapNow, type StoryMap } from "../storydata-map.ts";
  import type { MapPlayer } from "./map.ts";
  import LocationSimulator from "./LocationSimulator.svelte";
  import MapView from "./MapView.svelte";
  import type { SimulatorMode } from "./simulator.ts";

  interface Props {
    map?: StoryMap | undefined;
    /** Start with this position made up. */
    start?: Position | undefined;
  }

  const { map, start }: Props = $props();

  // svelte-ignore state_referenced_locally
  let point = $state<Position | undefined>(start);
  let armed = $state(false);
  const mode = $derived<SimulatorMode>(armed ? "armed" : point === undefined ? "off" : "on");

  const players = $derived<MapPlayer[]>(
    point === undefined
      ? []
      : [{
        id: "self",
        name: "You",
        role: "seeker",
        group: "self",
        position: point,
        accuracyM: 5,
        fixAt: storyMapNow(),
      }],
  );
  const visible = $derived(
    map === undefined
      ? new Set<never>()
      : new Set(defaultVisible(layerGroups(map.scene, { players: ["self"], zones: [] }))),
  );

  function place(at: Position): void {
    if (!armed) return;
    point = at;
    armed = false;
  }

  /** The pad's corners stand for a made-up stretch of ground. */
  function padPoint(event: MouseEvent): Position {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return [
      7.4 + (event.clientX - box.left) / box.width * 0.1,
      43.7 - (event.clientY - box.top) / box.height * 0.1,
    ];
  }

  const readout = $derived(
    point === undefined ? "none" : `${point[1].toFixed(4)}, ${point[0].toFixed(4)}`,
  );
</script>

<div class="demo">
  <div class="frame" data-testid="simulator-frame">
    {#if map !== undefined}
      <MapView
        scene={map.scene}
        basemap={null}
        {visible}
        {players}
        now={storyMapNow()}
        onTap={(_hit, at) => place(at)}
      >
        <LocationSimulator
          {mode}
          onArm={() => (armed = true)}
          onCancel={() => (armed = false)}
          onStop={() => {
            armed = false;
            point = undefined;
          }}
        />
      </MapView>
    {:else}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="pad" data-testid="pad" onclick={(event) => place(padPoint(event))}></div>
      <LocationSimulator
        {mode}
        onArm={() => (armed = true)}
        onCancel={() => (armed = false)}
        onStop={() => {
          armed = false;
          point = undefined;
        }}
      />
    {/if}
  </div>
  <div class="readout" data-testid="simulated-at" data-at={readout} data-mode={mode}>
    <Text msg={userText(`Position: ${readout}`)} role="caption" tone="secondary" />
  </div>
</div>

<style>
  .demo {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .frame {
    position: relative;
    block-size: 26rem;
    border-radius: var(--wp-radius-md);
    overflow: hidden;
    background: var(--wp-sys-surface-sunken);
  }

  .pad {
    position: absolute;
    inset: 0;
  }
</style>
