<!--
  Provides the toast queue and shows the toasts (04 §5.3). Place it once, in
  the app root below the message provider. Components below it call
  `getToasts().show({ msg, tone, action, duration })`.

  The toasts are in a polite live region, so a new one is announced without
  taking focus. The region is the last thing in the app root, so Tab reaches
  an action after the content. Position follows the look: iOS at the top
  centre, Android along the bottom, web at the bottom end.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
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
</script>

<!-- The wrapper has no box. The layer is positioned in the app root. -->
<div class="host">
{@render children()}

<div class="layer" data-look={theme.look}>
  <div class="region" role="status" data-wp-live aria-label={messages.resolve(messages.ui.notifications)}>
    {#each items as item (item.id)}
      <div class="item">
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
          onHold={(holding) =>
          holding ? toasts.hold(item.id) : toasts.release(item.id)}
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

  .layer {
    position: absolute;
    inset: 0;
    z-index: 30;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    box-sizing: border-box;
    padding: var(--wp-space-400);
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

  .layer[data-look="android"] .region {
    flex: 1;
  }

  .item {
    display: flex;
    animation: toast-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .layer[data-look="android"] .item :global(.toast) {
    inline-size: 100%;
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(var(--wp-space-200));
    }
  }
</style>
