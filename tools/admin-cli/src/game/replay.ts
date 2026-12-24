// Game replay (05 §6.6): refold the stored event log with the rules package
// and compare the result with the state the server holds. The log is folded
// with its corrections applied (`refold`, 01 §8.3). A game with a correction
// whose server state matches only the plain fold means the server did not
// refold after `CorrectionApplied`.
import type { AdminEventWire, AdminGameWire } from "@jetlag/api";
import { type DomainEvent, effectiveEvents } from "@jetlag/rules";
import {
  canonical,
  decodeJson,
  differences,
  encodeJson,
  type Json,
} from "./codec.ts";
import { type FoldMachine, MACHINES } from "./machines.ts";

export type ReplayVerdict =
  | { kind: "match"; foldedThrough: number; corrections: number }
  | {
    kind: "mismatch";
    foldedThrough: number;
    /** Paths that differ. Never the values: they can hold hider secrets. */
    paths: string[];
    /** The server state equals the fold without corrections applied. */
    matchesPlainFold: boolean;
  }
  | { kind: "log_invalid"; reason: string }
  | { kind: "unknown_machine"; machine: string }
  | { kind: "unsupported_event_version"; seq: number; version: number };

interface Envelope {
  actor: DomainEvent["actor"];
  visibility: DomainEvent["visibility"];
  runId?: string;
  publicRedaction?: unknown;
  payload: unknown;
}

/** A stored event as the machine sees it (the inverse of `eventOf` on the server). */
export function toDomainEvent(
  gameId: string,
  stored: AdminEventWire,
): DomainEvent {
  const envelope = decodeJson(stored.payload as Json) as Envelope;
  return {
    seq: stored.seq,
    gameId,
    ...(envelope.runId === undefined ? {} : { runId: envelope.runId }),
    type: stored.type,
    at: Temporal.Instant.from(stored.at),
    actor: envelope.actor,
    payload: envelope.payload,
    ...(stored.requestId === undefined ? {} : { intentId: stored.requestId }),
    visibility: envelope.visibility,
    ...(envelope.publicRedaction === undefined
      ? {}
      : { publicRedaction: envelope.publicRedaction }),
  } as unknown as DomainEvent;
}

export interface ReplayInput {
  game: AdminGameWire;
  events: readonly AdminEventWire[];
  /** The state the server holds, as the fold of events `1..seq`. */
  server: { seq: number; state: Json };
  machines?: Readonly<Record<string, FoldMachine>>;
}

export function replayGame(input: ReplayInput): ReplayVerdict {
  const { game, events, server } = input;
  const machine = (input.machines ?? MACHINES)[game.machine];
  if (machine === undefined) {
    return { kind: "unknown_machine", machine: game.machine };
  }
  for (const [i, e] of events.entries()) {
    if (e.seq !== i + 1) {
      return {
        kind: "log_invalid",
        reason: `event ${i + 1} has seq ${e.seq}`,
      };
    }
    if (e.schemaVersion !== game.eventSchemaVersion) {
      return {
        kind: "unsupported_event_version",
        seq: e.seq,
        version: e.schemaVersion,
      };
    }
  }
  if (events.length < game.lastSeq || events.length < server.seq) {
    return {
      kind: "log_invalid",
      reason: `${events.length} events read, the server has ${
        Math.max(game.lastSeq, server.seq)
      }`,
    };
  }

  const upTo = events.slice(0, server.seq).map((e) =>
    toDomainEvent(game.gameId, e)
  );
  const initial = decodeJson(game.initialState as Json);
  const fold = (stream: readonly DomainEvent[]): Json => {
    let state = initial;
    for (const event of stream) state = machine.evolve(state, event);
    return encodeJson(state);
  };

  const refolded = fold(effectiveEvents(upTo));
  const serverState = server.state;
  if (canonical(refolded) === canonical(serverState)) {
    return {
      kind: "match",
      foldedThrough: server.seq,
      corrections: upTo.filter((e) => e.type === "CorrectionApplied").length,
    };
  }
  const plain = fold(upTo);
  return {
    kind: "mismatch",
    foldedThrough: server.seq,
    paths: differences(refolded, serverState),
    matchesPlainFold: canonical(plain) === canonical(serverState),
  };
}

/** Every event of a game, page by page. */
export async function readAllEvents(
  page: (cursor: string | undefined) => Promise<{
    items: AdminEventWire[];
    nextCursor: string | null;
  }>,
): Promise<AdminEventWire[]> {
  const all: AdminEventWire[] = [];
  let cursor: string | undefined;
  do {
    const result = await page(cursor);
    all.push(...result.items);
    cursor = result.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return all;
}
