<!--
  A container for content that is not a game card (04 §5.3). `elevated` has a
  shadow, `filled` a tinted fill, `outlined` a border. With `onPress` the
  whole card is one button: its content is read as one label, so keep it
  free of other controls. Without it, the card is a plain region and can hold
  buttons. Give a pressable card a `label` when its content is not text.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Pressable from "../foundations/Pressable.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    variant?: "elevated" | "filled" | "outlined";
    onPress?: (() => void) | undefined;
    label?: TextContent | undefined;
    disabled?: boolean;
    children: Snippet;
  }

  const { variant = "elevated", onPress, label, disabled = false, children }: Props =
    $props();

  const theme = getThemeContext();
</script>

{#if onPress !== undefined}
  <div class="card pressable-card" data-variant={variant} data-look={theme.look}>
    <Pressable {onPress} {label} {disabled} radius="inherit" hitSlop="none">
      <span class="content">{@render children()}</span>
    </Pressable>
  </div>
{:else}
  <div class="card" data-variant={variant} data-look={theme.look}>
    <div class="content">{@render children()}</div>
  </div>
{/if}

<style>
  .card {
    box-sizing: border-box;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  .card[data-variant="elevated"] {
    box-shadow: var(--wp-elevation-1-shadow);
    /* Dark and sunlight draw the edge; one hairline is enough for a card. */
    border: min(1px, var(--wp-elevation-1-border)) solid var(--wp-sys-border-subtle);
  }

  .card[data-variant="filled"] {
    background: var(--wp-sys-surface-sunken);
  }

  .card[data-variant="outlined"] {
    border: 1px solid var(--wp-sys-border-default);
  }

  /* Sunlight keeps the strong frame. */
  :global([data-theme="sunlight"]) .card[data-variant="outlined"] {
    border-width: var(--wp-border-frame-chip);
  }

  :global([data-theme="sunlight"]) .card[data-variant="elevated"] {
    border: var(--wp-elevation-1-border) solid var(--wp-sys-border-default);
  }

  .card[data-look="ios"] {
    border-radius: var(--wp-radius-xl);
  }

  .content {
    display: block;
    box-sizing: border-box;
    inline-size: 100%;
    padding: var(--wp-space-400);
    text-align: start;
  }

  .pressable-card :global(.pressable) {
    display: flex;
    inline-size: 100%;
    justify-content: flex-start;
    text-align: start;
  }
</style>
