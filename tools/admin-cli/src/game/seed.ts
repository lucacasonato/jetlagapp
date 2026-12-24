// Seed verification (01 §8.4): the commitment in `GameStarted`, the commitment
// in the `games` row and the revealed seed must agree. Nothing here prints the
// seed.
import type { AdminEventWire } from "@jetlag/api";
import { seedFromHex, verifyReveal } from "@jetlag/rules";
import { decodeJson, type Json } from "./codec.ts";

export type SeedVerdict =
  | { kind: "verified" }
  /** Commitments agree and the game is still running, so there is no seed yet. */
  | { kind: "committed" }
  | { kind: "no_game_started" }
  | { kind: "commitment_mismatch" }
  | { kind: "seed_invalid" }
  | { kind: "seed_mismatch" }
  | { kind: "seed_missing" };

/** `rngSeedCommitment` of the first `GameStarted`, or `undefined`. */
export function startedCommitment(
  events: readonly AdminEventWire[],
): string | undefined {
  const started = events.find((e) => e.type === "GameStarted");
  if (started === undefined) return undefined;
  const envelope = decodeJson(started.payload as Json) as {
    payload?: { rngSeedCommitment?: unknown };
  };
  const value = envelope.payload?.rngSeedCommitment;
  return typeof value === "string" ? value : undefined;
}

export function verifySeed(input: {
  /** The commitment of the `games` row. */
  rowCommitment: string;
  events: readonly AdminEventWire[];
  ended: boolean;
  /** Lowercase or uppercase hex of the revealed seed, if there is one. */
  seedHex: string | undefined;
}): SeedVerdict {
  const committed = startedCommitment(input.events);
  if (committed === undefined) return { kind: "no_game_started" };
  if (committed.toLowerCase() !== input.rowCommitment.toLowerCase()) {
    return { kind: "commitment_mismatch" };
  }
  if (input.seedHex === undefined) {
    return input.ended ? { kind: "seed_missing" } : { kind: "committed" };
  }
  let seed;
  try {
    seed = seedFromHex(input.seedHex.trim().toLowerCase());
  } catch {
    return { kind: "seed_invalid" };
  }
  return verifyReveal(committed, seed)
    ? { kind: "verified" }
    : { kind: "seed_mismatch" };
}
