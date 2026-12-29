// The state layer (04 §3.2): hover, press and focus feedback for anything that
// can be pressed. Pressable uses it for buttons, and the components that are
// not a Pressable (Switch, Checkbox, Radio, Segmented, Tabs, Menu, Accordion,
// list rows) use it on their own host element:
//
//   <label class="row">              <!-- position: relative; has the shape -->
//     <StateLayer look={look.value} inert={disabled} />
//     ...
//   </label>
//
// `StateLayer.svelte` draws the layer and its ripples. This file is the
// controller behind it: it listens to the host, decides what is shown, and
// runs the two things that are not drawn by the layer itself, the iOS dim and
// the Android corner morph (both Web Animations on the host and its shape).
//
// What it does per look:
//
// - Android: a hover and press overlay, a ripple that grows from the pointer
//   (from the centre for the keyboard), and optionally a spring corner morph.
// - iOS: no hover. Pressing dims the host softly (`ios: "dim"`) or fills it
//   with a grey highlight (`ios: "highlight"`, for rows). No corner change.
// - Web: a hover and press overlay.
//
// The layer is a child of the host, inside its box, clipped to the host's
// `border-radius` (so it fills a rectangle, a chip or a pill exactly) and
// drawn over the host's content, so content that has a background of its own
// (a pill, a chip) shows it too. It is translucent and takes no pointer
// events. Give the host the shape and, when the hit area is larger than what
// is drawn, make the host the drawn shape and extend the hit area some other
// way (Pressable's `hitSlop="outset"`).
//
// Hover, press, focus and ripples use `opacity` and `transform` only. Nothing
// here makes layout or paint work except the corner morph, which is the one
// property that has to change shape.

import {
  isInside,
  parseDuration,
  pointInside,
  realRadius,
  type RippleGeometry,
  rippleGeometry,
} from "./ripple.ts";
import { readSpring } from "./spring.ts";

export type StateLayerLook = "ios" | "android" | "web";

export interface StateLayerOptions {
  readonly look: StateLayerLook;
  /** Disabled or busy: no hover, press, ripple or morph. */
  readonly inert?: boolean | undefined;
  /** A toggle that is on keeps a quiet overlay (`--wp-state-selected`). */
  readonly selected?: boolean | undefined;
  /** Android ripple. Default on for Android. */
  readonly ripple?: boolean | undefined;
  /**
   * Android corner morph while pressed, from the shape's real radius to
   * `--wp-radius-button-pressed`, on a spring, both ways. Set
   * `--wp-press-morph: none` on the shape to turn it off (a connected group).
   */
  readonly morph?: boolean | undefined;
  /** The element that owns the corner radius. Default: the host. */
  readonly shape?: (() => HTMLElement | null | undefined) | undefined;
  /** iOS press: `dim` for controls, `highlight` for rows. */
  readonly ios?: "dim" | "highlight" | undefined;
  /** A focus overlay on keyboard focus (`:focus-visible`). Default off. */
  readonly focus?: boolean | undefined;
  /** Keys that start a ripple and a press. Default Enter and Space. */
  readonly keys?: readonly string[] | undefined;
  /**
   * A selector for controls inside the host that have a state layer of their
   * own (a row's trailing button). A press that starts in one is not a press
   * of the host: the host does not dim, ripple or morph for it. Hover and
   * focus still follow the host, so a row stays one hovered surface.
   */
  readonly exclude?: string | undefined;
}

/** What the layer draws. */
export interface StateLayerView {
  readonly hover: boolean;
  readonly press: boolean;
  readonly focus: boolean;
}

/** A ripple the layer is drawing. The controller ends it when the press ends. */
export interface RippleHandle {
  release(): void;
}

export interface StateLayerHooks {
  view(view: StateLayerView): void;
  ripple(geometry: RippleGeometry): RippleHandle;
}

export interface StateLayerController {
  update(options: StateLayerOptions): void;
  destroy(): void;
}

