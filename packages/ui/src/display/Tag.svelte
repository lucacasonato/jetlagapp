<!--
  A static label (04 §5.3): Expansion, Asserted, Computed. It is not a
  control. The text always says what it means, and the optional icon backs it
  up, so the tone is never the only signal.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    label: TextContent;
    tone?: "neutral" | "accent" | "info" | "success" | "warning" | "danger";
    icon?: IconName | undefined;
  }

  const { label, tone = "neutral", icon }: Props = $props();
</script>

<span class="tag" data-tone={tone}>
  {#if icon !== undefined}<Icon name={icon} size="sm" />{/if}
  <Text msg={label} role="label" tone="inherit" />
</span>

<style>
  .tag {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    max-inline-size: 100%;
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-200);
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .tag[data-tone="accent"] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .tag[data-tone="info"] {
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .tag[data-tone="success"] {
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .tag[data-tone="warning"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .tag[data-tone="danger"] {
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  :global([data-theme="sunlight"]) .tag {
    border-color: currentColor;
  }
</style>
