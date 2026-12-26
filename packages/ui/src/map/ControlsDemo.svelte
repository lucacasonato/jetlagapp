<!--
  Story harness: the controls over a stand-in for the map (the token ground
  colour), with their state.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import Text from "../foundations/Text.svelte";
  import MapControls from "./MapControls.svelte";

  interface Props {
    following?: boolean;
    noFix?: boolean;
    bearing?: number;
  }

  const { following = false, noFix = false, bearing = 0 }: Props = $props();

  let on = $state<boolean | undefined>();
  const follows = $derived(on ?? following);
  let layers = $state(false);
  let legend = $state(false);
</script>

<div class="stand-in">
  <MapControls
    following={follows}
    locateDisabled={noFix}
    {bearing}
    layersOpen={layers}
    legendOpen={legend}
    onLocate={() => (on = !follows)}
    onLayers={() => (layers = !layers)}
    onLegend={() => (legend = !legend)}
  />
  <div class="note">
    <Text msg={follows ? mapMessages.state.following : mapMessages.state.notFollowing} role="caption" tone="secondary" />
  </div>
</div>

<style>
  .stand-in {
    position: relative;
    box-sizing: border-box;
    min-block-size: 26rem;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
  }

  .note {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
  }
</style>
