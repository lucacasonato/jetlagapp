// The toast queue (04 §5.3): what is showing, for how long, and what happens
// to the timer while a person is reading or reaching for the action.
//
// A toast with an action stays at least 6 seconds, so there is time to reach
// the action (WCAG 2.2.1). Hovering or focusing a toast stops its timer; it
// starts again from the full time when the pointer or focus leaves.

import { getContext, setContext } from "svelte";
import type { ActionSpec } from "../internal/actions.ts";
import type { TextContent } from "../msg.ts";

export const TOAST_TONES = [
  "neutral",
  "success",
  "info",
  "warning",
  "danger",
] as const;
export type ToastTone = (typeof TOAST_TONES)[number];

export interface ToastInput {
  readonly msg: TextContent;
  readonly tone?: ToastTone;
  readonly action?: ActionSpec;
  /** How long it stays. Default 4 s, and at least 6 s with an action. */
  readonly duration?: Temporal.Duration;
}

export interface ToastItem {
  readonly id: number;
  readonly msg: TextContent;
  readonly tone: ToastTone;
  readonly action: ActionSpec | undefined;
}

export const DEFAULT_MILLISECONDS = 4000;
export const ACTION_MINIMUM_MILLISECONDS = 6000;
/** More than this many toasts at once drops the oldest. */
export const MAX_VISIBLE = 3;

/** How long a toast stays, in milliseconds. */
export function toastMilliseconds(input: ToastInput): number {
  const asked = input.duration === undefined
    ? DEFAULT_MILLISECONDS
    : input.duration.total({ unit: "milliseconds" });
  return input.action === undefined
    ? asked
    : Math.max(asked, ACTION_MINIMUM_MILLISECONDS);
}

export interface Toasts {
  readonly items: readonly ToastItem[];
  /** Shows a toast. Returns its id. */
  show(input: ToastInput): number;
  dismiss(id: number): void;
  /** Stops the timer, while the pointer or focus is on the toast. */
  hold(id: number): void;
  /** Starts the timer again from the full time. */
  release(id: number): void;
  /** Calls `listener` after every change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

export interface ToastOptions {
  readonly maxVisible?: number;
}

export function createToasts(options: ToastOptions = {}): Toasts {
  const max = options.maxVisible ?? MAX_VISIBLE;
  let items: readonly ToastItem[] = [];
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const times = new Map<number, number>();
  const listeners = new Set<() => void>();
  let next = 1;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const stop = (id: number) => {
    const timer = timers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(id);
  };

  const start = (id: number) => {
    stop(id);
    const ms = times.get(id);
    if (ms === undefined) return;
    timers.set(id, setTimeout(() => api.dismiss(id), ms));
  };

  const api: Toasts = {
    get items() {
      return items;
    },
    show(input) {
      const id = next++;
      const item: ToastItem = {
        id,
        msg: input.msg,
        tone: input.tone ?? "neutral",
        action: input.action,
      };
      items = [...items, item];
      times.set(id, toastMilliseconds(input));
      for (const old of items.slice(0, -max)) api.dismiss(old.id);
      start(id);
      emit();
      return id;
    },
    dismiss(id) {
      stop(id);
      times.delete(id);
      const before = items.length;
      items = items.filter((item) => item.id !== id);
      if (items.length !== before) emit();
    },
    hold: stop,
    release: start,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return api;
}

const KEY = Symbol("jetlag.toasts");

export function setToasts(value: Toasts): void {
  setContext(KEY, value);
}

/** The toast queue of the nearest `ToastHost`. */
export function getToasts(): Toasts {
  const value = getContext<Toasts | undefined>(KEY);
  if (value === undefined) {
    throw new Error("No toast queue: wrap the component in a ToastHost.");
  }
  return value;
}
