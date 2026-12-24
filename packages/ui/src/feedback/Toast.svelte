<!--
  One toast (04 §5.3): a short message with an optional action. `ToastHost`
  draws these and runs their timers; use this directly only for a static
  preview. The tone has an icon as well as a colour. Hovering or focusing the
  toast holds its timer.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { type ActionSpec, noop } from "../internal/actions.ts";
  import type { TextContent } from "../msg.ts";
  import { type FeedbackTone, toneIcon } from "./tone.ts";

  interface Props {
    msg: TextContent;
    tone?: FeedbackTone;
    action?: ActionSpec | undefined;
    onDismiss?: (() => void) | undefined;
    /** Called when the pointer or focus enters, and when it leaves. */
    onHold?: ((holding: boolean) => void) | undefined;
  }

  const { msg, tone = "neutral", action, onDismiss, onHold }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const icon = $derived(toneIcon(tone));
</script>

<!-- Holding is a pointer and focus courtesy. Nothing here needs a key. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="toast"
  data-tone={tone}
  data-look={theme.look}
  onpointerenter={() => onHold?.(true)}
  onpointerleave={() => onHold?.(false)}
  onfocusin={() => onHold?.(true)}
  onfocusout={() => onHold?.(false)}
>
  {#if icon !== undefined}
    <span class="icon"><Icon name={icon} size="md" /></span>
  {/if}
  <span class="text"><Text msg={msg} role="callout" tone="inherit" /></span>
  {#if action !== undefined}
    <span class="action">
      <Button
        label={action.label}
        variant="tertiary"
        disabled={action.disabled ?? false}
        onPress={action.onPress ?? noop}
      />
    </span>
  {/if}
  {#if onDismiss !== undefined}
    <IconButton icon="ui.close" label={messages.ui.dismiss} onPress={onDismiss} />
  {/if}
</div>

<style>
  .toast {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    inline-size: fit-content;
    max-inline-size: 100%;
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-space-400) var(--wp-space-100);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    box-shadow: var(--wp-elevation-3-shadow);
    pointer-events: auto;
    --wp-pressable-fg: currentColor;
  }

  /* The tone sets the text colour: quiet actions and the dismiss button follow it. */
  .toast :global(.wp-button[data-variant="tertiary"]),
  .toast :global(.wp-icon-button) {
    --wp-button-fg: currentColor;
  }

  .toast[data-tone="info"] {
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .toast[data-tone="success"] {
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .toast[data-tone="warning"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .toast[data-tone="danger"] {
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  :global([data-theme="sunlight"]) .toast {
    border: var(--wp-border-frame-chip) solid currentColor;
  }

  /* iOS: a pill at the top, like a system HUD. */
  .toast[data-look="ios"] {
    border-radius: var(--wp-radius-pill);
    padding-inline-start: var(--wp-space-500);
  }

  .icon {
    display: inline-flex;
    flex: none;
  }

  .text {
    flex: 1;
    min-inline-size: 0;
    padding-block: var(--wp-space-100);
  }

  .action {
    flex: none;
  }
</style>
