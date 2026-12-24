<!--
  Gallery only, not exported. A stand-in for the iOS shell's native tab bar
  (04 §3.4, §3.5): it sets the inset variables the real shell sets
  (`--wp-inset-bottom`, `--wp-inset-duration`) and draws a labelled bar over
  the bottom of the web content, so the placeholder in `TabBar` can be seen
  and tested. In the app the bar is a real `UITabBar`.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import type { NavItem } from "./types.ts";

  interface Props {
    items: readonly NavItem[];
    value?: string | undefined;
    /** The bar is shown, as it is not in a full-screen camera. */
    visible?: boolean;
    label: TextContent;
    onChange?: ((id: string) => void) | undefined;
    children: Snippet;
  }

  const { items, value, visible = true, label, onChange, children }: Props =
    $props();
</script>

<div
  class="sim"
  data-native-simulation
  data-hidden={!visible || undefined}
>
  {@render children()}
  <div class="native" data-visible={visible || undefined} inert={!visible || undefined}>
    <Text msg={label} role="caption" tone="secondary" />
    <div class="bar">
      {#each items as item (item.id)}
        <button
          type="button"
          class="tab"
          data-selected={item.id === value || undefined}
          aria-current={item.id === value ? "page" : undefined}
          onclick={() => onChange?.(item.id)}
        >
          <Icon name={item.icon} size="md" />
          <Text msg={item.label} role="caption" tone="inherit" />
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  /* What the shell publishes: the bar and the home indicator, and its animation. */
  .sim {
    --wp-inset-bottom: 83px;
    --wp-inset-duration: 0.3s;
    position: relative;
    block-size: 100%;
    min-block-size: 0;
  }

  .sim[data-hidden] {
    --wp-inset-bottom: 34px;
  }

  .native {
    position: absolute;
    inset-inline: var(--wp-space-400);
    inset-block-end: var(--wp-space-200);
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-050);
    transition: transform 0.3s ease-in-out, opacity 0.3s ease-in-out;
  }

  .native:not([data-visible]) {
    transform: translateY(150%);
    opacity: 0;
    pointer-events: none;
  }

  .bar {
    display: flex;
    inline-size: 100%;
    padding: var(--wp-space-100);
    border: 1px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-pill);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 70%, transparent);
    box-shadow: var(--wp-elevation-3-shadow);
  }

  @supports (backdrop-filter: blur(1px)) {
    .bar {
      backdrop-filter: blur(24px) saturate(1.6);
    }
  }

  .tab {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-100);
    border: 0;
    border-radius: var(--wp-radius-pill);
    background: transparent;
    color: var(--wp-sys-text-secondary);
    font: inherit;
  }

  .tab[data-selected] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    font-weight: 700;
  }
</style>
