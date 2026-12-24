<!--
  The side navigation for wide windows (04 §3.5, §5.3). `variant="full"` is a
  column of rows with icon and label (the web and iPad look). `variant="rail"`
  is the narrow Material navigation rail: icon over label, for medium windows
  and the Android look. Same items as `TabBar`. A `header` snippet puts a
  brand or title above the items.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import NavButton from "./NavButton.svelte";
  import type { NavItem } from "./types.ts";

  interface Props {
    items: readonly NavItem[];
    value?: string | undefined;
    variant?: "full" | "rail";
    /** Names the landmark. Default: "Main navigation". */
    label?: TextContent | undefined;
    header?: Snippet | undefined;
    onChange?: ((id: string) => void) | undefined;
    onReselect?: ((id: string) => void) | undefined;
  }

  const {
    items,
    value,
    variant = "full",
    label,
    header,
    onChange,
    onReselect,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const selected = $derived(
    items.some((item) => item.id === value) ? value : items[0]?.id,
  );

  function press(id: string): void {
    if (id === selected) onReselect?.(id);
    else onChange?.(id);
  }
</script>

<nav
  class="side"
  data-look={theme.look}
  data-variant={variant}
  aria-label={messages.resolve(label ?? messages.ui.mainNavigation)}
>
  {#if header !== undefined}
    <div class="header">{@render header()}</div>
  {/if}
  <ul class="list">
    {#each items as item (item.id)}
      <li class="slot">
        <NavButton
          {item}
          selected={item.id === selected}
          shape={variant === "rail" ? "m3" : "row"}
          onPress={() => press(item.id)}
        />
      </li>
    {/each}
  </ul>
</nav>

<style>
  .side {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: 0;
    overflow-y: auto;
    padding-block-start: max(var(--wp-space-400), var(--wp-inset-top, env(safe-area-inset-top, 0px)));
    padding-block-end: max(var(--wp-space-400), var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)));
    padding-inline-start: max(var(--wp-space-300), var(--wp-inset-start, env(safe-area-inset-left, 0px)));
    padding-inline-end: var(--wp-space-300);
    background: var(--wp-sys-surface-raised);
    border-inline-end: 1px solid var(--wp-sys-border-subtle);
  }

  .side[data-variant="full"] {
    inline-size: 15rem;
  }

  .side[data-variant="rail"] {
    inline-size: 5.5rem;
    align-items: stretch;
  }

  .header {
    padding-inline: var(--wp-space-300);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .slot {
    display: flex;
  }

  .side[data-variant="rail"] .list {
    gap: var(--wp-space-300);
  }
</style>
