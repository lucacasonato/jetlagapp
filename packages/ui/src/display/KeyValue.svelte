<!--
  Pairs of a name and a value (04 §5.3): settings summaries and score
  breakdown rows. It is a real description list, so a screen reader announces
  each pair as a name and its value. `inline` puts the value at the end of the
  row, `stacked` puts it under the name, and a row wraps when the text does
  not fit, so large text never clips.

  The list is at most 36 rem wide, so on a wide screen a name and its value
  stay close enough to read as one row. Rows are separated by a hairline.
  iOS shows the value in grey, regular weight, as Settings does; Android and
  web show the name quiet and the value strong.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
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

  const look = useLook();
  const ios = $derived(look.value === "ios");
</script>

<dl class="pairs" data-layout={layout} data-look={look.value}>
  {#each items as item, index (index)}
    <div class="pair">
      <dt>
        <Text msg={item.key} role={ios ? "body" : "callout"} tone={ios ? "primary" : "secondary"} />
      </dt>
      <dd>
        <Text
          msg={item.value}
          role={ios ? "body" : "bodyStrong"}
          tone={ios ? "secondary" : "primary"}
          numeric={item.numeric ?? false}
        />
      </dd>
    </div>
  {/each}
</dl>

<style>
  .pairs {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    max-inline-size: 36rem;
    margin: 0;
  }

  .pair {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    column-gap: var(--wp-space-400);
    row-gap: var(--wp-space-050);
    padding-block: var(--wp-space-200);
    border-block-end: 1px solid color-mix(in srgb, var(--wp-sys-text-primary) 12%, transparent);
  }

  .pair:first-child {
    padding-block-start: 0;
  }

  .pair:last-child {
    padding-block-end: 0;
    border-block-end: 0;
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
