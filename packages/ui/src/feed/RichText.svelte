<!--
  Renders the markdown tree of a message (03 §6.2): bold, italic, strike,
  code, links, lists and line breaks. It draws elements from the validated
  tree the server made and never takes raw text or HTML. A link with a scheme
  other than http, https or mailto is drawn as plain text, as a second check
  on data from the network.

  Text is user text: each block sets its own direction (`dir="auto"`), so a
  line in Arabic reads right to left inside an English feed.
-->
<script lang="ts">
  import type { RichBlock, RichInline } from "./feed.ts";
  import { isExternal, safeHref } from "./rich.ts";

  interface Props {
    blocks: readonly RichBlock[];
  }

  const { blocks }: Props = $props();
</script>

{#snippet inlines(nodes: readonly RichInline[])}
  {#each nodes as node, i (i)}
    {#if node.t === "text"}{node.v}{:else if node.t === "br"}<br />{:else if node.t === "code"}<code>{node.v}</code>{:else if node.t === "strong"}<strong>{@render inlines(node.c)}</strong>{:else if node.t === "em"}<em>{@render inlines(node.c)}</em>{:else if node.t === "strike"}<s>{@render inlines(node.c)}</s>{:else if node.t === "link"}{#if safeHref(node.href) === undefined}{@render inlines(node.c)}{:else}<a
          href={safeHref(node.href)}
          target={isExternal(node.href) ? "_blank" : undefined}
          rel="noopener noreferrer nofollow ugc"
        >{@render inlines(node.c)}</a>{/if}{/if}
  {/each}
{/snippet}

<div class="rich">
  {#each blocks as block, i (i)}
    {#if block.t === "p"}
      <p dir="auto">{@render inlines(block.c)}</p>
    {:else if block.t === "ul"}
      <ul>
        {#each block.items as item, j (j)}
          <li dir="auto">{@render inlines(item)}</li>
        {/each}
      </ul>
    {:else}
      <ol>
        {#each block.items as item, j (j)}
          <li dir="auto">{@render inlines(item)}</li>
        {/each}
      </ol>
    {/if}
  {/each}
</div>

<style>
  .rich {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    font-family: var(--wp-type-body-family);
    font-size: var(--wp-type-body-size);
    line-height: var(--wp-type-body-line);
    color: inherit;
  }

  p,
  ul,
  ol {
    margin: 0;
    unicode-bidi: plaintext;
  }

  p + p,
  p + ul,
  p + ol,
  ul + p,
  ol + p,
  ul + ul,
  ol + ol,
  ul + ol,
  ol + ul {
    margin-block-start: var(--wp-space-100);
  }

  ul,
  ol {
    padding-inline-start: var(--wp-space-500);
  }

  s {
    text-decoration: line-through;
  }

  code {
    padding-inline: var(--wp-space-050);
    border-radius: var(--wp-radius-xs);
    background: color-mix(in srgb, currentColor 12%, transparent);
    font-family: var(--wp-type-code-family);
    font-size: 0.92em;
    overflow-wrap: anywhere;
  }

  a {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 0.15em;
    border-radius: var(--wp-radius-xs);
  }

  a:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }
</style>
