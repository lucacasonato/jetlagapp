// OSM as a transit source (02 §1.5): stop elements, stop_area relations and
// PTv2 route relations. Input is the OPL text that `osmium cat -f opl` writes
// for the transit-filtered, border-clipped extract.
import type { TransitMode } from "@jetlag/geo/format";
import { distanceM, inBBox, type LonLat, simplify } from "./geo.ts";
import { matchRef } from "./gtfs-source.ts";
import { maskOf, modeBit, osmRouteMode, osmStopModes } from "./modes.ts";
import type {
  Candidate,
  LineSource,
  PatternSource,
  SourceData,
} from "./types.ts";

type Tags = Record<string, string>;

export interface OsmNode {
  lon: number;
  lat: number;
  tags: Tags | null;
}
export interface OsmWay {
  refs: number[];
  tags: Tags;
}
export interface OsmMember {
  type: "n" | "w" | "r";
  ref: number;
  role: string;
}
export interface OsmRelation {
  members: OsmMember[];
  tags: Tags;
}
export interface OsmData {
  nodes: Map<number, OsmNode>;
  ways: Map<number, OsmWay>;
  relations: Map<number, OsmRelation>;
}

const unescape = (text: string) =>
  text.includes("%")
    ? text.replace(
      /%([0-9a-fA-F]+)%/g,
      (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)),
    )
    : text;

function parseTags(text: string): Tags {
  const tags: Tags = {};
  if (text === "") return tags;
  for (const pair of text.split(",")) {
    const eq = pair.indexOf("=");
    if (eq > 0) {
      tags[unescape(pair.slice(0, eq))] = unescape(pair.slice(eq + 1));
    }
  }
  return tags;
}

const refNumber = (text: string) => Number(text.slice(1));

/** Adds one OPL line (one object) to `data`. Objects without a location are skipped. */
function addLine(data: OsmData, line: string): void {
  const kind = line[0];
  if (kind !== "n" && kind !== "w" && kind !== "r") return;
  const fields = line.split(" ");
  const id = refNumber(fields[0]!);
  let tags: Tags = {};
  let lon = NaN;
  let lat = NaN;
  let list = "";
  for (let i = 1; i < fields.length; i++) {
    const f = fields[i]!;
    const rest = f.slice(1);
    switch (f[0]) {
      case "T":
        tags = parseTags(rest);
        break;
      case "x":
        lon = Number(rest);
        break;
      case "y":
        lat = Number(rest);
        break;
      case "N":
      case "M":
        list = rest;
        break;
    }
  }
  if (kind === "n") {
    if (Number.isNaN(lon) || Number.isNaN(lat)) return;
    data.nodes.set(id, {
      lon,
      lat,
      tags: Object.keys(tags).length > 0 ? tags : null,
    });
  } else if (kind === "w") {
    data.ways.set(id, {
      refs: list === "" ? [] : list.split(",").map(refNumber),
      tags,
    });
  } else {
    const members: OsmMember[] = [];
    if (list !== "") {
      for (const m of list.split(",")) {
        const at = m.indexOf("@");
        members.push({
          type: m[0] as "n" | "w" | "r",
          ref: refNumber(m.slice(0, at)),
          role: unescape(m.slice(at + 1)),
        });
      }
    }
    data.relations.set(id, { members, tags });
  }
}

const emptyData = (): OsmData => ({
  nodes: new Map(),
  ways: new Map(),
  relations: new Map(),
});

export function parseOpl(lines: Iterable<string>): OsmData {
  const data = emptyData();
  for (const line of lines) addLine(data, line);
  return data;
}

