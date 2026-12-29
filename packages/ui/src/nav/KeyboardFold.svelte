<!--
  Folds chrome away while an on-screen keyboard is open (04 §3.5): the bottom
  bar (`TabBar`, `NavigationBar`) always, and with `short` the game strip
  (`AppShell`), only in a window too short to keep it next to the keyboard (a
  phone in landscape). The height goes to zero with the keyboard's own
  duration and curve (`--wp-keyboard-*`), clipped from the bottom edge: the
  keyboard covers a bottom bar as it rises, and the content grows as the
  screen's padding for the keyboard grows, so nothing jumps. Folded, the
  content is inert. `folded` reports the state.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { watchKeyboard } from "./keyboard.ts";
  import { shortWindowQuery } from "./types.ts";

  interface Props {
    children: Snippet;
    /** Folds only in a short window (`SHORT_WINDOW_REM`). */
    short?: boolean;
    folded?: boolean;
  }

  let { children, short = false, folded = $bindable(false) }: Props = $props();

  let open = $state(false);
  let shortWindow = $state(false);

  $effect(() =>
    watchKeyboard((value) => {
      open = value;
    })
  );

  $effect(() => {
    if (!short || typeof matchMedia === "undefined") return;
    const query = matchMedia(shortWindowQuery());
    const update = (): void => {
      shortWindow = query.matches;
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });

  $effect(() => {
    folded = open && (!short || shortWindow);
  });
</script>

<div class="fold" data-folded={folded || undefined} inert={folded}>
  <div class="inner">{@render children()}</div>
</div>

<style>
  .fold {
    display: grid;
    flex: none;
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--wp-keyboard-duration, 0s)
      var(--wp-keyboard-easing, ease-out);
  }

  .fold[data-folded] {
    grid-template-rows: 0fr;
  }

  /* No minimum: the row can reach zero. Clipped only while folded, so
     unfolded content keeps its shadow. */
  .inner {
    display: flex;
    flex-direction: column;
    min-block-size: 0;
  }

  .fold[data-folded] .inner {
    overflow: clip;
  }
</style>
