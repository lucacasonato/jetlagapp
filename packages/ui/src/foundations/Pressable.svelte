<!--
  The base for everything that can be pressed (04 §5.1): press, hover, focus
  and disabled states, a hit area of at least 48 px, and the look's own press
  feedback. It draws no background of its own: buttons, list rows and chips
  build on it.

  Press feedback is the state layer (`state-layer.ts`), which follows the
  nearest look, written by the control as its own `data-look`: iOS dims the
  control softly, with no change of shape; Android grows a ripple from the
  touch point and, for buttons (`morph`), morphs the corners on a spring; the
  web tints with a hover and press overlay. Busy and disabled controls have
  none of it. With reduced motion there is no ripple and no morph.

  The feedback fills the control's own box. A chip or pill that is smaller than
  48 px sets `hitSlop="outset"`: the box is then the drawn shape and the hit
  area reaches outside it.

  Name it with `label` when its content has no text of its own (an icon).
  A parent can set `--wp-pressable-bg` and `--wp-pressable-fg` to colour it,
  and `--wp-state-layer-color` for the overlay.
  A disabled control that has a `disabledReason` stays focusable, so the
  reason can be reached, and presses do nothing.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import type { TextContent } from "../msg.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import StateLayer from "./StateLayer.svelte";

  interface Props {
    onPress?: (() => void) | undefined;
    /** Accessible name. Needed when the content has no text. */
    label?: TextContent | undefined;
    disabled?: boolean;
    /** Why it is disabled. Announced with the control. */
    disabledReason?: TextContent | undefined;
    /** Waiting on a result: announced as busy, and presses do nothing. */
    busy?: boolean;
    /** Makes it a toggle button. */
    pressed?: boolean | undefined;
    /** Marks the current item of a navigation (`aria-current`). */
    current?: "page" | undefined;
    /**
     * `auto` makes the box at least the minimum target size. `outset` keeps
     * the box the size of the content and extends only the hit area.
     */
    hitSlop?: "auto" | "outset" | "none";
    radius?: "none" | "sm" | "md" | "lg" | "pill" | "inherit";
    /** Android: morph the corners while pressed (buttons). */
    morph?: boolean;
    /** iOS press: `dim` for controls, `highlight` for rows. */
    iosPress?: "dim" | "highlight";
    /**
     * Off when the parent draws the feedback for a larger surface that this
     * button is only the main part of (`SplitRow`). Default on.
     */
    layer?: boolean;
    /** Description element ids for assistive technology. */
    describedby?: string | undefined;
    /** Keyboard shortcuts that do the same (`aria-keyshortcuts`). */
    keyshortcuts?: string | undefined;
    element?: HTMLButtonElement | undefined;
    children: Snippet;
  }

  let {
    onPress,
    label,
    disabled = false,
    disabledReason,
    busy = false,
    pressed,
    current,
    hitSlop = "auto",
    radius = "inherit",
    morph = false,
    iosPress = "dim",
    layer = true,
    describedby,
    keyshortcuts,
    element = $bindable(),
    children,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();

  const reason = $derived(
    disabled && disabledReason !== undefined
      ? messages.resolve(disabledReason)
      : undefined,
  );
  // With a reason the control stays focusable and says it is disabled.
  const nativeDisabled = $derived(disabled && reason === undefined);
  const inert = $derived(disabled || busy);
  const reasonId = $props.id();
  const describedBy = $derived(
    [describedby, reason === undefined ? undefined : reasonId]
      .filter((id) => id !== undefined)
      .join(" ") || undefined,
  );

  function press(): void {
    if (!inert) onPress?.();
  }

  // The element that owns the corners: the parent when the radius is
  // inherited from it, otherwise the control itself.
  const shape = (): HTMLElement | null | undefined =>
    radius === "inherit" ? element?.parentElement : element;
</script>

<button
  bind:this={element}
  type="button"
  class="pressable"
  data-look={look.value}
  data-hit-slop={hitSlop}
  data-radius={radius}
  disabled={nativeDisabled}
  aria-disabled={reason === undefined ? undefined : true}
  aria-busy={busy || undefined}
  aria-pressed={pressed}
  aria-current={current}
  aria-label={label === undefined ? undefined : messages.resolve(label)}
  aria-describedby={describedBy}
  aria-keyshortcuts={keyshortcuts}
  onclick={press}
>
  {#if layer}
    <StateLayer
      look={look.value}
      {inert}
      selected={pressed === true}
      {morph}
      {shape}
      ios={iosPress}
    />
  {/if}
  {@render children()}
  {#if busy}
    <VisuallyHidden>{messages.ui.loading}</VisuallyHidden>
  {/if}
  {#if reason !== undefined}
    <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
  {/if}
</button>

<style>
  .pressable {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: var(--wp-pressable-bg, transparent);
    color: var(--wp-pressable-fg, inherit);
    font: inherit;
    text-align: center;
    cursor: pointer;
    isolation: isolate;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
    user-select: none;
  }

  .pressable[data-radius="sm"] {
    border-radius: var(--wp-radius-sm);
  }

  .pressable[data-radius="md"] {
    border-radius: var(--wp-radius-md);
  }

  .pressable[data-radius="lg"] {
    border-radius: var(--wp-radius-lg);
  }

  .pressable[data-radius="pill"] {
    border-radius: var(--wp-radius-pill);
  }

  .pressable[data-radius="inherit"] {
    border-radius: inherit;
  }

  /* The hit area of a control that is smaller than the target size: the box
     is the drawn shape, the hit area reaches out of it. */
  .pressable[data-hit-slop="outset"] {
    min-inline-size: 0;
    min-block-size: 0;
  }

  .pressable[data-hit-slop="auto"]::before,
  .pressable[data-hit-slop="outset"]::before {
    content: "";
    position: absolute;
    inset-block: min(0px, calc((100% - var(--wp-size-target-min)) / 2));
    inset-inline: min(0px, calc((100% - var(--wp-size-target-min)) / 2));
  }

  .pressable:focus-visible {
    outline: 3px solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--wp-sys-focus-halo);
  }

  .pressable:disabled,
  .pressable[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .pressable[aria-busy="true"] {
    cursor: progress;
    opacity: 0.7;
  }

  @media (forced-colors: active) {
    .pressable:focus-visible {
      outline-color: Highlight;
    }
  }
</style>
