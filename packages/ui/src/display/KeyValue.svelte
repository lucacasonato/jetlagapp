<!--
  Pairs of a name and a value (04 §5.3): settings summaries and score
  breakdown rows. It is a real description list, so a screen reader announces
  each pair as a name and its value. `inline` puts the value at the end of the
  row, `stacked` puts it under the name, and a row wraps when the text does
  not fit, so large text never clips.
-->
<script lang="ts">
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    items: readonly {
      readonly key: TextContent;
      readonly value: TextContent;
      /** Tabular figures, for numbers and times. */
      readonly numeric?: boolean;
    }[];
    layout?: "inline" | "stacked";
  }

  const { items, layout = "inline" }: Props = $props();
</script>

<dl class="pairs" data-layout={layout}>
  {#each items as item, index (index)}
    <div class="pair">
      <dt><Text msg={item.key} role="callout" tone="secondary" /></dt>
      <dd><Text msg={item.value} role="bodyStrong" numeric={item.numeric ?? false} /></dd>
    </div>
  {/each}
</dl>

<style>
  .pairs {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
  }

  .pair {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    column-gap: var(--wp-space-400);
  }

  [data-layout="stacked"] .pair {
    flex-direction: column;
    align-items: flex-start;
  }

  dt,
  dd {
    margin: 0;
    min-inline-size: 0;
  }

  dd {
    text-align: end;
  }

  [data-layout="stacked"] dd {
    text-align: start;
  }
</style>
