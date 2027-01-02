// The hider's station search (03 §5.2, G21): what the search overlay lists
// for a query. With nothing typed, the stations nearest to the hider, when
// the device knows where it is. While typing, the stations whose name has
// every word, those that start with it first, then by distance or by name.
// Pure functions: the stations, the query and a position go in, plain rows
// come out.
import { foldName, type Station } from "../station-list.ts";
import { crowFlightM } from "./ask-location.ts";

/** A station as a row of the search, with how far it is when known. */
export interface StationHit {
  readonly id: string;
  readonly name: string;
  readonly distanceM?: number | undefined;
}

export interface StationSearchView {
  readonly query: string;
  /** Shown while nothing is typed: the nearest, or none without a position. */
  readonly nearest: readonly StationHit[];
  /** The matches of the query, at most `limit`. */
  readonly results: readonly StationHit[];
  /** How many match, with those past `limit`. */
  readonly total: number;
  /** How far each station is, by id, when the device knows where it is. */
  readonly distances: ReadonlyMap<string, number>;
}

/** How many stations the search suggests with nothing typed. */
export const NEAREST_COUNT = 8;
/** How many matches it lists. More need more of the name. */
export const RESULT_LIMIT = 50;

export interface StationSearchInput {
  readonly stations: readonly Station[];
  readonly query: string;
  /** Where this device is, when it knows. */
  readonly here?: { readonly lat: number; readonly lon: number } | undefined;
  readonly nearestCount?: number;
  readonly limit?: number;
}

export function stationSearchOf(input: StationSearchInput): StationSearchView {
  const { stations, query, here } = input;
  const limit = input.limit ?? RESULT_LIMIT;
  const hits: StationHit[] = stations.map((s) =>
    here === undefined
      ? { id: s.id, name: s.name }
      : { id: s.id, name: s.name, distanceM: crowFlightM(here, s) }
  );
  const byDistance = (a: StationHit, b: StationHit) =>
    (a.distanceM ?? 0) - (b.distanceM ?? 0) || byName(a, b);
  const nearest = here === undefined
    ? []
    : [...hits].sort(byDistance).slice(0, input.nearestCount ?? NEAREST_COUNT);
  // The matches that start with the query come first; each group is sorted
  // by distance when it is known, else by name.
  const ordered = [...hits].sort(here === undefined ? byName : byDistance);
  const matches = matchesOf(ordered, query);
  return {
    query,
    nearest,
    results: matches.slice(0, limit),
    total: matches.length,
    distances: new Map(
      hits.flatMap((h) =>
        h.distanceM === undefined ? [] : [[h.id, h.distanceM] as const]
      ),
    ),
  };
}

/** The hits with every word of the query, those that start with it first. */
function matchesOf(
  hits: readonly StationHit[],
  query: string,
): StationHit[] {
  const words = foldName(query).split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return [];
  const start = words.join(" ");
  const first: StationHit[] = [];
  const rest: StationHit[] = [];
  for (const hit of hits) {
    const name = foldName(hit.name);
    if (!words.every((w) => name.includes(w))) continue;
    (name.startsWith(start) ? first : rest).push(hit);
  }
  return [...first, ...rest];
}

function byName(a: StationHit, b: StationHit): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** The position of this device among the map's players, if it has one. */
export function herePosition(
  players: readonly {
    readonly group: string;
    readonly position: readonly [number, number];
  }[],
): { lat: number; lon: number } | undefined {
  const self = players.find((p) => p.group === "self");
  return self === undefined
    ? undefined
    : { lon: self.position[0], lat: self.position[1] };
}
