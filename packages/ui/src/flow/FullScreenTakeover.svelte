<!--
  A full-screen moment (04 §5.3): a role change, the start sequence, a pause
  or rest, the end of a game. It covers the whole app, so it is modal: the
  app behind is inert and Tab stays inside.

  When it opens, focus moves to the title and the title is announced once,
  assertively, so a screen reader user learns what happened without hunting
  for it. It is left by its actions, or by the close button and Escape when
  `dismissible`. The icon backs up the kind, so the kind is never colour only.

  iOS: a cover that rises from the bottom. Android: a full-screen dialog that
  fades and scales in. Web: a fade. Reduced motion shows it at once.

  It covers the screen but not the system bars: the close button sits under
  the status bar and the actions above the home indicator. The title takes
  focus without a ring: it is not a control.
-->
<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getAnnouncer } from "../a11y/announcer.ts";
  import { sessionRef } from "../context/session-messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { type ActionSpec, buttonVariant } from "../internal/actions.ts";
  import type { TextContent } from "../msg.ts";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import { TAKEOVER_ICONS, type TakeoverKind } from "./flow.ts";

  interface Props {
    open?: boolean;
    kind: TakeoverKind;
    title: TextContent;
    body?: TextContent | undefined;
    /** Extra content under the body. */
    children?: Snippet | undefined;
    actions?: readonly ActionSpec[];
    /** Adds a close button and lets Escape leave. */
    dismissible?: boolean;
    onDismiss?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    kind,
    title,
    body,
    children,
    actions = [],
    dismissible = false,
    onDismiss,
  }: Props = $props();

  const theme = getThemeContext();

  // The navigation gives way while it is open.
  const fullScreen = getFullScreenOverlays();
  // Before the layer mounts and takes focus: what was open under it closes
  // first, so nothing gives focus back to the page behind the takeover.
  $effect.pre(() => {
    if (open) untrack(() => fullScreen?.dismissTransients());
  });
  $effect(() => {
    if (fullScreen === undefined || !open) return;
    return fullScreen.register();
  });
  const announcer = getAnnouncer();
  const ids = $props.id();
  const titleId = `${ids}-title`;
  const bodyId = `${ids}-body`;

  // One announcement per opening.
  let opening = 0;
  $effect(() => {
    if (!open) return;
    opening += 1;
    announcer.announce(title, { politeness: "assertive", once: `${ids}-${opening}` });
  });

  function dismiss(): void {
    if (!dismissible) return;
    open = false;
    onDismiss?.();
  }

  function press(action: ActionSpec): void {
    action.onPress?.();
    open = false;
  }
</script>

<Overlay {open} modal tier="takeover" transient={false} onEscape={dismiss}>
  {#snippet content(state)}
    <div
      class="takeover"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={body === undefined ? undefined : bodyId}
      data-overlay-panel
      data-kind={kind}
      data-look={theme.look}
      data-state={state.closing ? "closing" : "open"}
      tabindex="-1"
    >
      {#if dismissible}
        <span class="close">
          <IconButton icon="ui.close" label={sessionRef("close")} onPress={dismiss} />
        </span>
      {/if}
      <div class="stage">
        <span class="mark"><Icon name={TAKEOVER_ICONS[kind]} size="xl" container="hexagon" /></span>
        <!-- The title takes focus when the takeover opens. -->
        <div class="title" data-initial-focus tabindex="-1">
          <Text msg={title} role="title1" as="h1" id={titleId} />
        </div>
        {#if body !== undefined}
          <Text msg={body} role="body" tone="secondary" as="p" id={bodyId} />
        {/if}
        {@render children?.()}
      </div>
      {#if actions.length > 0}
        <div class="actions">
          {#each actions as action, index (index)}
            <Button
              label={action.label}
              variant={buttonVariant(action.variant, index === 0 ? "primary" : "secondary")}
              size="lg"
              fullWidth
              disabled={action.disabled ?? false}
              onPress={() => press(action)}
            />
          {/each}
        </div>
      {/if}
    </div>
  {/snippet}
</Overlay>

<style>
  .takeover {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    --inset-top: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    padding-block: calc(var(--inset-top) + var(--wp-space-600))
      calc(var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)) + var(--wp-space-600));
    padding-inline: max(var(--wp-space-500), var(--wp-inset-start, env(safe-area-inset-left, 0px)))
      max(var(--wp-space-500), var(--wp-inset-end, env(safe-area-inset-right, 0px)));
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    outline: none;
    pointer-events: auto;
    overflow-y: auto;
    animation: takeover-in var(--wp-motion-duration-deliberate) var(--wp-motion-easing-emphasized) both;
  }

  /* The kind tints the ground a little, so the moment is felt before it is read. */
  .takeover[data-kind="role"],
  .takeover[data-kind="start"] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
  }

  .takeover[data-kind="role"] :global(.hexagon),
  .takeover[data-kind="start"] :global(.hexagon) {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .close {
    position: absolute;
    inset-block-start: calc(var(--inset-top) + var(--wp-space-200));
    inset-inline-end: max(var(--wp-space-200), var(--wp-inset-end, env(safe-area-inset-right, 0px)));
  }

  .stage {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-400);
    max-inline-size: 32rem;
    margin-inline: auto;
    text-align: center;
  }

  .title {
    outline: none;
  }

  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    inline-size: min(100%, 24rem);
    margin-inline: auto;
  }

  .takeover[data-look="ios"] {
    animation-name: takeover-rise;
  }

  .takeover[data-look="web"] {
    animation-name: takeover-fade;
  }

  .takeover[data-state="closing"] {
    animation: takeover-out var(--wp-motion-duration-base) var(--wp-motion-easing-exit) both;
  }

  @keyframes takeover-in {
    from {
      opacity: 0;
      transform: scale(1.04);
    }
  }

  @keyframes takeover-rise {
    from {
      transform: translateY(100%);
    }
  }

  @keyframes takeover-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes takeover-out {
    to {
      opacity: 0;
    }
  }
</style>