/** Reads an OPL file, one line at a time. */
export async function readOpl(path: string): Promise<OsmData> {
  const file = await Deno.open(path, { read: true });
  const reader = file.readable.pipeThrough(new TextDecoderStream()).getReader();
  const data = emptyData();
  let rest = "";
  while (true) {
    const { value, done } = await reader.read();
    if (value !== undefined) rest += value;
    let start = 0;
    for (
      let end = rest.indexOf("\n");
      end !== -1;
      end = rest.indexOf("\n", start)
    ) {
      addLine(data, rest.slice(start, end));
      start = end + 1;
    }
    rest = rest.slice(start);
    if (done) break;
  }
  if (rest !== "") addLine(data, rest);
  return data;
}

export function osmRef(type: "n" | "w" | "r", id: number): string {
  return `osm:${type}${id}`;
}

const COLOR = /^#([0-9a-fA-F]{6})$/;
function parseColour(text: string | undefined): number | null {
  if (text === undefined) return null;
  const m = COLOR.exec(text);
  return m ? parseInt(m[1]!, 16) : null;
}

/** Chains the ways of a route into one path, flipping each to continue the last. */
function routeGeometry(data: OsmData, relation: OsmRelation): LonLat[] {
  const path: LonLat[] = [];
  for (const member of relation.members) {
    if (member.type !== "w" || /^(stop|platform)/.test(member.role)) continue;
    const way = data.ways.get(member.ref);
    if (!way) continue;
    let points = way.refs
      .map((r) => data.nodes.get(r))
      .filter((n): n is OsmNode => n !== undefined)
      .map((n): LonLat => [n.lon, n.lat]);
    if (points.length < 2) continue;
    const end = path.at(-1);
    if (end) {
      const a = distanceM(end[0], end[1], points[0]![0], points[0]![1]);
      const last = points.at(-1)!;
      const b = distanceM(end[0], end[1], last[0], last[1]);
      if (b < a) points = points.toReversed();
    }
    path.push(...points);
  }
  return path;
}

function centroidOf(data: OsmData, way: OsmWay): LonLat | null {
  let lon = 0;
  let lat = 0;
  let n = 0;
  for (const r of way.refs) {
    const node = data.nodes.get(r);
    if (!node) continue;
    lon += node.lon;
    lat += node.lat;
    n++;
  }
  return n === 0 ? null : [lon / n, lat / n];
}

function position(
  data: OsmData,
  type: "n" | "w" | "r",
  id: number,
): LonLat | null {
  if (type === "n") {
    const node = data.nodes.get(id);
    return node ? [node.lon, node.lat] : null;
  }
  if (type === "w") {
    const way = data.ways.get(id);
    return way ? centroidOf(data, way) : null;
  }
  return null;
}

export interface OsmOptions {
  bbox: readonly [number, number, number, number];
  modes: ReadonlySet<TransitMode>;
}

/**
 * Candidates, stop areas, lines and patterns from the extract. A route
 * relation is one pattern; relations of one `route_master` (or, without one,
 * of the same network, mode and `ref`) are one line.
 */