const DIM = 0.7;

function reducedMotion(host: Element): boolean {
  const motion = host.closest("[data-motion]")?.getAttribute("data-motion");
  if (motion === "reduced") return true;
  return motion !== "full" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function duration(host: Element, name: string, fallback: number): number {
  return parseDuration(getComputedStyle(host).getPropertyValue(name), fallback);
}

export function createStateLayer(
  host: HTMLElement,
  hooks: StateLayerHooks,
  initial: StateLayerOptions,
  // The element that gets the events. It is the host unless the layer is drawn
  // on a part of the control (the indicator pill behind a nav bar icon), which
  // the whole control (the item) feeds.
  source: HTMLElement = host,
): StateLayerController {
  let options = initial;

  let hovering = false;
  let focused = false;
  let pressing = false;
  // A press is shown for at least the minimum time, so a quick tap is seen.
  let shown = false;
  let minDone = true;
  let minTimer: ReturnType<typeof setTimeout> | undefined;
  let ripple: RippleHandle | undefined;
  let dim: Animation | undefined;
  let morph: Animation | undefined;

  const look = (): StateLayerLook => options.look;
  const active = (): boolean => options.inert !== true;
  const ios = (): boolean => look() === "ios";
  const rippling = (): boolean =>
    (options.ripple ?? look() === "android") && !reducedMotion(host);

  function render(): void {
    const on = active();
    hooks.view({
      hover: on && hovering && !ios(),
      press: on && shown && (!ios() || options.ios === "highlight"),
      focus: on && options.focus === true && focused,
    });
    setDim(on && shown && ios() && options.ios !== "highlight");
    if (shown) host.setAttribute("data-held", "true");
    else host.removeAttribute("data-held");
  }

  function setDim(on: boolean): void {
    if (on === (dim !== undefined)) return;
    const fast = duration(host, "--wp-motion-duration-fast", 100);
    if (on) {
      dim = host.animate({ opacity: [1, DIM] }, {
        duration: fast,
        easing: "ease-out",
        fill: "forwards",
      });
    } else {
      const from = Number.parseFloat(getComputedStyle(host).opacity) || DIM;
      dim?.cancel();
      dim = undefined;
      host.animate({ opacity: [from, 1] }, {
        duration: fast,
        easing: "ease-out",
      });
    }
  }

  // The corner morph.
  function shapeOf(): HTMLElement {
    return options.shape?.() ?? host;
  }

  function morphEnabled(shape: HTMLElement): boolean {
    return options.morph === true && look() === "android" &&
      !reducedMotion(host) &&
      getComputedStyle(shape).getPropertyValue("--wp-press-morph").trim() !==
        "none";
  }

  function radiusOf(shape: HTMLElement, value: string): number {
    return realRadius(value, {
      width: shape.offsetWidth,
      height: shape.offsetHeight,
    });
  }

  function morphTo(pressed: boolean): void {
    const shape = shapeOf();
    if (!morphEnabled(shape)) return;
    const from = radiusOf(shape, getComputedStyle(shape).borderTopLeftRadius);
    morph?.cancel();
    morph = undefined;
    // Measured with no animation running. The end of a release is the real
    // radius (half the height of a pill), not the 9999px of the token: the
    // pill is drawn as half its height and the spring must end there.
    const style = getComputedStyle(shape);
    const rest = radiusOf(shape, style.borderTopLeftRadius);
    const target = pressed
      ? Math.min(
        rest,
        radiusOf(shape, style.getPropertyValue("--wp-radius-button-pressed")),
      )
      : rest;
    if (from === target) return;
    const spring = readSpring(shape);
    const animation = shape.animate(
      { borderRadius: [`${from}px`, `${target}px`] },
      {
        duration: spring.durationMs,
        easing: spring.easing,
        fill: pressed ? "forwards" : "none",
      },
    );
    morph = animation;
    animation.finished.then(() => {
      if (!pressed && morph === animation) morph = undefined;
    }, () => {});
  }

  function startRipple(point: { x: number; y: number }): void {
    if (!rippling()) return;
    ripple = hooks.ripple(
      rippleGeometry(point, {
        width: host.offsetWidth,
        height: host.offsetHeight,
      }),
    );
  }

  function releaseRipple(): void {
    ripple?.release();
    ripple = undefined;
  }

  function begin(point: { x: number; y: number }): void {
    if (!active()) return;
    pressing = true;
    shown = true;
    minDone = false;
    clearTimeout(minTimer);
    minTimer = setTimeout(() => {
      minDone = true;
      if (!pressing) finishShown();
    }, duration(host, "--wp-motion-press-min", 100));
    startRipple(point);
    morphTo(true);
    render();
  }

  function finishShown(): void {
    shown = false;
    morphTo(false);
    render();
  }

  function end(): void {
    releaseRipple();
    if (!pressing) return;
    pressing = false;
    if (minDone) finishShown();
  }

  // Dragging off the host cancels the press: the click will not follow.
  function cancel(): void {
    clearTimeout(minTimer);
    minDone = true;
    releaseRipple();
    pressing = false;
    if (shown) finishShown();
  }

  // A press that starts in a control with a layer of its own is not ours.
  const excluded = (event: Event): boolean => {
    const selector = options.exclude;
    if (selector === undefined || !(event.target instanceof Element)) {
      return false;
    }
    const inner = event.target.closest(selector);
    return inner !== null && inner !== source && source.contains(inner);
  };
  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || !active() || excluded(event)) return;
    begin(pointInside(event, host.getBoundingClientRect()));
  };
  const move = (event: PointerEvent): void => {
    if (!pressing || event.buttons === 0) return;
    const rect = source.getBoundingClientRect();
    if (!isInside(pointInside(event, rect), rect)) cancel();
  };
  const enter = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    hovering = true;
    render();
  };
  const leave = (): void => {
    hovering = false;
    if (pressing) cancel();
    render();
  };
  const keys = (): readonly string[] => options.keys ?? ["Enter", " "];
  const keyDown = (event: KeyboardEvent): void => {
    if (event.repeat || !keys().includes(event.key) || excluded(event)) return;
    begin({ x: host.offsetWidth / 2, y: host.offsetHeight / 2 });
  };
  const keyUp = (event: KeyboardEvent): void => {
    if (keys().includes(event.key)) end();
  };
  const focusIn = (event: FocusEvent): void => {
    const target = event.target;
    focused = target instanceof Element && target.matches(":focus-visible");
    render();
  };
  const focusOut = (): void => {
    focused = false;
    cancel();
    render();
  };

  source.addEventListener("pointerdown", down);
  source.addEventListener("pointermove", move);
  source.addEventListener("pointerup", end);
  source.addEventListener("pointercancel", cancel);
  source.addEventListener("pointerenter", enter);
  source.addEventListener("pointerleave", leave);
  source.addEventListener("keydown", keyDown);
  source.addEventListener("keyup", keyUp);
  source.addEventListener("focusin", focusIn);
  source.addEventListener("focusout", focusOut);
  render();

  return {
    update(next) {
      const wasActive = active();
      options = next;
      if (wasActive && !active()) {
        hovering = false;
        cancel();
      }
      render();
    },
    destroy() {
      clearTimeout(minTimer);
      source.removeEventListener("pointerdown", down);
      source.removeEventListener("pointermove", move);
      source.removeEventListener("pointerup", end);
      source.removeEventListener("pointercancel", cancel);
      source.removeEventListener("pointerenter", enter);
      source.removeEventListener("pointerleave", leave);
      source.removeEventListener("keydown", keyDown);
      source.removeEventListener("keyup", keyUp);
      source.removeEventListener("focusin", focusIn);
      source.removeEventListener("focusout", focusOut);
      dim?.cancel();
      morph?.cancel();
      host.removeAttribute("data-held");
    },
  };
}
