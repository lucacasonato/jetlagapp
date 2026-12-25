<!--
  Story harness for the state layer: a label with a native checkbox, the way
  Switch, Checkbox, Radio and a list row would use it. The host is the label.
  It is positioned and has the shape, and the layer is its first child.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import type { TextContent } from "../msg.ts";
  import StateLayer from "./StateLayer.svelte";
  import Text from "./Text.svelte";

  interface Props {
    label: TextContent;
    shape?: "rect" | "chip" | "pill";
    disabled?: boolean;
  }

  const { label, shape = "rect", disabled = false }: Props = $props();

  const look = useLook();
  let checked = $state(false);
</script>

<label class="host" data-shape={shape}>
  <!-- A native input is pressed with Space only. -->
  <StateLayer look={look.value} inert={disabled} selected={checked} focus keys={[" "]} />
  <input type="checkbox" bind:checked {disabled} />
  <Text msg={label} role="body" tone="inherit" />
</label>

<style>
  .host {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-400);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
    cursor: pointer;
  }

  .host[data-shape="chip"] {
    border-radius: var(--wp-radius-sm);
  }

  .host[data-shape="pill"] {
    border-radius: var(--wp-radius-pill);
  }

  .host:has(input:disabled) {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }
</style>
