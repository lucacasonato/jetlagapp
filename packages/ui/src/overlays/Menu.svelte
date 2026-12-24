<!--
  A list of actions anchored to a button (04 §5.3). It follows the ARIA menu
  pattern: focus lands on the first item, the arrow keys, Home and End move
  through the items, typing a letter jumps to the next item that starts with
  it, Enter and Space choose, Escape and Tab close it and focus returns to the
  anchor. Items can have an icon, be destructive (shown with the danger tone
  and a text label, never colour alone) and be disabled (still reachable, so
  the reader can say it is unavailable). `checked` makes an item a checkbox.
  Groups have an optional label; dividers separate sections.

  Items are data, so the same list can be given to the native menu through the
  bridge on iOS and Android (03 §3.5).
-->
<script lang="ts">
  import type { TextContent } from "../msg.ts";
  import type { ItemRow, MenuEntry, MenuItem, Row } from "./menu.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { pixels, trackPosition } from "./anchored.ts";
  import Overlay from "./Overlay.svelte";
  import { parsePlacement, type Side } from "./position.ts";
  import { typeaheadIndex } from "./typeahead.ts";

  interface Props {
    open?: boolean;
    anchor: HTMLElement | undefined;
    /** Names the menu for assistive technology. */
    label: TextContent;
    items: readonly MenuEntry[];
    placement?: string;
    onSelect?: ((id: string) => void) | undefined;
    onDismiss?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    anchor,
    label,
    items,
    placement = "bottom-start",
    onSelect,
    onDismiss,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const base = $props.id();

  const DISTANCE = 4;
  const CLEARANCE = 8;
  /** How long typed letters count as one search. */
  const TYPEAHEAD_RESET = 700;

  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    let index = 0;
    let groups = 0;
    for (const entry of items) {
      if (entry.kind === "divider") {
        out.push({ type: "divider" });
      } else if (entry.kind === "group") {
        const id = `${base}-group-${groups++}`;
        const items = entry.items.map((item) => ({ item, index: index++ }));
        out.push({ type: "group", id, label: entry.label, items });
      } else {
        out.push({ type: "item", item: entry, index: index++ });
      }
    }
    return out;
  });
  const flat = $derived(
    rows.flatMap((row) =>
      row.type === "item"
        ? [row.item]
        : row.type === "group"
        ? row.items.map((entry) => entry.item)
        : []
    ),
  );

  let panel = $state<HTMLElement>();
  let position = $state<{ x: number; y: number; side: Side }>();
  let active = $state(0);
  let buffer = "";
  let bufferTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    if (!open || !panel || !anchor) return;
    return trackPosition({
      anchor,
      floating: panel,
      placement: parsePlacement(placement),
      rtl: theme.dir === "rtl",
      distance: DISTANCE,
      clearance: CLEARANCE,
      onPosition: (result) => (position = result),
    });
  });

  $effect(() => {
    if (open) active = 0;
  });

  function itemElements(): HTMLElement[] {
    return Array.from(
      panel?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? [],
    );
  }

  function focusItem(index: number): void {
    const count = flat.length;
    if (count === 0) return;
    const next = ((index % count) + count) % count;
    active = next;
    itemElements()[next]?.focus();
  }

  function dismiss(): void {
    open = false;
    onDismiss?.();
  }

  function choose(item: MenuItem): void {
    if (item.disabled === true) return;
    onSelect?.(item.id);
    dismiss();
  }

  function keydown(event: KeyboardEvent): void {
    switch (event.key) {
      case "ArrowDown":
        focusItem(active + 1);
        break;
      case "ArrowUp":
        focusItem(active - 1);
        break;
      case "Home":
        focusItem(0);
        break;
      case "End":
        focusItem(flat.length - 1);
        break;
      case "Tab":
        dismiss();
        break;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        if (event.key === " " && buffer === "") return;
        buffer += event.key;
        clearTimeout(bufferTimer);
        bufferTimer = setTimeout(() => (buffer = ""), TYPEAHEAD_RESET);
        const labels = flat.map((item) =>
          item.disabled === true ? undefined : messages.resolve(item.label)
        );
        const found = typeaheadIndex(labels, active, buffer, messages.locale);
        if (found >= 0) focusItem(found);
      }
    }
    event.preventDefault();
  }
