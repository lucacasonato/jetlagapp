<!--
  The primary floating action of a screen (04 §5.2): "Ask a question",
  "Compose". Collapsed it is an icon with `label` as its name. Extended it
  shows the label. Android draws a rounded square and the web a capsule.
  It does not position itself: the screen places it above the bottom inset.

  iOS has no floating action button, so there it is a regular action: a filled
  Button with the icon and label when extended, a filled IconButton when
  collapsed. The screen puts it where the platform puts such an action (the
  top bar or the content), not floating.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Surface from "../foundations/Surface.svelte";
  import Button from "./Button.svelte";
  import IconButton from "./IconButton.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    icon: IconName;
    label: TextContent;
    onPress: () => void;
    extended?: boolean;
    size?: "md" | "lg";
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    loading?: boolean;
    element?: HTMLButtonElement | undefined;
  }

  let {
    icon,
    label,
    onPress,
    extended = false,
    size = "md",
    disabled = false,
    disabledReason,
    loading = false,
    element = $bindable(),
  }: Props = $props();

  const theme = getThemeContext();
</script>

{#if theme.look === "ios"}
  {#if extended}
    <Button
      bind:element
      {label}
      {icon}
      {onPress}
      size={size === "lg" ? "lg" : "md"}
      {disabled}
      {disabledReason}
      {loading}
    />
  {:else}
    <IconButton
      bind:element
      {icon}
      {label}
      {onPress}
      variant="filled"
      size={size === "lg" ? "lg" : "md"}
      {disabled}
      {disabledReason}
      {loading}
    />
  {/if}
{:else}
<span class="fab" data-size={size} data-extended={extended || undefined}>
  <Surface
    level={3}
    tone={disabled ? "sunken" : "accent"}
    radius={theme.look === "android" ? "lg" : "pill"}
  >
    <Pressable
      bind:element
      label={extended ? undefined : label}
      radius="inherit"
      {disabled}
      {disabledReason}
      busy={loading}
      {onPress}
    >
      <span class="content">
        <Icon name={icon} size="md" />
        {#if extended}
          <Text msg={label} role="button" tone="inherit" />
        {/if}
      </span>
    </Pressable>
  </Surface>
</span>
{/if}

<style>
  .fab {
    --wp-state-layer-z: -1;
    display: inline-flex;
    max-inline-size: 100%;
  }

  .content {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-primary);
    min-block-size: var(--wp-size-target-primary);
    padding-inline: var(--wp-space-400);
    max-inline-size: 100%;
    white-space: nowrap;
  }

  /* One line, as an extended FAB is; an ellipsis if it runs out of room. */
  .content > :global(.text) {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .fab:not([data-extended]) .content {
    padding-inline: 0;
  }

  .fab[data-size="lg"] .content {
    min-inline-size: var(--wp-size-target-hero);
    min-block-size: var(--wp-size-target-hero);
  }
</style>
