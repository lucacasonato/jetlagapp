// Signing in and signing up (SCR-01; 03 §3, 05 §5.3): the email code and its
// magic link, passkeys, and Apple and Google. The screens call these methods
// and render what they answer (V2-17). Nothing here knows about routes or
// components, so the tests drive it with fakes.
//
// Every method that signs the user in takes the session (`adopt`) before it
// answers, so the next screen already has a user.
import {
  type Api,
  requestEmailCode,
  type SendProver,
  type WireSession,
} from "@jetlag/client";
import { type Failure, failureOf, isCode } from "./failure.ts";
import { PasskeyFailure, type Passkeys } from "./passkeys.ts";
import {
  type CallbackResult,
  parseCallbackFragment,
  sha256Hex,
  SocialCancelled,
  type SocialCredential,
  type SocialDriver,
  type SocialProviderId,
  takePending,
} from "./social.ts";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** How long until "Send a new code" works again. */
export const RESEND_AFTER = Temporal.Duration.from({ seconds: 30 });

const PENDING_KEY = "jl.signIn.pending";
const DEVICE_KEY = "jl.deviceId";
/** Set when an account was just made, until its profile step is done. */
const ONBOARDING_KEY = "jl.onboarding";
const DEVICE_ID = /^dev_[A-Za-z0-9_-]{22}$/;

/** A code that was sent and not yet used. Not secret: it names a challenge. */
export interface PendingCode {
  email: string;
  challengeId: string;
  /** When the code stops working. */
  expiresAt: string;
  /** When the next code may be asked for. */
  resendAvailableAt: string;
}

export type Method = "email" | "passkey" | "apple" | "google";

/** What a sign-in answers that decides the next screen. */
export interface Arrival {
  method: Method;
  isNewUser: boolean;
  hasPasskey: boolean;
}

export type Outcome =
  | { kind: "signedIn"; arrival: Arrival }
  | { kind: "failed"; failure: Failure };

export type CodeOutcome =
  | Outcome
  | { kind: "wrong"; attemptsLeft?: number }
  | { kind: "expired" }
  | { kind: "rateLimited" };

export type PasskeyOutcome =
  | Outcome
  | { kind: "cancelled" }
  | { kind: "unsupported" };

export type SocialOutcome =
  | Outcome
  | { kind: "redirected" }
  | { kind: "cancelled" }
  /** The provider gave no verified email, and the api has no way yet to add one. */
  | { kind: "noEmail" };

export type PasskeyCreation = "success" | "cancelled" | "unsupported" | "error";

export type SendOutcome =
  | { kind: "sent"; pending: PendingCode }
  | { kind: "invalid" }
  /**
   * Too many codes. `retryAt` (server time) is when the next one can go, and
   * `wait` how long that is from now, when the api said.
   */
  | {
    kind: "rateLimited";
    retryAt: Temporal.Instant | undefined;
    wait: Temporal.Duration | undefined;
  }
  | { kind: "failed"; failure: Failure };

/**
 * A person is waiting on these calls: a rate limit comes back at once, to be
 * shown, instead of being waited out by the client's retries.
 */
const NOW_OR_NEVER = { context: { retryRateLimit: false } } as const;

/** When a rate-limited call may be tried again, by the server's clock. */
export function retryAtOf(
  failure: Failure,
  now: Temporal.Instant,
): Temporal.Instant | undefined {
  if (failure.kind !== "problem") return undefined;
  const seconds = failure.params["retryAfter"];
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) {
    return now.add({ seconds: Math.ceil(seconds) });
  }
  return failure.retryAfter === undefined
    ? undefined
    : now.add(failure.retryAfter);
}

export interface SignInDeps {
  api: Pick<Api, "auth">;
  /**
   * Answers the challenge that comes before a code (SEC-02): a proof of work
   * in a Web Worker, on the web and in the native shells alike.
   * TODO(SEC-02b): native attestation instead, once the bridge has it.
   */
  prove: SendProver;
  /** Keeps the session the api returned. */
  adopt: (wire: WireSession) => Promise<void>;
  /** Ends the session on this device and, best effort, on the server. */
  signOut: () => Promise<void>;
  passkeys: Passkeys;
  social: SocialDriver;
  /** Survives a reload and a second tab: the device id and the pending code. */
  store: Store | undefined;
  /** Server time, for the resend cooldown. */
  now: () => Temporal.Instant;
  locale: string;
  /** Told after each sign-in, once the session is kept: the other tabs. */
  signedIn?: (arrival: Arrival) => void;
  /** Plays a success when a sign-in lands and an error when it fails. */
  haptics?: { notify(kind: "success" | "error"): void } | undefined;
}