</script>

{#snippet itemButton(row: ItemRow)}
  <button
    type="button"
    class="item"
    role={row.item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
    aria-checked={row.item.checked}
    aria-disabled={row.item.disabled === true ? "true" : undefined}
    data-menu-item
    data-destructive={row.item.destructive === true ? "" : undefined}
    tabindex={row.index === active ? 0 : -1}
    onclick={() => choose(row.item)}
    onfocus={() => (active = row.index)}
  >
    <span class="lead">
      {#if row.item.checked === true}
        <Icon name="ui.check" size="md" />
      {:else if row.item.icon !== undefined}
        <Icon name={row.item.icon} size="md" />
      {/if}
    </span>
    <Text msg={row.item.label} role="body" tone="inherit" />
  </button>
{/snippet}

<Overlay
  {open}
  tier="popup"
  onEscape={dismiss}
  onOutsidePress={dismiss}
  inside={() => [anchor]}
>
  {#snippet content(state)}
    <!-- The menu pattern handles keys on the menu. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="menu"
      bind:this={panel}
      role="menu"
      aria-label={messages.resolve(label)}
      data-overlay-panel
      data-look={theme.look}
      data-state={state.closing ? "closing" : "open"}
      data-placed={position !== undefined}
      tabindex="-1"
      style:--wp-float-x={position === undefined ? undefined : pixels(position.x)}
      style:--wp-float-y={position === undefined ? undefined : pixels(position.y)}
      onkeydown={keydown}
    >
      {#each rows as row, at (at)}
        {#if row.type === "divider"}
          <div class="divider" role="separator"></div>
        {:else if row.type === "group"}
          <div
            role="group"
            aria-labelledby={row.label === undefined ? undefined : row.id}
          >
            {#if row.label !== undefined}
              <div class="group-label" id={row.id}>
                <Text msg={row.label} role="caption" tone="secondary" />
              </div>
            {/if}
            {#each row.items as entry (entry.index)}
              {@render itemButton(entry)}
            {/each}
          </div>
        {:else}
          {@render itemButton(row)}
        {/if}
      {/each}
    </div>
  {/snippet}
</Overlay>

<style>
  .menu {
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-float-x, 0) var(--wp-float-y, 0);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-inline-size: 12rem;
    max-inline-size: min(20rem, 100%);
    max-block-size: 100%;
    overflow-y: auto;
    padding-block: var(--wp-space-100);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-3-shadow);
    outline: none;
    pointer-events: auto;
    animation: menu-in var(--wp-motion-duration-fast) var(--wp-motion-easing-out) both;
  }

  .menu[data-placed="false"] {
    /* Not visibility: hidden, which would stop it taking focus on open. */
    opacity: 0;
    pointer-events: none;
  }

  .menu[data-state="closing"] {
    animation: menu-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  :global([data-theme="sunlight"]) .menu {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .menu[data-look="ios"] {
    border-radius: var(--wp-radius-xl);
  }

  .menu[data-look="android"] {
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .item {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-300) var(--wp-space-500);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .item:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
    background: color-mix(in srgb, currentColor 8%, transparent);
  }

  @media (hover: hover) {
    .item:hover:not([aria-disabled="true"]) {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
  }

  .item[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .item[data-destructive] {
    color: var(--wp-sys-status-danger-fg);
  }

  .lead {
    display: inline-flex;
    inline-size: var(--wp-size-icon-md);
    flex: none;
  }

  .group-label {
    padding-block: var(--wp-space-200) var(--wp-space-100);
    padding-inline: var(--wp-space-300);
  }

  .divider {
    block-size: 1px;
    margin-block: var(--wp-space-100);
    background: var(--wp-sys-border-subtle);
  }

  @keyframes menu-in {
    from {
      opacity: 0;
    }
  }

  @keyframes menu-out {
    to {
      opacity: 0;
    }
  }
</style>
