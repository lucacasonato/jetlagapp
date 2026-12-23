// Finds which fields of an event payload a viewer can tell apart. Each leaf of
// a sample payload is changed on its own, and the projection for the viewer
// is compared before and after. If the viewer's copy differs, the viewer can
// read that leaf (or the leaf decides what the viewer gets).
//
// This works for strings, numbers, booleans and Temporal values alike, so a
// hider-only flag is covered as well as a hider-only coordinate, and it
// finds the leaves of an event type nobody has written a canary for.
import {
  type GameEvent,
  gameVisibility,
  type Id,
  NO_REVEALS,
  type RevealState,
  type Viewer,
} from "@jetlag/rules";
import { domainEvent, T0 } from "../push/testing.ts";

export const RUN = "run_1" as Id<"Run">;

/** A path like `score.base` or `steps[0].draw`. */
export type LeafPath = string;

const isTemporal = (value: unknown): boolean =>
  value instanceof Temporal.Instant ||
  value instanceof Temporal.Duration ||
  value instanceof Temporal.ZonedDateTime;

/** Every scalar in `value`, with its path. Empty arrays and objects have none. */
export function leavesOf(value: unknown, path = ""): LeafPath[] {
  if (value === null || value === undefined) return [path];
  if (typeof value !== "object" || isTemporal(value)) return [path];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => leavesOf(item, `${path}[${i}]`));
  }
  return Object.entries(value).flatMap(([key, item]) =>
    leavesOf(item, path === "" ? key : `${path}.${key}`)
  );
}

function change(value: unknown): unknown {
  if (value === null || value === undefined) return "cnry~";
  switch (typeof value) {
    case "string":
      return `${value}~cnry`;
    case "number":
      return value + 7919.5;
    case "boolean":
      return !value;
  }
  if (value instanceof Temporal.Instant) return value.add({ seconds: 7919 });
  if (value instanceof Temporal.Duration) {
    return value.add({ seconds: 7919 });
  }
  if (value instanceof Temporal.ZonedDateTime) {
    return value.add({ seconds: 7919 });
  }
  throw new Error("cannot change this leaf");
}

/** A copy of `value` with the leaf at `path` changed. */
export function withChange(value: unknown, path: LeafPath): unknown {
  const parts = [...path.matchAll(/[^.[\]]+/g)].map((m) => m[0]);
  const walk = (node: unknown, i: number): unknown => {
    if (i === parts.length) return change(node);
    const key = parts[i]!;
    if (Array.isArray(node)) {
      const copy = [...node];
      copy[Number(key)] = walk(node[Number(key)], i + 1);
      return copy;
    }
    const object = node as Record<string, unknown>;
    return { ...object, [key]: walk(object[key], i + 1) };
  };
  return parts.length === 0 ? change(value) : walk(value, 0);
}

/** How the viewer's copy of an event looks, as text. `null` is "nothing". */
function seenBy(
  type: GameEvent["type"],
  payload: unknown,
  viewer: Viewer,
  reveal: RevealState,
): string {
  const event = domainEvent<GameEvent>(type, payload as never, { runId: RUN });
  const projected = gameVisibility.project(event, viewer, reveal);
  if (projected === null) return "null";
  // The actor is who caused the event, not part of the payload. Compare the
  // payload and how it was shown.
  return JSON.stringify({
    view: projected.view,
    revealedBy: projected.revealedBy,
    payload: projected.payload,
  });
}

export const VIEWERS = {
  seeker: { class: "seeker_side" } as Viewer,
  spectator: { class: "spectator" } as Viewer,
  // Another member's private stream: `actor_only` events are for one member.
  other: {
    class: "user_private",
    membership: "nobody" as Id<"Membership">,
  } as Viewer,
};
export type ViewerName = keyof typeof VIEWERS;

export const REVEAL_STATES = {
  base: NO_REVEALS,
  end_of_run: { ...NO_REVEALS, revealedRuns: new Set([RUN]) },
  untethered_spirit: { ...NO_REVEALS, trackerReversedRuns: new Set([RUN]) },
  end_of_game: { ...NO_REVEALS, gameEnded: true },
} satisfies Record<string, RevealState>;
export type RevealName = keyof typeof REVEAL_STATES;

/**
 * The leaves of `payload` that `viewer` can read in `state`. A leaf that
 * makes the projection fail when changed is skipped: it is not a free-form
 * value (an id the rules look up, say).
 */
export function visibleLeaves(
  type: GameEvent["type"],
  payload: unknown,
  viewer: Viewer,
  state: RevealState,
): { visible: LeafPath[]; skipped: LeafPath[] } {
  const baseline = seenBy(type, payload, viewer, state);
  const visible: LeafPath[] = [];
  const skipped: LeafPath[] = [];
  for (const path of leavesOf(payload)) {
    let changed: string;
    try {
      changed = seenBy(type, withChange(payload, path), viewer, state);
    } catch {
      skipped.push(path);
      continue;
    }
    if (changed !== baseline) visible.push(path);
  }
  return { visible, skipped };
}

export { T0 };
