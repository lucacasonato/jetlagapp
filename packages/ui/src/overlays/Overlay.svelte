<!--
  The shared layer behind Dialog, Sheet, Popover and Menu (04 §5.3, §4.3). Not
  part of the public API.

  It mounts its content in the app root, above the app content, and while open:
  - makes the app content inert when `modal` (focus and screen readers stay in
    the layer),
  - moves focus in (the `data-initial-focus` element, else the first
    focusable, else the panel) and puts it back where it was when it closes,
  - keeps Tab inside when `trap`,
  - sends Escape and the system back gesture to `onEscape`, and presses
    outside to `onOutsidePress`, for the top layer only.

  It stays mounted while the content's exit animation runs, then unmounts.
  Durations come from the motion tokens, so reduced motion closes at once.
  The content is a `content` snippet that gets `{ closing }`. It marks the
  animated element and its panel:
  `data-state` is `open` or `closing`, the panel has `data-overlay-panel` and
  `tabindex="-1"`.
-->
<script lang="ts" module>
  export interface OverlayState {
    readonly closing: boolean;
  }
</script>

<script lang="ts">
  import { type Snippet, untrack } from "svelte";
  import { getFullScreenOverlays } from "../nav/full-screen.ts";
  import { focusInitial, restoreFocus, trapTab } from "./focus.ts";
  import { findHost, pushLayer, refreshLayers } from "./layers.ts";

  interface Props {
    open: boolean;
    modal?: boolean;
    /** Keep Tab inside the layer. Defaults to `modal`. */
    trap?: boolean | undefined;
    onEscape?: (() => void) | undefined;
    onOutsidePress?: ((event: PointerEvent) => void) | undefined;
    /** Elements that count as inside the layer, such as a popover's anchor. */
    inside?: (() => readonly (Element | null | undefined)[]) | undefined;
    /** Move focus into the layer on open. */
    moveFocus?: boolean;
    /** Put focus back on close. */
    returnFocus?: boolean;
    /**
     * `popup` layers (popovers, menus) sit above sheets and dialogs. `takeover`
     * layers (a pause, the end of a game) sit above everything.
     */
    tier?: "overlay" | "popup" | "takeover";
    /**
     * A transient layer closes, as Escape would close it, when a blocking
     * takeover opens. A layer that stays (a takeover, the media viewer, the
     * photo editor) sets this off.
     */
    transient?: boolean;
    content: Snippet<[OverlayState]>;
  }

  const {
    open,
    modal = false,
    trap,
    onEscape,
    onOutsidePress,
    inside,
    moveFocus = true,
    returnFocus = true,
    tier = "overlay",
    transient = true,
    content,
  }: Props = $props();

  // A takeover opening asks what is open to close. Only layers that Escape
  // closes take part: a blocking sheet or a dialog that cannot be dismissed
  // stays, under the takeover.
  const fullScreen = getFullScreenOverlays();
  $effect(() => {
    if (fullScreen === undefined || !open || !transient) return;
    return fullScreen.onDismissTransients(() => onEscape?.());
  });

  // A modal layer covers the bottom bar (the tab bar, the navigation bar), on
  // every platform, so no sheet or dialog shows under it or hands out presses
  // to it. The native tab bar hides through the same count.
  $effect(() => {
    if (fullScreen === undefined || !open || !modal) return;
    return fullScreen.registerModal();
  });

  /** The longest an exit may take before the layer is removed anyway. */
  const EXIT_LIMIT_MS = 1000;

  let mounted = $state(false);
  let closing = $state(false);
  let layer = $state<HTMLElement>();

  // Open and close. The layer stays mounted through the exit animation.
  $effect(() => {
    if (open) {
      mounted = true;
      closing = false;
    } else if (untrack(() => mounted)) {
      closing = true;
    }
  });

  // Register the layer while it is open.
  $effect(() => {
    if (!open || !layer) return;
    const element = layer;
    const previous = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const host = findHost(element);
    // The layer moves to the outermost root, so it would lose the role of the
    // screen it was opened from (the hider's orange). It keeps it as an attribute.
    const origin = element.parentElement?.closest(".wp-root");
    const role = origin?.getAttribute("data-role");
    if (role !== null && role !== undefined && origin !== host) {
      element.setAttribute("data-role", role);
    }
    if (element.parentElement !== host) host.append(element);
    const remove = pushLayer({
      element,
      get modal() {
        return modal;
      },
      get onEscape() {
        return onEscape;
      },
      get onOutsidePress() {
        return onOutsidePress;
      },
      get inside() {
        return inside;
      },
    });
    if (moveFocus) focusInitial(element);
    return () => {
      remove();
      if (returnFocus) restoreFocus(previous);
    };
  });

  // The layer lives in the host, outside the DOM of the component that drew
  // it. When that component goes away with a parent block (a page left with a
  // sheet open), Svelte removes only the parent's own nodes, so the layer
  // would stay behind, frozen, and a second one would come with the page.
  // It is removed here.
  $effect(() => {
    const element = layer;
    if (!element) return;
    return () => element.remove();
  });

  // A layer can turn modal or not while open (a peeked sheet).
  $effect(() => {
    void modal;
    refreshLayers();
  });

  // Unmount when the exit animation has finished. Only animations that end
  // count: an endless one inside the content (a spinner) or one that waits
  // to be released (a ripple) would keep the layer for ever. A bounded
  // fallback covers anything else that does not finish.
  $effect(() => {
    if (!closing || !layer) return;
    const element = layer;
    let cancelled = false;
    const done = (): void => {
      if (cancelled) return;
      cancelled = true;
      mounted = false;
      closing = false;
    };
    const exits = element.getAnimations({ subtree: true }).filter(
      (animation) =>
        animation.playState !== "paused" &&
        Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0),
    );
    void Promise.allSettled(exits.map((animation) => animation.finished))
      .then(done);
    const fallback = setTimeout(done, EXIT_LIMIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(fallback);
    };
  });

  function onKeydown(event: KeyboardEvent): void {
    if (layer !== undefined && (trap ?? modal)) trapTab(event, layer);
  }
</script>

{#if mounted}
  <!-- Keys are handled here so Tab stays in the layer. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={layer}
    class="layer"
    data-tier={tier}
    data-wp-layer
    inert={closing || undefined}
    onkeydown={onKeydown}
  >
    {@render content({ closing })}
  </div>
{/if}

<style>
  .layer {
    position: absolute;
    inset: 0;
    z-index: 10;
    overflow: hidden;
    pointer-events: none;
  }

  /* Popups (popovers, menus, tooltips) keep to the safe area: their layer's
     padding is the area they are placed in. Layers that fill the screen (a
     dialog's scrim, a sheet, a takeover) cover it, and handle the insets
     themselves. */
  /* Above every other layer and the toasts: a takeover is never under a menu. */
  .layer[data-tier="takeover"] {
    z-index: 60;
  }

  .layer[data-tier="popup"] {
    z-index: 40;
    box-sizing: border-box;
    padding-block-start: var(--wp-inset-top, env(safe-area-inset-top, 0px));
    padding-block-end: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    padding-inline-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    padding-inline-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
  }
</style>
