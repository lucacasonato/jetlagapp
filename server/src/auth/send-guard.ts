// Abuse controls for email sends (SEC-02, 05 §5.5, §13 A3). Each send needs
//
// - a proof that costs the sender something: a proof of work (any client, the
//   native shells run the web app) or an App Attest or Play Integrity token
//   (native only, once the verifiers exist), both bound to a short-lived
//   challenge that works once and for one address, and
// - a global circuit breaker: when more than `max` mails went out inside
//   `window`, sends stop for `cooldown` and an alert goes out.
//
// The breaker is the real limit on cost. The proof only slows a script down.
// All state lives in `rate_events`, so a restart keeps it.
import type { DatabaseSync } from "node:sqlite";
import { type SendProof, verifyPow } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { base64urlDecode, base64urlEncode } from "../drivers/push-crypto.ts";
import type { Logger } from "../log.ts";
import type { AttestationVerifier } from "./attestation.ts";
import { writeAudit } from "./audit.ts";
import type { KeyedHasher } from "./keyed.ts";
import type { Bucket, RateWindows } from "./rate.ts";
import { constantTimeEqual } from "./tokens.ts";

export interface SendGuardConfig {
  /** Leading zero bits of a proof of work. 0 to 32. */
  powBits: number;
  /** How long a challenge can be answered. */
  challengeTtl: Temporal.Duration;
  breaker: BreakerConfig;
}

export interface BreakerConfig {
  /** Sends inside `window` that trip the breaker. */
  max: number;
  /** At most 24 hours: the rate events are kept for 25. */
  window: Temporal.Duration;
  /** How long sends stay stopped. */
  cooldown: Temporal.Duration;
}

export const DEFAULT_SEND_GUARD: SendGuardConfig = {
  // About 130,000 hashes on average: around half a second in a Web Worker on
  // a mid-range phone.
  powBits: 17,
  challengeTtl: Temporal.Duration.from({ minutes: 2 }),
  breaker: {
    max: 600,
    window: Temporal.Duration.from({ hours: 1 }),
    cooldown: Temporal.Duration.from({ minutes: 30 }),
  },
};

export type ClientPlatform = "web" | "ios" | "android";

/** No proof came, or it was not the kind this client has to send. */
export class ProofError extends Error {
  constructor(readonly code: "proof_required" | "proof_invalid") {
    super(code);
    this.name = "ProofError";
  }
}

/** The breaker is open. */
export class SendsPausedError extends Error {
  constructor(readonly retryAfter: Temporal.Duration) {
    super("sends_paused");
    this.name = "SendsPausedError";
  }
}

export interface IssuedChallenge {
  challenge: string;
  difficulty: number;
  expiresAt: Temporal.Instant;
}

/** A proof that checked out and is not spent yet. */
export interface VerifiedProof {
  /** The bucket that spends it. Take it together with the send limits. */
  spend: Bucket;
}

export interface SendGuardOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger | undefined;
  hasher: KeyedHasher;
  windows: RateWindows;
  attestation: AttestationVerifier;
  config: SendGuardConfig;
}

const BREAKER_OPEN = "sendbreaker";
const BREAKER_COUNT = "sendglobal";
const SPENT = "powspent:";

interface ChallengePayload {
  /** Random, 128 bits. */
  n: string;
  /** Expiry, an ISO instant. */
  e: string;
  /** Difficulty, in bits. */
  b: number;
}

export class SendGuard {
  readonly #o: SendGuardOptions;

  constructor(options: SendGuardOptions) {
    this.#o = options;
  }

  get config(): SendGuardConfig {
    return this.#o.config;
  }

  /** A challenge for one address. It is the same for known and unknown ones. */
  async issue(email: string): Promise<IssuedChallenge> {
    const { clock, config } = this.#o;
    const expiresAt = clock.now().add(config.challengeTtl);
    const payload: ChallengePayload = {
      n: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
      e: instantToDb(expiresAt),
      b: config.powBits,
    };
    const body = base64urlEncode(
      new TextEncoder().encode(JSON.stringify(payload)),
    );
    const mac = await this.#mac(body, email);
    return {
      challenge: `${body}.${mac}`,
      difficulty: config.powBits,
      expiresAt,
    };
  }

