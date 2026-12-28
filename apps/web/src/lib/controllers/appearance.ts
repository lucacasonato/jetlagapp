// The appearance setting (03 §2.5, P6): follow the system, or always light or
// dark. It is a per-device convenience, so it lives in this browser's storage
// and not on the account. Without storage it lasts until the page does.

export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];

const KEY = "jl.appearance";

type Store = Pick<Storage, "getItem" | "setItem">;

function isAppearance(value: unknown): value is Appearance {
  return APPEARANCES.includes(value as Appearance);
}

export class AppearanceSetting {
  #value: Appearance = "system";
  readonly #store: Store | undefined;
  readonly #listeners = new Set<(value: Appearance) => void>();

  constructor(store: Store | undefined) {
    this.#store = store;
    try {
      const saved = store?.getItem(KEY);
      if (isAppearance(saved)) this.#value = saved;
    } catch {
      // Blocked storage: the default stands.
    }
  }

  get value(): Appearance {
    return this.#value;
  }

  set(value: Appearance): void {
    if (value === this.#value) return;
    this.#value = value;
    try {
      this.#store?.setItem(KEY, value);
    } catch {
      // Not saved. It still applies to this page.
    }
    for (const listener of this.#listeners) listener(value);
  }

  /** Calls `listener` when the setting changes. Returns the function that stops it. */
  onChange(listener: (value: Appearance) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/**
 * Keeps the native chrome on the setting: the window, status bar, keyboard,
 * native bars and background (`appearance.set`). The shell keeps its own copy
 * for the next launch; it is sent once at boot too, so a shell that does not
 * have it yet learns it. Nothing on the web, where the page is all there is.
 */
export function followAppearance(
  bridge: {
    capabilities: ReadonlySet<string>;
    appearance: { set(mode: Appearance): void };
  },
  setting: Pick<AppearanceSetting, "value" | "onChange">,
): () => void {
  if (!bridge.capabilities.has("appearance.v1")) return () => {};
  const send = (mode: Appearance) => {
    try {
      bridge.appearance.set(mode);
    } catch {
      // The page still follows the setting.
    }
  };
  send(setting.value);
  return setting.onChange(send);
}
