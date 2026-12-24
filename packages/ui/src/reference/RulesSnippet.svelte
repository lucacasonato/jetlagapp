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
  import Heading from "../foundations/Heading.svelte";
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

<article class="rules" data-units={units}>
  <Heading msg={title} level={level} />
  <Stack gap="300">
    {#each blocks as block, index (index)}
      {#if block.type === "heading"}
        <Heading msg={block.text} level={blockLevel} />
      {:else if block.type === "p"}
        <Text msg={block.text} role="body" as="p" />
      {:else}
        <svelte:element this={block.ordered === true ? "ol" : "ul"} class="list">
          {#each block.items as item, position (position)}
            <li><Text msg={item} role="body" /></li>
          {/each}
        </svelte:element>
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
</style>
