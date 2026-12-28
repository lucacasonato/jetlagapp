// Approving the code of the admin CLI (CLI-06; 05 §5.4, §6.6). `deno task
// admin login` shows a code such as `GLWN-JSVR`; an admin types it here. The
// api wants a passkey or email code from the last five minutes: when it says
// `auth.step_up_required`, the screen runs the step-up and tries again with
// the same code. The screen renders `state`; this class decides it. It knows
// no routes and no components, so a test drives it with fakes.
import type { Api } from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";
import { ref } from "../screens.ts";
import { type Failure, failureMessage, failureOf, isCode } from "./failure.ts";
import type { ApprovalState } from "../../views/admin-approve.ts";
import type { StepUp } from "./step-up.ts";

export type { ApprovalState };

/** Letters in a code, without the dash. */
export const USER_CODE_LENGTH = 8;
/** The letters the server makes codes of: no vowels, so no words. */
const USER_CODE_ALPHABET = /^[BCDFGHJKLMNPQRSTVWXZ]+$/;

/**
 * A typed code as the api and the CLI write it (`GLWN-JSVR`), or `undefined`
 * when it cannot be one. Case, spaces and the dash do not matter.
 */
export function userCodeOf(text: string): string | undefined {
  const letters = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (letters.length !== USER_CODE_LENGTH) return undefined;
  if (!USER_CODE_ALPHABET.test(letters)) return undefined;
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

export interface ApprovalDeps {
  api: {
    me: Pick<Api["me"], "admin">;
    admin: { auth: Pick<Api["admin"]["auth"], "deviceApprove"> };
  };
  stepUp: StepUp;
  /** The account's verified address, where a step-up code goes. */
  email: () => Promise<string | null>;
  /** Whether the catalog has a key, for the words of a failure. */
  has: (key: string) => boolean;
}

/** The api's answers that have words of their own on this screen. */
const ENTER_PROBLEMS = new Set([
  "auth.device_code_invalid",
  "auth.device_expired",
]);

export class DeviceApproval {
  readonly #d: ApprovalDeps;
  readonly #listeners = new Set<(state: ApprovalState) => void>();
  #state: ApprovalState = { step: "checking" };
  /** The code being approved, kept across the step-up. */
  #code: string | undefined;
  #email: string | undefined;

  constructor(deps: ApprovalDeps) {
    this.#d = deps;
  }

  get state(): ApprovalState {
    return this.#state;
  }

  /** Calls `listener` on every change. Returns the unsubscribe. */
  onChange(listener: (state: ApprovalState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Only an admin gets the code field. The api checks again on approval. */
  async load(): Promise<void> {
    this.#set({ step: "checking" });
    try {
      const { admin } = await this.#d.api.me.admin();
      this.#set(
        admin ? { step: "enter", status: "idle" } : { step: "notAdmin" },
      );
    } catch (error) {
      console.error(error);
      this.#set({ step: "checkFailed" });
    }
  }

  /** The code field changed: an error about the last code goes. */
  edited(): void {
    const state = this.#state;
    if (state.step === "enter" && state.status === "error") {
      this.#set({ step: "enter", status: "idle" });
    }
  }

  async approve(text: string): Promise<void> {
    const state = this.#state;
    if (state.step !== "enter" || state.status === "verifying") return;
    const code = userCodeOf(text);
    if (code === undefined) {
      this.#set({
        step: "enter",
        status: "error",
        error: ref("profile.admin.codeInvalid"),
      });
      return;
    }
    this.#code = code;
    this.#set({ step: "enter", status: "verifying" });
    await this.#send();
  }

  async withPasskey(): Promise<void> {
    const state = this.#state;
    if (state.step !== "stepUp" || state.busy !== undefined) return;
    this.#set({
      ...state,
      busy: "passkey",
      notice: undefined,
      error: undefined,
    });
    const outcome = await this.#d.stepUp.withPasskey();
    switch (outcome.kind) {
      case "done":
        await this.#send();
        return;
      case "cancelled":
        this.#set({
          ...state,
          busy: undefined,
          notice: ref("profile.admin.passkeyCancelled"),
        });
        return;
      case "unsupported":
        this.#set({
          ...state,
          passkeys: false,
          busy: undefined,
          error: ref("profile.admin.passkeyUnsupported"),
        });
        return;
      case "failed":
        this.#set({
          ...state,
          busy: undefined,
          error: this.#words(outcome.failure),
        });
        return;
    }
  }

  async withEmail(): Promise<void> {
    const state = this.#state;
    if (state.step !== "stepUp" || state.busy !== undefined) return;
    this.#set({ ...state, busy: "email", notice: undefined, error: undefined });
    let email: string | null;
    try {
      email = await this.#d.email();
    } catch (error) {
      this.#set({
        ...state,
        busy: undefined,
        error: this.#words(failureOf(error)),
      });
      return;
    }
    if (email === null) {
      this.#set({
        ...state,
        busy: undefined,
        error: ref("profile.admin.noEmail"),
      });
      return;
    }
    const outcome = await this.#d.stepUp.sendCode(email);
    switch (outcome.kind) {
      case "sent":
        this.#email = email;
        this.#set({ step: "code", email, phase: "awaiting" });
        return;
      case "rateLimited":
        this.#set({
          ...state,
          busy: undefined,
          error: ref("onboarding.otp.resendLimitedPlain"),
        });
        return;
      case "failed":
        this.#set({
          ...state,
          busy: undefined,
          error: this.#words(outcome.failure),
        });
        return;
    }
  }

  async verifyCode(code: string): Promise<void> {
    const state = this.#state;
    if (state.step !== "code" || state.phase === "verifying") return;
    this.#set({
      ...state,
      phase: "verifying",
      error: undefined,
      resendNotice: undefined,
    });
    const outcome = await this.#d.stepUp.verifyCode(code);
    switch (outcome.kind) {
      case "done":
        await this.#send();
        return;
      case "wrong":
        this.#set({
          ...state,
          phase: "wrong",
          attemptsLeft: outcome.attemptsLeft,
        });
        return;
      case "expired":
      case "rateLimited":
        this.#set({ ...state, phase: outcome.kind });
        return;
      case "failed":
        this.#set({
          ...state,
          phase: "awaiting",
          error: this.#words(outcome.failure),
        });
        return;
    }
  }

  async resend(): Promise<void> {
    const state = this.#state;
    if (state.step !== "code" || this.#email === undefined) return;
    this.#set({ ...state, error: undefined, resendNotice: undefined });
    const outcome = await this.#d.stepUp.sendCode(this.#email);
    const now = this.#state;
    if (now.step !== "code") return;
    switch (outcome.kind) {
      case "sent":
        this.#set({
          ...now,
          phase: "awaiting",
          attemptsLeft: undefined,
          resendNotice: ref("profile.admin.codeResent"),
        });
        return;
      case "rateLimited":
        this.#set({
          ...now,
          error: ref("onboarding.otp.resendLimitedPlain"),
        });
        return;
      case "failed":
        this.#set({ ...now, error: this.#words(outcome.failure) });
        return;
    }
  }

  /** From the email code back to the choice of passkey or email. */
  chooseAnother(): void {
    if (this.#state.step !== "code") return;
    this.#set(this.#stepUpState());
  }

  /** From the step-up or a success back to an empty code field. */
  restart(): void {
    this.#code = undefined;
    this.#set({ step: "enter", status: "idle" });
  }

  /** Leaving the page: a passkey sheet that is still open goes. */
  dispose(): void {
    if (this.#state.step === "stepUp" && this.#state.busy === "passkey") {
      this.#d.stepUp.cancelPasskey();
    }
    this.#listeners.clear();
  }

  /** Sends the kept code and moves to what the api answered. */
  async #send(): Promise<void> {
    const code = this.#code;
    if (code === undefined) return;
    try {
      await this.#d.api.admin.auth.deviceApprove({ userCode: code });
      this.#code = undefined;
      this.#set({ step: "approved", code });
    } catch (error) {
      const failure = failureOf(error);
      if (isCode(failure, "auth.step_up_required")) {
        const was = this.#state;
        this.#set({
          ...this.#stepUpState(),
          // A step-up that was just done and still not enough (the clocks
          // disagree) says so instead of asking silently again.
          ...(was.step === "enter"
            ? {}
            : { error: ref("error.auth.step_up_required") }),
        });
        return;
      }
      if (isCode(failure, "auth.forbidden")) {
        this.#set({ step: "notAdmin" });
        return;
      }
      this.#set({
        step: "enter",
        status: "error",
        error: failure.kind === "problem" && ENTER_PROBLEMS.has(failure.code)
          ? ref(`error.${failure.code}`)
          : this.#words(failure),
      });
    }
  }

  #stepUpState(): ApprovalState {
    return { step: "stepUp", passkeys: this.#d.stepUp.passkeysSupported() };
  }

  #words(failure: Failure): MsgRef {
    return failureMessage(failure, this.#d.has);
  }

  #set(state: ApprovalState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }
}
