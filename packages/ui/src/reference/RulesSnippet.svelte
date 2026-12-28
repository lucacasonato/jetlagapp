<!--
  Rule text for a sheet or a page (04 §5.3): a title and the blocks of an
  article, with the headings kept as headings. Bold, italic and the other
  markup in the messages are drawn by `Text`.

  Inside a game, values read in the game's units. Pass `units` to show the
  rules in the other system (the rules reference outside a game, 04 §4.6);
  without it the surrounding context applies. Sizes need no prop: the content
  loader binds them into the messages (01 §0.6).

  TODO(DS-06): draw the size and unit markup with SizePill and DynamicUnit.
-->
<script lang="ts">
  import type { UnitSystem } from "@jetlag/rules";
  import {
    getMessagesContext,
    resolveParts,
    resolveText,
    resolveUiMessages,
    setMessagesContext,
  } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Heading from "../foundations/Heading.svelte";
  import SizePill from "../game/SizePill.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import type { RulesBlock } from "./rules.ts";

  interface Props {
    title: TextContent;
    blocks: readonly RulesBlock[];
    /** Overrides the game's unit system for this snippet. */
    units?: UnitSystem | undefined;
    /** Heading level of the title. The block headings sit one below it. */
    level?: 2 | 3;
  }

  const { title, blocks, units, level = 2 }: Props = $props();

  const parent = getMessagesContext();
  const formatContext = $derived(
    units === undefined ? parent.formatContext : { ...parent.formatContext, units },
  );
  const ui = $derived(resolveUiMessages(parent.catalog, formatContext));

  // Text below this component is formatted with the chosen units.
  setMessagesContext({
    get catalog() {
      return parent.catalog;
    },
    get locale() {
      return parent.locale;
    },
    get dir() {
      return parent.dir;
    },
    get formatContext() {
      return formatContext;
    },
    get ui() {
      return ui;
    },
    resolve: (text) => resolveText(parent.catalog, text, formatContext),
    resolveParts: (text) => resolveParts(parent.catalog, text, formatContext),
  });

  const blockLevel = $derived(level === 2 ? 3 : 4);
</script>

<!-- Reading text: it stays selectable in an installed app. -->
<article class="rules wp-selectable" data-units={units}>
  <Heading msg={title} level={level} />
  <Stack gap="300">
    {#each blocks as block, index (index)}
      {#if block.type === "heading"}
        <Heading msg={block.text} level={blockLevel} />
      {:else if block.type === "p"}
        <Text msg={block.text} role="body" as="p" />
      {:else if block.type === "list"}
        <svelte:element this={block.ordered === true ? "ol" : "ul"} class="list">
          {#each block.items as item, position (position)}
            <li><Text msg={item} role="body" /></li>
          {/each}
        </svelte:element>
      {:else if block.type === "table"}
        <div class="scroll">
          <table class="table">
            {#if block.head !== undefined}
              <thead>
                <tr>
                  {#each block.head as heading, column (column)}
                    <th scope="col"><Text msg={heading} role="label" tone="secondary" /></th>
                  {/each}
                </tr>
              </thead>
            {/if}
            <tbody>
              {#each block.rows as row, position (position)}
                <tr>
                  {#each row as cell, column (column)}
                    {#if column === 0 && block.head === undefined}
                      <th scope="row">
                        {#if cell.type === "size"}
                          <SizePill size={cell.size} display="short" />
                        {:else}
                          <Text msg={cell.text} role="bodyStrong" />
                        {/if}
                      </th>
                    {:else}
                      <td>
                        {#if cell.type === "size"}
                          <SizePill size={cell.size} display="short" />
                        {:else}
                          <Text msg={cell.text} role="body" />
                        {/if}
                      </td>
                    {/if}
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else if block.type === "image"}
        <img class="image" src={block.src} alt={parent.resolve(block.alt)} loading="lazy" />
      {:else if block.type === "quote"}
        <blockquote class="quote">
          {#each block.items as item, position (position)}
            <Text msg={item} role="body" as="p" />
          {/each}
        </blockquote>
      {:else}
        <div class="callout" role="note">
          <span class="callout-icon"><Icon name="ui.info" size="md" /></span>
          <Text msg={block.text} role="callout" tone="inherit" as="p" />
        </div>
      {/if}
    {/each}
  </Stack>
</article>

<style>
  .rules {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    color: var(--wp-sys-text-primary);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding-inline-start: var(--wp-space-500);
  }

  .scroll {
    overflow-x: auto;
  }

  .table {
    inline-size: 100%;
    border-collapse: collapse;
  }

  .table th,
  .table td {
    padding: var(--wp-space-200) var(--wp-space-300);
    border-block-end: 1px solid var(--wp-sys-border-subtle);
    text-align: start;
    vertical-align: top;
  }

  .image {
    display: block;
    max-inline-size: min(100%, 28rem);
    block-size: auto;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-card-face-field);
  }

  /* The note in body weight, with the tone of an info banner. */
  .callout {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-300);
    padding: var(--wp-space-300) var(--wp-space-400);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .callout-icon {
    display: inline-flex;
    flex: none;
    padding-block-start: var(--wp-space-050);
  }

  .quote {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding-inline-start: var(--wp-space-300);
    border-inline-start: 3px solid var(--wp-sys-border-default);
    white-space: pre-line;
  }
</style>
