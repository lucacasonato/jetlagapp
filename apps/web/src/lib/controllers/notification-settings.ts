// The notification settings of the signed-in person (03 §2.5 P4, §7.4): read
// once, changed one switch at a time, saved whole to `PUT /v1/me/notifications`.
// A switch moves at once and goes back if the save fails. Saves run one after
// another, so two quick taps end with the last one. No clients, no DOM: the
// screen owns the instance and reads `state`.
import type {
  NotificationSettings,
  OptionalCategory,
  QuietHours,
} from "@jetlag/api";
import type { Api } from "@jetlag/client";

type NotificationsApi = Pick<
  Api["me"]["notifications"],
  "get" | "update" | "test"
>;

/** What the test notification did, for the line under its button. */
export type TestResult =
  | { readonly kind: "sent"; readonly devices: number }
  | { readonly kind: "failed" };

export type SettingsState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | {
    readonly kind: "ready";
    readonly settings: NotificationSettings;
    /** A save is in flight or waiting. */
    readonly saving: boolean;
    /** The last save did not go through, and the switches went back. */
    readonly saveFailed: boolean;
    readonly testing: boolean;
    readonly test?: TestResult;
  };

export class NotificationSettingsModel {
  readonly #api: NotificationsApi;
  /** The IANA zone of this device, which quiet hours are read in. */
  readonly #zone: () => string;
  readonly #listeners = new Set<() => void>();
  #state: SettingsState = { kind: "loading" };
  /** What the server has. A failed save goes back to it. */
  #saved: NotificationSettings | undefined;
  #saving = false;

  constructor(api: NotificationsApi, zone: () => string) {
    this.#api = api;
    this.#zone = zone;
  }

  get state(): SettingsState {
    return this.#state;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async load(): Promise<void> {
    this.#set({ kind: "loading" });
    try {
      const settings = await this.#api.get();
      this.#saved = settings;
      this.#set(ready(settings));
    } catch (error) {
      console.error(error);
      this.#set({ kind: "failed" });
    }
  }

  // --- Changes --------------------------------------------------------------

  setMaster(on: boolean): Promise<void> {
    return this.#change((s) => ({ ...s, master: on }));
  }

  setCategory(category: OptionalCategory, on: boolean): Promise<void> {
    return this.#change((s) => ({
      ...s,
      categories: { ...s.categories, [category]: on },
    }));
  }

  setHideDetails(on: boolean): Promise<void> {
    return this.#change((s) => ({ ...s, hideDetails: on }));
  }

  /** Turns quiet hours on or off, and changes their times. The zone is this device's. */
  setQuietHours(
    change: Partial<Pick<QuietHours, "enabled" | "from" | "to">>,
  ): Promise<void> {
    return this.#change((s) => ({
      ...s,
      quietHours: { ...s.quietHours, ...change, timeZone: this.#zone() },
    }));
  }

  /** Sends the test notification to the devices of the person. */
  async sendTest(): Promise<void> {
    const current = this.#state;
    if (current.kind !== "ready" || current.testing) return;
    this.#set({ ...current, testing: true });
    let test: TestResult;
    try {
      test = { kind: "sent", devices: (await this.#api.test()).devices };
    } catch (error) {
      console.error(error);
      test = { kind: "failed" };
    }
    const after = this.#state;
    if (after.kind === "ready") this.#set({ ...after, testing: false, test });
  }

  // --- Saving ---------------------------------------------------------------

  async #change(
    update: (settings: NotificationSettings) => NotificationSettings,
  ): Promise<void> {
    const current = this.#state;
    if (current.kind !== "ready") return;
    this.#set({
      ...current,
      settings: update(current.settings),
      saving: true,
      saveFailed: false,
    });
    // One save at a time: a change made during a save is sent after it.
    if (this.#saving) return;
    this.#saving = true;
    try {
      for (;;) {
        const now = this.#state;
        if (now.kind !== "ready") return;
        const sent = now.settings;
        try {
          this.#saved = await this.#api.update(sent);
        } catch (error) {
          console.error(error);
          if (this.#saved !== undefined) {
            this.#set({ ...ready(this.#saved), saveFailed: true });
          }
          return;
        }
        const after = this.#state;
        if (after.kind !== "ready") return;
        if (after.settings === sent) {
          this.#set({ ...after, settings: this.#saved, saving: false });
          return;
        }
      }
    } finally {
      this.#saving = false;
    }
  }

  #set(next: SettingsState): void {
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

function ready(settings: NotificationSettings): SettingsState & {
  kind: "ready";
} {
  return {
    kind: "ready",
    settings,
    saving: false,
    saveFailed: false,
    testing: false,
  };
}
