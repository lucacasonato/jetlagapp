// The guided unlock (03 §3.3, A12 and A13a): finds the edition, asks the server
// for a page, line and word, sends the word and follows the limits the server
// sets (a cooldown after wrong words, a lockout after more, a few swaps a
// day). The view gets a model and callbacks (V2-17). The server holds every
// answer: nothing here can tell a right word from a wrong one.
import type { Api } from "@jetlag/client";
import { isApiProblem, NetworkError } from "@jetlag/client";
import type { TextContent } from "@jetlag/ui";
import type {
  EditionChoice,
  UnlockActions,
  UnlockModel,
  UnlockProduct,
} from "../../views/unlock/types.ts";
import { ref } from "../screens.ts";
import { isReturnable } from "./return-to.ts";
import { userText } from "./user-text.ts";

/** The part of the API client this screen calls. */
export type UnlockApi = Pick<Api, "unlock" | "me">;

export interface UnlockDeps {
  api: UnlockApi;
  navigate(path: string): void;
  product: UnlockProduct;
  locale: string;
  /** The server's time, for the end of a cooldown. */
  now(): Temporal.Instant;
  /** Runs `run` after `delay`. Returns the function that cancels it. */
  schedule(run: () => void, delay: Temporal.Duration): () => void;
  /** Where "Continue" goes: the `next` of the address, or the saved route. */
  next(): string | undefined;
}

/** The path of the unlock screen of `product`, with where to return to. */
export function unlockPath(
  product: UnlockProduct,
  next: string | undefined,
): string {
  return withNext(product === "base" ? "/unlock" : "/unlock/expansion", next);
}

/** `path` with the route to return to, when there is one. */
function withNext(path: string, next: string | undefined): string {
  return next === undefined || !isReturnable(next)
    ? path
    : `${path}?next=${encodeURIComponent(next)}`;
}

