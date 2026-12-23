import { dayString, type GtfsData, type GtfsRoute } from "./gtfs.ts";
import { trimToBBox } from "./geo.ts";
import type {
  Candidate,
  LineSource,
  PatternSource,
  SourceData,
} from "./types.ts";

export function gtfsStopRef(feed: string, stopId: string): string {
  return `gtfs:${feed}:${stopId}`;
}

export function gtfsRouteRef(feed: string, routeId: string): string {
  return `gtfs:${feed}:route:${routeId}`;
}

/** `ref` / short name as compared across sources: lower case letters and digits only. */
export function matchRef(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function lineName(route: GtfsRoute): string {
  return route.short || route.long || route.id;
}

/** UIC-like ids: `8503000:0:7` is platform 7 of stop 8503000. */
function stopXrefs(id: string, code: string): string[] {
  const out = new Set<string>([id]);
  const head = id.split(":")[0]!;
  if (/^\d{6,}$/.test(head)) out.add(head);
  if (code !== "") out.add(code);
  return [...out];
}

/**
 * Turns one feed into candidates, lines and patterns (02 §2.9). Only stops
 * that some trip picks up or drops off at count: a stop that every trip
 * passes through is not a station.
 */
export function gtfsSource(
  feed: string,
  data: GtfsData,
  options: {
    bbox: readonly [number, number, number, number];
    fallbackTimeZone: string;
  },
): SourceData {
  const tz = data.timezone ?? options.fallbackTimeZone;
  const candidates: Candidate[] = [];
  const groups: string[][] = [];
  const have = new Set<string>();

  const add = (id: string, rank: 1 | 2, modes: number) => {
    const stop = data.stops.get(id)!;
    have.add(id);
    candidates.push({
      ref: gtfsStopRef(feed, id),
      source: "gtfs",
      rank,
      name: stop.name,
      lon: stop.lon,
      lat: stop.lat,
      modes,
      railStation: false,
      xrefs: stopXrefs(id, stop.code),
      tz,
    });
  };

  const children = new Map<string, { ids: string[]; modes: number }>();
  for (const stop of data.stops.values()) {
    if (stop.served === 0 || !stop.inBox) continue;
    add(stop.id, 1, stop.served);
    const parent = data.stops.get(stop.parent);
    if (parent && parent.inBox) {
      const entry = children.get(parent.id) ?? { ids: [], modes: 0 };
      entry.ids.push(stop.id);
      entry.modes |= stop.served;
      children.set(parent.id, entry);
    }
  }
  // Parents are added after the stops, so the table keeps the file's order.
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  for (const [id, { ids, modes }] of children) {
    const ref = gtfsStopRef(feed, id);
    if (!have.has(id)) add(id, 2, modes);
    else byRef.get(ref)!.rank = 2;
    groups.push([ref, ...ids.map((child) => gtfsStopRef(feed, child))]);
  }

  const lines: LineSource[] = [];
  const patterns: PatternSource[] = [];
  const usedRoutes = new Set<string>();
  for (const raw of data.patterns) {
    usedRoutes.add(raw.route);
    let mask = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const id of raw.services) {
      const days = data.services.get(id);
      if (!days) continue;
      mask |= days.weekdayMask;
      first = Math.min(first, days.first);
      last = Math.max(last, days.last);
    }
    const headsign = [...raw.headsigns].sort((a, b) =>
      b[1] - a[1] || (a[0] < b[0] ? -1 : 1)
    )[0]?.[0] ?? null;
    patterns.push({
      line: gtfsRouteRef(feed, raw.route),
      stops: raw.stops.map((id) =>
        gtfsStopRef(feed, id)
      ),
      flags: raw.flags,
      shape: trimToBBox(data.shapes.get(raw.shapeId) ?? [], options.bbox),
      source: "gtfs",
      tripCount: raw.tripCount,
      weekdayMask: mask === 0 ? null : mask,
      serviceStart: Number.isFinite(first) ? dayString(first) : null,
      serviceEnd: Number.isFinite(last) ? dayString(last) : null,
      headsign,
    });
  }
  for (const route of data.routes.values()) {
    if (!usedRoutes.has(route.id)) continue;
    lines.push({
      ref: gtfsRouteRef(feed, route.id),
      source: "gtfs",
      mode: route.mode,
      name: lineName(route),
      matchRef: matchRef(route.short),
      color: route.color,
    });
  }
  return { candidates, groups, lines, patterns };
}
