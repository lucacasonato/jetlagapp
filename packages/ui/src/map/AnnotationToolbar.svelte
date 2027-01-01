<!--
  The seekers' drawing tools (04 §5.7 `AnnotationToolbar`, 02 §4.6): pin,
  freehand line, area, label, station mark and measure, then undo and done
  while a tool is on. It only reports presses; the screen holds the tool, the
  draft and the annotations.

  On a narrow map it is a bar at the bottom, where the thumb is: the tools in
  a row, and above them a row with what to do (the tool's hint, the measured
  distance) and Undo and Done. While an annotation is selected and no tool is
  on, that row names it and offers Edit, Delete and Close. The bar tells the
  map view how much it covers (`--map-overlay-bottom`), so the controls,
  legend and credits at the bottom move up. On a wide map (640 px and more)
  the tools are a rail at the top start, across from `MapControls` at the
  top end, with the same row beside it.

  Each tool is a toggle button with its name under the icon. Shortcuts work
  while the focus is in the map: P, L, A, T, S and M pick a tool, Escape is
  Done (or closes the selection), Ctrl or Cmd with Z is Undo. The hint is a
  polite live region, so a screen reader hears what the tool wants.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import LiveRegion from "../a11y/LiveRegion.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { getMapViewContext } from "./map-context.ts";
  import { ANNOTATION_TOOLS, type AnnotationTool, toolIcon, toolKey } from "./annotation.ts";

  interface Props {
    tool?: AnnotationTool | undefined;
    /** Something to undo: a point of the draft, or the last change. */
    canUndo?: boolean;
    /** The measured distance in metres (measure tool). */
    measured?: number | undefined;
    /** The name of the selected annotation, when one is selected. */
    selection?: TextContent | undefined;
    /** `auto` picks the bar or the rail by the width of the map. */
    layout?: "auto" | "bar" | "rail";
    onTool?: ((tool: AnnotationTool | undefined) => void) | undefined;
    onUndo?: (() => void) | undefined;
    onDone?: (() => void) | undefined;
    onEdit?: (() => void) | undefined;
    onDelete?: (() => void) | undefined;
    onDeselect?: (() => void) | undefined;
  }

  const {
    tool,
    canUndo = false,
    measured,
    selection,
    layout = "auto",
    onTool,
    onUndo,
    onDone,
    onEdit,
    onDelete,
    onDeselect,
  }: Props = $props();

  const look = useLook();
  const messages = getMessagesContext();
  const noop = (): void => {};

  /** The map is this wide or more: the rail. */
  const WIDE_PX = 640;

  let element = $state<HTMLDivElement>();
  let bar = $state<HTMLDivElement>();
  let hostWidth = $state(0);

  const host = (): HTMLElement | null | undefined =>
    element?.closest<HTMLElement>("[data-map-state]") ?? element?.parentElement;

  $effect(() => {
    const target = host();
    if (target === null || target === undefined) return;
    const observer = new ResizeObserver(() => {
      hostWidth = target.clientWidth;
    });
    observer.observe(target);
    return () => observer.disconnect();
  });

  const shape = $derived(layout === "auto" ? (hostWidth >= WIDE_PX ? "rail" : "bar") : layout);

  // The bar covers the bottom of the map: tell the map, so its other
  // overlays move up.
  const view = getMapViewContext();
  $effect(() => {
    const target = host();
    const own = bar;
    if (view === undefined || target === null || target === undefined || own === undefined || shape !== "bar") {
      return;
    }
    const observer = new ResizeObserver(() => {
      // From the top of the bar to the bottom of the map.
      const covered = target.getBoundingClientRect().bottom - own.getBoundingClientRect().top;
      const crowded = own.querySelector("[data-actions]") !== null;
      view.setBottomInset(Math.max(0, Math.round(covered)), crowded);
    });
    observer.observe(own);
    return () => {
      observer.disconnect();
      view.setBottomInset(0, false);
    };
  });

  function pick(next: AnnotationTool): void {
    onTool?.(tool === next ? undefined : next);
  }

  // Shortcuts, while the focus is in the map (the canvas or a control on it).
  $effect(() => {
    const target = host();
    if (target === null || target === undefined) return;
    const onKey = (event: KeyboardEvent): void => {
      const from = event.target;
      if (
        from instanceof HTMLElement &&
        (from.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(from.tagName))
      ) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
        if (!canUndo) return;
        event.preventDefault();
        onUndo?.();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") {
        if (tool !== undefined) {
          event.preventDefault();
          onDone?.();
        } else if (selection !== undefined) {
          event.preventDefault();
          onDeselect?.();
        }
        return;
      }
      const next = ANNOTATION_TOOLS.find((t) => toolKey(t) === event.key.toLowerCase());
      if (next === undefined) return;
      event.preventDefault();
      pick(next);
    };
    target.addEventListener("keydown", onKey);
    return () => target.removeEventListener("keydown", onKey);
  });

  const hint = $derived<TextContent | undefined>(
    tool === undefined ? undefined : { key: `maps.annotation.hint.${tool}` },
  );
  const showMeasured = $derived(tool === "measure" && measured !== undefined);
</script>

