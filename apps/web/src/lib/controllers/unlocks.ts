// What the player has unlocked (03 §1.1, P3): the base game and Expansion Pack
// 1. The rules chapters, the profile and the unlock list read it.
//
// Nobody is "not unlocked" until the app knows. While the grants are being
// read the state is `unknown`, and screens draw no lock for it. The last
// answer is kept per account in the device's durable store, next to the
// account's other offline data, and is read at boot before any request. It
// is used for as long as the device cannot reach the api: a failed read or no
// connection never turns into a lock. A revoked grant is rare and shows on
// the next successful read.
import { type Durable, keyOf, TABLE } from "@jetlag/client";
import type { Api } from "@jetlag/client";

export interface Unlocks {
  readonly base: boolean;
  readonly exp1: boolean;
}

/** Nothing unlocked: a signed-out visitor. */
export const NOTHING: Unlocks = { base: false, exp1: false };

/**
 * What the app knows. `unavailable`: the grants could not be read and none
 * were kept, so a screen must not claim a lock either way.
 */
export type UnlockState =
  | { readonly kind: "unknown" }
  | { readonly kind: "known"; readonly unlocks: Unlocks }
  | { readonly kind: "unavailable" };

type Grants = Awaited<ReturnType<Api["me"]["entitlements"]["list"]>>;

export function unlocksOf(grants: Grants): Unlocks {
  const has = (product: "base" | "exp1") =>
    grants.items.some((grant) => grant.product === product);
  return { base: has("base"), exp1: has("exp1") };
}

/** One grant, as the api sends it: the product, how and when it was given. */
export type Grant = Grants["items"][number];

/**
 * What a gated screen may draw. A lock is drawn only from a known state that
 * lacks the product, the gated content only from one that has it. Anything
 * else is neither: a placeholder while the grants are being read, and a
 * request to connect when they could not be and none are kept. Never a lock
 * or an unlock by default.
 */
export type Gate =
  | { readonly kind: "open" }
  | { readonly kind: "loading" }
  | { readonly kind: "offline" }
  | { readonly kind: "locked"; readonly need: "base" | "exp1" };

/** The gate of something that needs `need` (`undefined`: open to everyone). */
export function gateOf(
  need: "base" | "exp1" | undefined,
  state: UnlockState,
): Gate {
  if (need === undefined) return { kind: "open" };
  if (state.kind === "unknown") return { kind: "loading" };
  if (state.kind === "unavailable") return { kind: "offline" };
  return state.unlocks[need] ? { kind: "open" } : { kind: "locked", need };
}

const KEY = keyOf("account", "entitlements");

/** What is kept: whose grants these are, with when and how each was given. */
interface Kept {
  readonly user: string;
  readonly grants: readonly Grant[];
}

interface Auth {
  state(): Promise<
    { readonly kind: "signed_out" } | {
      readonly kind: "signed_in";
      readonly userId: string;
    }
  >;
}

export interface UnlockStoreOptions {
  readonly api: Pick<Api, "me">;
  readonly auth: Auth;
  /** The device's offline store. Without it, nothing is kept. */
  readonly durable?: Pick<Durable, "get" | "commit"> | undefined;
}

type Listener = () => void;

export class UnlockStore {
  readonly #o: UnlockStoreOptions;
  readonly #listeners = new Set<Listener>();
  #state: UnlockState = { kind: "unknown" };
  #inflight: Promise<void> | undefined;
  /** Whose grants the state holds. `undefined`: nobody's. */
  #user: string | undefined;
  /**
   * The page could not reach the api to restore its session, so being signed
   * out is not known to be true: a web page keeps its session in a cookie
   * that only the api can trade for a token.
   */
  #unreachable = false;
  /**
   * Counts the accounts the store has been for. An answer that was asked for
   * an earlier one is dropped when it arrives, and a read in flight is never
   * shared with the next account.
   */
  #generation = 0;

  constructor(options: UnlockStoreOptions) {
    this.#o = options;
  }

