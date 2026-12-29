// Fixture data for the map authoring stories (DS-11): a draft of the Monaco
// map as an author would have it half way through. The border is the
// country's boundary as imported, plus a drawn area along the coast and a
// cut-out; the transit systems and stations come from the fixture map's lines
// and stations, with a few decisions and issues; the validation report has an
// entry of each severity. Names of places, networks and lines are data.

import type { MultiPoly, Position } from "@jetlag/map";
import type {
  BorderPartView,
  BoundaryResult,
  ExclusionView,
  MapVersionRow,
  StationView,
  TransitSystemView,
  ValidationEntry,
} from "./map/map-editor.ts";
import { storyBorder, type StoryMap } from "./storydata-map.ts";

const M_PER_DEG = 111_320;

function metres(a: Position, b: Position): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * M_PER_DEG;
}

/** Every `n`th corner of a ring, so an imported boundary stays editable in a story. */
function thin(ring: readonly Position[], keep: number): Position[] {
  const open = ring.slice(0, -1);
  const step = Math.max(1, Math.floor(open.length / keep));
  return open.filter((_, i) => i % step === 0);
}

function centre(map: StoryMap): Position {
  const [w, s, e, n] = map.scene.bbox;
  return [(w + e) / 2, (s + n) / 2];
}

/** A polygon of `count` corners round a point, `r` degrees out, a little irregular. */
function blob(at: Position, r: number, count: number, turn = 0): Position[] {
  const k = Math.cos(at[1] * Math.PI / 180);
  return Array.from({ length: count }, (_, i) => {
    const a = turn + (i / count) * Math.PI * 2;
    const wobble = 1 + 0.18 * Math.sin(i * 2.3);
    return [
      at[0] + (Math.cos(a) * r * wobble) / k,
      at[1] + Math.sin(a) * r * wobble,
    ] as Position;
  });
}

/** The imported country boundary (thinned), a drawn area and a cut-out. */
export function storyParts(map: StoryMap): BorderPartView[] {
  const border = storyBorder(map);
  const outer = border[0]?.[0] ?? [];
  const c = centre(map);
  return [
    { id: "part-monaco", mode: "add", name: "Monaco", ring: thin(outer, 28) },
    // Along the coast, out past the boundary to take in the end of the pier.
    {
      id: "part-drawn",
      mode: "add",
      ring: blob([map.scene.bbox[2] - 0.0005, c[1] - 0.004], 0.0028, 6, 0.3),
    },
    {
      id: "part-cut",
      mode: "subtract",
      ring: blob([c[0] - 0.003, c[1] + 0.0012], 0.0011, 5, 0.6),
    },
  ];
}

/** Two exclusion zones: a building site by the harbour, and one without a label. */
export function storyZones(map: StoryMap): ExclusionView[] {
  const c = centre(map);
  // The author's label: user content, not catalog text.
  const works = "Building site";
  return [
    {
      id: "zone-works",
      label: works,
      ring: blob([c[0] + 0.002, c[1] - 0.001], 0.0009, 5, 0.4),
    },
    { id: "zone-2", ring: blob([c[0] - 0.004, c[1] + 0.003], 0.0007, 4, 0.1) },
  ];
}

/** A map's history: the current version, one replaced and one marked wrong. */
export function storyVersions(): MapVersionRow[] {
  const at = (s: string) => Temporal.Instant.from(s);
  return [
    {
      id: "mv_3",
      number: 3,
      lifecycle: "current",
      publishedAt: at("2026-12-20T18:00:00Z"),
      changelog:
        "Fontvieille bus stops merged. The heliport is out of the game.",
      stationCount: 83,
      areaM2: 7_754_146,
    },
    {
      id: "mv_2",
      number: 2,
      lifecycle: "deprecated",
      publishedAt: at("2026-12-12T09:30:00Z"),
      changelog: "Added the line 6 stops.",
      stationCount: 91,
      areaM2: 7_754_146,
    },
    {
      id: "mv_1",
      number: 1,
      lifecycle: "superseded",
      publishedAt: at("2026-12-01T10:00:00Z"),
      changelog: "First version.",
      stationCount: 80,
      areaM2: 7_100_000,
    },
  ];
}

/** Corners of a part being drawn, south-east of the centre. */
export function storyDrawing(map: StoryMap): Position[] {
  const c = centre(map);
  return blob([c[0] + 0.004, c[1] - 0.002], 0.0016, 5, 0.2).slice(0, 4);
}

/** What a search for "Monaco" finds. */
export function storyBoundaries(map: StoryMap): BoundaryResult[] {
  const border = storyBorder(map);
  const c = centre(map);
  const ward = (d: number): MultiPoly => {
    const ring = blob([c[0] + d, c[1]], 0.0025, 8).map((
      q,
    ): [number, number] => [q[0], q[1]]);
    return [[[...ring, ring[0]!]]];
  };
  return [
    {
      id: "osm:r1124039",
      name: "Monaco",
      level: { key: "maps.editor.level.country" },
      areaM2: 2_080_000,
      geometry: border,
    },
    {
      id: "osm:r5986438",
      name: "Monte-Carlo",
      level: { key: "maps.editor.level.district" },
      context: "Monaco",
      areaM2: 436_000,
      geometry: ward(0.004),
    },
    {
      id: "osm:r1999390",
      name: "La Condamine",
      level: { key: "maps.editor.level.district" },
      context: "Monaco",
      areaM2: 295_000,
      geometry: ward(-0.004),
    },
  ];
}

