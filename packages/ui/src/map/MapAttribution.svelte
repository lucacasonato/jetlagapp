<!--
  The credits the map data requires (04 §5.7): OpenStreetMap, the basemap, the
  transit feeds and the elevation data, as the map version carries them. The
  OpenStreetMap credit is always visible on the map, because its licence asks
  for that. The button next to it opens the full list with the licences.

  While a tall bar covers the bottom of the map (an annotation selection or
  hint), the credit folds into the button, which opens the full list.

  The entries are data from the map version and are not translated.
-->
<script lang="ts">
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { userText } from "../msg.ts";
  import IconButton from "../actions/IconButton.svelte";
  import type { MapAttributionEntry } from "./map.ts";
  import { getMapViewContext } from "./map-context.ts";

  interface Props {
    entries: readonly MapAttributionEntry[];
    expanded?: boolean;
    placement?: "overlay" | "inline";
  }

  let { entries, expanded = $bindable(false), placement = "inline" }: Props = $props();

  const uid = $props.id();
  const panelId = `${uid}-panel`;
  const headline = $derived(entries.find((e) => e.kind === "osm") ?? entries[0]);
  // A tall bar at the bottom of the map (an annotation selection) folds the
  // credit into its button, which still opens every credit.
  const view = getMapViewContext();
  const folded = $derived(placement === "overlay" && !expanded && view?.bottomCrowded === true);
</script>

<!-- Over the map it covers a corner (`data-map-overlay`, see MapView), not
     while its list is open. -->
<aside
  class="credits"
  data-placement={placement}
  data-expanded={expanded || undefined}
  data-map-overlay={(placement === "overlay" && !expanded) || undefined}
>
  <div class="bar">
    {#if headline !== undefined && !folded}
      <span class="line"><Text msg={userText(headline.text)} role="caption" tone="inherit" maxLines={1} /></span>
    {/if}
    <button
      type="button"
      class="open"
      aria-expanded={expanded}
      aria-controls={panelId}
      onclick={() => (expanded = !expanded)}
    >
      <Icon name="ui.info" size="sm" />
      <Text msg={{ key: "maps.attribution.show" }} role="caption" tone="inherit" />
    </button>
  </div>
  <div id={panelId} class="panel" hidden={!expanded}>
    <div class="head">
      <Text msg={{ key: "maps.attribution.title" }} role="bodyStrong" as="h2" />
      <IconButton icon="ui.close" label={{ key: "maps.attribution.hide" }} onPress={() => (expanded = false)} />
    </div>
    <ul class="entries">
      {#each entries as entry (entry.id)}
        <li class="entry">
          <Text msg={userText(entry.text)} role="callout" />
          {#if entry.license !== undefined}
            <Text msg={{ key: "maps.attribution.licence", params: { licence: entry.license } }} role="caption" tone="secondary" />
          {/if}
        </li>
      {/each}
    </ul>
  </div>
</aside>

<style>
  .credits {
    box-sizing: border-box;
    max-inline-size: min(100%, 24rem);
    border-radius: var(--wp-radius-sm);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 88%, transparent);
    color: var(--wp-sys-text-secondary);
  }

  .credits[data-placement="overlay"] {
    position: absolute;
    inset-block-end: calc(var(--map-bottom, 0px) + var(--wp-space-100));
    inset-inline-start: var(--wp-space-100);
    z-index: 2;
  }

  .credits[data-expanded] {
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border-radius: var(--wp-radius-md);
  }

  .bar {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-200) 0;
  }

  .line {
    min-inline-size: 0;
    overflow: hidden;
  }

  /* The pill is small. The button's hit area reaches 48 px around it. */
  .open {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-100);
    min-block-size: var(--wp-size-icon-md);
    padding-inline: var(--wp-space-200);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .open::after {
    content: "";
    position: absolute;
    inset-block: calc((var(--wp-size-icon-md) - var(--wp-size-target-min)) / 2);
    inset-inline: 0;
  }

  .open:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  .panel {
    padding: var(--wp-space-200) var(--wp-space-300) var(--wp-space-300);
    border-block-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .entries {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    flex-direction: column;
  }
</style>
