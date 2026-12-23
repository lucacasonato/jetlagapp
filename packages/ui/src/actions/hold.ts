// The hold-to-confirm gesture as a small state machine (04 §5.2), apart from
// the component so it can be tested with a fake timer.

export type HoldState = "idle" | "holding" | "confirmed" | "cancelled";

export interface HoldTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface HoldOptions {
  readonly durationMs: number;
  /** Called once when a hold lasts the full duration. */
  readonly onConfirm: () => void;
  /** Called when the hold ends early. */
  readonly onCancel?: () => void;
  /** Called after every state change. */
  readonly onChange?: (state: HoldState) => void;
  readonly timers?: HoldTimers;
}

export interface Hold {
  readonly state: HoldState;
  /** The press began. */
  start(): void;
  /** The press ended, or left the control. */
  release(): void;
}

const BROWSER_TIMERS: HoldTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createHold(options: HoldOptions): Hold {
  const timers = options.timers ?? BROWSER_TIMERS;
  let state: HoldState = "idle";
  let handle: unknown;

  const change = (next: HoldState): void => {
    state = next;
    options.onChange?.(next);
  };

  return {
    get state() {
      return state;
    },
    start() {
      if (state === "holding") return;
      change("holding");
      handle = timers.set(() => {
        handle = undefined;
        change("confirmed");
        options.onConfirm();
      }, options.durationMs);
    },
    release() {
      if (state === "holding") {
        timers.clear(handle);
        handle = undefined;
        change("cancelled");
        options.onCancel?.();
      } else if (state === "confirmed") {
        change("idle");
      }
    },
  };
}