  /** What is known now. Never waits. */
  state(): UnlockState {
    return this.#state;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Starts from the session and the kept grants, with no request. Call it
   * once at boot, so the first screen already has them: a signed-out visitor
   * has nothing unlocked, a returning player has what they had.
   */
  async prime(options: { readonly unreachable?: boolean } = {}): Promise<void> {
    const generation = this.#generation;
    const auth = await this.#o.auth.state();
    if (generation !== this.#generation) return;
    if (auth.kind === "signed_out") {
      if (options.unreachable === true) {
        // Offline with no session restored. What this device kept for its
        // account is used. With nothing kept there is no telling a visitor
        // from an account that has not been read yet.
        this.#unreachable = true;
        const kept = await this.#kept(undefined);
        if (generation !== this.#generation) return;
        this.#set(
          kept === undefined
            ? { kind: "unavailable" }
            : { kind: "known", unlocks: unlocksOf({ items: [...kept] }) },
        );
        return;
      }
      this.#set({ kind: "known", unlocks: NOTHING });
      return;
    }
    this.#user = auth.userId;
    const kept = await this.#kept(auth.userId);
    if (generation !== this.#generation) return;
    if (kept !== undefined) {
      this.#set({ kind: "known", unlocks: unlocksOf({ items: [...kept] }) });
    }
  }

  /**
   * Reads the grants again and keeps them. A failed read keeps what was
   * known. It never throws.
   */
  refresh(): Promise<void> {
    if (this.#inflight === undefined) {
      const reading: Promise<void> = this.#read().finally(() => {
        // Not the next account's read, which has replaced this one.
        if (this.#inflight === reading) this.#inflight = undefined;
      });
      this.#inflight = reading;
    }
    return this.#inflight;
  }

  /**
   * The account is gone: nothing of it may be used, drawn or kept. What it
   * had unlocked reads as not known (a gate shows neither a lock nor the
   * content) until `session` says who is signed in, and a read that was in
   * flight is dropped when it answers. Synchronous, so no other listener of
   * the session hears the change before it has run. The returned promise
   * settles when the device has forgotten the grants it kept.
   */
  reset(): Promise<void> {
    this.#invalidate();
    this.#set({ kind: "unknown" });
    return this.#forget();
  }

  /**
   * The session changed. Ending it, or another account taking it, forgets
   * what belonged to the old one. The same account getting a new token keeps
   * what it has.
   */
  async session(
    auth: { readonly kind: "signed_out" } | {
      readonly kind: "signed_in";
      readonly userId: string;
    },
  ): Promise<void> {
    if (auth.kind === "signed_out") {
      this.#invalidate();
      this.#set({ kind: "known", unlocks: NOTHING });
      // The account is gone from this device: so are its grants.
      await this.#forget();
      return;
    }
    this.#unreachable = false;
    if (auth.userId === this.#user) return;
    // Another account took the session: nothing of the last one is kept.
    this.#invalidate();
    this.#user = auth.userId;
    this.#set({ kind: "unknown" });
    await this.prime();
  }

  /** Drops what was asked for the account that was, and what it left. */
  #invalidate(): void {
    this.#generation += 1;
    this.#inflight = undefined;
    this.#user = undefined;
    this.#unreachable = false;
  }

  async #read(): Promise<void> {
    const generation = this.#generation;
    const auth = await this.#o.auth.state();
    if (generation !== this.#generation) return;
    if (auth.kind === "signed_out") {
      // Still offline from boot: nothing has changed since.
      if (!this.#unreachable) this.#set({ kind: "known", unlocks: NOTHING });
      return;
    }
    this.#user = auth.userId;
    try {
      const grants = await this.#o.api.me.entitlements.list();
      // The session moved on while the api answered: these are not the grants
      // of whoever is signed in now.
      if (generation !== this.#generation) return;
      await this.#keep(auth.userId, grants.items, generation);
      if (generation !== this.#generation) return;
      this.#set({ kind: "known", unlocks: unlocksOf(grants) });
    } catch {
      if (generation !== this.#generation) return;
      // Offline or the api is down: what was known stands. Without any, the
      // state says so, and no screen claims a lock.
      if (this.#state.kind === "unknown") this.#set({ kind: "unavailable" });
    }
  }

  /** The kept grants of `userId`, or of whoever kept them when `undefined`. */
  async #kept(
    userId: string | undefined,
  ): Promise<readonly Grant[] | undefined> {
    try {
      const value = await this.#o.durable?.get(TABLE.meta, KEY);
      if (typeof value !== "object" || value === null) return undefined;
      const kept = value as unknown as Partial<Kept>;
      return (userId === undefined || kept.user === userId) &&
          Array.isArray(kept.grants)
        ? kept.grants
        : undefined;
    } catch {
      return undefined;
    }
  }

  async #forget(): Promise<void> {
    try {
      await this.#o.durable?.commit([{
        op: "del",
        table: TABLE.meta,
        key: KEY,
      }]);
    } catch {
      // The next account's read replaces it, and it is tagged with its owner.
    }
  }

  async #keep(
    userId: string,
    grants: readonly Grant[],
    generation: number,
  ): Promise<void> {
    // Never writes the grants of an account that has gone.
    if (generation !== this.#generation) return;
    try {
      await this.#o.durable?.commit([{
        op: "put",
        table: TABLE.meta,
        key: KEY,
        value: { user: userId, grants } as unknown as never,
      }]);
    } catch {
      // Not kept. It still holds for this page.
    }
  }

  #set(next: UnlockState): void {
    const same = this.#state.kind === next.kind &&
      (this.#state.kind !== "known" || next.kind !== "known" ||
        (this.#state.unlocks.base === next.unlocks.base &&
          this.#state.unlocks.exp1 === next.unlocks.exp1));
    if (same) return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }
}
