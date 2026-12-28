import type { Cancel, LocalClock, SyncState, Timers } from "@jetlag/client";

/** A state the app gives `ConnectionStatusBanner`. */
export type BannerState = "online" | "reconnecting" | "offline" | "maintenance";

/** Whether a sync state is a working connection. */
export function connectedState(state: SyncState): boolean {
  return state.kind === "live" || state.kind === "catching_up";
}

/**
 * What `ConnectionStatusBanner` shows for a sync state (03 §9.5). `connected`
 * says whether the connection has worked since the banner was expected: the
 * first connect of a game screen is not a reconnect, so it shows nothing, and
 * so no "Back online" when it lands. It still says offline if it never lands.
 */
export function bannerState(
  state: SyncState,
  connected: boolean,
): BannerState {
  switch (state.kind) {
    case "live":
    case "catching_up":
      return "online";
    case "reconnecting":
      return connected ? "reconnecting" : "online";
    case "offline":
      return "offline";
    case "server_unavailable":
      return "maintenance";
  }
}

/**
 * Whether the connection banner may show at all: a connection is expected, or
 * changes wait in the outbox (the banner then says they are saved on the
 * device). Otherwise it is not mounted, so leaving a game while offline does
 * not flash "Back online".
 */
export function bannerShown(expected: boolean, pending: number): boolean {
  return expected || pending > 0;
}

/** How long a lost connection shows nothing while it comes back. */
export const BANNER_GRACE = Temporal.Duration.from({ seconds: 5 });

/**
 * A timer that fires this much later than asked slept with the page: it was
 * frozen (a locked phone, a tab in the background).
 */
const SLEPT = Temporal.Duration.from({ seconds: 1 });

export interface BannerGraceOptions {
  /** The app's clock and timers (`systemLocalClock`, `systemTimers`). */
  local: LocalClock;
  timers: Timers;
  /** Whether the page can be seen. A hidden page shows nothing new. */
  visible: () => boolean;
  onChange: (shown: BannerState) => void;
  grace?: Temporal.Duration;
}

/**
 * What the connection banner shows, with a grace (`BANNER_GRACE`). A connection
 * that drops shows nothing while it reconnects, and "offline" (or
 * "reconnecting") only if it is still gone when the grace is over. One that is
 * back within the grace shows neither that nor "Back online": the banner never
 * left "online", and "Back online" only follows a lost connection that showed.
 *
 * Locking a phone drops the socket, and a page that was frozen finds its own
 * timers late, so the grace starts again when the page is seen again
 * (`resumed`) and when its timer slept. Maintenance is the server's own word,
 * and shows at once.
 */
export class BannerGrace {
  readonly #o: BannerGraceOptions;
  readonly #grace: Temporal.Duration;
  #raw: BannerState = "online";
  #shown: BannerState = "online";
  /** When the running grace started (monotonic), while one runs. */
  #since: Temporal.Duration | undefined;
  #timer: Cancel | undefined;

  constructor(options: BannerGraceOptions) {
    this.#o = options;
    this.#grace = options.grace ?? BANNER_GRACE;
  }

  shown(): BannerState {
    return this.#shown;
  }

  /** The state of the connection (`bannerState`). */
  set(raw: BannerState): void {
    this.#raw = raw;
    if (raw === "online" || raw === "maintenance") {
      this.#stop();
      this.#show(raw);
    } else if (this.#shown !== "online") {
      // A lost connection is already on screen: it says how it is now.
      this.#show(raw);
    } else if (this.#since === undefined) {
      this.#start();
    }
  }

  /** The page is seen again (visible again, or the app in the foreground). */
  resumed(): void {
    if (this.#since !== undefined) this.#start();
  }

  stop(): void {
    this.#stop();
  }

  #start(): void {
    this.#timer?.();
    this.#since = this.#o.local.mono();
    this.#timer = this.#o.timers.after(this.#grace, () => this.#expired());
  }

  #stop(): void {
    this.#timer?.();
    this.#timer = undefined;
    this.#since = undefined;
  }

  #expired(): void {
    this.#timer = undefined;
    if (this.#since === undefined) return;
    const waited = this.#o.local.mono().subtract(this.#since);
    if (Temporal.Duration.compare(waited, this.#grace.add(SLEPT)) > 0) {
      // The timer slept with the page: the grace runs from now.
      this.#start();
      return;
    }
    // A hidden page waits: the grace starts again when it is seen.
    if (!this.#o.visible()) return;
    this.#since = undefined;
    this.#show(this.#raw);
  }

  #show(state: BannerState): void {
    if (state === this.#shown) return;
    this.#shown = state;
    this.#o.onChange(state);
  }
}
