<!--
  One toast (04 §5.3): a short message with an optional action. `ToastHost`
  draws these and runs their timers; use this directly only for a static
  preview. The tone has an icon as well as a colour. Hovering or focusing the
  toast holds its timer.

  Each look draws it its own way:
  - iOS: a rounded panel at the top of the screen, as wide as its text up to
    a limit. Multiple lines make a taller panel, not a bigger pill.
  - Android: a Material snackbar along the bottom, always the dark inverse
    surface. The tone shows in the icon only, never as a tint.
  - Web: a card of fixed width at the bottom end. Toasts stack at the same
    width and line up at the end edge.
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
    <span class="dismiss">
      <IconButton icon="ui.close" label={messages.ui.dismiss} onPress={onDismiss} />
    </span>
  {/if}
</div>

<style>
  .toast {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-050);
    padding-inline: var(--wp-space-400) var(--wp-space-200);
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

  /* The action sits close to the dismiss button: a text button with a
     tighter inset. */
  .toast :global(.wp-button) {
    --wp-button-pad: var(--wp-space-300);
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

  .icon {
    display: inline-flex;
    flex: none;
  }

  .text {
    flex: 1;
    min-inline-size: 0;
    padding-block: var(--wp-space-200);
  }

  .action {
    flex: none;
  }

  /* The dismiss glyph sits 12 px inside its 48 px target: pull it in so the
     space after the action is a step, not a gap. */
  .dismiss {
    display: inline-flex;
    flex: none;
    margin-inline-start: calc(var(--wp-space-100) * -1);
  }

  .toast :global(.wp-button),
  .dismiss {
    align-self: center;
  }

  /* iOS: a panel as wide as its text, with the corner of a card. */
  .toast[data-look="ios"] {
    inline-size: fit-content;
    max-inline-size: min(100%, 26rem);
    border-radius: var(--wp-radius-xl);
    padding-inline-start: var(--wp-space-500);
  }

  /* Android: a snackbar, full width of its lane, small corners, and always
     the dark inverse surface: the tone is the icon. */
  .toast[data-look="android"] {
    inline-size: 100%;
    max-inline-size: 40rem;
    border-radius: var(--wp-radius-xs);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    box-shadow: var(--wp-elevation-3-shadow);
  }

  /* Web: a card of fixed width. */
  .toast[data-look="web"] {
    inline-size: min(100%, 24rem);
  }
</style>
