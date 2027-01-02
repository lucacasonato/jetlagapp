// The permission primer pattern (03 §3.4, A14): before the system asks, a sheet
// says why, and what stays off without it. `ask(kind)` is what a screen calls
// when it is about to need a permission (the lobby, for notifications and
// location); it answers when the person has decided.
//
// - Already granted: no sheet, answers `granted`.
// - Not asked yet: the sheet, then the system prompt on "Continue".
// - Denied or limited: asking again cannot help, so the sheet explains it and
//   offers the settings where the platform has them.
// - "Not now" is always there and never blocks.
//
// TODO(NAT-06): in the shells the status and the request come from the bridge
// (`location.permissionStatus`, `push.permissionStatus`, …); the web backend
// below is what a browser can do.
import type { PrimerKind, PrimerPlatform, PrimerState } from "@jetlag/ui";

export type PrimerOutcome =
  /** The permission is granted, before or after the prompt. */
  | "granted"
  /** The system said no, or it was already no. */
  | "denied"
  /** "Not now", or the sheet was closed. */
  | "skipped"
  /** An explainer with no prompt was read (`locationRun`). */
  | "acknowledged";

/** What a platform can answer about a permission, and ask for. */
export interface PermissionBackend {
  status(kind: PrimerKind): Promise<PrimerState>;
  /** Shows the system prompt. */
  request(kind: PrimerKind): Promise<PrimerState>;
  /** Opens the system settings page for the app, where the platform has one. */
  openSettings?(kind: PrimerKind): Promise<void>;
}

/** What the sheet shows. */
export interface OpenPrimer {
  kind: PrimerKind;
  state: PrimerState;
  /** The system prompt is on screen. */
  asking: boolean;
}

/** Kinds that end in a system prompt. `locationRun` is an explainer only. */
export function prompts(kind: PrimerKind): boolean {
  return kind !== "locationRun";
}

export class Primers {
  readonly platform: PrimerPlatform;
  readonly #backend: PermissionBackend;
  readonly #listeners = new Set<() => void>();
  #open: OpenPrimer | undefined;
  #settle: ((outcome: PrimerOutcome) => void) | undefined;
  #waiting: Promise<PrimerOutcome> | undefined;

  constructor(backend: PermissionBackend, platform: PrimerPlatform) {
    this.#backend = backend;
    this.platform = platform;
  }

  /** The primer on screen, or `undefined`. */
  get open(): OpenPrimer | undefined {
    return this.#open;
  }

  /** Whether the platform has a settings page to send people to. */
  get canOpenSettings(): boolean {
    return this.#backend.openSettings !== undefined;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * What the platform says about a permission now, without asking. The
   * notification settings show it as a warning when the system said no.
   */
  async status(kind: PrimerKind): Promise<PrimerState> {
    return await this.#backend.status(kind);
  }

  /** Asks for a permission the way 03 §3.4 says. One primer shows at a time. */
  async ask(kind: PrimerKind): Promise<PrimerOutcome> {
    if (this.#waiting !== undefined) return await this.#waiting;
    const done = this.#start(kind);
    this.#waiting = done;
    try {
      return await done;
    } finally {
      this.#waiting = undefined;
    }
  }

  async #start(kind: PrimerKind): Promise<PrimerOutcome> {
    const state = prompts(kind) ? await this.#backend.status(kind) : "notAsked";
    if (state === "granted") return "granted";
    return await new Promise<PrimerOutcome>((resolve) => {
      this.#settle = resolve;
      this.#set({ kind, state, asking: false });
    });
  }

  /** "Continue": the system prompt, or the end of an explainer. */
  async continue(): Promise<void> {
    const current = this.#open;
    if (current === undefined || current.asking) return;
    if (!prompts(current.kind)) {
      this.#close("acknowledged");
      return;
    }
    this.#set({ ...current, asking: true });
    let state: PrimerState;
    try {
      state = await this.#backend.request(current.kind);
    } catch {
      state = "denied";
    }
    if (this.#open === undefined) return;
    if (state === "granted") this.#close("granted");
    else this.#set({ kind: current.kind, state, asking: false });
  }

  /** "Open settings", where the platform has them. */
  async openSettings(): Promise<void> {
    const current = this.#open;
    if (current === undefined) return;
    await this.#backend.openSettings?.(current.kind);
  }

  /**
   * The system settings for a permission, without a sheet: what a "Fix" row
   * does. `false` when the platform has no settings page to open.
   */
  async openSettingsFor(kind: PrimerKind): Promise<boolean> {
    if (this.#backend.openSettings === undefined) return false;
    await this.#backend.openSettings(kind);
    return true;
  }

  /** "Not now", and closing the sheet. */
  skip(): void {
    const current = this.#open;
    if (current === undefined) return;
    this.#close(
      current.state === "denied" || current.state === "limited"
        ? "denied"
        : "skipped",
    );
  }

  #set(next: OpenPrimer | undefined): void {
    this.#open = next;
    for (const listener of [...this.#listeners]) listener();
  }

  #close(outcome: PrimerOutcome): void {
    const settle = this.#settle;
    this.#settle = undefined;
    this.#set(undefined);
    settle?.(outcome);
  }
}
