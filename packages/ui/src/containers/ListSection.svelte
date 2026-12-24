<!--
  A group of rows with an optional header and footer (04 §5.3). The header
  is a heading that names the group. `inset` draws the rows as one rounded
  block, the iOS inset-grouped style; Android and the web default to rows
  that run edge to edge, and `inset` can still be set.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    header?: TextContent | undefined;
    footer?: TextContent | undefined;
    /** Default: on in the iOS look. */
    inset?: boolean | undefined;
    children: Snippet;
  }

  const { header, footer, inset, children }: Props = $props();

  const theme = getThemeContext();
  const uid = $props.id();
  const headerId = `${uid}-header`;
  const grouped = $derived(inset ?? theme.look === "ios");
</script>

<li class="section" data-look={theme.look}>
  {#if header !== undefined}
    <div class="header">
      <Text msg={header} role="footnote" tone="secondary" as="h3" id={headerId} uppercase={false} />
    </div>
  {/if}
  <ul
    class="rows"
    data-inset={grouped || undefined}
    aria-labelledby={header === undefined ? undefined : headerId}
  >
    {@render children()}
  </ul>
  {#if footer !== undefined}
    <div class="footer">
      <Text msg={footer} role="footnote" tone="secondary" as="p" />
    </div>
  {/if}
</li>

<style>
  .section {
    margin-block-end: var(--wp-space-400);
    list-style: none;
  }

  .header,
  .footer {
    padding-inline: var(--wp-space-400);
  }

  .header {
    padding-block: var(--wp-space-200) var(--wp-space-100);
  }

  .footer {
    padding-block: var(--wp-space-100) var(--wp-space-200);
  }

  .rows {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .rows[data-inset] {
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }
</style>
