<!--
  Where you are in a hierarchy, for the web (map editor, settings) (04 §5.3).
  A `nav` landmark with an ordered list; the last item is the current page
  (`aria-current="page"`) and is not a link. Items with `href` are links
  and items with only `onPress` are buttons, so single-page navigation works
  without a page load.

  In a narrow container the trail collapses to one back link to the parent.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    items: readonly {
      readonly id: string;
      readonly label: TextContent;
      readonly href?: string;
      readonly onPress?: () => void;
    }[];
  }

  const { items }: Props = $props();

  const messages = getMessagesContext();
  const parent = $derived(items.length > 1 ? items[items.length - 2] : undefined);

  function activate(event: MouseEvent, onPress: (() => void) | undefined): void {
    if (onPress === undefined) return;
    event.preventDefault();
    onPress();
  }
</script>

<nav class="crumbs" aria-label={messages.resolve(messages.ui.breadcrumbs)}>
  <ol class="trail">
    {#each items as item, index (item.id)}
      <li class="crumb" data-parent={item === parent || undefined}>
        {#if index === items.length - 1}
          <span class="current" aria-current="page"><Text msg={item.label} role="callout" tone="inherit" /></span>
        {:else if item.href !== undefined}
          <a class="link" href={item.href} onclick={(event) => activate(event, item.onPress)}>
            <Text msg={item.label} role="callout" tone="inherit" />
          </a>
        {:else}
          <button type="button" class="link" onclick={item.onPress}>
            <Text msg={item.label} role="callout" tone="inherit" />
          </button>
        {/if}
        {#if index !== items.length - 1}
          <span class="separator"><Icon name="ui.chevronRight" size="sm" /></span>
        {/if}
      </li>
    {/each}
  </ol>
</nav>

<style>
  .crumbs {
    container-type: inline-size;
  }

  .trail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .crumb {
    display: inline-flex;
    align-items: center;
    min-inline-size: 0;
  }

  .link,
  .current {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-100);
    margin: 0;
    border: 0;
    background: transparent;
    font: inherit;
    text-decoration: none;
  }

  .link {
    color: var(--wp-accent);
    text-decoration: underline;
    cursor: pointer;
  }

  .link:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .current {
    color: var(--wp-sys-text-primary);
    font-weight: 700;
  }

  .separator {
    display: inline-flex;
    color: var(--wp-sys-text-tertiary);
  }

  /* Narrow: only the parent, as a back link. */
  @container (max-width: 30rem) {
    .crumb:not([data-parent]) {
      display: none;
    }

    .crumb[data-parent] .separator {
      display: none;
    }

    .crumb[data-parent] .link::before {
      content: "‹";
      margin-inline-end: var(--wp-space-100);
    }

    .crumb[data-parent] .link:dir(rtl)::before {
      content: "›";
    }
  }
</style>
