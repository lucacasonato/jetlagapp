<!--
  Sections of one page (04 §5.3), such as Hand and Discard. It follows the
  ARIA tabs pattern: a `tablist` of tabs with one in the tab order, the arrow
  keys (mirrored in right-to-left text), Home and End move and select, and
  the selected tab controls a `tabpanel`. The selected tab is marked by
  weight and an indicator as well as colour.

  Give the content of each section in `panel`, which gets the selected id.
  Without `panel` the tabs only report the choice, and the page shows the
  content itself.

  iOS look: a segmented pill. Android and web: an underline indicator;
  `primary` has the stronger one.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Badge from "../display/Badge.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    items: readonly {
      readonly id: string;
      readonly label: TextContent;
      readonly icon?: IconName;
      readonly badge?: number;
    }[];
    value?: string | undefined;
    variant?: "primary" | "secondary";
    /** Names the group of tabs. */
    label?: TextContent | undefined;
    panel?: Snippet<[string]> | undefined;
    onChange?: ((id: string) => void) | undefined;
  }

  let {
    items,
    value = $bindable(),
    variant = "primary",
    label,
    panel,
    onChange,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const base = $props.id();

  const selected = $derived(
    items.some((item) => item.id === value) ? value : items[0]?.id,
  );
  let tabs = $state<HTMLElement>();

  function select(id: string): void {
    value = id;
    onChange?.(id);
  }

  function keydown(event: KeyboardEvent): void {
    const index = items.findIndex((item) => item.id === selected);
    const forward = theme.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = theme.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next: number;
    if (event.key === forward) next = (index + 1) % items.length;
    else if (event.key === backward) next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[next];
    if (target === undefined) return;
    select(target.id);
    tabs?.querySelectorAll<HTMLElement>("[role='tab']")[next]?.focus();
  }
</script>

<div class="tabs" data-variant={variant} data-look={theme.look}>
  <!-- The tab pattern handles arrow keys on the list. -->
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="list"
    bind:this={tabs}
    role="tablist"
    aria-label={label === undefined ? undefined : messages.resolve(label)}
    onkeydown={keydown}
  >
    {#each items as item (item.id)}
      <button
        type="button"
        class="tab"
        role="tab"
        id={`${base}-tab-${item.id}`}
        aria-selected={item.id === selected}
        aria-controls={panel === undefined ? undefined : `${base}-panel-${item.id}`}
        tabindex={item.id === selected ? 0 : -1}
        data-selected={item.id === selected || undefined}
        onclick={() => select(item.id)}
      >
        {#if item.icon !== undefined}<Icon name={item.icon} size="md" />{/if}
        <Text msg={item.label} role={item.id === selected ? "bodyStrong" : "body"} tone="inherit" />
        {#if item.badge !== undefined}<Badge count={item.badge} />{/if}
      </button>
    {/each}
  </div>
  {#if panel !== undefined && selected !== undefined}
    <div
      class="panel"
      role="tabpanel"
      id={`${base}-panel-${selected}`}
      aria-labelledby={`${base}-tab-${selected}`}
      tabindex="0"
    >
      {@render panel(selected)}
    </div>
  {/if}
</div>

<style>
  .list {
    display: flex;
    box-sizing: border-box;
    overflow-x: auto;
    border-block-end: 1px solid var(--wp-sys-border-subtle);
  }

  .tab {
    position: relative;
    display: inline-flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-inline: var(--wp-space-400);
    padding-block: var(--wp-space-100);
    border: 0;
    background: transparent;
    color: var(--wp-sys-text-secondary);
    font: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .tab[data-selected] {
    color: var(--wp-sys-text-primary);
  }

  .tab::after {
    content: "";
    position: absolute;
    inset-inline: var(--wp-space-200);
    inset-block-end: 0;
    block-size: 0;
    border-radius: var(--wp-radius-pill) var(--wp-radius-pill) 0 0;
    background: var(--wp-accent);
  }

  .tab[data-selected]::after {
    block-size: var(--wp-space-050);
  }

  .tabs[data-variant="primary"] .tab[data-selected]::after {
    block-size: var(--wp-space-100);
  }

  .tab:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  @media (hover: hover) {
    .tab:hover {
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
  }

  /* iOS: a segmented pill. */
  .tabs[data-look="ios"] .list {
    padding: var(--wp-space-050);
    gap: var(--wp-space-050);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
  }

  .tabs[data-look="ios"] .tab {
    border-radius: var(--wp-radius-pill);
  }

  .tabs[data-look="ios"] .tab::after {
    display: none;
  }

  .tabs[data-look="ios"] .tab[data-selected] {
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-1-shadow);
  }

  .panel {
    padding-block-start: var(--wp-space-400);
    outline: none;
  }

  .panel:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-space-050);
  }
</style>