/** Stations that serve a line: within 80 m of its path. */
function servedBy(map: StoryMap, path: readonly Position[]): string[] {
  return map.scene.stations.features
    .filter((f) => path.some((p) => metres(p, f.geometry.coordinates) < 80))
    .map((f) => f.properties.id);
}

export interface StoryTransit {
  readonly systems: TransitSystemView[];
  /** Station ids of each line. */
  readonly stationsOf: ReadonlyMap<string, readonly string[]>;
}

/** The fixture map's lines as two systems: the bus network (GTFS) and rail (OSM). */
export function storyTransit(map: StoryMap): StoryTransit {
  const stationsOf = new Map<string, string[]>();
  const features = [...map.scene.transit.features, ...map.scene.metro.features];
  for (const line of map.scene.lines) {
    const paths = features
      .filter((f) => f.properties.lineId === line.id)
      .flatMap((
        f,
      ) => (f.geometry.type === "LineString"
        ? [f.geometry.coordinates]
        : f.geometry.coordinates)
      );
    stationsOf.set(line.id, [
      ...new Set(paths.flatMap((p) => servedBy(map, p))),
    ]);
  }
  const view = (l: (typeof map.scene.lines)[number], i: number) => ({
    id: l.id,
    name: l.name,
    colour: l.color,
    mode: l.mode as TransitSystemView["lines"][number]["mode"],
    stationCount: stationsOf.get(l.id)?.length ?? 0,
    // The author took one tourist line out.
    included: i !== 3,
  });
  const bus = map.scene.lines.filter((l) => l.mode === "bus").slice(0, 7);
  const rest = map.scene.lines.filter((l) => l.mode !== "bus").slice(0, 4);
  const systems: TransitSystemView[] = [
    {
      id: "gtfs:cam",
      name: "Compagnie des Autobus de Monaco",
      source: "gtfs",
      lines: bus.map(view),
    },
  ];
  if (rest.length > 0) {
    systems.push({
      id: "osm:sncf",
      name: "SNCF",
      source: "osm",
      stale: true,
      lines: rest.map((l, i) => ({ ...view(l, i + 10) })),
    });
  }
  return { systems, stationsOf };
}

/**
 * The draft's stations: most included, two excluded with a reason, one added
 * by hand, two sharing a name (a duplicate warning).
 */
export function storyStations(map: StoryMap): StationView[] {
  const features = map.scene.stations.features;
  const out: StationView[] = features.map((f, i) => ({
    id: f.properties.id,
    name: f.properties.name,
    at: f.geometry.coordinates,
    state: i === 5 || i === 17 ? "excluded" : "included",
    reason: i === 5 ? "duplicate" : i === 17 ? "closed" : undefined,
    modes: /gare|station/i.test(f.properties.name) ? ["rail"] : ["bus"],
  }));
  // Two stops with one name, close together.
  const a = out[8];
  const b = out.find((s, i) =>
    i > 8 && a !== undefined && metres(s.at, a.at) < 400
  );
  if (a !== undefined && b !== undefined) {
    const issue = {
      severity: "warning" as const,
      text: { key: "maps.validation.stationNameDuplicate.title" },
    };
    out[out.indexOf(a)] = { ...a, issue };
    out[out.indexOf(b)] = { ...b, name: a.name, issue };
  }
  const c = centre(map);
  out.push({
    id: "manual:quay",
    name: "Quai Antoine Ier",
    at: [c[0] + 0.0012, c[1] - 0.0016],
    state: "added",
    modes: ["ferry"],
  });
  return out;
}

/** Stations that look like `id`'s duplicates: the same name, or within 120 m. */
export function storyDuplicates(
  stations: readonly StationView[],
  id: string,
): StationView[] {
  const s = stations.find((x) => x.id === id);
  if (s === undefined) return [];
  return stations.filter((x) =>
    x.id !== id && (x.name === s.name || metres(x.at, s.at) < 120)
  ).slice(0, 3);
}

/** A report with an entry of every severity, as a build of the story draft gives. */
export function storyReport(
  stations: readonly StationView[],
  withError = false,
): ValidationEntry[] {
  const dup = stations.filter((s) => s.issue !== undefined).map((s) => s.id);
  const entries: ValidationEntry[] = [
    {
      code: "STATION_NAME_DUPLICATE",
      severity: "warning",
      params: { count: 1 },
      featureRefs: dup,
    },
    { code: "STALE_SOURCE", severity: "warning", params: {}, featureRefs: [] },
    {
      code: "STATION_OUTSIDE_BORDER",
      severity: "info",
      params: { count: 3 },
      featureRefs: [],
    },
    { code: "NO_BRIDGES", severity: "info", params: {}, featureRefs: [] },
  ];
  if (withError) {
    entries.unshift({
      code: "BORDER_INVALID",
      severity: "error",
      params: {},
      featureRefs: ["part-drawn"],
      fix: "makeValid",
    });
  }
  return entries;
}
