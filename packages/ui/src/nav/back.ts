// The back chain (04 §3.5, `BackHandler`). One entry point for every way the
// user can ask to go back: the Android back button and gesture, the iOS
// edge swipe, the browser's back button. The shells and the router call the
// functions below; screens register handlers.
//
// `handleBack()` asks, in order:
//   1. the top overlay layer (dialog, sheet, menu), which closes;
//   2. the registered handlers, the most recently registered first. A form
//      with unsent changes registers one that returns `handled` to veto, and a
//      `StackScreen` registers one that pops it. Children register after their
//      parent, so a form inside a screen is asked before the screen.
//   3. the fallback handlers (`fallback: true`), also the latest first. A tab
//      bar registers one that goes to the first tab: whatever is open inside
//      a tab, a screen of its stack or a form, is asked before it, whatever
//      the order they mounted in.
// It returns `default` when nobody took it: the shell then does what the
// system does (leave the app, or the browser goes back).
//
// Predictive back (Android) is a gesture in three steps. The shell forwards
// the bridge events `nav.backProgress`, `nav.backCommit` and `nav.backCancel`
// to `backProgress`, `backCommit` and `backCancel`. The top registered
// predictive target (the top `StackScreen`) draws the preview.
//
// `connectNativeBack` (native-chrome.ts) wires the bridge's back events to
// these functions. On the web, `apps/web` calls `handleBack` from the router's
// `popstate` (`beforeNavigate`) and cancels the navigation when it returns
// `handled`.

import {
  dismissTopLayer,
  hasDismissibleLayer,
  onLayersChange,
} from "../overlays/layers.ts";

export type BackResult = "handled" | "default";

export type BackHandlerFn = () => BackResult;

interface Entry {
  readonly handler: BackHandlerFn;
  /** Whether the handler would take a back request right now. */
  readonly wants: () => boolean;
  /** Asked after every handler that is not a fallback. */
  readonly fallback: boolean;
}

const handlers: Entry[] = [];

/**
 * Adds a handler on top. Returns the function that removes it.
 *
 * `wants` says whether the handler would take a back request now, without
 * running it. The shell uses it to know if it should send back requests at
 * all (`subscribeBackWanted`). Call `refreshBackWanted()` when its answer
 * changes. Without it, a handler always counts as wanting back.
 *
 * A `fallback` handler is asked after all the others, however late they were
 * registered: it is what back does when nothing inside the screen took it.
 */
export function registerBackHandler(
  handler: BackHandlerFn,
  wants: () => boolean = () => true,
  options: { readonly fallback?: boolean } = {},
): () => void {
  const entry: Entry = { handler, wants, fallback: options.fallback === true };
  handlers.push(entry);
  refreshBackWanted();
  return () => {
    const index = handlers.lastIndexOf(entry);
    if (index >= 0) handlers.splice(index, 1);
    refreshBackWanted();
  };
}

/** Asks the registered handlers only, top first. */
export function runBackHandlers(): BackResult {
  // A handler may remove itself or others while running.
  const asked = [...handlers].reverse();
  const ordered = [
    ...asked.filter((entry) => !entry.fallback),
    ...asked.filter((entry) => entry.fallback),
  ];
  for (const entry of ordered) {
    if (handlers.includes(entry) && entry.handler() === "handled") {
      return "handled";
    }
  }
  return "default";
}

/**
 * True when a back request would be taken: an overlay layer would close, or
 * a registered handler wants it. False means `handleBack()` would do nothing,
 * and the system may handle back itself.
 */
export function wantsBack(): boolean {
  return hasDismissibleLayer() || handlers.some((entry) => entry.wants());
}

const wantedListeners = new Set<(wanted: boolean) => void>();
let lastWanted = false;

/** Tells the subscribers again if `wantsBack()` changed. */
export function refreshBackWanted(): void {
  const wanted = wantsBack();
  if (wanted === lastWanted) return;
  lastWanted = wanted;
  for (const listener of [...wantedListeners]) listener(wanted);
}

/**
 * Calls `listener` with the current answer of `wantsBack()` and again each
 * time it changes. Returns the function that stops it.
 */
export function subscribeBackWanted(
  listener: (wanted: boolean) => void,
): () => void {
  wantedListeners.add(listener);
  lastWanted = wantsBack();
  listener(lastWanted);
  return () => {
    wantedListeners.delete(listener);
  };
}

// Layers open and close without a handler registering.
onLayersChange(refreshBackWanted);

/** A back request: overlay layers first, then the handlers. */
export function handleBack(): BackResult {
  if (dismissTopLayer()) return "handled";
  return runBackHandlers();
}

/** Which screen edge the predictive back gesture started from. */
export type BackEdge = "left" | "right";

/** What draws the preview of a predictive back gesture. */
export interface PredictiveTarget {
  /** `progress` is 0 to 1. */
  progress(progress: number, edge: BackEdge): void;
  /** The gesture was committed. Returns what the back request did. */
  commit(): BackResult;
  cancel(): void;
}

const targets: PredictiveTarget[] = [];

export function registerPredictiveTarget(target: PredictiveTarget): () => void {
  targets.push(target);
  return () => {
    const index = targets.lastIndexOf(target);
    if (index >= 0) targets.splice(index, 1);
  };
}

function topTarget(): PredictiveTarget | undefined {
  return targets[targets.length - 1];
}

/** Gesture progress from the shell. Nothing is drawn while a layer is open. */
export function backProgress(progress: number, edge: BackEdge): void {
  if (hasDismissibleLayer()) return;
  topTarget()?.progress(Math.min(1, Math.max(0, progress)), edge);
}

/** The gesture was committed: the same as a back request. */
export function backCommit(): BackResult {
  const target = topTarget();
  if (hasDismissibleLayer() || target === undefined) {
    target?.cancel();
    return handleBack();
  }
  return target.commit();
}

/** The gesture was cancelled: the preview springs back. */
export function backCancel(): void {
  topTarget()?.cancel();
}
