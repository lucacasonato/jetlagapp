<!--
  Pads its content by the safe-area insets (04 §3.5 rule 2, §5.1). The shell
  sets `--wp-inset-top`, `--wp-inset-bottom`, `--wp-inset-start` and
  `--wp-inset-end` (on iOS including the native tab bar). Without them the
  browser's `env(safe-area-inset-*)` applies, which is zero on desktop.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  type Edge = "top" | "bottom" | "start" | "end";

  interface Props {
    edges?: readonly Edge[];
    children: Snippet;
  }

  const { edges = ["top", "bottom", "start", "end"], children }: Props =
    $props();
</script>

<div
  class="safe"
  data-top={edges.includes("top") || undefined}
  data-bottom={edges.includes("bottom") || undefined}
  data-start={edges.includes("start") || undefined}
  data-end={edges.includes("end") || undefined}
>
  {@render children()}
</div>

<style>
  .safe {
    box-sizing: border-box;
    min-block-size: 0;
  }

  .safe[data-top] {
    padding-block-start: var(--wp-inset-top, env(safe-area-inset-top, 0px));
  }

  .safe[data-bottom] {
    padding-block-end: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
  }

  .safe[data-start] {
    padding-inline-start: var(
      --wp-inset-start,
      env(safe-area-inset-left, 0px)
    );
  }

  .safe[data-end] {
    padding-inline-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
  }
</style>
