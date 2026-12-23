<!--
  The decorator root: story header with the status badge, and either the
  platform triptych (04 §3.4) or one full-size frame.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ComponentStatus, Look } from "@jetlag/ui";
  import Frame from "./Frame.svelte";
  import { type GalleryGlobals, resolveDirection } from "./globals.ts";

  interface Props {
    globals: GalleryGlobals;
    status: ComponentStatus;
    /** Story title path, e.g. `Demo/DemoPill`. */
    title: string;
    children: Snippet;
  }

  const { globals, status, title, children }: Props = $props();

  const looks = $derived<readonly Look[]>(
    globals.look === "triptych" ? ["ios", "android", "web"] : [globals.look],
  );
  const triptych = $derived(globals.look === "triptych");
  const dir = $derived(resolveDirection(globals.dir, globals.locale));

  // The font scale applies to the root, so every `rem` in the frames follows.
  // This is the toolbar toggle standing in for the shell, which sets it from
  // the OS text size, so it is the one place that writes a root style.
  $effect(() => {
    const root = document.documentElement;
    // eslint-disable-next-line jetlag/no-raw-style -- gallery chrome
    root.style.fontSize = `${globals.fontScale}%`;
    // eslint-disable-next-line jetlag/no-raw-style -- gallery chrome
    return () => root.style.removeProperty("font-size");
  });
</script>

<div class={["stage", triptych && "wide"]}>
  <header class="bar">
    <span class="title">{title}</span>
    <span class="status" data-status={status}>{status}</span>
  </header>
  <div class={["frames", triptych && "triptych"]}>
    {#each looks as look (look)}
      <Frame
        {look}
        theme={globals.theme}
        role={globals.role}
        density={globals.density}
        locale={globals.locale}
        units={globals.units}
        timeZone={globals.timeZone}
        {dir}
        framed={triptych}
      >
        {@render children()}
      </Frame>
    {/each}
  </div>
</div>

<style>
  .stage {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    min-block-size: 100vh;
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-primary);
    font-family: var(--wp-font-ui);
  }

  /* The triptych is wider than a phone viewport: the page scrolls. */
  .stage.wide {
    inline-size: max-content;
    min-inline-size: 100%;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    font: 14px/20px var(--wp-font-ui);
  }

  .title {
    font-weight: 600;
  }

  .status {
    padding: 0 8px;
    border: 2px solid var(--wp-sys-text-primary);
    border-radius: 10px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .status[data-status="draft"] {
    border-style: dashed;
  }

  .status[data-status="stable"] {
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
  }

  .frames {
    display: flex;
    flex: 1;
    min-block-size: 0;
  }

  .frames.triptych {
    gap: 32px;
    align-items: flex-start;
    padding: 16px;
  }
</style>
