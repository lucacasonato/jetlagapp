<!--
  One destination in a bar, rail or sidebar. Not public. The label is always
  shown. The badge is hidden from assistive technology and folded into the
  button's name ("Chat, 3 new"). The selected item is marked by weight and a
  filled shape as well as colour, and has `aria-current="page"`.

  Shapes: `tab` (icon over label, a capsule behind the selected item),
  `m3` (Material: a pill behind the icon, label below), `row` (icon and label
  in a line, for the sidebar).

  In `m3` the hover, press and ripple are drawn on the pill, the same shape as
  the indicator, though the whole item takes the pointer. The focus ring is the
  pill's too: there is no second rectangle around the item.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Badge from "../display/Badge.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { navBadgeStatus } from "./names.ts";
  import type { NavItem } from "./types.ts";

  interface Props {
    item: NavItem;
    selected: boolean;
    shape: "tab" | "m3" | "row";
    onPress: () => void;
  }

  const { item, selected, shape, onPress }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const status = $derived(navBadgeStatus(messages, item));
</script>

<span class="item" data-shape={shape} data-selected={selected || undefined}>
  <Pressable
    {onPress}
    current={selected ? "page" : undefined}
    radius="inherit"
    hitSlop="none"
    layer={shape !== "m3"}
  >
    <span class="content">
      <span class="glyph">
        {#if shape === "m3"}
          <StateLayer look={look.value} listen=".pressable" />
        {/if}
        <Icon name={item.icon} size="md" />
        {#if item.badge !== undefined}
          <span class="badge" aria-hidden="true">
            {#if item.badge === "dot"}
              <Badge dot />
            {:else}
              <Badge count={item.badge} />
            {/if}
          </span>
        {/if}
      </span>
      <Text
        msg={item.label}
        role={shape === "row" ? "callout" : "caption"}
        tone="inherit"
      />
      {#if status !== undefined}<VisuallyHidden>{status}</VisuallyHidden>{/if}
    </span>
  </Pressable>
</span>

<style>
  .item {
    display: flex;
    flex: 1;
    min-inline-size: 0;
    border-radius: var(--wp-radius-pill);
    color: var(--wp-sys-text-secondary);
    --wp-pressable-fg: currentColor;
  }

  .item[data-selected] {
    color: var(--wp-on-accent-container);
    font-weight: 700;
  }

  .item :global(.pressable) {
    flex: 1;
    min-inline-size: 0;
    min-block-size: var(--wp-size-target-min);
  }

  .content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-050);
    min-inline-size: 0;
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-200);
    text-align: center;
  }

  .content :global(.text) {
    overflow-wrap: break-word;
  }

  .glyph {
    position: relative;
    display: inline-flex;
  }

  .badge {
    position: absolute;
    inset-block-start: calc(var(--wp-space-100) * -1);
    inset-inline-start: 55%;
    display: inline-flex;
    white-space: nowrap;
  }

  /* tab: a capsule behind the selected item. */
  .item[data-shape="tab"][data-selected] {
    background: var(--wp-accent-container);
  }

  /* m3: a pill behind the icon only. */
  .item[data-shape="m3"] {
    border-radius: var(--wp-radius-lg);
  }

  .item[data-shape="m3"] .glyph {
    box-sizing: border-box;
    inline-size: 4rem;
    block-size: 2rem;
    align-items: center;
    justify-content: center;
    border-radius: var(--wp-radius-pill);
    transition: background var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .item[data-shape="m3"][data-selected] .glyph {
    background: var(--wp-accent-container);
  }

  .item[data-shape="m3"][data-selected] {
    background: none;
    color: var(--wp-sys-text-primary);
  }

  /* The focus ring is the pill's too: no rectangle around the label. */
  .item[data-shape="m3"] :global(.pressable:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  .item[data-shape="m3"]:has(:global(.pressable:focus-visible)) .glyph {
    outline: 3px solid var(--wp-sys-focus-ring);
    /* Close to the pill: the label is 4 px below it. */
    outline-offset: 0;
    box-shadow: 0 0 0 1px var(--wp-sys-focus-halo);
  }

  .item[data-shape="m3"] .badge {
    inset-inline-start: 58%;
  }

  /* row: icon and label in a line. */
  .item[data-shape="row"] {
    border-radius: var(--wp-radius-md);
  }

  .item[data-shape="row"] .content {
    flex-direction: row;
    gap: var(--wp-space-300);
    inline-size: 100%;
    padding-inline: var(--wp-space-300);
    text-align: start;
  }

  .item[data-shape="row"][data-selected] {
    background: var(--wp-accent-container);
  }

  @media (forced-colors: active) {
    .item[data-selected] {
      outline: 2px solid Highlight;
    }
  }
</style>
