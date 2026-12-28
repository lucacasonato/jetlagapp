<!--
  Story harness: the annotation toolbar over two stand-ins for the map, a
  phone-sized one (the bar at the bottom) and a wide one (the rail at the top
  start, next to the map controls at the top end), with the state a screen
  would hold.
-->
<script lang="ts">
  import type { TextContent } from "../msg.ts";
  import MapControls from "./MapControls.svelte";
  import AnnotationToolbar from "./AnnotationToolbar.svelte";
  import type { AnnotationTool } from "./annotation.ts";

  interface Props {
    tool?: AnnotationTool | undefined;
    canUndo?: boolean;
    measured?: number | undefined;
    /** A selected pin's note (user text). */
    selection?: string | undefined;
  }

  const { tool: start, canUndo = false, measured, selection: named }: Props = $props();

  // svelte-ignore state_referenced_locally
  let tool = $state<AnnotationTool | undefined>(start);
  // svelte-ignore state_referenced_locally
  let selection = $state<TextContent | undefined>(named === undefined ? undefined : { key: "maps.annotation.list.pin", params: { note: named } });
  let presses = $state<string[]>([]);
  const note = (what: string) => () => (presses = [...presses, what]);
</script>

<div class="stands" data-tool={tool ?? ""} data-presses={presses.join(" ")}>
  {#each ["bar", "rail"] as const as layout (layout)}
    <div class="stand-in" data-layout={layout}>
      <MapControls controls={["compass", "fit"]} />
      <AnnotationToolbar
        {tool}
        {canUndo}
        {measured}
        {selection}
        {layout}
        onTool={(t) => (tool = t)}
        onUndo={note("undo")}
        onDone={() => {
          note("done")();
          tool = undefined;
        }}
        onEdit={note("edit")}
        onDelete={note("delete")}
        onDeselect={() => (selection = undefined)}
      />
    </div>
  {/each}
</div>

<style>
  .stands {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-400);
  }

  .stand-in {
    position: relative;
    box-sizing: border-box;
    min-block-size: 30rem;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-sunken);
    overflow: hidden;
  }

  .stand-in[data-layout="bar"] {
    flex: 0 1 24rem;
  }

  .stand-in[data-layout="rail"] {
    flex: 1 1 36rem;
  }
</style>