/** A plausible address. The api checks it properly. */
export function looksLikeEmail(text: string): boolean {
  const email = text.trim();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** The `name` claim of an ID token, to prefill the profile step. */
export function nameOfIdToken(idToken: string): string | undefined {
  try {
    const payload = idToken.split(".")[1];
    if (payload === undefined) return undefined;
    const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as {
      name?: unknown;
    };
    return typeof claims.name === "string" && claims.name !== ""
      ? claims.name
      : undefined;
  } catch {
    return undefined;
  }
}

export class SignInFlow {
  readonly #d: SignInDeps;

  constructor(deps: SignInDeps) {
    this.#d = deps;
  }

  // --- The email code ------------------------------------------------------

  /** The code that was sent and may still be entered. */
  pending(): PendingCode | undefined {
    try {
      const text = this.#d.store?.getItem(PENDING_KEY);
      if (text === null || text === undefined) return undefined;
      const value = JSON.parse(text) as Partial<PendingCode> | null;
      if (
        value === null || typeof value.email !== "string" ||
        typeof value.challengeId !== "string" ||
        typeof value.expiresAt !== "string" ||
        typeof value.resendAvailableAt !== "string"
      ) return undefined;
      return value as PendingCode;
    } catch {
      return undefined;
    }
  }

  /**
   * The account is gone: a code that was asked for and a profile step that was
   * not finished belonged to the person who left. The device's own id stays.
   */
  reset(): void {
    this.forgetPending();
    try {
      this.#d.store?.removeItem(ONBOARDING_KEY);
    } catch {
      // Nothing was stored.
    }
  }

  /** Back to the email field: the address was wrong. */
  forgetPending(): void {
    try {
      this.#d.store?.removeItem(PENDING_KEY);
    } catch {
      // Nothing was stored.
    }
  }

  async sendCode(email: string): Promise<SendOutcome> {
    const address = email.trim();
    if (!looksLikeEmail(address)) return { kind: "invalid" };
    try {
      const started = await requestEmailCode(
        this.#d.api.auth.email,
        { email: address, locale: this.#d.locale, ...this.#device() },
        this.#d.prove,
        NOW_OR_NEVER,
      );
      const pending: PendingCode = {
        email: address,
        challengeId: started.challengeId,
        expiresAt: String(started.expiresAt),
        resendAvailableAt: this.#d.now().add(RESEND_AFTER).toString(),
      };
      this.#write(PENDING_KEY, JSON.stringify(pending));
      return { kind: "sent", pending };
    } catch (error) {
      const failure = failureOf(error);
      if (isCode(failure, "rate_limit.exceeded")) {
        const now = this.#d.now();
        const retryAt = retryAtOf(failure, now);
        return {
          kind: "rateLimited",
          retryAt,
          wait: retryAt === undefined
            ? undefined
            : retryAt.since(now, { largestUnit: "minutes" }),
        };
      }
      return { kind: "failed", failure };
    }
  }

  /** Sends a new code to the address of the pending one. */
  async resend(): Promise<SendOutcome> {
    const pending = this.pending();
    if (pending === undefined) return { kind: "invalid" };
    const outcome = await this.sendCode(pending.email);
    if (outcome.kind === "rateLimited" && outcome.retryAt !== undefined) {
      // The code that was sent still works. Only the next one has to wait,
      // also after a reload.
      this.#write(
        PENDING_KEY,
        JSON.stringify(
          {
            ...pending,
            resendAvailableAt: outcome.retryAt.toString(),
          } satisfies PendingCode,
        ),
      );
    }
    return outcome;
  }

  async #verifyCode(code: string): Promise<CodeOutcome> {
    const pending = this.pending();
    if (pending === undefined) return { kind: "expired" };
    try {
      const signedIn = await this.#d.api.auth.email.verify({
        challengeId: pending.challengeId,
        code,
        ...this.#device(),
      }, NOW_OR_NEVER);
      return await this.#arrive(signedIn, "email");
    } catch (error) {
      const failure = failureOf(error);
      if (isCode(failure, "auth.code_invalid")) {
        const left = failure.kind === "problem"
          ? failure.params["attemptsLeft"]
          : undefined;
        return typeof left === "number"
          ? { kind: "wrong", attemptsLeft: left }
          : { kind: "wrong" };
      }
      if (isCode(failure, "auth.code_expired")) return { kind: "expired" };
      if (isCode(failure, "rate_limit.exceeded")) {
        return { kind: "rateLimited" };
      }
      return { kind: "failed", failure };
    }
  }

  // --- After sign-in -------------------------------------------------------

  /** An account was made and its profile step is not done yet. */
  profileStepPending(): boolean {
    try {
      return this.#d.store?.getItem(ONBOARDING_KEY) === "profile";
    } catch {
      return false;
    }
  }

  /** The profile step is done. */
  profileStepDone(): void {
    try {
      this.#d.store?.removeItem(ONBOARDING_KEY);
    } catch {
      // Nothing was stored.
    }
  }

  // --- The magic link --------------------------------------------------------

  /**
   * Looks the link's challenge up. Opening a link changes nothing (mail
   * scanners open them); `sameDevice` says whether this browser asked for the
   * code, so the page may finish without asking.
   */
  async lookUpLink(
    token: string,
  ): Promise<
    | { kind: "found"; challengeId: string; sameDevice: boolean }
    | { kind: "failed"; failure: Failure }
  > {
    try {
      const found = await this.#d.api.auth.email.link({ token });
      return {
        kind: "found",
        challengeId: found.challengeId,
        sameDevice: this.pending()?.challengeId === found.challengeId,
      };
    } catch (error) {
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  async #verifyLink(challengeId: string, token: string): Promise<Outcome> {
    try {
      const signedIn = await this.#d.api.auth.email.verify({
        challengeId,
        linkToken: token,
        ...this.#device(),
      });
      return await this.#arrive(signedIn, "email");
    } catch (error) {
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  // --- Passkeys ----------------------------------------------------------------

  passkeysSupported(): boolean {
    return this.#d.passkeys.supported();
  }

  autofillSupported(): Promise<boolean> {
    return this.#d.passkeys.autofillSupported();
  }

  /** Stops a passkey ceremony that is still waiting. */
  cancelPasskey(): void {
    this.#d.passkeys.cancel();
  }

  async #signInWithPasskey(
    mode: "modal" | "autofill",
  ): Promise<PasskeyOutcome> {
    if (!this.#d.passkeys.supported()) return { kind: "unsupported" };
    try {
      const asked = await this.#d.api.auth.passkey.authenticateOptions();
      const response = await this.#d.passkeys.get(asked.options, mode);
      const signedIn = await this.#d.api.auth.passkey.authenticate({
        challengeId: asked.challengeId,
        response,
        ...this.#device(),
      });
      return await this.#arrive(signedIn, "passkey");
    } catch (error) {
      if (error instanceof PasskeyFailure) {
        if (error.kind === "cancelled") return { kind: "cancelled" };
        if (error.kind === "unsupported") return { kind: "unsupported" };
      }
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  /** Makes a passkey for the signed-in account (A6). */
  async createPasskey(): Promise<PasskeyCreation> {
    if (!this.#d.passkeys.supported()) return "unsupported";
    try {
      const asked = await this.#d.api.auth.passkey.registerOptions();
      const response = await this.#d.passkeys.create(asked.options);
      await this.#d.api.auth.passkey.register({
        challengeId: asked.challengeId,
        response,
      });
      return "success";
    } catch (error) {
      if (error instanceof PasskeyFailure) {
        if (error.kind === "cancelled") return "cancelled";
        if (error.kind === "unsupported") return "unsupported";
      }
      return "error";
    }
  }

  // --- Apple and Google --------------------------------------------------------

  socialProviders(): readonly SocialProviderId[] {
    return this.#d.social.providers();
  }

  async #signInWithSocial(provider: SocialProviderId): Promise<SocialOutcome> {
    try {
      const issued = await this.#d.api.auth.socialNonce();
      const hash = await sha256Hex(issued.nonce);
      const started = await this.#d.social.start(provider, issued.nonce, hash);
      if (started === "redirected") return { kind: "redirected" };
      return await this.#finishSocial(provider, started, issued.nonce);
    } catch (error) {
      if (error instanceof SocialCancelled) return { kind: "cancelled" };
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  async #completeRedirect(
    hash: string,
    now: Temporal.Instant,
    store: Store | undefined,
  ): Promise<SocialOutcome> {
    const pending = takePending(now, store);
    const result: CallbackResult | undefined = parseCallbackFragment(hash);
    if (pending === undefined || result === undefined) {
      return { kind: "failed", failure: { kind: "unknown" } };
    }
    if (result.state !== pending.state) {
      return { kind: "failed", failure: { kind: "unknown" } };
    }
    try {
      return await this.#finishSocial(pending.provider, {
        idToken: result.idToken,
        ...(result.authorizationCode === undefined
          ? {}
          : { authorizationCode: result.authorizationCode }),
      }, pending.nonce);
    } catch (error) {
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  // --- The ways in, with their haptics -------------------------------------

  async verifyCode(code: string): Promise<CodeOutcome> {
    return this.#felt(await this.#verifyCode(code));
  }

  async verifyLink(challengeId: string, token: string): Promise<Outcome> {
    return this.#felt(await this.#verifyLink(challengeId, token));
  }

  /** `autofill`: waits behind the email field until a passkey is chosen. */
  async signInWithPasskey(mode: "modal" | "autofill"): Promise<PasskeyOutcome> {
    return this.#felt(await this.#signInWithPasskey(mode));
  }

  async signInWithSocial(provider: SocialProviderId): Promise<SocialOutcome> {
    return this.#felt(await this.#signInWithSocial(provider));
  }

  /**
   * The callback screen: the provider sent the person back with a token in the
   * URL fragment. `pending` is what was saved before the trip.
   */
  async completeRedirect(
    hash: string,
    now: Temporal.Instant,
    store: Store | undefined,
  ): Promise<SocialOutcome> {
    return this.#felt(await this.#completeRedirect(hash, now, store));
  }

  /** A sign-in that lands is a success; one that fails, or a wrong code, an error. */
  #felt<T extends { kind: string }>(outcome: T): T {
    if (outcome.kind === "signedIn") this.#d.haptics?.notify("success");
    else if (outcome.kind === "failed" || outcome.kind === "wrong") {
      this.#d.haptics?.notify("error");
    }
    return outcome;
  }

  async #finishSocial(
    provider: SocialProviderId,
    credential: SocialCredential,
    nonce: string,
  ): Promise<SocialOutcome> {
    const body = {
      idToken: credential.idToken,
      nonce,
      locale: this.#d.locale,
      ...(credential.displayName === undefined
        ? {}
        : { displayName: credential.displayName }),
      ...this.#device(),
    };
    const signedIn = provider === "apple"
      ? await this.#d.api.auth.apple({
        ...body,
        ...(credential.authorizationCode === undefined
          ? {}
          : { authorizationCode: credential.authorizationCode }),
      })
      : await this.#d.api.auth.google(body);
    if (!signedIn.emailVerified) {
      // TODO(AUTH-03): there is no route yet to add and verify an email for a
      // signed-in account (03 A9). Until there is, the account stays unused.
      await this.#d.adopt(signedIn);
      await this.#d.signOut();
      return { kind: "noEmail" };
    }
    return await this.#arrive(signedIn, provider);
  }

  // --- Shared ----------------------------------------------------------------------

  /** Takes the session and remembers the device. */
  async #arrive(
    signedIn: WireSession & { isNewUser: boolean; hasPasskey: boolean },
    method: Method,
  ): Promise<Outcome> {
    await this.#d.adopt(signedIn);
    this.#write(DEVICE_KEY, signedIn.deviceId);
    if (signedIn.isNewUser) this.#write(ONBOARDING_KEY, "profile");
    this.forgetPending();
    const arrival: Arrival = {
      method,
      isNewUser: signedIn.isNewUser,
      hasPasskey: signedIn.hasPasskey,
    };
    this.#d.signedIn?.(arrival);
    return { kind: "signedIn", arrival };
  }

  /** `{ deviceId }` of an earlier sign-in on this install, or nothing. */
  #device(): { deviceId?: string } {
    try {
      const id = this.#d.store?.getItem(DEVICE_KEY);
      return id !== null && id !== undefined && DEVICE_ID.test(id)
        ? { deviceId: id }
        : {};
    } catch {
      return {};
    }
  }

  #write(key: string, value: string): void {
    try {
      this.#d.store?.setItem(key, value);
    } catch {
      // Blocked storage: a reload on the code screen starts over.
    }
  }
}

/**
 * Where to go after a sign-in (03 §3 flow chart): a new email account is asked
 * for a passkey, a new account for its name, and everyone else is done.
 * `returnTo` is called only when onboarding is over: it takes the saved route.
 */
export function pathAfterSignIn(
  arrival: Arrival,
  returnTo: () => string | undefined,
): string {
  if (arrival.method === "email" && arrival.isNewUser && !arrival.hasPasskey) {
    return "/sign-in/passkey";
  }
  // The name step ends in "Do you own the game?" (`afterProfilePath`).
  return arrival.isNewUser ? "/sign-in/profile" : returnTo() ?? "/";
}

/** Where to go after the passkey step, or after skipping it. */
export function pathAfterPasskey(
  profileStepPending: boolean,
  returnTo: () => string | undefined,
): string {
  return profileStepPending ? "/sign-in/profile" : returnTo() ?? "/";
}
