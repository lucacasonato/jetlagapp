// Lines and stop patterns on top of the merged stations (02 §2.9).
import { createHash } from "node:crypto";
import { TRANSIT_MODES, type TransitMode } from "@jetlag/geo/format";
import type { TransitOverrides } from "@jetlag/maps-protocol";
import { type LonLat, simplify } from "./geo.ts";
import type { Orphan, StationDraft } from "./stations.ts";
import type { LineSource, PatternSource, SourceData } from "./types.ts";

/** Lines of a map that have no colour of their own. */
export const DEFAULT_LINE_COLOR = 0x808080;

/** A line and the source routes that stand for it. */
export interface Line {
  id: string;
  /** Refs of every route merged into the line. The first one names it in the id. */
  refs: string[];
  name: string;
  color: number;
  mode: TransitMode;
}

export interface Pattern {
  /** Index into `lines`. */
  line: number;
  headsign: string | null;
  /** Indexes into the station table. */
  stations: number[];
  /** One char per station: "1" the service stops, "0" it passes through. */
  stops: string;
  /** Shape as lon/lat degrees, at least two points. */
  shape: LonLat[];
  source: "gtfs" | "osm";
  tripCount: number | null;
  weekdayMask: number | null;
  serviceStart: string | null;
  serviceEnd: string | null;
}

export interface Network {
  lines: Line[];
  patterns: Pattern[];
  orphans: Orphan[];
}

interface Draft extends Omit<Pattern, "line"> {
  lineRef: string;
}

/** Stations of a pattern from its candidate refs. Consecutive duplicates collapse; the ends must be stops. */
function mapStops(
  pattern: PatternSource,
  stationOf: ReadonlyMap<string, number>,
): { stations: number[]; flags: string } | null {
  const stations: number[] = [];
  const flags: string[] = [];
  pattern.stops.forEach((ref, i) => {
    const s = stationOf.get(ref);
    if (s === undefined) return;
    const flag = pattern.flags[i]!;
    if (stations.at(-1) === s) {
      if (flag === "1") flags[flags.length - 1] = "1";
      return;
    }
    stations.push(s);
    flags.push(flag);
  });
  while (flags.length > 0 && flags[0] === "0") {
    stations.shift();
    flags.shift();
  }
  while (flags.length > 0 && flags.at(-1) === "0") {
    stations.pop();
    flags.pop();
  }
  return stations.length < 2 ? null : { stations, flags: flags.join("") };
}

const lineId = (ref: string, length: number) =>
  `ln_${createHash("sha256").update(ref).digest("hex").slice(0, length)}`;

