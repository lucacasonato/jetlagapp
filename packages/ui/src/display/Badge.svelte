<!--
  A count or a dot on an icon (04 §5.3). The number is text, so it reads as
  written, and it caps at `max` ("99+"). A dot has no text: give it `label`
  ("New messages") so it is not silent. A count of zero shows nothing unless
  `showZero` is set. Put the badge next to the thing it counts and name the
  pair there: a badge by itself does not say what it counts.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    count?: number | undefined;
    max?: number;
    dot?: boolean;
    tone?: "accent" | "danger" | "neutral";
    showZero?: boolean;
    /** Names a dot, or replaces the number for assistive technology. */
    label?: TextContent | undefined;
  }

  const {
    count,
    max = 99,
    dot = false,
    tone = "accent",
    showZero = false,
    label,
  }: Props = $props();

  const messages = getMessagesContext();

  const visible = $derived(dot || (count !== undefined && (count > 0 || showZero)));
  const text = $derived.by((): TextContent | undefined => {
    if (dot || count === undefined) return undefined;
    return count > max
      ? { key: "common.badge.overflow", params: { max } }
      : { key: "common.badge.count", params: { count } };
  });
</script>

{#if visible}
  <span
    class={["badge", dot && "dot"]}
    data-tone={tone}
    role={label === undefined ? undefined : "img"}
    aria-label={label === undefined ? undefined : messages.resolve(label)}
  >
    {#if text !== undefined}
      <Text msg={text} role="label" tone="inherit" numeric />
    {/if}
  </span>
{/if}

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: 1.25rem;
    block-size: 1.25rem;
    padding-inline: var(--wp-space-100);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .badge[data-tone="danger"] {
    background: var(--wp-sys-status-danger-fg);
    color: var(--wp-sys-surface-base);
  }

  .badge[data-tone="neutral"] {
    background: var(--wp-sys-text-secondary);
    color: var(--wp-sys-surface-base);
  }

  .dot {
    min-inline-size: 0;
    inline-size: var(--wp-space-300);
    block-size: var(--wp-space-300);
    padding: 0;
  }

  .badge :global(.text) {
    line-height: 1;
  }
</style>
