<!--
  A set of disclosures (04 §5.3), for rule details and curse clarifications.
  By default opening one closes the others; `multiple` lets several stay open.
  The content of each item comes from the `panel` snippet, which gets the
  item's id.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { TextContent } from "../msg.ts";
  import Disclosure from "./Disclosure.svelte";
  import Divider from "./Divider.svelte";

  interface Props {
    items: readonly { readonly id: string; readonly title: TextContent }[];
    /** Ids of the open items. */
    expanded?: readonly string[];
    multiple?: boolean;
    level?: 2 | 3 | 4;
    panel: Snippet<[string]>;
  }

  let {
    items,
    expanded = $bindable([]),
    multiple = false,
    level = 3,
    panel,
  }: Props = $props();

  function setOpen(id: string, open: boolean): void {
    if (open) expanded = multiple ? [...expanded, id] : [id];
    else expanded = expanded.filter((other) => other !== id);
  }
</script>

<div class="accordion">
  {#each items as item, index (item.id)}
    {#if index > 0}<Divider inset />{/if}
    <Disclosure
      title={item.title}
      {level}
      expanded={expanded.includes(item.id)}
      onToggle={(open) => setOpen(item.id, open)}
    >
      {@render panel(item.id)}
    </Disclosure>
  {/each}
</div>