export function buildNetwork(
  sources: readonly SourceData[],
  stations: readonly StationDraft[],
  stationOf: ReadonlyMap<string, number>,
  overrides: TransitOverrides,
): Network {
  // Patterns on stations. Equal sequences of one route become one pattern.
  const drafts = new Map<string, Draft>();
  for (const source of sources) {
    for (const p of source.patterns) {
      const mapped = mapStops(p, stationOf);
      if (!mapped) continue;
      const key = `${p.line}\u0000${p.source}\u0000${
        mapped.stations.join(",")
      }\u0000${mapped.flags}`;
      const existing = drafts.get(key);
      if (existing) {
        existing.tripCount = (existing.tripCount ?? 0) + (p.tripCount ?? 0);
        existing.weekdayMask =
          (existing.weekdayMask ?? 0) | (p.weekdayMask ?? 0) ||
          null;
        if (p.serviceStart !== null) {
          existing.serviceStart = existing.serviceStart === null ||
              p.serviceStart < existing.serviceStart
            ? p.serviceStart
            : existing.serviceStart;
        }
        if (p.serviceEnd !== null) {
          existing.serviceEnd = existing.serviceEnd === null ||
              p.serviceEnd > existing.serviceEnd
            ? p.serviceEnd
            : existing.serviceEnd;
        }
        if (existing.headsign === null) existing.headsign = p.headsign;
        continue;
      }
      const shape = p.shape.length >= 2
        ? simplify(p.shape, 5)
        : mapped.stations.map((
          s,
        ): LonLat => [stations[s]!.lon, stations[s]!.lat]);
      drafts.set(key, {
        lineRef: p.line,
        headsign: p.headsign,
        stations: mapped.stations,
        stops: mapped.flags,
        shape,
        source: p.source,
        tripCount: p.tripCount,
        weekdayMask: p.weekdayMask,
        serviceStart: p.serviceStart,
        serviceEnd: p.serviceEnd,
      });
    }
  }

  // Lines: those that have a pattern, GTFS first so that OSM lines can join them.
  const sourceLines = new Map<string, LineSource>();
  for (const source of sources) {
    for (const line of source.lines) {
      if (!sourceLines.has(line.ref)) sourceLines.set(line.ref, line);
    }
  }
  const byLine = new Map<string, Draft[]>();
  for (const d of drafts.values()) {
    const list = byLine.get(d.lineRef);
    if (list) list.push(d);
    else byLine.set(d.lineRef, [d]);
  }
  const stationSet = (list: Draft[]) =>
    new Set(list.flatMap((d) => d.stations));
  const gtfsLines = [...byLine.keys()]
    .filter((ref) => sourceLines.get(ref)?.source === "gtfs")
    .sort();

  /** merged line ref -> refs of the lines folded into it. */
  const folded = new Map<string, string[]>();
  const merged = new Set<string>();
  for (const ref of [...byLine.keys()].sort()) {
    const osm = sourceLines.get(ref);
    if (osm?.source !== "osm" || osm.matchRef === "") continue;
    const mine = stationSet(byLine.get(ref)!);
    let best: { ref: string; overlap: number } | undefined;
    for (const other of gtfsLines) {
      const g = sourceLines.get(other)!;
      if (g.mode !== osm.mode || g.matchRef !== osm.matchRef) continue;
      const theirs = stationSet(byLine.get(other)!);
      let shared = 0;
      for (const s of mine) if (theirs.has(s)) shared++;
      const overlap = shared / Math.min(mine.size, theirs.size);
      if (overlap >= 0.5 && (!best || overlap > best.overlap)) {
        best = { ref: other, overlap };
      }
    }
    if (!best) continue;
    const target = byLine.get(best.ref)!;
    const known = new Set(target.map((d) => d.stations.join(",")));
    // An OSM variant with the stops of a GTFS pattern adds nothing.
    for (const d of byLine.get(ref)!) {
      if (!known.has(d.stations.join(","))) target.push(d);
    }
    folded.set(best.ref, [...(folded.get(best.ref) ?? []), ref]);
    merged.add(ref);
  }

  const orphans: Orphan[] = [];
  const edits = new Map<string, TransitOverrides["lines"][number]>();
  const known = new Set<string>();
  for (const ref of byLine.keys()) {
    known.add(ref);
    for (const f of folded.get(ref) ?? []) known.add(f);
  }
  for (const edit of overrides.lines) {
    if (!known.has(edit.ref)) orphans.push({ kind: "line", ref: edit.ref });
    else edits.set(edit.ref, { ...edits.get(edit.ref), ...edit });
  }

  interface Built extends Line {
    patterns: Draft[];
  }
  const built: Built[] = [];
  for (const [ref, list] of byLine) {
    if (merged.has(ref)) continue;
    const source = sourceLines.get(ref)!;
    const refs = [ref, ...(folded.get(ref) ?? [])];
    const osmPeer = (folded.get(ref) ?? []).map((r) => sourceLines.get(r)!)[0];
    let name = source.name;
    let color = source.color ?? osmPeer?.color ?? DEFAULT_LINE_COLOR;
    let removed = false;
    for (const r of refs) {
      const edit = edits.get(r);
      if (!edit) continue;
      if (edit.rename !== undefined) name = edit.rename;
      if (edit.color !== undefined) color = edit.color;
      if (edit.remove) removed = true;
    }
    if (removed || list.length === 0) continue;
    built.push({
      id: "",
      refs,
      name,
      color,
      mode: source.mode,
      patterns: list,
    });
  }
  built.sort((a, b) =>
    TRANSIT_MODES.indexOf(a.mode) - TRANSIT_MODES.indexOf(b.mode) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
    (a.refs[0]! < b.refs[0]! ? -1 : 1)
  );
  const used = new Set<string>();
  for (const line of built) {
    let length = 12;
    let id = lineId(line.refs[0]!, length);
    while (used.has(id)) id = lineId(line.refs[0]!, ++length);
    used.add(id);
    line.id = id;
  }

  const patterns: Pattern[] = [];
  built.forEach((line, index) => {
    const sorted = line.patterns.toSorted((a, b) =>
      (b.tripCount ?? -1) - (a.tripCount ?? -1) ||
      (a.stations.join(",") < b.stations.join(",") ? -1 : 1) ||
      (a.stops < b.stops ? -1 : a.stops > b.stops ? 1 : 0)
    );
    for (const { lineRef: _l, ...pattern } of sorted) {
      patterns.push({ line: index, ...pattern });
    }
  });

  return {
    lines: built.map(({ patterns: _p, ...line }) => line),
    patterns,
    orphans,
  };
}
