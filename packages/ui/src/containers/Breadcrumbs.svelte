<!--
  Where you are in a hierarchy, for the web (map editor, settings) (04 §5.3).
  A `nav` landmark with an ordered list; the last item is the current page
  (`aria-current="page"`) and is not a link. Items with `href` are links
  and items with only `onPress` are buttons, so single-page navigation works
  without a page load.

  In a narrow container the trail collapses to one back control to the parent,
  drawn per look: iOS a chevron and the parent's title in the accent colour,
  Android and web the top-bar arrow and the title.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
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
  const theme = getThemeContext();
  const parent = $derived(items.length > 1 ? items[items.length - 2] : undefined);

  function activate(event: MouseEvent, onPress: (() => void) | undefined): void {
    if (onPress === undefined) return;
    event.preventDefault();
    onPress();
  }
</script>

{#snippet backContent(label: TextContent)}
  <StateLayer look={theme.look} ios="dim" focus />
  <Icon name={theme.look === "ios" ? "nav.back" : "nav.backArrow"} size="md" />
  <Text msg={label} role="body" tone="inherit" />
{/snippet}

{#snippet crumb(item: Props["items"][number], index: number)}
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
{/snippet}

<nav class="crumbs" data-look={theme.look} aria-label={messages.resolve(messages.ui.breadcrumbs)}>
  <ol class="trail">
    {#each items as item, index (item.id)}
      <li class="crumb" data-parent={item === parent || undefined}>
        {@render crumb(item, index)}
        {#if item === parent}
          <!-- Shown instead of the link in a narrow container. -->
          {#if item.href !== undefined}
            <a class="back-control" href={item.href} onclick={(event) => activate(event, item.onPress)}>
              {@render backContent(item.label)}
            </a>
          {:else}
            <button type="button" class="back-control" onclick={item.onPress}>
              {@render backContent(item.label)}
            </button>
          {/if}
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
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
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

  .back-control {
    position: relative;
    display: none;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-inline: var(--wp-space-200) var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: transparent;
    color: var(--wp-sys-text-primary);
    font: inherit;
    text-decoration: none;
    cursor: pointer;
    isolation: isolate;
    -webkit-tap-highlight-color: transparent;
  }

  .crumbs[data-look="ios"] .back-control {
    padding-inline-start: var(--wp-space-100);
    color: var(--wp-accent);
  }

  .back-control:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  /* Narrow: only the parent, as a back control. */
  @container (max-width: 30rem) {
    .crumb:not([data-parent]),
    .crumb[data-parent] .link,
    .crumb[data-parent] .separator {
      display: none;
    }

    .crumb[data-parent] .back-control {
      display: inline-flex;
    }
  }
</style>