/** A link to an invite: the person is on their way into a game. */
export function isInvitePath(path: string): boolean {
  return path.split(/[?#]/)[0]!.startsWith("/join/");
}

/**
 * Where the name step leads (03 §3, A10 to A11): a person who came from an
 * invite goes on to the lobby, everyone else is asked if they own the game.
 * `returnTo` is the route kept through sign-in.
 */
export function afterProfilePath(returnTo: string | undefined): string {
  if (returnTo !== undefined && isInvitePath(returnTo)) return returnTo;
  return withNext("/sign-in/own", returnTo);
}

/** "No, or not with me right now" (A11) leads to the explanation (A13b). */
export function skippedPath(next: string | undefined): string {
  return withNext("/sign-in/skipped", next);
}

/** The `next` of an address, if it is a path on this origin worth returning to. */
export function nextOf(value: string | null): string | undefined {
  return value !== null && isReturnable(value) ? value : undefined;
}

/** The text for a failed call. */
export function failureText(error: unknown): TextContent {
  if (error instanceof NetworkError) {
    return ref("error.offline.needs_connection");
  }
  if (isApiProblem(error)) {
    switch (error.code) {
      case "unlock.already_unlocked":
      case "unlock.attempt_limit":
      case "unlock.challenge_answered":
      case "unlock.challenge_expired":
      case "unlock.challenge_not_found":
      case "unlock.edition_not_found":
      case "unlock.no_entries":
      case "unlock.revoked":
      case "unlock.skip_limit":
      case "rate_limit.exceeded":
        return ref(`error.${error.code}`);
    }
  }
  return ref("error.web.unknown.body");
}

/** When a refusal says the block ends, or `undefined`. */
function untilOf(error: unknown): Temporal.Instant | undefined {
  if (
    !isApiProblem(error) ||
    (error.code !== "unlock.cooldown" && error.code !== "unlock.locked_out")
  ) return undefined;
  const until = error.problem.params["until"];
  if (typeof until !== "string") return undefined;
  try {
    return Temporal.Instant.from(until);
  } catch {
    return undefined;
  }
}

type Editions = Awaited<ReturnType<UnlockApi["unlock"]["editions"]>>["items"];

export class UnlockController {
  readonly #deps: UnlockDeps;
  readonly #listeners = new Set<() => void>();
  #model: UnlockModel;
  #editions: Editions = [];
  #edition: string | undefined;
  #challengeId: string | undefined;
  #cancel: (() => void) | undefined;
  #disposed = false;
  #busy = false;

  constructor(deps: UnlockDeps) {
    this.#deps = deps;
    this.#model = {
      product: deps.product,
      step: "loading",
      failure: undefined,
      editions: [],
      challenge: undefined,
      phase: "idle",
      blockedUntil: undefined,
      skipsRemaining: undefined,
      swapping: false,
      offerExpansion: false,
    };
  }

  get model(): UnlockModel {
    return this.#model;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#disposed = true;
    this.#cancel?.();
    this.#listeners.clear();
  }

  /** Reads what is open for unlocking. Call once, after `subscribe`. */
  async start(): Promise<void> {
    this.#patch({ step: "loading", failure: undefined });
    try {
      const [editions, owned] = await Promise.all([
        this.#deps.api.unlock.editions(),
        this.#deps.api.me.entitlements.list(),
      ]);
      this.#editions = editions.items;
      const product = this.#deps.product;
      const has = owned.items.some((grant) => grant.product === product);
      const ofProduct = editions.items.filter((e) => e.product === product);
      this.#patch({
        editions: ofProduct.map((e) => this.#choice(e)),
        offerExpansion: this.#expansionOpen(),
      });
      if (has || ofProduct.some((e) => e.unlocked)) {
        this.#patch({ step: "already" });
        return;
      }
      if (ofProduct.length === 0) {
        this.#patch({ step: "none" });
        return;
      }
      const { cooldownUntil, lockedUntil } = editions.status;
      const blocked = latest(cooldownUntil, lockedUntil);
      this.#patch({ skipsRemaining: editions.status.skipsRemaining });
      if (blocked !== undefined && this.#isFuture(blocked)) {
        this.#block(blocked);
        return;
      }
      if (ofProduct.length === 1) {
        await this.#issue(ofProduct[0]!.id, false);
      } else {
        this.#patch({ step: "pick" });
      }
    } catch (error) {
      this.#patch({ step: "failed", failure: failureText(error) });
    }
  }

  readonly actions: UnlockActions = {
    onSubmit: (answer) => void this.#answer(answer),
    onNewQuestion: () => void this.#swap(),
    onPickEdition: (id) => void this.#pick(id),
    onRetry: () => void this.start(),
    onContinue: () => this.#deps.navigate(this.#deps.next() ?? "/"),
    onLeave: () => this.#deps.navigate("/"),
    onExpansion: () =>
      this.#deps.navigate(unlockPath("exp1", this.#deps.next())),
  };

  // -- steps -------------------------------------------------------------------

  async #pick(id: string): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      await this.#issue(id, false);
    } finally {
      this.#busy = false;
    }
  }

  async #swap(): Promise<void> {
    const edition = this.#edition;
    if (edition === undefined || this.#busy) return;
    this.#busy = true;
    this.#patch({ swapping: true, failure: undefined });
    try {
      await this.#issue(edition, true);
    } finally {
      this.#busy = false;
      this.#patch({ swapping: false });
    }
  }

  async #answer(text: string): Promise<void> {
    const id = this.#challengeId;
    if (id === undefined || this.#busy) return;
    this.#busy = true;
    this.#patch({ phase: "verifying", failure: undefined });
    try {
      const result = await this.#deps.api.unlock.answer({ id, answer: text });
      if (result.ok) {
        this.#challengeId = undefined;
        this.#patch({
          step: "success",
          phase: "idle",
          challenge: undefined,
          offerExpansion: this.#deps.product === "base" &&
            this.#expansionOpen(),
        });
        return;
      }
      const blocked = latest(result.cooldownUntil, result.lockedUntil);
      if (blocked !== undefined && this.#isFuture(blocked)) {
        this.#block(blocked);
        return;
      }
      // One answer per question: the next try is a new one.
      await this.#issue(this.#edition!, false, "wrong");
    } catch (error) {
      await this.#recover(error);
    } finally {
      this.#busy = false;
    }
  }

  /** Asks for a question. `phase` is what the screen shows around it. */
  async #issue(
    editionId: string,
    skip: boolean,
    phase: "idle" | "wrong" = "idle",
  ): Promise<void> {
    this.#edition = editionId;
    try {
      const challenge = await this.#deps.api.unlock.challenge({
        product: this.#deps.product,
        editionId,
        skip,
      });
      this.#challengeId = challenge.challengeId;
      this.#patch({
        step: "challenge",
        phase,
        challenge: challenge.prompt,
        blockedUntil: undefined,
        skipsRemaining: challenge.skipsRemaining,
      });
    } catch (error) {
      await this.#recover(error);
    }
  }

  /** Puts the screen in the state a refusal calls for. */
  async #recover(error: unknown): Promise<void> {
    const until = untilOf(error);
    if (until !== undefined) {
      this.#block(until);
      return;
    }
    if (isApiProblem(error)) {
      switch (error.code) {
        case "unlock.already_unlocked":
          this.#patch({ step: "already" });
          return;
        case "unlock.skip_limit":
          this.#patch({
            skipsRemaining: 0,
            failure: failureText(error),
            phase: this.#model.phase === "verifying"
              ? "idle"
              : this.#model.phase,
          });
          return;
        case "unlock.challenge_expired":
        case "unlock.challenge_answered":
        case "unlock.challenge_not_found":
          // The question is gone: carry on with a new one.
          if (this.#edition !== undefined) {
            await this.#issue(this.#edition, false);
            this.#patch({ failure: ref("unlock.challenge.replaced") });
            return;
          }
      }
    }
    if (this.#model.step === "challenge") {
      this.#patch({
        phase: "idle",
        failure: failureText(error),
      });
    } else {
      this.#patch({ step: "failed", failure: failureText(error) });
    }
  }

  #block(until: Temporal.Instant): void {
    this.#challengeId = undefined;
    this.#patch({
      step: "challenge",
      phase: "lockedOut",
      challenge: undefined,
      blockedUntil: until,
      failure: undefined,
    });
    this.#cancel?.();
    const delay = until.since(this.#deps.now());
    this.#cancel = this.#deps.schedule(() => void this.#unblock(), delay);
  }

  /** The block ended: ask for a question again. */
  async #unblock(): Promise<void> {
    this.#patch({ blockedUntil: undefined, phase: "idle" });
    const edition = this.#edition;
    if (edition !== undefined) await this.#issue(edition, false);
    else await this.start();
  }

  // -- helpers -----------------------------------------------------------------

  #isFuture(instant: Temporal.Instant): boolean {
    return Temporal.Instant.compare(instant, this.#deps.now()) > 0;
  }

  /** The other product has an edition that is open and not yet unlocked. */
  #expansionOpen(): boolean {
    return this.#editions.some((e) => e.product === "exp1" && !e.unlocked);
  }

  #choice(edition: Editions[number]): EditionChoice {
    return {
      id: edition.id,
      name: userText(languageName(edition.language, this.#deps.locale)),
      detail: edition.printRunLabel === null
        ? undefined
        : userText(edition.printRunLabel),
      unlocked: edition.unlocked,
    };
  }

  #patch(change: Partial<UnlockModel>): void {
    if (this.#disposed) return;
    this.#model = { ...this.#model, ...change };
    for (const listener of this.#listeners) listener();
  }
}

/**
 * The latest of some instants, or `undefined` for none. The api's instants
 * arrive as text when nothing decoded them, so each one is read again.
 */
function latest(
  ...instants: readonly (Temporal.Instant | string | null)[]
): Temporal.Instant | undefined {
  let found: Temporal.Instant | undefined;
  for (const value of instants) {
    if (value === null) continue;
    const instant = Temporal.Instant.from(value);
    if (found === undefined || Temporal.Instant.compare(instant, found) > 0) {
      found = instant;
    }
  }
  return found;
}

/** "English" for `en`, in the language of the reader. */
function languageName(language: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(language) ??
      language;
  } catch {
    return language;
  }
}