export function osmSource(data: OsmData, options: OsmOptions): SourceData {
  const candidates = new Map<string, Candidate>();
  const allowed = maskOf(options.modes);

  const consider = (
    type: "n" | "w" | "r",
    id: number,
    tags: Tags,
    at: LonLat | null,
  ) => {
    if (at === null || !inBBox(at[0], at[1], options.bbox)) return;
    if (tags.disused === "yes" || tags.abandoned === "yes") return;
    const modes = maskOf(osmStopModes(tags)) & allowed;
    if (modes === 0) return;
    const station = tags.railway === "station" ||
      tags.public_transport === "station";
    const ref = osmRef(type, id);
    candidates.set(ref, {
      ref,
      source: "osm",
      rank: station ? 3 : 1,
      name: tags.name ?? "",
      lon: at[0],
      lat: at[1],
      modes,
      railStation: tags.railway === "station",
      xrefs: [tags.uic_ref, tags["ref:IFOPT"], tags["gtfs:stop_id"]].filter((
        v,
      ): v is string => v !== undefined && v !== ""),
      tz: null,
    });
  };
  for (const [id, node] of data.nodes) {
    if (node.tags) consider("n", id, node.tags, [node.lon, node.lat]);
  }
  for (const [id, way] of data.ways) {
    consider("w", id, way.tags, centroidOf(data, way));
  }

  // Route relations: lines, patterns and the platforms and stop positions
  // that only exist as members.
  const routes: { id: number; relation: OsmRelation; mode: TransitMode }[] = [];
  const masters = new Map<number, number>();
  for (const [id, relation] of data.relations) {
    const type = relation.tags.type;
    if (type === "route") {
      const mode = osmRouteMode(relation.tags.route);
      if (mode !== null && options.modes.has(mode)) {
        routes.push({ id, relation, mode });
      }
    } else if (type === "route_master") {
      for (const m of relation.members) {
        if (m.type === "r") masters.set(m.ref, id);
      }
    }
  }
  const stopRoles = /^(stop|platform)/;
  for (const { relation, mode } of routes) {
    for (const m of relation.members) {
      if (m.type === "r" || !stopRoles.test(m.role)) continue;
      const ref = osmRef(m.type, m.ref);
      const existing = candidates.get(ref);
      if (existing) {
        existing.modes |= modeBit(mode);
        continue;
      }
      const at = position(data, m.type, m.ref);
      if (at === null || !inBBox(at[0], at[1], options.bbox)) continue;
      const tags = (m.type === "n"
        ? data.nodes.get(m.ref)?.tags
        : data.ways.get(m.ref)?.tags) ??
        {};
      candidates.set(ref, {
        ref,
        source: "osm",
        rank: 1,
        name: tags.name ?? "",
        lon: at[0],
        lat: at[1],
        modes: modeBit(mode),
        railStation: false,
        xrefs: [tags.uic_ref, tags["ref:IFOPT"], tags["gtfs:stop_id"]].filter((
          v,
        ): v is string =>
          v !== undefined && v !== ""
        ),
        tz: null,
      });
    }
  }

  const groups: string[][] = [];
  for (const relation of data.relations.values()) {
    if (relation.tags.public_transport !== "stop_area") continue;
    const refs = relation.members
      .filter((m) => m.type !== "r")
      .map((m) => osmRef(m.type, m.ref))
      .filter((ref) => candidates.has(ref));
    if (refs.length > 1) groups.push(refs);
  }

  // Lines and patterns.
  const lines = new Map<string, LineSource>();
  const patterns: PatternSource[] = [];
  for (const { id, relation, mode } of routes) {
    const tags = relation.tags;
    const masterId = masters.get(id);
    const master = masterId === undefined
      ? undefined
      : data.relations.get(masterId);
    const label = tags.ref ?? master?.tags.ref ?? "";
    const network = tags.network ?? tags.operator ?? "";
    const lineRef = masterId !== undefined
      ? osmRef("r", masterId)
      : label !== ""
      ? `osm:line:${mode}:${network}:${label}`
      : osmRef("r", id);
    if (!lines.has(lineRef)) {
      lines.set(lineRef, {
        ref: lineRef,
        source: "osm",
        mode,
        name: label || master?.tags.name || tags.name || lineRef,
        matchRef: matchRef(label),
        color: parseColour(master?.tags.colour ?? tags.colour),
      });
    }
    const stops: string[] = [];
    for (const m of relation.members) {
      if (m.type === "r" || !stopRoles.test(m.role)) continue;
      const ref = osmRef(m.type, m.ref);
      if (candidates.has(ref)) stops.push(ref);
    }
    if (stops.length < 2) continue;
    patterns.push({
      line: lineRef,
      stops,
      flags: "1".repeat(stops.length),
      shape: simplify(routeGeometry(data, relation), 5),
      source: "osm",
      tripCount: null,
      weekdayMask: null,
      serviceStart: null,
      serviceEnd: null,
      headsign: tags.to ?? tags.destination ?? null,
    });
  }

  return {
    candidates: [...candidates.values()],
    groups,
    lines: [...lines.values()],
    patterns,
  };
}
