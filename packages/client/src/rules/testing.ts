// Helpers shared by the fold tests.
import type { StreamItem } from "@jetlag/api/realtime";
import {
  gameVisibility,
  type PlayEvent,
  type PlayState,
  type Viewer,
} from "@jetlag/rules";
import type { GameFold } from "../offline/game-sync.ts";
import type { ViewedPlayEvent } from "./fold.ts";

/**
 * Folds `items` one at a time as `GameSync` does: an event that needs the log
 * has the whole log so far folded again, any other is folded onto the state.
 */
export function foldAsSynced(
  fold: GameFold<PlayState, ViewedPlayEvent>,
  items: readonly StreamItem[],
  stream: string,
  onItem?: (item: StreamItem) => void,
): PlayState {
  let state = fold.initial();
  const log: ViewedPlayEvent[] = [];
  for (const item of items) {
    onItem?.(item);
    const event = fold.decode(item, stream);
    if (event === undefined) continue;
    log.push(event);
    state = fold.needsLog?.(event) === true
      ? fold.foldLog!(log)
      : fold.evolve(state, event);
  }
  return state;
}

export const VIEWERS: readonly Viewer[] = [
  { class: "hider_team" },
  { class: "seeker_side" },
  { class: "spectator" },
];

/**
 * Whether the server puts the log position on an item (`carriesLogSeq` in
 * `server/src/realtime/wire.ts`, which a client cannot import).
 */
function hasLogSeq(viewer: Viewer, view: StreamItem["view"], by?: string) {
  if (viewer.class === "hider_team") return view !== "redacted";
  if (viewer.class === "seeker_side" || viewer.class === "spectator") {
    return view === "revealed" && by === "end_of_run";
  }
  return false;
}

/** What a viewer's stream carries, as the wire has it. */
export function streamOf(
  events: readonly PlayEvent[],
  viewer: Viewer,
): StreamItem[] {
  const items: StreamItem[] = [];
  for (const event of events) {
    const projected = gameVisibility.project(event, viewer);
    if (projected === null) continue;
    items.push(
      JSON.parse(JSON.stringify({
        seq: items.length + 1,
        at: projected.at,
        type: projected.type,
        view: projected.view,
        ...(projected.runId === undefined ? {} : { runId: projected.runId }),
        ...(projected.actor === undefined ? {} : { actor: projected.actor }),
        ...(hasLogSeq(viewer, projected.view, projected.revealedBy)
          ? { logSeq: projected.seq }
          : {}),
        data: projected.payload ?? null,
      })),
    );
  }
  return items;
}

/** Paths of `undefined` values in a state: a field the fold did not get. */
export function undefinedPaths(value: unknown, path = "state"): string[] {
  if (value === undefined) return [path];
  if (value === null || typeof value !== "object") return [];
  if (
    value instanceof Temporal.Instant || value instanceof Temporal.Duration ||
    value instanceof Temporal.ZonedDateTime
  ) return [];
  return Object.entries(value).flatMap(([k, v]) =>
    undefinedPaths(v, `${path}.${k}`)
  );
}

/** The server's JSON codec: Temporal values are one-key objects. */
export function decode(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(decode);
  if (json === null || typeof json !== "object") return json;
  const entries = Object.entries(json);
  if (entries.length === 1) {
    const [key, text] = entries[0]!;
    if (typeof text === "string") {
      if (key === "$instant") return Temporal.Instant.from(text);
      if (key === "$zoned") return Temporal.ZonedDateTime.from(text);
      if (key === "$duration") return Temporal.Duration.from(text);
    }
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, decode(v)]));
}
