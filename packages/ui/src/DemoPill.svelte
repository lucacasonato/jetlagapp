<!--
  Demo component from the gallery setup (DS-02). It shows how a component
  composes the foundations: text is a `TextContent` prop, colour comes from
  the role accent, and the press behaviour is Pressable's. Real buttons start
  in DS-04a.
-->
<script lang="ts">
  import type { TextContent } from "./msg.ts";
  import Pressable from "./foundations/Pressable.svelte";
  import Stack from "./foundations/Stack.svelte";
  import Text from "./foundations/Text.svelte";

  interface Props {
    label: TextContent;
    hint: TextContent;
    variant?: "filled" | "tinted";
    disabled?: boolean;
    onPress?: (() => void) | undefined;
  }

  const {
    label,
    hint,
    variant = "filled",
    disabled = false,
    onPress,
  }: Props = $props();
</script>

<Stack gap="200" align="start">
  <span class="host" data-variant={variant} data-disabled={disabled || undefined}>
    <Pressable {onPress} {disabled} radius="pill">
      <span class="face"><Text msg={label} role="button" as="span" tone="inherit" /></span>
    </Pressable>
  </span>
  <Text msg={hint} tone="secondary" />
</Stack>

<style>
  .host {
    display: contents;
  }

  .host[data-variant="filled"] {
    --wp-pressable-bg: var(--wp-accent);
    --wp-pressable-fg: var(--wp-on-accent);
  }

  .host[data-variant="tinted"] {
    --wp-pressable-bg: var(--wp-accent-container);
    --wp-pressable-fg: var(--wp-on-accent-container);
  }

  .host[data-disabled] {
    --wp-pressable-bg: var(--wp-sys-surface-sunken);
    --wp-pressable-fg: var(--wp-sys-text-disabled);
  }

  .face {
    padding-inline: var(--wp-space-600);
  }
</style>
