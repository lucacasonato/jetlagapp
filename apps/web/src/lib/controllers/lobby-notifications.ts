// Notifications in the lobby (03 §3.4): the primer shows on the first lobby
// this device opens, after joining or creating a room, and not during
// onboarding. "Not now" never blocks. What is left is a row: "turn on" while
// the system has not been asked, "fix" (the app's notification settings) once
// it said no. The state is read from the system each time the lobby opens and
// each time the app comes back to the front, so a change made in the system
// settings shows at once.
import type { Primers } from "./primers.ts";

/** What the lobby row shows. `granted` shows nothing. */
export type LobbyNotificationState = "granted" | "denied" | "notAsked";

/** Set once the lobby has offered the primer. Not per room: one offer per install. */
export const PRIMED_KEY = "jl.notificationsPrimed";

type Store = Pick<Storage, "getItem" | "setItem">;
type PrimersLike = Pick<Primers, "status" | "ask" | "openSettingsFor">;

export class LobbyNotifications {
  readonly #primers: PrimersLike;
  readonly #store: Store | undefined;
  readonly #auto: boolean;
  readonly #sync: (() => Promise<void>) | undefined;
  readonly #listeners = new Set<(state: LobbyNotificationState) => void>();
  #state: LobbyNotificationState = "granted";
  #stopped = false;

  constructor(options: {
    primers: PrimersLike;
    store?: Store | undefined;
    /**
     * Show the primer by itself on the first lobby. In a shell only: a
     * browser asks from a gesture, so there the row is what offers it.
     */
    autoPrompt?: boolean | undefined;
    /** Registers the push token once the permission is granted. */
    sync?: (() => Promise<void>) | undefined;
  }) {
    this.#primers = options.primers;
    this.#store = options.store;
    this.#auto = options.autoPrompt ?? true;
    this.#sync = options.sync;
  }

  get state(): LobbyNotificationState {
    return this.#state;
  }

  onChange(listener: (state: LobbyNotificationState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  stop(): void {
    this.#stopped = true;
    this.#listeners.clear();
  }

  /**
   * The lobby opened. Reads the state; on the first lobby of this device that
   * has not asked yet, shows the primer.
   */
  async arrive(): Promise<void> {
    await this.refresh();
    if (
      !this.#auto || this.#stopped || this.#state !== "notAsked" ||
      this.#primed()
    ) return;
    this.#markPrimed();
    await this.#primers.ask("notifications");
    await this.refresh();
  }

  /** Reads the system again: on opening, and on coming back to the front. */
  async refresh(): Promise<void> {
    let next: LobbyNotificationState;
    try {
      const status = await this.#primers.status("notifications");
      next = status === "granted"
        ? "granted"
        : status === "notAsked"
        ? "notAsked"
        : "denied";
    } catch {
      // Without an answer there is nothing to warn about.
      next = "granted";
    }
    if (this.#stopped) return;
    if (next === "granted") void this.#sync?.();
    if (next === this.#state) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener(next);
  }

  /** The row was pressed: the primer, or the system settings once it said no. */
  async press(): Promise<void> {
    if (
      this.#state === "denied" &&
      await this.#primers.openSettingsFor("notifications")
    ) {
      return;
    }
    await this.#primers.ask("notifications");
    await this.refresh();
  }

  #primed(): boolean {
    try {
      return this.#store?.getItem(PRIMED_KEY) === "1";
    } catch {
      return false;
    }
  }

  #markPrimed(): void {
    try {
      this.#store?.setItem(PRIMED_KEY, "1");
    } catch {
      // Without storage the sheet may show again on the next lobby.
    }
  }
}
