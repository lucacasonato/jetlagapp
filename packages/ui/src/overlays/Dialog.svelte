<!--
  A modal decision (04 §5.3): a title, an optional body and the actions. While
  open the app behind it is inert, Tab stays inside, Escape and a press on the
  scrim dismiss it (unless `dismissible` is off), and focus returns to what
  opened it. Focus starts on the least destructive action: the one marked
  `cancel`, else the first that is not destructive.

  An action closes the dialog after its `onPress`, unless it has `keepOpen`.
  A destructive dialog is an `alertdialog` and shows a warning icon, so the
  danger does not rest on colour.

  iOS look: a narrow centred alert with stacked actions. Android and web:
  a card with the actions at the end of the last row.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import type { DialogAction } from "./dialog.ts";
  import { buttonVariant, leastDestructiveIndex } from "../internal/actions.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import Overlay from "./Overlay.svelte";

  interface Props {
    open?: boolean;
    title: TextContent;
    body?: TextContent | undefined;
    /** Extra content under the body. */
    children?: Snippet | undefined;
    actions: readonly DialogAction[];
    /** Shows a warning and uses `alertdialog` semantics. */
    destructive?: boolean;
    /** Escape and a press outside close it. */
    dismissible?: boolean;
    onDismiss?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    title,
    body,
    children,
    actions,
    destructive = false,
    dismissible = true,
    onDismiss,
  }: Props = $props();

  const theme = getThemeContext();
  const ids = $props.id();
  const titleId = `${ids}-title`;
  const bodyId = `${ids}-body`;
  const initial = $derived(leastDestructiveIndex(actions));

  function dismiss(): void {
    if (!dismissible) return;
    open = false;
    onDismiss?.();
  }

  function press(action: DialogAction): void {
    action.onPress?.();
    if (action.keepOpen !== true) open = false;
    if (action.cancel === true) onDismiss?.();
  }
</script>

<Overlay {open} modal onEscape={dismiss}>
  {#snippet content(state)}
    <!-- The scrim is a pointer shortcut. Escape is the keyboard way out. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="scrim"
      data-state={state.closing ? "closing" : "open"}
      onclick={(event) => event.target === event.currentTarget && dismiss()}
    >
      <div
        class="panel"
        role={destructive ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={body === undefined ? undefined : bodyId}
        data-overlay-panel
        data-look={theme.look}
        data-destructive={destructive || undefined}
        tabindex="-1"
      >
        <div class="text">
          {#if destructive}
            <span class="warning"><Icon name="ui.warning" size="md" /></span>
          {/if}
          <Text msg={title} role="title3" as="h2" id={titleId} />
          {#if body !== undefined}
            <Text msg={body} role="body" tone="secondary" as="p" id={bodyId} />
          {/if}
          {@render children?.()}
        </div>
        <div class="actions">
          {#each actions as action, index (index)}
            <span class="slot" data-initial-focus={index === initial ? "" : undefined}>
              <Button
                label={action.label}
                variant={buttonVariant(action.variant, "secondary")}
                disabled={action.disabled ?? false}
                fullWidth={theme.look === "ios"}
                onPress={() => press(action)}
              />
            </span>
          {/each}
        </div>
      </div>
    </div>
  {/snippet}
</Overlay>

<style>
  .scrim {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    block-size: 100%;
    padding: var(--wp-space-400);
    background: var(--wp-sys-surface-overlay);
    pointer-events: auto;
    animation: scrim-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .scrim[data-state="closing"] {
    animation: scrim-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: min(100%, 28rem);
    max-block-size: 100%;
    overflow-y: auto;
    padding: var(--wp-space-600);
    border-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-4-shadow);
    outline: none;
    animation: panel-in var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
  }

  .scrim[data-state="closing"] .panel {
    animation: panel-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  :global([data-theme="sunlight"]) .panel {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .warning {
    color: var(--wp-sys-status-danger-fg);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    justify-content: flex-end;
  }

  /* iOS: a narrow alert, centred text, actions stacked and full width. */
  .panel[data-look="ios"] {
    inline-size: min(100%, 20rem);
    padding: var(--wp-space-500);
    border-radius: var(--wp-radius-xl);
    text-align: center;
  }

  .panel[data-look="ios"] .text {
    align-items: center;
  }

  .panel[data-look="ios"] .actions {
    flex-direction: column;
    align-items: stretch;
  }

  .slot {
    display: contents;
  }

  /* Android: the card is a little tighter, text actions at the end. */
  .panel[data-look="android"] {
    padding: var(--wp-space-600);
    border-radius: var(--wp-radius-xl);
  }

  @keyframes scrim-in {
    from {
      opacity: 0;
    }
  }

  @keyframes scrim-out {
    to {
      opacity: 0;
    }
  }

  @keyframes panel-in {
    from {
      opacity: 0;
      transform: scale(0.94);
    }
  }

  @keyframes panel-out {
    to {
      opacity: 0;
      transform: scale(0.97);
    }
  }
</style>
