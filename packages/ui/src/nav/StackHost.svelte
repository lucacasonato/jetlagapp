<!--
  The area a stack of `StackScreen`s fills (04 §3.5). The router renders the
  screens of the stack inside it, the earlier ones below the current one. It
  clips them, and shifts the screen below while the one above is dragged away
  (a slower slide, as on iOS). Covered screens are hidden from the page and
  from assistive technology, except while a swipe shows them.

  `safeBottom`: no tab bar sits below the stack, so its screens pad their
  bodies for the bottom inset (the home indicator).

  The router may mount one screen at a time. Then nothing is below the one that
  is dragged away, and the host shows the ghost of the screen it returns to
  (`ghosts.ts`): a copy taken before the push, shifted and dimmed like a screen
  below.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import { findGhost } from "./ghosts.ts";
  import { setStackHostContext } from "./stack-context.ts";

  interface Props {
    safeBottom?: boolean;
    children: Snippet;
  }

  const { safeBottom = false, children }: Props = $props();
  const theme = getThemeContext();

  let progress = $state<number>();
  let host = $state<HTMLElement>();
  let ghostLayer = $state<HTMLElement>();

  /** Shows the ghost of `path` below the top screen, or takes it away. */
  function showGhost(path: string | undefined): void {
    if (ghostLayer === undefined || host === undefined) return;
    if (path === undefined) {
      ghostLayer.replaceChildren();
      return;
    }
    if (ghostLayer.firstChild !== null) return;
    // A stack that keeps its screens mounted shows the real one.
    if (host.querySelectorAll(":scope > [data-stack-screen]").length > 1) return;
    const ghost = findGhost(path);
    if (ghost === undefined) return;
    ghostLayer.append(ghost.node);
    const body = ghost.node.querySelector<HTMLElement>("[data-stack-body]");
    if (body !== null) body.scrollTop = ghost.scroll;
  }

  setStackHostContext({
    setDrag(value, backTo) {
      progress = value;
      showGhost(value === undefined ? undefined : backTo);
    },
    ghostShown() {
      return ghostLayer?.firstChild != null;
    },
    get safeBottom() {
      return safeBottom;
    },
  });
</script>

<div
  class="host"
  bind:this={host}
  data-stack-host
  data-dragging={progress !== undefined || undefined}
  style:--wp-stack-dir={theme.dir === "rtl" ? -1 : 1}
  style:--wp-stack-progress={progress ?? 1}
>
  <div class="ghost" bind:this={ghostLayer} aria-hidden="true" inert></div>
  {@render children()}
</div>

<style>
  .host {
    position: relative;
    flex: 1;
    min-block-size: 0;
    overflow: hidden;
    isolation: isolate;
  }

  .host > :global([data-stack-screen]:not(:last-child)) {
    visibility: hidden;
  }

  /* Below the screens. It moves like a covered screen, and a black veil over
     it fades out as it comes forward. */
  .ghost {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    transform: translateX(
      calc((1 - var(--wp-stack-progress)) * -30% * var(--wp-stack-dir, 1))
    );
  }

  .ghost:empty {
    display: none;
  }

  .ghost::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--wp-ref-black);
    opacity: calc((1 - var(--wp-stack-progress)) * 0.1);
  }

  .host[data-dragging] > :global([data-stack-screen]:not(:last-child)) {
    visibility: visible;
    transform: translateX(
      calc((1 - var(--wp-stack-progress)) * -30% * var(--wp-stack-dir, 1))
    );
  }
</style>
