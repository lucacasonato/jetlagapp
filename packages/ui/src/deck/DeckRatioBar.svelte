<!--
  The mix of a deck: time bonuses, powerups and curses against the 50 / 25 / 25
  the rules recommend (01 §5.6). The bar is a picture. The legend under it is
  the information: each share is a count and a percent with its name and its
  target, so no colour has to be told apart. Ticks across the bar mark where the
  aim ends, and a share five points or more from its aim is in the warning tone.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { DeckBucketModel } from "./deck.ts";

  interface Props {
    buckets: readonly DeckBucketModel[];
    total: number;
    /** No targets in the legend: for a summary line. */
    compact?: boolean;
  }

  const { buckets, total, compact = false }: Props = $props();

  const messages = getMessagesContext();
  // Where each target ends, from the start of the bar.
  const ticks = $derived(
    buckets.slice(0, -1).reduce<number[]>(
      (found, bucket) => [...found, (found.at(-1) ?? 0) + bucket.target],
      [],
    ),
  );
  /** Five points or more from the aim. The target is text beside it, so tone is not the only signal. */
  const off = (bucket: DeckBucketModel): boolean => total > 0 && Math.abs(bucket.percent - bucket.target) >= 5;
  const label = { key: "rooms.deck.ratio.label" };
  const totalText = $derived({ key: "rooms.deck.ratio.total", params: { count: total } });
</script>

<div class="ratio" role="group" aria-label={messages.resolve(label)} data-compact={compact || undefined}>
  <div class="track" aria-hidden="true">
    <div class="bar" data-empty={total === 0 || undefined}>
      {#each buckets as bucket (bucket.id)}
        <span class="segment" data-bucket={bucket.id} style:--deck-share={bucket.count}></span>
      {/each}
    </div>
    <!-- The aim: where the time bonuses should end, and where the powerups should. -->
    {#each ticks as tick (tick)}
      <span class="tick" style:--deck-tick={`${tick}%`}></span>
    {/each}
  </div>
  <ul class="legend">
    {#each buckets as bucket (bucket.id)}
      <li class="item" data-bucket={bucket.id}>
        <span class="swatch" aria-hidden="true"></span>
        <Text msg={bucket.label} role="callout" />
        <Text
          msg={{ key: "rooms.deck.ratio.value", params: { count: bucket.count, percent: bucket.percent } }}
          role="bodyStrong"
          tone={off(bucket) ? "warning" : "primary"}
          numeric
        />
        {#if !compact}
          <Text msg={{ key: "rooms.deck.ratio.target", params: { target: bucket.target } }} role="caption" tone="secondary" />
        {/if}
      </li>
    {/each}
  </ul>
  {#if !compact}
    <Text msg={totalText} role="footnote" tone="secondary" numeric />
  {/if}
</div>

<style>
  .ratio {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .track {
    position: relative;
    padding-block: var(--wp-space-100);
  }

  .bar {
    display: flex;
    block-size: var(--wp-space-300);
    overflow: hidden;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
  }

  .ratio[data-compact] .bar {
    block-size: var(--wp-space-200);
  }

  .segment {
    flex-grow: var(--deck-share);
    flex-basis: 0;
    flex-shrink: 0;
    min-inline-size: 0;
    transition: flex-grow var(--wp-motion-duration-base) var(--wp-motion-easing-out);
  }

  .segment[data-bucket="timeBonus"],
  .swatch {
    background: var(--wp-accent-solid);
  }

  .segment[data-bucket="powerup"] {
    background: var(--wp-sys-status-info-fg);
  }

  .segment[data-bucket="curse"] {
    background: var(--wp-sys-status-danger-fg);
  }

  /* Where an aim ends: a mark that stands out of the bar above and below. */
  .tick {
    position: absolute;
    inset-block: 0;
    inset-inline-start: var(--deck-tick);
    inline-size: 2px;
    border-radius: 1px;
    background: var(--wp-sys-text-primary);
    transform: translateX(-50%);
  }

  .tick:dir(rtl) {
    transform: translateX(50%);
  }

  .legend {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: baseline;
    column-gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .ratio[data-compact] .item {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .swatch {
    inline-size: var(--wp-space-200);
    block-size: var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
  }

  .item[data-bucket="powerup"] .swatch {
    background: var(--wp-sys-status-info-fg);
  }

  .item[data-bucket="curse"] .swatch {
    background: var(--wp-sys-status-danger-fg);
  }
</style>
