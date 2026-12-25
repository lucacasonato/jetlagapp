// The stack of open overlay layers (dialogs, sheets, popovers, menus). It
// makes the background inert under a modal layer, sends Escape and outside
// presses to the top layer only, and gives the shells one call that closes the
// top layer for the Android back button (`dismissTopLayer`).
//
// Layers live in a host element (the outermost `.wp-root`), next to the app
// content. The content is made `inert`, which removes it from the focus order
// and the accessibility tree. Live regions (`data-wp-live`) stay active, so
// announcements still reach screen readers while a dialog is open.

export interface Layer {
  /** The layer's root element, a child of the host. */
  readonly element: HTMLElement;
  /** A modal layer makes everything else in its host inert. */
  readonly modal: boolean;
  /** Escape, or the system back gesture. */
  readonly onEscape?: (() => void) | undefined;
  /** A press outside the layer (and outside `inside()`). */
  readonly onOutsidePress?: ((event: PointerEvent) => void) | undefined;
  /** Elements that count as inside, such as the anchor of a popover. */
  readonly inside?: (() => readonly (Element | null | undefined)[]) | undefined;
}

const stack: Layer[] = [];
/** Elements this module made inert, so it never clears an `inert` it did not set. */
const inerted = new Set<Element>();
let listening = false;
const changeListeners = new Set<() => void>();

/** Calls `listener` when a layer is added or removed. Returns the remover. */
export function onLayersChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function layersChanged(): void {
  for (const listener of [...changeListeners]) listener();
}

/** Marks live regions (announcer, toasts): they stay active under a modal layer. */
const LIVE = "data-wp-live";

function applyInert(): void {
  const desired = new Set<Element>();
  const hosts = new Set<Element>();
  for (const layer of stack) {
    if (layer.element.parentElement !== null) {
      hosts.add(layer.element.parentElement);
    }
  }
  for (const host of hosts) {
    const inHost = stack.filter((layer) =>
      layer.element.parentElement === host
    );
    let top = -1;
    inHost.forEach((layer, index) => {
      if (layer.modal) top = index;
    });
    if (top < 0) continue;
    const active = inHost.slice(top).map((layer) => layer.element);
    // Everything in the host is inert, except the active layers and live
    // regions, and the elements that hold them.
    const walk = (container: Element) => {
      for (const child of Array.from(container.children)) {
        if (active.includes(child as HTMLElement) || child.hasAttribute(LIVE)) {
          continue;
        }
        const holdsKept = child.querySelector(`[${LIVE}]`) !== null ||
          active.some((element) => child.contains(element));
        if (holdsKept) walk(child);
        else desired.add(child);
      }
    };
    walk(host);
  }
  for (const element of Array.from(inerted)) {
    if (!desired.has(element)) {
      element.removeAttribute("inert");
      inerted.delete(element);
    }
  }
  for (const element of desired) {
    if (!element.hasAttribute("inert")) {
      element.setAttribute("inert", "");
      inerted.add(element);
    }
  }
}

function insideLayer(layer: Layer, target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  if (layer.element.contains(target)) return true;
  return (layer.inside?.() ?? []).some((el) => el?.contains(target) === true);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const top = stack[stack.length - 1];
  if (top?.onEscape === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  top.onEscape();
}

function onPointerdown(event: PointerEvent): void {
  const top = stack[stack.length - 1];
  if (top?.onOutsidePress === undefined) return;
  if (insideLayer(top, event.target)) return;
  top.onOutsidePress(event);
}

function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener("keydown", onKeydown, true);
  document.addEventListener("pointerdown", onPointerdown, true);
}

function unlisten(): void {
  if (!listening || stack.length > 0) return;
  listening = false;
  document.removeEventListener("keydown", onKeydown, true);
  document.removeEventListener("pointerdown", onPointerdown, true);
}

/** Adds a layer on top. Returns the function that removes it. */
export function pushLayer(layer: Layer): () => void {
  stack.push(layer);
  listen();
  applyInert();
  layersChanged();
  return () => {
    const index = stack.indexOf(layer);
    if (index >= 0) stack.splice(index, 1);
    applyInert();
    unlisten();
    layersChanged();
  };
}

/** Recomputes which content is inert, after a layer's `modal` changed. */
export function refreshLayers(): void {
  applyInert();
}

/** True when the layer is the top one. */
export function isTopLayer(element: HTMLElement): boolean {
  return stack[stack.length - 1]?.element === element;
}

/**
 * Closes the top layer as Escape does. For the Android back button and the
 * iOS dismiss gesture. Returns whether a layer took it.
 */
export function dismissTopLayer(): boolean {
  const top = stack[stack.length - 1];
  if (top?.onEscape === undefined) return false;
  top.onEscape();
  return true;
}

/** True when a layer is open that Escape or back would close. */
export function hasDismissibleLayer(): boolean {
  return stack[stack.length - 1]?.onEscape !== undefined;
}

/** The outermost app root above `element`, where layers are mounted. */
export function findHost(element: Element): HTMLElement {
  let found: HTMLElement | null = null;
  for (
    let node: Element | null = element;
    node !== null;
    node = node.parentElement
  ) {
    if (node instanceof HTMLElement && node.classList.contains("wp-root")) {
      found = node;
    }
  }
  return found ?? document.body;
}
