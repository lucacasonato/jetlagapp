<!--
  A row with a main button and trailing controls: a list row with a "More"
  button, a part with its menu, a zone with its delete button. The row is one
  surface (04 §3.2). It has the shape (`radius`) and the background
  (`--wp-row-bg`), and it is the host of the state layer: hover, press, the
  ripple and the iOS highlight fill the whole row, under the trailing
  controls. The main button draws nothing of its own.

  The trailing controls (`actions`) are buttons with a state layer of their
  own, so the pointer over one shows the row's hover and, on top of it, the
  control's own round highlight inside the row. A press on a control is that
  control's press, not the row's. A control is never given its own box
  outline or fill that the row does not share, so the two never sit side by
  side as two shapes with a seam between them.

  Keyboard focus rings the whole row when the main button has it (the ring
  follows the row's corners), and a trailing control rings itself. A row in a
  container that clips (a list) draws the ring inside it, with
  `--wp-row-ring-offset: -3px` and `--wp-row-halo: inset 0 0 0 5px <halo>`.

  The row's `--wp-row-edge` colour draws a 2 px inset edge while `pressed`
  (the quiet way to mark a selected row: set `--wp-state-selected: 0` to
  leave out the tint).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { useLook } from "../context/look.ts";
  import type { TextContent } from "../msg.ts";
  import Pressable from "./Pressable.svelte";
  import StateLayer from "./StateLayer.svelte";

  interface Props {
    onPress?: (() => void) | undefined;
    /** Accessible name, when the main content has no text of its own. */
    label?: TextContent | undefined;
    disabled?: boolean;
    /** Makes the main button a toggle. `true` is on. */
    pressed?: boolean | undefined;
    radius?: "none" | "sm" | "md" | "lg";
    hitSlop?: "auto" | "outset" | "none";
    /** iOS press: a grey highlight on the whole row. */
    iosPress?: "dim" | "highlight";
    element?: HTMLButtonElement | undefined;
    /** The main button's content. */
    children: Snippet;
    /** Trailing controls (icon buttons), at the end of the row. */
    actions?: Snippet | undefined;
  }

  let {
    onPress,
    label,
    disabled = false,
    pressed,
    radius = "md",
    hitSlop = "auto",
    iosPress = "highlight",
    element = $bindable(),
    children,
    actions,
  }: Props = $props();

  const look = useLook();
</script>

<div
  class="wp-split-row"
  data-look={look.value}
  data-radius={radius}
  data-selected={pressed === true || undefined}
  data-disabled={disabled || undefined}
>
  <StateLayer
    look={look.value}
    inert={disabled}
    selected={pressed === true}
    ios={iosPress}
    exclude=".actions"
  />
  <Pressable
    bind:element
    {label}
    {onPress}
    {disabled}
    {pressed}
    {hitSlop}
    layer={false}
    radius="inherit"
  >
    {@render children()}
  </Pressable>
  {#if actions !== undefined}
    <span class="actions">{@render actions()}</span>
  {/if}
</div>

<style>
  .wp-split-row {
    --row-edge: 0 0 transparent;
    position: relative;
    display: flex;
    align-items: stretch;
    box-sizing: border-box;
    min-inline-size: 0;
    border-radius: 0;
    background: var(--wp-row-bg, transparent);
    box-shadow: var(--row-edge);
  }

  .wp-split-row[data-radius="sm"] {
    border-radius: var(--wp-radius-sm);
  }

  .wp-split-row[data-radius="md"] {
    border-radius: var(--wp-radius-md);
  }

  .wp-split-row[data-radius="lg"] {
    border-radius: var(--wp-radius-lg);
  }

  .wp-split-row[data-selected] {
    --row-edge: inset 0 0 0 2px var(--wp-row-edge, transparent);
  }

  /* The main button fills what the actions leave. */
  .wp-split-row > :global(.pressable) {
    flex: 1 1 auto;
    min-inline-size: 0;
    justify-content: flex-start;
    text-align: start;
  }

  /* The trailing control's round highlight is 48 px, and it sits inside the
     row with room around it, never touching the row's edges. */
  .wp-split-row:has(> .actions) {
    min-block-size: calc(var(--wp-size-target-min) + var(--wp-space-100));
  }

  .actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--wp-space-050);
    padding-inline-end: var(--wp-row-actions-inset, var(--wp-space-100));
  }

  /* One ring for the row. The main button's own ring would end where the
     actions begin, with square inner corners. */
  .wp-split-row > :global(.pressable:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  .wp-split-row:has(> :global(.pressable:focus-visible)) {
    outline: 3px solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-row-ring-offset, 2px);
    box-shadow: var(--row-edge), var(--wp-row-halo, 0 0 0 2px var(--wp-sys-focus-halo));
  }

  .wp-split-row[data-disabled] {
    color: var(--wp-sys-text-disabled);
  }

  @media (forced-colors: active) {
    .wp-split-row:has(> :global(.pressable:focus-visible)) {
      outline-color: Highlight;
    }
  }
</style>
