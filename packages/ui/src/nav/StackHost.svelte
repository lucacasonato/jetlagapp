<!--
  The area a stack of `StackScreen`s fills (04 §3.5). The router renders the
  screens of the stack inside it, the earlier ones below the current one. It
  clips them, and shifts the screen below while the one above is dragged away
  (a slower slide, as on iOS). Covered screens are hidden from the page and
  from assistive technology, except while a swipe shows them.

  `safeBottom`: no tab bar sits below the stack, so its screens pad their
  bodies for the bottom inset (the home indicator).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import { setStackHostContext } from "./stack-context.ts";

  interface Props {
    safeBottom?: boolean;
    children: Snippet;
  }

  const { safeBottom = false, children }: Props = $props();
  const theme = getThemeContext();

  let progress = $state<number>();

  setStackHostContext({
    setDrag(value) {
      progress = value;
    },
    get safeBottom() {
      return safeBottom;
    },
  });
</script>

<div
  class="host"
  data-stack-host
  data-dragging={progress !== undefined || undefined}
  style:--wp-stack-dir={theme.dir === "rtl" ? -1 : 1}
  style:--wp-stack-progress={progress ?? 1}
>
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

  .host[data-dragging] > :global([data-stack-screen]:not(:last-child)) {
    visibility: visible;
    transform: translateX(
      calc((1 - var(--wp-stack-progress)) * -30% * var(--wp-stack-dir, 1))
    );
  }
</style>
