<!--
  A persistent inline message (04 §5.3): a tone with its icon, a title, an
  optional body, actions and an optional dismiss button. It does not move and
  does not time out. It has the `status` role, so a banner that appears while
  the screen is open is announced politely. `urgent` uses `alert` for the few
  banners that must interrupt (for example an answer that has not been
  delivered); everything else stays polite.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { type ActionSpec, buttonVariant, noop } from "../internal/actions.ts";
  import type { TextContent } from "../msg.ts";
  import { type FeedbackTone, toneIcon } from "./tone.ts";

  interface Props {
    tone?: FeedbackTone;
    title: TextContent;
    body?: TextContent | undefined;
    /** More content under the body, such as a short list. */
    children?: Snippet | undefined;
    actions?: readonly ActionSpec[];
    dismissible?: boolean;
    onDismiss?: (() => void) | undefined;
    urgent?: boolean;
  }

  const {
    tone = "info",
    title,
    body,
    children,
    actions = [],
    dismissible = false,
    onDismiss,
    urgent = false,
  }: Props = $props();

  const messages = getMessagesContext();
  const icon = $derived(toneIcon(tone));
</script>

<div class="banner" role={urgent ? "alert" : "status"} data-tone={tone}>
  {#if icon !== undefined}
    <span class="icon"><Icon name={icon} size="md" /></span>
  {/if}
  <div class="content">
    <Text msg={title} role="bodyStrong" tone="inherit" as="p" />
    {#if body !== undefined}
      <Text msg={body} role="callout" tone="inherit" as="p" />
    {/if}
    {@render children?.()}
    {#if actions.length > 0}
      <div class="actions">
        {#each actions as action, index (index)}
          <Button
            label={action.label}
            variant={buttonVariant(action.variant, "tertiary")}
            disabled={action.disabled ?? false}
            onPress={action.onPress ?? noop}
          />
        {/each}
      </div>
    {/if}
  </div>
  {#if dismissible}
    <span class="dismiss">
      <IconButton icon="ui.close" label={messages.ui.dismiss} onPress={onDismiss ?? noop} />
    </span>
  {/if}
</div>

<style>
  .banner {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding: var(--wp-space-300) var(--wp-space-400);
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    --wp-pressable-fg: currentColor;
  }

  /* The tone sets the text colour: quiet actions and the dismiss button follow it. */
  .banner :global(.wp-button[data-variant="tertiary"]),
  .banner :global(.wp-icon-button) {
    --wp-button-fg: currentColor;
  }

  /* The actions are 48 px targets with their own air: the banner needs less
     below them. */
  .banner:has(.actions) {
    padding-block-end: var(--wp-space-100);
  }

  .banner[data-tone="info"] {
    border-color: transparent;
    background: var(--wp-sys-status-info-container);
    color: var(--wp-sys-status-info-fg);
  }

  .banner[data-tone="success"] {
    border-color: transparent;
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .banner[data-tone="warning"] {
    border-color: transparent;
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .banner[data-tone="danger"] {
    border-color: transparent;
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  :global([data-theme="sunlight"]) .banner {
    border-color: currentColor;
  }

  .icon {
    display: inline-flex;
    flex: none;
    padding-block-start: var(--wp-space-050);
  }

  .content {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  /* A step of air between the text and the actions. */
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100);
    margin-block-start: var(--wp-space-200);
  }

  /* A quiet first action lines its label up with the text above it. */
  .actions > :global(.wp-button[data-variant="tertiary"]:first-child) {
    margin-inline-start: calc(var(--wp-space-400) * -1);
  }

  /* The dismiss button is 48 px: it centres on the first line of text (24 px)
     and its glyph lines up with the banner's own padding. */
  .dismiss {
    display: inline-flex;
    flex: none;
    margin-block-start: calc((var(--wp-size-icon-md) - var(--wp-size-target-min)) / 2);
    margin-inline-end: calc(var(--wp-space-200) * -1);
  }
</style>
