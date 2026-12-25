// Scoped tokens (05 §4.5): a bearer token that reaches the routes of one game
// and nothing else. The native courier carries one, so it can deliver a
// deadline-critical action while the app is in the background (05 §4.6.4).
//
// A token is `jlct.<payload>.<mac>`: the payload names the user, the game and
// the session it was issued from, and the MAC is an HMAC-SHA256 of it under a
// key derived from `AUTH_SECRET`. Nothing is stored. It stops working when it
// expires or when its session ends, and the game routes check the membership
// again on every use, so leaving the game ends it too.
import type { Clock } from "@jetlag/time";
import { base64urlDecode, base64urlEncode } from "../drivers/push-crypto.ts";
import type { ScopedTokenPrincipal } from "../api/context.ts";
import type { SessionService } from "./sessions.ts";

const PREFIX = "jlct";
const encoder = new TextEncoder();
const INFO = "jetlag/scoped-token/v1";

/** How long a courier token lives. The app asks for a new one when it opens a game. */
export const COURIER_TTL: Temporal.Duration = Temporal.Duration.from({
  hours: 24,
});

interface Payload {
  /** The kind of the token. */
  k: "courier";
  u: string;
  g: string;
  s: string;
  /** Expiry as an Instant string. */
  e: string;
}

export interface IssuedScopedToken {
  token: string;
  expiresAt: Temporal.Instant;
}

export class ScopedTokens {
  readonly #key: Promise<CryptoKey>;
  readonly #clock: Clock;
  readonly #sessions: Pick<SessionService, "isActive">;

  constructor(options: {
    /** `AUTH_SECRET`. */
    secret: string;
    clock: Clock;
    sessions: Pick<SessionService, "isActive">;
  }) {
    this.#clock = options.clock;
    this.#sessions = options.sessions;
    this.#key = crypto.subtle.importKey(
      "raw",
      encoder.encode(`${INFO}\n${options.secret}`),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
  }

  async issueCourier(input: {
    userId: string;
    gameId: string;
    sessionId: string;
  }): Promise<IssuedScopedToken> {
    const expiresAt = this.#clock.now().add(COURIER_TTL);
    const payload: Payload = {
      k: "courier",
      u: input.userId,
      g: input.gameId,
      s: input.sessionId,
      e: expiresAt.toString(),
    };
    const body = base64urlEncode(encoder.encode(JSON.stringify(payload)));
    const mac = await crypto.subtle.sign(
      "HMAC",
      await this.#key,
      encoder.encode(body),
    );
    return {
      token: `${PREFIX}.${body}.${base64urlEncode(new Uint8Array(mac))}`,
      expiresAt,
    };
  }

  /** The principal of a token, or `null` for anything that is not a live token of ours. */
  async verify(token: string): Promise<ScopedTokenPrincipal | null> {
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== PREFIX) return null;
    let payload: Payload;
    try {
      const mac = new Uint8Array(base64urlDecode(parts[2]!));
      const ok = await crypto.subtle.verify(
        "HMAC",
        await this.#key,
        mac,
        encoder.encode(parts[1]!),
      );
      if (!ok) return null;
      payload = JSON.parse(
        new TextDecoder().decode(base64urlDecode(parts[1]!)),
      ) as Payload;
    } catch {
      return null;
    }
    if (payload.k !== "courier") return null;
    if (
      Temporal.Instant.compare(
        Temporal.Instant.from(payload.e),
        this.#clock.now(),
      ) <= 0
    ) return null;
    if (!this.#sessions.isActive(payload.s)) return null;
    return {
      kind: "scopedToken",
      token: "courier",
      userId: payload.u,
      gameId: payload.g,
    };
  }
}
