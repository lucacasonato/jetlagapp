// Turns a stored or freshly projected event into the item clients see. Both
// the live path and the catch-up path end here, so a seeker gets the same
// bytes from a socket and from HTTP (05 §4.5).
import type { ProjectedEvent } from "@jetlag/rules";
import type { StreamItem } from "@jetlag/api/realtime";
import type { Json } from "../db/event-store.ts";
import { encodeJson } from "../game/codec.ts";

/**
 * Replaces the storage forms of `codec.ts` (`{"$instant": "..."}`) with the
 * plain RFC 9557 strings of the wire (05 §2.6).
 */
export function toWire(json: Json): Json {
  if (json === null || typeof json !== "object") return json;
  if (Array.isArray(json)) return json.map(toWire);
  const object = json as { readonly [key: string]: Json };
  const keys = Object.keys(object);
  if (keys.length === 1) {
    const key = keys[0]!;
    const value = object[key];
    if (
      typeof value === "string" &&
      (key === "$instant" || key === "$zoned" || key === "$duration")
    ) return value;
  }
  const out: Record<string, Json> = {};
  for (const [key, item] of Object.entries(object)) out[key] = toWire(item);
  return out;
}

/** What the actor stores in `game_stream_events.payload_json`: the event minus seq, game and type. */
interface StoredBody {
  runId?: string;
  at: Json;
  actor?: string;
  view: StreamItem["view"];
  revealedBy?: string;
  payload: Json;
}

/**
 * Whether an item of `stream` may carry its game log position (`logSeq`).
 * The position is what `CorrectionApplied.targetSeqs` refer to, so only a
 * viewer who gets non-redacted targets may have it:
 *
 * - the hider team stream, on items it gets in full or revealed;
 * - the seeker and spectator streams, only on items revealed at the end of a
 *   run (the reveal that opens the targets).
 *
 * Never on redacted items and never on `user_private` streams. Gaps between
 * positions would otherwise count events the viewer cannot see.
 */
export function carriesLogSeq(
  stream: string,
  view: StreamItem["view"],
  revealedBy: string | undefined,
): boolean {
  if (stream === "hider_team") return view !== "redacted";
  if (stream === "seeker_side" || stream === "spectator") {
    return view === "revealed" && revealedBy === "end_of_run";
  }
  return false;
}

/**
 * The item for one stored row of `stream`. `body` is the parsed
 * `payload_json`, `sourceSeq` the event's position in the game log.
 */
export function itemOfStored(
  stream: string,
  seq: number,
  sourceSeq: number,
  type: string,
  body: Json,
): StreamItem {
  const stored = body as unknown as StoredBody;
  return {
    seq,
    at: toWire(stored.at) as string,
    type,
    view: stored.view,
    ...(stored.runId === undefined ? {} : { runId: stored.runId }),
    ...(stored.actor === undefined ? {} : { actor: stored.actor }),
    ...(stored.revealedBy === undefined
      ? {}
      : { revealedBy: stored.revealedBy }),
    ...(carriesLogSeq(stream, stored.view, stored.revealedBy)
      ? { logSeq: sourceSeq }
      : {}),
    data: toWire(stored.payload) as StreamItem["data"],
  };
}

/** The item for a projected event the actor just committed at stream position `seq`. */
export function itemOfProjected(
  stream: string,
  seq: number,
  projected: ProjectedEvent,
): StreamItem {
  const { seq: sourceSeq, gameId: _game, type, ...rest } = projected;
  return itemOfStored(stream, seq, sourceSeq, type, encodeJson(rest));
}
