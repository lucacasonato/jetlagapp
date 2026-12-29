<!--
  The app-level tabs along the bottom (04 §3.5, §5.3). `items` are data: an
  icon, a label (always shown) and a badge, so the same model can go to the
  native tab bar.

  `chrome="web"` draws the bar here. In the iOS look it is a floating capsule
  with a blurred material, elsewhere a flat bar. It gets out of the way of an
  on-screen keyboard. Tapping the selected tab calls `onReselect` (scroll to
  top, pop to the root) instead of `onChange`.

  `chrome="native"` is for iOS in the shell: a real `UITabBar` floats over the
  web view, driven by the router through the bridge (`toNativeTabs`). Nothing
  is drawn here. The component reserves the space the native bar covers: the
  shell sets `--wp-inset-bottom` (the bar and the home indicator) and
  `--wp-inset-duration` (the bar's own animation, and the keyboard's), and
  the placeholder follows both, so content never jumps when the bar hides or
  the keyboard comes up.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import { watchKeyboard } from "./keyboard.ts";
  import { prefersReducedMotion } from "./motion.ts";
  import NavButton from "./NavButton.svelte";
  import type { NavChrome, NavItem } from "./types.ts";

  interface Props {
    items: readonly NavItem[];
    value?: string | undefined;
    chrome?: NavChrome;
    /** Names the landmark. Default: "Main navigation". */
    label?: TextContent | undefined;
    onChange?: ((id: string) => void) | undefined;
    /** The selected tab was pressed again. */
    onReselect?: ((id: string) => void) | undefined;
  }

  const {
    items,
    value,
    chrome = "web",
    label,
    onChange,
    onReselect,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const selected = $derived(
    items.some((item) => item.id === value) ? value : items[0]?.id,
  );
  let keyboardOpen = $state(false);

  $effect(() => {
    if (chrome !== "web") return;
    return watchKeyboard((open) => {
      keyboardOpen = open;
    });
  });

  function press(id: string): void {
    if (id === selected) onReselect?.(id);
    else onChange?.(id);
  }
</script>

{#if chrome === "native"}
  <div
    class="reserve"
    data-chrome="native"
    data-reduced={prefersReducedMotion(theme) || undefined}
    aria-hidden="true"
  ></div>
{:else if !keyboardOpen}
  <nav
    class="bar"
    data-look={theme.look}
    data-chrome="web"
    aria-label={messages.resolve(label ?? messages.ui.mainNavigation)}
  >
    <ul class="list">
      {#each items as item (item.id)}
        <li class="slot">
          <NavButton
            {item}
            selected={item.id === selected}
            shape="tab"
            onPress={() => press(item.id)}
          />
        </li>
      {/each}
    </ul>
  </nav>
{/if}

<style>
  .reserve {
    flex: none;
    block-size: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    transition: block-size var(--wp-inset-duration, 0s)
      var(--wp-inset-easing, ease-in-out);
    pointer-events: none;
  }

  .reserve[data-reduced] {
    transition: none;
  }

  .bar {
    flex: none;
    box-sizing: border-box;
    padding-inline: var(--wp-space-200);
    padding-block-start: var(--wp-space-100);
    padding-block-end: max(
      var(--wp-space-100),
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

  /* iOS: a floating capsule of blurred material. */
  .bar[data-look="ios"] {
    margin-inline: var(--wp-space-400);
    margin-block-end: max(
      var(--wp-space-200),
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px))
    );
    padding-block: var(--wp-space-100);
    border: 1px solid var(--wp-sys-border-subtle);
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 80%, transparent);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  @supports (backdrop-filter: blur(1px)) {
    .bar[data-look="ios"] {
      backdrop-filter: blur(20px) saturate(1.4);
    }
  }
</style>
