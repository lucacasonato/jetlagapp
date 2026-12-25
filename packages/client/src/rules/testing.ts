// Helpers shared by the fold tests.
import type { StreamItem } from "@jetlag/api/realtime";
import { gameVisibility, type PlayEvent, type Viewer } from "@jetlag/rules";

export const VIEWERS: readonly Viewer[] = [
  { class: "hider_team" },
  { class: "seeker_side" },
  { class: "spectator" },
];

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
