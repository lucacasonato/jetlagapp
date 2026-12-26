// Asking for a sign-in code (SEC-02, 05 §5.5). The server sends no code
// without a proof. This is the client side of both kinds:
//
// - the web and the native shells (they run the web app) solve a proof of
//   work, in a Web Worker so the screen stays responsive (about half a second
//   on a mid-range phone at the default difficulty);
// - later, the native apps send the App Attest or Play Integrity token that
//   covers the challenge. TODO(SEC-02b): the bridge method that returns it.
//
// A proof works once. When the server says it is no good (`auth.proof_invalid`:
// expired, used, or the mail failed after it was spent), one new challenge is
// fetched and the send is tried again.
import type { SendProof } from "@jetlag/api";
import { devAttestationToken, solvePow } from "@jetlag/api/pow";
import type { Api } from "./http.ts";
import { isApiProblem } from "./problems.ts";

type EmailApi = Pick<Api["auth"]["email"], "challenge" | "start">;

export interface SendChallenge {
  challenge: string;
  /** Leading zero bits that a proof of work needs. */
  difficulty: number;
}

/** Answers a challenge with the proof that fits this client. */
export type SendProver = (challenge: SendChallenge) => Promise<SendProof>;

export interface PowSolver {
  solve(challenge: string, bits: number): Promise<string>;
}

/** The search runs on the calling thread. For tools and tests, not for screens. */
export const inlinePowSolver: PowSolver = {
  solve: (challenge, bits) => Promise.resolve(solvePow(challenge, bits)),
};

/** What the worker in `pow-worker.ts` is sent and answers. */
export interface PowWorkerRequest {
  challenge: string;
  bits: number;
}
export interface PowWorkerReply {
  answer: string;
}

/** The minimum of a `Worker` that the solver uses. */
export interface PowWorkerLike {
  postMessage(message: PowWorkerRequest): void;
  terminate(): void;
  onmessage: ((event: { data: PowWorkerReply }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export function spawnPowWorker(): PowWorkerLike {
  // Bundlers need the literal `new Worker(new URL(...))` form to find the entry.
  return new Worker(new URL("./pow-worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as PowWorkerLike;
}

/**
 * Solves in a module Web Worker, one worker per challenge, ended when the
 * answer is in or the signal aborts.
 */
export function createWorkerPowSolver(
  spawn: () => PowWorkerLike = spawnPowWorker,
  signal?: AbortSignal,
): PowSolver {
  return {
    solve: (challenge, bits) =>
      new Promise<string>((resolve, reject) => {
        const worker = spawn();
        const finish = () => {
          signal?.removeEventListener("abort", abort);
          worker.terminate();
        };
        const abort = () => {
          finish();
          reject(new DOMException("aborted", "AbortError"));
        };
        if (signal?.aborted) return abort();
        signal?.addEventListener("abort", abort, { once: true });
        worker.onmessage = (event) => {
          finish();
          resolve(event.data.answer);
        };
        worker.onerror = () => {
          finish();
          reject(new Error("the proof-of-work worker failed"));
        };
        worker.postMessage({ challenge, bits });
      }),
  };
}

/** The web's prover: a proof of work. */
export function powProver(solver: PowSolver): SendProver {
  return async ({ challenge, difficulty }) => ({
    kind: "pow",
    challenge,
    answer: await solver.solve(challenge, difficulty),
  });
}

/**
 * An attestation that only a local or test server accepts (`APP_ENV=local|test`).
 * For the bots and the e2e runs that sign in as a native client.
 */
export function devAttestationProver(
  platform: "ios" | "android",
): SendProver {
  return ({ challenge }) =>
    Promise.resolve({
      kind: "attestation",
      challenge,
      platform,
      token: devAttestationToken(platform, challenge),
    });
}

/** Per-call options of the api client, such as `{ context: { retryRateLimit: false } }`. */
export type EmailCallOptions = Parameters<EmailApi["start"]>[1];

export interface EmailCodeRequest {
  email: string;
  locale?: string | undefined;
  deviceId?: string | undefined;
}

/**
 * Asks for a code: fetches a challenge for the address, answers it, sends.
 * Returns what `auth.email.start` answers.
 */
export async function requestEmailCode(
  api: EmailApi,
  request: EmailCodeRequest,
  prove: SendProver,
  options?: EmailCallOptions,
): Promise<Awaited<ReturnType<EmailApi["start"]>>> {
  // Passed on only when given, so a plain call stays a one-argument call.
  const extra = options === undefined ? [] : [options] as const;
  const attempt = async () => {
    const { challenge, difficulty } = await api.challenge({
      email: request.email,
    }, ...extra);
    const proof = await prove({ challenge, difficulty });
    return await api.start({
      email: request.email,
      purpose: "signin",
      ...(request.locale === undefined ? {} : { locale: request.locale }),
      ...(request.deviceId === undefined ? {} : { deviceId: request.deviceId }),
      proof,
    }, ...extra);
  };
  try {
    return await attempt();
  } catch (error) {
    if (
      !isApiProblem(error, "auth.proof_invalid") &&
      !isApiProblem(error, "auth.proof_required")
    ) throw error;
    return await attempt();
  }
}
