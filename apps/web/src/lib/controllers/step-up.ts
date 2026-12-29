// Step-up of the signed-in user (05 §5.4): a passkey or an emailed code from
// the last five minutes, which some actions need (`auth.step_up_required`).
// The ceremonies are the sign-in ones, sent to `/auth/step-up/*`: the session
// stays the same and only counts as fresh again. Social sign-in is no method.
// Nothing here knows about routes or components, so a test drives it with
// fakes.
import { type Api, requestEmailCode, type SendProver } from "@jetlag/client";
import { type Failure, failureOf, isCode } from "./failure.ts";
import { PasskeyFailure, type Passkeys } from "./passkeys.ts";

export interface StepUpDeps {
  api: Pick<Api, "auth">;
  prove: SendProver;
  passkeys: Passkeys;
  locale: string;
}

/** The step-up is done: the session counts as fresh. */
export type StepUpDone = { kind: "done" };

export type StepUpPasskeyOutcome =
  | StepUpDone
  | { kind: "cancelled" }
  | { kind: "unsupported" }
  | { kind: "failed"; failure: Failure };

export type StepUpSendOutcome =
  | { kind: "sent" }
  /** Too many codes to this address. A while later another one works. */
  | { kind: "rateLimited" }
  | { kind: "failed"; failure: Failure };

export type StepUpCodeOutcome =
  | StepUpDone
  | { kind: "wrong"; attemptsLeft?: number }
  | { kind: "expired" }
  | { kind: "rateLimited" }
  | { kind: "failed"; failure: Failure };

/** A person is waiting: a rate limit comes back at once, to be shown. */
const NOW_OR_NEVER = { context: { retryRateLimit: false } } as const;

export class StepUp {
  readonly #d: StepUpDeps;
  #challengeId: string | undefined;

  constructor(deps: StepUpDeps) {
    this.#d = deps;
  }

  /** The account is gone: a code asked for it is not for the next one. */
  reset(): void {
    this.#challengeId = undefined;
    this.#d.passkeys.cancel();
  }

  passkeysSupported(): boolean {
    return this.#d.passkeys.supported();
  }

  /** Stops a passkey ceremony that is still waiting (leaving the page). */
  cancelPasskey(): void {
    this.#d.passkeys.cancel();
  }

  async withPasskey(): Promise<StepUpPasskeyOutcome> {
    if (!this.#d.passkeys.supported()) return { kind: "unsupported" };
    try {
      const asked = await this.#d.api.auth.passkey.authenticateOptions();
      const response = await this.#d.passkeys.get(asked.options, "modal");
      await this.#d.api.auth.stepUp.passkey({
        challengeId: asked.challengeId,
        response,
      });
      return { kind: "done" };
    } catch (error) {
      if (error instanceof PasskeyFailure) {
        if (error.kind === "cancelled") return { kind: "cancelled" };
        if (error.kind === "unsupported") return { kind: "unsupported" };
      }
      return { kind: "failed", failure: failureOf(error) };
    }
  }

  /** Mails a code to the account's own address. A new one replaces the last. */
  async sendCode(email: string): Promise<StepUpSendOutcome> {
    try {
      const started = await requestEmailCode(
        this.#d.api.auth.email,
        { email, locale: this.#d.locale },
        this.#d.prove,
        NOW_OR_NEVER,
      );
      this.#challengeId = started.challengeId;
      return { kind: "sent" };
    } catch (error) {
      const failure = failureOf(error);
      if (isCode(failure, "rate_limit.exceeded")) {
        return { kind: "rateLimited" };
      }
      return { kind: "failed", failure };
    }
  }

  async verifyCode(code: string): Promise<StepUpCodeOutcome> {
    const challengeId = this.#challengeId;
    if (challengeId === undefined) return { kind: "expired" };
    try {
      await this.#d.api.auth.stepUp.email({ challengeId, code }, NOW_OR_NEVER);
      this.#challengeId = undefined;
      return { kind: "done" };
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
}
