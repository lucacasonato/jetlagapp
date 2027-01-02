<!--
  Story harness: a map as the in-game Map tab has it, full screen in the
  shell's game tabs, with the control column, a button and a chip at the top,
  the scale bar and the credits. The map frames the game area clear of them
  (`clearOverlays`). With `chrome="native"` the iOS shell's floating tab bar
  is simulated, and the map runs on under it to the bottom edge.
-->
<script lang="ts">
  import { navMessages } from "@jetlag/fixtures/messages";
  import IconButton from "../actions/IconButton.svelte";
  import AppShell from "../nav/AppShell.svelte";
  import NativeShellSimulation from "../nav/NativeShellSimulation.svelte";
  import { gameTabs } from "../nav/navdata.ts";
  import StackHost from "../nav/StackHost.svelte";
  import StackScreen from "../nav/StackScreen.svelte";
  import type { NavChrome } from "../nav/types.ts";
  import type { StoryMap } from "../storydata-map.ts";
  import MapAttribution from "./MapAttribution.svelte";
  import MapControls from "./MapControls.svelte";
  import MapView from "./MapView.svelte";
  import type { MapHandle } from "./map.ts";

  interface Props {
    map: StoryMap;
    chrome?: NavChrome;
  }

  const { map, chrome = "web" }: Props = $props();

  const nav = gameTabs();
  let value = $state("map");
  let handle = $state<MapHandle>();
  const visible = new Set(["border", "stations", "transitLines"] as const);
</script>

{#snippet main()}
  <StackHost>
    <StackScreen id="map" title={navMessages.tab.map} bar={false} underBar animateEnter={false}>
      <div class="frame" data-map-frame>
        <MapView scene={map.scene} basemap={map.basemap} {visible} clearOverlays bind:handle>
          <MapControls controls={["locate", "fit", "layers", "legend"]} onFit={() => handle?.fit()} />
          <div class="rules" data-map-overlay>
            <IconButton icon="ui.info" label={navMessages.tab.map} onPress={() => {}} />
          </div>
          <MapAttribution entries={map.attribution} placement="overlay" />
        </MapView>
      </div>
    </StackScreen>
  </StackHost>
{/snippet}

{#snippet shell()}
  <AppShell {nav} {value} variant="game" {chrome} windowClass="compact" content={main} onChange={(id) => (value = id)} />
{/snippet}

<div class="stage">
  {#if chrome === "native"}
    <NativeShellSimulation items={nav} {value} label={navMessages.simulation} onChange={(id) => (value = id)}>
      {@render shell()}
    </NativeShellSimulation>
  {:else}
    {@render shell()}
  {/if}
</div>

<style>
  .stage {
    position: relative;
    block-size: 44rem;
  }

  .frame {
    position: absolute;
    inset: 0;
  }

  .rules {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
    z-index: 2;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-2-shadow);
  }
</style>
