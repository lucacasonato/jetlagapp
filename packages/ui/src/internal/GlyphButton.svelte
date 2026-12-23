<!--
  An icon-only button for closing, dismissing and removing. Not public. A
  stand-in for `IconButton` (DS-04a). The name is required.
  TODO(DS-04a): render `IconButton` instead.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    icon: IconName;
    label: TextContent;
    onPress?: (() => void) | undefined;
    size?: "sm" | "md";
    pressed?: boolean | undefined;
    describedby?: string | undefined;
    element?: HTMLButtonElement | undefined;
  }

  let {
    icon,
    label,
    onPress,
    size = "md",
    pressed,
    describedby,
    element = $bindable(),
  }: Props = $props();
</script>

<span class="glyph-button">
  <Pressable bind:element {onPress} {label} {pressed} {describedby} radius="pill">
    <Icon name={icon} {size} />
  </Pressable>
</span>

<style>
  .glyph-button {
    display: inline-flex;
    --wp-pressable-fg: var(--wp-sys-text-secondary);
  }
</style>
