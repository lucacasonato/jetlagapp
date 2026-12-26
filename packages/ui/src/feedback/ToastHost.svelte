<!--
  Provides the toast queue and shows the toasts (04 §5.3). Place it once, in
  the app root below the message provider. Components below it call
  `getToasts().show({ msg, tone, action, duration })`.

  The toasts are in a polite live region, so a new one is announced without
  taking focus. The region is the last thing in the app root, so Tab reaches
  an action after the content. Position follows the look: iOS at the top
  centre, Android along the bottom, web at the bottom end with the toasts
  lined up at the end edge. The lane keeps clear of the safe areas.

  A toast comes in from its edge (top on iOS, bottom on Android, end on web),
  the ones already showing move over to make room, and it leaves the way it
  came. With reduced motion all of it is instant.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { flip } from "svelte/animate";
  import type { TransitionConfig } from "svelte/transition";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Toast from "./Toast.svelte";
  import { createToasts, setToasts, type ToastItem } from "./toasts.ts";

  interface Props {
    /** How many toasts show at once. */
    maxVisible?: number | undefined;
    children: Snippet;
  }

  const { maxVisible, children }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  // The limit is read once, when the host is created.
  // svelte-ignore state_referenced_locally
  const toasts = createToasts(maxVisible === undefined ? {} : { maxVisible });
  setToasts(toasts);

  let items = $state<readonly ToastItem[]>([]);
  $effect(() => {
    items = toasts.items;
    return toasts.subscribe(() => (items = toasts.items));
  });

  /** A motion token of the node, in milliseconds. Zero with reduced motion. */
  function milliseconds(node: Element, token: string): number {
    const text = getComputedStyle(node).getPropertyValue(token).trim();
    return text.endsWith("ms") ? Number.parseFloat(text) : 0;
  }

  // Which way a toast travels: from the top on iOS, the bottom on Android and
  // the end on web (the end edge follows the text direction).
  function offset(): { x: number; y: number } {
    if (theme.look === "ios") return { x: 0, y: -48 };
    if (theme.look === "android") return { x: 0, y: 48 };
    return { x: theme.dir === "rtl" ? -48 : 48, y: 0 };
  }

  function enter(node: Element): TransitionConfig {
    const { x, y } = offset();
    return {
      duration: milliseconds(node, "--wp-motion-duration-slow"),
      easing: (t) => 1 - (1 - t) ** 3,
      css: (t, u) => `opacity: ${t}; transform: translate(${x * u}px, ${y * u}px)`,
    };
  }

  function leave(node: Element): TransitionConfig {
    const { x, y } = offset();
    return {
      duration: milliseconds(node, "--wp-motion-duration-base"),
      css: (t, u) => `opacity: ${t}; transform: translate(${x * u}px, ${y * u}px)`,
    };
  }

  function stack(node: Element, positions: { from: DOMRect; to: DOMRect }) {
    return flip(node, positions, {
      duration: milliseconds(node, "--wp-motion-duration-base"),
    });
  }
</script>

<!-- The wrapper has no box. The layer is positioned in the app root. -->
<div class="host">
  {@render children()}

  <div class="layer" data-look={theme.look}>
    <div class="region" role="status" data-wp-live aria-label={messages.resolve(messages.ui.notifications)}>
      {#each items as item (item.id)}
        <div class="item" in:enter out:leave animate:stack>
          <Toast
            msg={item.msg}
            tone={item.tone}
            action={item.action === undefined ? undefined : {
              ...item.action,
              onPress: () => {
                item.action?.onPress?.();
                toasts.dismiss(item.id);
              },
            }}
            onDismiss={() => toasts.dismiss(item.id)}
            onHold={(holding) => holding ? toasts.hold(item.id) : toasts.release(item.id)}
          />
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .host {
    display: contents;
  }

  /* The lane keeps one step of space from every edge, and clear of the
     status bar and the home indicator. */
  .layer {
    position: absolute;
    inset: 0;
    z-index: 30;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    box-sizing: border-box;
    padding-block: max(var(--wp-space-400), var(--wp-inset-top, env(safe-area-inset-top, 0px)))
      max(var(--wp-space-400), var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)));
    padding-inline: var(--wp-space-400);
    overflow: hidden;
    pointer-events: none;
  }

  .layer[data-look="ios"] {
    align-items: flex-start;
    justify-content: center;
  }

  .layer[data-look="android"] {
    justify-content: stretch;
  }

  .region {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .layer[data-look="ios"] .region {
    align-items: center;
  }

  .layer[data-look="web"] .region {
    align-items: flex-end;
    inline-size: min(100%, 24rem);
  }

  .layer[data-look="android"] .region {
    flex: 1;
    align-items: center;
  }

  .item {
    display: flex;
    max-inline-size: 100%;
  }

  /* On the web every toast is as wide as the lane, so the stack is one
     column that lines up at its end edge. */
  .layer[data-look="web"] .item,
  .layer[data-look="android"] .item {
    inline-size: 100%;
  }

  .layer[data-look="android"] .item {
    justify-content: center;
  }
</style>
