<!--
  The features that count for a question on the pinned map (04 §5.7; V2-1). It
  is read-only: there is nothing for the seekers to agree on. `compact` shows
  the nearest few and the total, for the composer's "This question uses"
  block. `full` shows all of them with their distance. Distances are in the
  game's unit system. "Show on map" leaves through `onShowOnMap`.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { formatDistance } from "../format/formatters.ts";
  import Text from "../foundations/Text.svelte";
  import type { FeatureView } from "./questions.ts";

  interface Props {
    items: readonly FeatureView[];
    /** How many features count in all, when `items` is only the nearest. */
    total?: number | undefined;
    variant?: "compact" | "full";
    /** The feature to draw attention to. */
    highlight?: string | undefined;
    onShowOnMap?: ((featureId?: string) => void) | undefined;
    /** Rows shown by the compact variant. */
    compactRows?: number;
  }

  const { items, total, variant = "full", highlight, onShowOnMap, compactRows = 3 }: Props = $props();

  const messages = getMessagesContext();
  const shown = $derived(variant === "compact" ? items.slice(0, compactRows) : items);
  const all = $derived(total ?? items.length);
  const more = $derived(all - shown.length);
  const distance = (metres: number) => formatDistance(messages.formatContext, { metres });
</script>

<div class="list" data-variant={variant}>
  {#if all === 0}
    <Text msg={{ key: "ask.features.none" }} role="callout" tone="secondary" as="p" />
  {:else}
    <Text msg={{ key: "ask.features.count", params: { count: all } }} role="label" tone="secondary" as="p" numeric />
    <ul class="rows">
      {#each shown as item (item.id)}
        <li class="row" data-highlight={item.id === highlight || undefined}>
          <Text msg={item.name} role="callout" />
          {#if item.distanceMetres !== undefined}
            <Text msg={{ key: "ask.features.distance", params: { distance: distance(item.distanceMetres) } }} role="caption" tone="secondary" numeric />
          {/if}
        </li>
      {/each}
    </ul>
    {#if more > 0}
      <Text msg={{ key: "ask.features.more", params: { count: more } }} role="caption" tone="secondary" as="p" numeric />
    {/if}
  {/if}
  {#if onShowOnMap !== undefined && all > 0}
    <Button label={{ key: "ask.features.showOnMap" }} icon="ui.locationPin" variant="tertiary" onPress={() => onShowOnMap()} />
  {/if}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-100);
  }

  .rows {
    inline-size: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--wp-space-300);
    padding-block: var(--wp-space-100);
    border-block-end: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .row[data-highlight] {
    border-inline-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
    padding-inline-start: var(--wp-space-200);
    font-weight: 700;
  }
</style>
