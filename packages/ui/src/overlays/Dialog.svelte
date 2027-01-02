<!--
  A modal decision (04 §5.3): a title, an optional body and the actions. While
  open the app behind it is inert, Tab stays inside, Escape and a press on the
  scrim dismiss it (unless `dismissible` is off), and focus returns to what
  opened it. Focus starts on the least destructive action: the one marked
  `cancel`, else the first that is not destructive. The ring only shows when
  the person got here with the keyboard (focus-modality.ts).

  An action closes the dialog after its `onPress`, unless it has `keepOpen`.
  A destructive dialog is an `alertdialog` and shows a warning icon, so the
  danger does not rest on colour. With two actions the cancel comes first.

  iOS: an alert, 272 px wide, with the text centred and the actions as plain
  text rows between hairlines (side by side when two fit, else stacked). The
  preferred action is bold and a destructive one is red. It fades in and does
  not scale.
  Android: a Material 3 dialog with the actions as text buttons at the end. A
  destructive dialog centres its icon and title, as an icon dialog does.
  Web: a card with the actions at the end: the one action that decides is
  filled, and the others are outlined. In a destructive dialog that is the
  destructive action only, never two filled buttons.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Button from "../actions/Button.svelte";
  import type { ButtonVariant } from "../actions/button.ts";
  import type { DialogAction } from "./dialog.ts";
  import { leastDestructiveIndex } from "../internal/actions.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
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

  // The cancel action reads first when there are two.
  const ordered = $derived(
    actions.length === 2 && actions[1]?.cancel === true
      ? [actions[1], actions[0]!]
      : [...actions],
  );
  const initial = $derived(leastDestructiveIndex(ordered));

  function dismiss(): void {
    if (!dismissible) return;
    open = false;
    onDismiss?.();
  }

  // A destructive confirm lands with a warning.
  const haptics = useHaptics();

  function press(action: DialogAction): void {
    if (action.variant === "destructive") haptics.notify("warning");
    action.onPress?.();
    if (action.keepOpen !== true) open = false;
    if (action.cancel === true) onDismiss?.();
  }

  /** The preferred action: bold on iOS. The cancel one when something is destructive. */
  function preferred(action: DialogAction): boolean {
    if (action.variant === "destructive") return false;
    if (ordered.some((other) => other.variant === "destructive")) {
      return action.cancel === true;
    }
    return action.variant === "primary" || (action.cancel !== true && ordered.length === 1);
  }

  /** The web button: only the deciding action is filled. */
  function webVariant(action: DialogAction): ButtonVariant {
    if (action.variant === "destructive") return "destructive";
    if (action.variant === "text") return "tertiary";
    if (action.cancel === true) return "secondary";
    if (destructive) return "secondary";
    return action.variant === "secondary" ? "secondary" : "primary";
  }
</script>

<Overlay {open} modal onEscape={dismiss}>
  {#snippet content(state)}
    <!-- The scrim is a pointer shortcut. Escape is the keyboard way out. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="scrim"
      data-look={theme.look}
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
          <Text
            msg={title}
            role={theme.look === "ios" ? "headline" : "title3"}
            as="h2"
            id={titleId}
          />
          {#if body !== undefined}
            <Text
              msg={body}
              role={theme.look === "ios" ? "footnote" : "body"}
              tone={theme.look === "ios" ? "primary" : "secondary"}
              as="p"
              id={bodyId}
            />
          {/if}
          {@render children?.()}
        </div>
        <div class="actions" data-count={ordered.length > 2 ? "many" : ordered.length}>
          {#each ordered as action, index (index)}
            {#if theme.look === "ios"}
              <span class="row" data-initial-focus={index === initial ? "" : undefined}>
                <Pressable
                  radius="none"
                  iosPress="highlight"
                  disabled={action.disabled ?? false}
                  onPress={() => press(action)}
                >
                  <Text
                    msg={action.label}
                    role={preferred(action) ? "bodyStrong" : "body"}
                    tone={action.variant === "destructive" ? "danger" : "accent"}
                  />
                </Pressable>
              </span>
            {:else}
              <span
                class="slot"
                data-initial-focus={index === initial ? "" : undefined}
                data-tone={action.variant === "destructive" ? "danger" : undefined}
              >
                <Button
                  label={action.label}
                  variant={theme.look === "android" ? "tertiary" : webVariant(action)}
                  disabled={action.disabled ?? false}
                  onPress={() => press(action)}
                />
              </span>
            {/if}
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
    padding-block: max(var(--wp-space-400), var(--wp-inset-top, env(safe-area-inset-top, 0px)))
      max(var(--wp-space-400), var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)));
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
    gap: var(--wp-space-600);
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

  .slot {
    display: contents;
  }

  /* A destructive action reads in red wherever it is a text button. */
  .slot[data-tone="danger"] :global(.wp-button[data-variant="tertiary"]) {
    --wp-button-fg: var(--wp-sys-status-danger-fg);
  }

  /* Android: Material 3. A little room round the text, the icon of a
     destructive dialog and its title centred, text buttons at the end. */
  .panel[data-look="android"] {
    gap: var(--wp-space-600);
    padding: var(--wp-space-600);
  }

  .panel[data-look="android"][data-destructive] .text {
    align-items: center;
  }

  .panel[data-look="android"][data-destructive] :global(h2) {
    text-align: center;
  }

  .panel[data-look="android"][data-destructive] :global(p) {
    align-self: stretch;
  }

  .panel[data-look="android"] .actions {
    gap: var(--wp-space-100);
  }

  /* iOS: an alert. The panel has no padding of its own: the text block has
     it, and the actions run edge to edge between hairlines. */
  .panel[data-look="ios"] {
    --hairline: color-mix(in srgb, var(--wp-sys-text-primary) 18%, var(--wp-sys-surface-raised));
    gap: 0;
    inline-size: min(100%, 17rem);
    padding: 0;
    border-radius: var(--wp-radius-lg);
    text-align: center;
  }

  .panel[data-look="ios"] .text {
    align-items: center;
    padding: var(--wp-space-500) var(--wp-space-400);
  }

  /* The hairlines are the gap between rows, showing the colour behind: they
     stay right whether two actions sit side by side or stack. */
  .panel[data-look="ios"] .actions {
    flex-direction: row;
    flex-wrap: wrap-reverse;
    gap: 1px;
    justify-content: stretch;
    border-block-start: 1px solid var(--hairline);
    background: var(--hairline);
  }

  .panel[data-look="ios"] .actions[data-count="many"],
  .panel[data-look="ios"] .actions[data-count="1"] {
    flex-direction: column;
    flex-wrap: nowrap;
  }

  .row {
    display: flex;
    flex: 1 1 calc(50% - 0.5px);
    min-inline-size: max-content;
    max-inline-size: 100%;
    background: var(--wp-sys-surface-raised);
  }

  .panel[data-look="ios"] .actions[data-count="1"] .row,
  .panel[data-look="ios"] .actions[data-count="many"] .row {
    flex-basis: auto;
  }

  .row :global(.pressable) {
    flex: 1;
    padding-inline: var(--wp-space-300);
  }

  .row :global(.pressable:focus-visible) {
    outline-offset: -3px;
    box-shadow: none;
  }

  .scrim[data-look="ios"] {
    animation-name: scrim-in;
  }

  .panel[data-look="ios"] {
    animation-name: panel-fade;
  }

  .scrim[data-state="closing"] .panel[data-look="ios"] {
    animation: panel-out-fade var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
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

  @keyframes panel-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes panel-out-fade {
    to {
      opacity: 0;
    }
  }
</style>
