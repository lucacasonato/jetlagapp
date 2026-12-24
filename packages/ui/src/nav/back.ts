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
// It returns `default` when nobody took it: the shell then does what the
// system does (leave the app, or the browser goes back).
//
// Predictive back (Android) is a gesture in three steps. The shell forwards
// the bridge events `nav.backProgress`, `nav.backCommit` and `nav.backCancel`
// to `backProgress`, `backCommit` and `backCancel`. The top registered
// predictive target (the top `StackScreen`) draws the preview.
//
// TODO(NAT-03): call `handleBack` from the bridge's plain back event (the
// three-button back) and the three functions above from the progress events.
// TODO(CLI-01): on the web, call `handleBack` from the router's `popstate`
// listener, and push the history entry back when it returns `handled`.

import { dismissTopLayer, hasDismissibleLayer } from "../overlays/layers.ts";

export type BackResult = "handled" | "default";

export type BackHandlerFn = () => BackResult;

const handlers: BackHandlerFn[] = [];

/** Adds a handler on top. Returns the function that removes it. */
export function registerBackHandler(handler: BackHandlerFn): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Asks the registered handlers only, top first. */
export function runBackHandlers(): BackResult {
  // A handler may remove itself or others while running.
  for (const handler of [...handlers].reverse()) {
    if (handlers.includes(handler) && handler() === "handled") return "handled";
  }
  return "default";
}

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
