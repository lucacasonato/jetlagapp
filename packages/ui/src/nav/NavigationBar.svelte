<!--
  The Material 3 bottom navigation bar (04 §3.5, §5.3), for the Android look:
  a flat bar that reaches the screen edges, a pill behind the icon of the
  selected item, labels always shown, three to five items. It has the same
  props as `TabBar`, and draws itself on every platform (Android has no native
  bar). It gets out of the way of an on-screen keyboard, and pads for the
  gesture-navigation inset.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import { watchKeyboard } from "./keyboard.ts";
  import NavButton from "./NavButton.svelte";
  import type { NavItem } from "./types.ts";

  interface Props {
    items: readonly NavItem[];
    value?: string | undefined;
    /** Names the landmark. Default: "Main navigation". */
    label?: TextContent | undefined;
    onChange?: ((id: string) => void) | undefined;
    /** The selected item was pressed again. */
    onReselect?: ((id: string) => void) | undefined;
  }

  const { items, value, label, onChange, onReselect }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const selected = $derived(
    items.some((item) => item.id === value) ? value : items[0]?.id,
  );
  let keyboardOpen = $state(false);

  $effect(() =>
    watchKeyboard((open) => {
      keyboardOpen = open;
    })
  );

  function press(id: string): void {
    if (id === selected) onReselect?.(id);
    else onChange?.(id);
  }
</script>

{#if !keyboardOpen}
  <nav
    class="bar"
    data-look={theme.look}
    aria-label={messages.resolve(label ?? messages.ui.mainNavigation)}
  >
    <ul class="list">
      {#each items as item (item.id)}
        <li class="slot">
          <NavButton
            {item}
            selected={item.id === selected}
            shape="m3"
            onPress={() => press(item.id)}
          />
        </li>
      {/each}
    </ul>
  </nav>
{/if}

<style>
  .bar {
    flex: none;
    box-sizing: border-box;
    padding-inline: var(--wp-space-200);
    padding-block-start: var(--wp-space-200);
    padding-block-end: max(
      var(--wp-space-200),
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px))
    );
    background: var(--wp-sys-surface-raised);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .list {
    display: flex;
    gap: var(--wp-space-100);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .slot {
    display: flex;
    flex: 1;
    min-inline-size: 0;
  }
</style>