{#snippet actions()}
  {#if tool !== undefined}
    <div class="actions" data-actions="draw">
      <div class="what">
        <Text msg={{ key: `maps.annotation.toolName.${tool}` }} role="label" />
        <LiveRegion>
          {#if showMeasured}
            <span class="measured" data-measured>
              <Text
                msg={{ key: "maps.annotation.measured", params: { distance: { metres: measured ?? 0 } } }}
                role="headline"
                numeric
              />
            </span>
          {:else if hint !== undefined}
            <Text msg={hint} role="footnote" tone="secondary" />
          {/if}
        </LiveRegion>
      </div>
      <div class="buttons">
        <IconButton
          variant="outlined"
          icon="ui.undo"
          label={{ key: "maps.annotation.undo" }}
          disabled={!canUndo}
          onPress={onUndo ?? noop}
        />
        <Button
          variant="primary"
          icon="ui.check"
          label={{ key: "maps.annotation.done" }}
          onPress={onDone ?? noop}
        />
      </div>
    </div>
  {:else if selection !== undefined}
    <div class="actions" data-actions="selection">
      <div class="what">
        <Text msg={selection} role="bodyStrong" maxLines={2} />
      </div>
      <div class="buttons">
        <IconButton variant="outlined" icon="ui.edit" label={{ key: "maps.annotation.edit" }} onPress={onEdit ?? noop} />
        <IconButton variant="outlined" icon="feed.trash" label={{ key: "maps.annotation.delete" }} onPress={onDelete ?? noop} />
        <IconButton icon="ui.close" label={{ key: "maps.annotation.deselect" }} onPress={onDeselect ?? noop} />
      </div>
    </div>
  {/if}
{/snippet}

<div
  bind:this={element}
  class="toolbar"
  data-look={look.value}
  data-annotation-toolbar
  data-shape={shape}
  data-tool={tool}
>
  <div class="panel" bind:this={bar} data-map-overlay>
    {#if shape === "bar"}
      {@render actions()}
    {/if}
    <div class="tools" role="group" aria-label={messages.resolve({ key: "maps.annotation.toolbar.label" })}>
      {#each ANNOTATION_TOOLS as t (t)}
        <span class="tool" data-tool-button={t}>
          <Pressable
            pressed={tool === t}
            radius="md"
            keyshortcuts={toolKey(t).toUpperCase()}
            onPress={() => pick(t)}
          >
            <span class="face">
              <Icon name={toolIcon(t)} />
              <Text msg={{ key: `maps.annotation.tool.${t}` }} role="caption" tone="inherit" />
            </span>
          </Pressable>
        </span>
      {/each}
    </div>
  </div>
  {#if shape === "rail" && (tool !== undefined || selection !== undefined)}
    <div class="side">
      {@render actions()}
    </div>
  {/if}
</div>

<style>
  .toolbar {
    position: absolute;
    z-index: 2;
    display: flex;
    gap: var(--wp-space-200);
    pointer-events: none;
  }

  .panel,
  .side {
    pointer-events: auto;
    box-sizing: border-box;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
  }

  .toolbar[data-look="web"] .panel,
  .toolbar[data-look="web"] .side {
    border-radius: var(--wp-radius-sm);
  }

  .toolbar[data-look="android"] .panel,
  .toolbar[data-look="android"] .side {
    border-radius: var(--wp-radius-xl);
    border: 0;
  }

  /* The bar: across the bottom, inside the safe area. */
  .toolbar[data-shape="bar"] {
    inset-inline: var(--wp-space-200);
    inset-block-end: calc(var(--wp-space-200) + var(--wp-under-bar, var(--wp-safe-bottom, env(safe-area-inset-bottom, 0px))));
    justify-content: center;
  }

  .toolbar[data-shape="bar"] .panel {
    inline-size: 100%;
    max-inline-size: 30rem;
    padding: var(--wp-space-100);
  }

  .tools {
    display: flex;
    gap: var(--wp-space-050);
  }

  .toolbar[data-shape="bar"] .tool {
    flex: 1 1 0;
    min-inline-size: 0;
  }

  .tool {
    display: flex;
    border-radius: var(--wp-radius-md);
  }

  /* Off is quiet; on is the seekers' tint with its label colour, so the tool
     in use is plain to see in both schemes. */
  .tool :global(.pressable) {
    --wp-state-selected: 0;
    --wp-pressable-fg: var(--wp-sys-text-secondary);
    flex: 1;
    min-inline-size: var(--wp-size-target-min);
  }

  .tool :global(.pressable[aria-pressed="true"]) {
    --wp-pressable-bg: var(--wp-sys-role-seeker-container);
    --wp-pressable-fg: var(--wp-sys-role-seeker-on-container);
    box-shadow: inset 0 0 0 1.5px var(--wp-sys-role-seeker-accent);
    font-weight: 600;
  }

  .face {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding-block: var(--wp-space-100);
    padding-inline: 2px;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .face :global(.text) {
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The row above the tools, or beside the rail. */
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    padding: var(--wp-space-200) var(--wp-space-200) var(--wp-space-200) var(--wp-space-300);
  }

  .toolbar[data-shape="bar"] .actions {
    border-block-end: 1px solid color-mix(in srgb, var(--wp-sys-border-default) 40%, transparent);
    margin-block-end: var(--wp-space-100);
  }

  .what {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 9rem;
    min-inline-size: 0;
  }

  .buttons {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-200);
  }

  /* The rail: top start, across from the map controls. */
  /* Clear of the map controls at the top end. */
  .toolbar[data-shape="rail"] {
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
    inset-inline-end: calc(var(--wp-space-300) * 2 + var(--wp-size-target-min));
    align-items: flex-start;
  }

  .toolbar[data-shape="rail"] .panel {
    padding: var(--wp-space-100);
  }

  .toolbar[data-shape="rail"] .tools {
    flex-direction: column;
  }

  .toolbar[data-shape="rail"] .tool :global(.pressable) {
    min-inline-size: 4rem;
  }

  .toolbar[data-shape="rail"] {
    flex-wrap: wrap;
  }

  .toolbar[data-shape="rail"] .side {
    flex: 0 1 26rem;
    min-inline-size: min(18rem, 100%);
  }
</style>