  /**
   * Checks the proof of a send to `email` from a client on `platform`. Spends
   * nothing: `admit` and the rate limits do that in one step.
   */
  async verify(
    email: string,
    platform: ClientPlatform,
    proof: SendProof | undefined,
  ): Promise<VerifiedProof> {
    if (proof === undefined) throw this.#refuse("proof_required", platform);
    // Every client may send a proof of work: the native shells run the web
    // app. An attestation has to come from the platform it names.
    if (proof.kind === "attestation" && proof.platform !== platform) {
      throw this.#refuse("proof_invalid", platform);
    }
    const payload = await this.#open(proof.challenge, email);
    if (payload === null) throw this.#refuse("proof_invalid", platform);
    if (proof.kind === "pow") {
      if (!verifyPow(proof.challenge, proof.answer, payload.b)) {
        throw this.#refuse("proof_invalid", platform);
      }
    } else {
      let ok = false;
      try {
        ok = await this.#o.attestation.verify({
          platform: proof.platform,
          token: proof.token,
          keyId: proof.keyId,
          challenge: proof.challenge,
        });
      } catch {
        // A verifier that fails is a refusal, not a server error.
      }
      if (!ok) throw this.#refuse("proof_invalid", platform);
    }
    return {
      spend: [
        `${SPENT}${payload.n}`,
        { count: 1, window: this.#o.config.challengeTtl },
      ],
    };
  }

  /**
   * The step right before the send limits are taken, with nothing awaited
   * between the two. Refuses a spent proof and an open breaker, and trips the
   * breaker when the count is reached. Returns the buckets to take with the
   * other limits: the proof's and the global count.
   *
   * `rateLimitExempt` (the e2e harness on a local stack, see
   * `Config.e2eRateLimitBypass`) leaves the breaker out: the proof stays
   * single use, and nothing else is counted.
   */
  admit(
    proof: VerifiedProof,
    ipPrefix: string | null,
    rateLimitExempt = false,
  ): Bucket[] {
    const { windows, clock, config, logger } = this.#o;
    if (windows.count(proof.spend[0], config.challengeTtl).n > 0) {
      throw this.#refuse("proof_invalid", null);
    }
    if (rateLimitExempt) return [proof.spend];
    const { breaker } = config;
    const now = clock.now();
    const open = windows.count(BREAKER_OPEN, breaker.cooldown);
    if (open.n > 0 && open.oldest !== null) {
      throw new SendsPausedError(now.until(open.oldest.add(breaker.cooldown)));
    }
    const sent = windows.count(BREAKER_COUNT, breaker.window);
    if (sent.n >= breaker.max) {
      // Start over after the cooldown instead of tripping again on the count
      // of the flood.
      windows.clear(BREAKER_COUNT);
      windows.take([[BREAKER_OPEN, { count: 1, window: breaker.cooldown }]]);
      writeAudit(this.#o.db, {
        at: now,
        userId: null,
        kind: "email.breaker_tripped",
        ipPrefix,
        details: { count: sent.n, max: breaker.max },
      });
      // The alert: an error line that a log monitor pages on (see
      // deploy/railway/observability.md).
      logger?.error("auth.send_breaker_open", {
        count: sent.n,
        max: breaker.max,
        window: breaker.window,
        cooldown: breaker.cooldown,
      });
      throw new SendsPausedError(breaker.cooldown);
    }
    return [
      proof.spend,
      // Never full: the check above trips first.
      [BREAKER_COUNT, {
        count: Number.MAX_SAFE_INTEGER,
        window: breaker.window,
      }],
    ];
  }

  #refuse(
    code: "proof_required" | "proof_invalid",
    platform: ClientPlatform | null,
  ): ProofError {
    this.#o.logger?.warn("auth.proof_refused", {
      reason: code,
      ...(platform === null ? {} : { platform }),
    });
    return new ProofError(code);
  }

  /** The payload of a challenge that this server signed for `email` and that has not expired. */
  async #open(
    challenge: string,
    email: string,
  ): Promise<ChallengePayload | null> {
    const parts = challenge.split(".");
    if (parts.length !== 2) return null;
    const [body, mac] = parts as [string, string];
    if (!constantTimeEqual(mac, await this.#mac(body, email))) return null;
    let payload: ChallengePayload;
    try {
      payload = JSON.parse(
        new TextDecoder().decode(base64urlDecode(body)),
      ) as ChallengePayload;
    } catch {
      return null;
    }
    if (
      typeof payload.n !== "string" || typeof payload.e !== "string" ||
      !Number.isInteger(payload.b)
    ) return null;
    let expires: Temporal.Instant;
    try {
      expires = instantFromDb(payload.e);
    } catch {
      return null;
    }
    if (Temporal.Instant.compare(expires, this.#o.clock.now()) <= 0) {
      return null;
    }
    // A challenge from before the difficulty was raised does not count.
    if (payload.b < this.#o.config.powBits) return null;
    return payload;
  }

  /** Binds a challenge to the address by its keyed hash. */
  async #mac(body: string, email: string): Promise<string> {
    const { hasher } = this.#o;
    return await hasher.hex("pow", body, await hasher.hex("powaddr", email));
  }
}
