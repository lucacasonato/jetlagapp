// Fixture data for the map stories (DS-10a): the Monaco map (MAP-08) with its
// real basemap, players at every age, zones and elimination states, and the
// large synthetic map for frame-rate measurements. The map files are loaded by
// URL from the fixtures package, so a story asks for them with `await`.

import {
  type AnswerMap,
  type Constraint,
  EliminationEngine,
  type EliminationInput,
} from "@jetlag/geo";
import { m } from "@jetlag/rules";
import {
  loadFixtureMap,
  loadRealMap,
  type MapGenerator,
  type RealFixtureMap,
} from "@jetlag/fixtures";
import {
  type AnnotationInput,
  areaShare,
  type BasemapSource,
  buildScene,
  bytesSource,
  type CameraTarget,
  containsPoint,
  type DiagramSite,
  divisionGeometry,
  FIT_PADDING,
  hiderPrivate,
  type MapScene,
  measuringGeometry,
  type MultiPoly,
  type OverlayMode,
  type Position,
  type QuestionGeometry,
  type QuestionOverlay,
  type QuestionVariant,
  radarGeometry,
  type StationState,
  tentacleGeometry,
  thermometerGeometry,
  voronoiGeometry,
  type ZoneInput,
} from "@jetlag/map";
import type { MapAttributionEntry, MapPlayer } from "./map/map.ts";

const realFiles = import.meta.glob<string>(
  "../../fixtures/maps/monaco/[0-9a-f]*",
  { query: "?url", import: "default" },
);

const generators = import.meta.glob<MapGenerator>(
  "../../../pipelines/maps/synthetic/src/mod.ts",
);

export interface StoryMap {
  readonly scene: MapScene;
  /** Absent for a map without a basemap file. */
  readonly basemap: BasemapSource | null;
  readonly attribution: readonly MapAttributionEntry[];
  /** Station ids in the order of the scene. */
  readonly stationIds: readonly string[];
  /** What the answer and elimination engines read. Absent on the large map. */
  readonly answerMap?: AnswerMap | undefined;
}

async function readReal(): Promise<RealFixtureMap> {
  return await loadRealMap({
    reader: async (name) => {
      const entry = Object.entries(realFiles).find(([path]) =>
        path.endsWith(`/${name}`)
      );
      if (entry === undefined) throw new Error(`${name} is not in the bundle`);
      const response = await fetch(await entry[1]());
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
  });
}

let monaco: Promise<StoryMap> | undefined;

/** Monaco: 83 stations, 28 lines, three division levels, parks and museums. */
export function storyMonaco(): Promise<StoryMap> {
  monaco ??= (async () => {
    const real = await readReal();
    const entry = real.manifest.files.find((f) => f.role === "basemap");
    if (entry === undefined || entry.status !== "present") {
      throw new Error("the Monaco map has no basemap");
    }
    const bytes = real.files.get(entry.path);
    if (bytes === undefined) throw new Error("the basemap file was not read");
    const scene = buildScene(real.index, real.extras.layers);
    return {
      scene,
      basemap: {
        url: "story-basemap.pmtiles",
        maxZoom: entry.maxZoom ?? 15,
        source: bytesSource("story-basemap.pmtiles", bytes),
      },
      attribution: real.bundle.attribution,
      stationIds: scene.stations.features.map((f) => f.properties.id),
      answerMap: real.answerMap,
    };
  })();
  return monaco;
}

let large: Promise<StoryMap> | undefined;

/** The Japan-sized synthetic map: thousands of stations, no basemap file. */
export function storyLargeMap(): Promise<StoryMap> {
  large ??= (async () => {
    const load = Object.values(generators)[0];
    if (load === undefined) throw new Error("map generator not found");
    const map = await loadFixtureMap({
      preset: "japan",
      generator: await load(),
    });
    const scene = buildScene(map.index);
    return {
      scene,
      basemap: null,
      attribution: map.bundle.attribution,
      stationIds: scene.stations.features.map((f) => f.properties.id),
    };
  })();
  return large;
}

/** "Now" in the map stories. The fixes are taken relative to it. */
export function storyMapNow(): Temporal.Instant {
  return Temporal.Instant.from("2026-12-24T12:10:00Z");
}

export type StoryView = "seeker" | "hider";

function stationAt(map: StoryMap, index: number): Position {
  const features = map.scene.stations.features;
  const f = features[index % features.length]!;
  return f.geometry.coordinates;
}

/**
 * Stations spread over the middle of the map, so the story markers sit where
 * the stations are and not at the edge of the game area. Index 0 is the
 * northernmost, and the rest follow in even steps to the south.
 */
function spread(map: StoryMap, count: number): { id: string; at: Position }[] {
  const [w, s, e, n] = map.scene.bbox;
  const inner = map.scene.stations.features.filter((f) => {
    const [lon, lat] = f.geometry.coordinates;
    return lon > w + (e - w) * 0.2 && lon < e - (e - w) * 0.2 &&
      lat > s + (n - s) * 0.15 && lat < n - (n - s) * 0.15;
  }).sort((a, b) => b.geometry.coordinates[1] - a.geometry.coordinates[1]);
  const out: { id: string; at: Position }[] = [];
  for (let i = 0; i < count; i++) {
    const f = inner[Math.floor(i * inner.length / count)] ?? inner[0];
    if (f !== undefined) {
      out.push({ id: f.properties.id, at: f.geometry.coordinates });
    }
  }
  return out;
}

function near(position: Position, dLon: number, dLat: number): Position {
  return [position[0] + dLon, position[1] + dLat];
}

/**
 * Players at every age, for a seeker's or the hider's view. A seeker sees its
 * team and the other seekers; the hider sees itself and the seekers (D6).
 */
export function storyPlayers(map: StoryMap, view: StoryView): MapPlayer[] {
  const now = storyMapNow();
  const ago = (seconds: number) => now.subtract({ seconds });
  const spots = spread(map, 12).map((s) => s.at);
  const at = (i: number): Position => spots[i] ?? spots[0]!;
  const seekers: MapPlayer[] = [
    {
      id: "p-ana",
      name: "Ana",
      role: "seeker",
      group: view === "seeker" ? "team" : "seekers",
      position: near(at(4), 0.0004, 0.0002),
      heading: 40,
      accuracyM: 12,
      fixAt: ago(8),
    },
    {
      id: "p-tobias",
      name: "Tobias",
      role: "seeker",
      group: view === "seeker" ? "team" : "seekers",
      position: near(at(7), -0.0004, 0.0001),
      heading: 200,
      accuracyM: 25,
      fixAt: ago(45),
    },
    {
      id: "p-mira",
      name: "Mira",
      role: "seeker",
      group: "seekers",
      position: near(at(2), 0.0002, -0.0003),
      accuracyM: 20,
      fixAt: ago(100),
    },
    {
      id: "p-jonas",
      name: "Jonas",
      role: "seeker",
      group: "seekers",
      position: near(at(10), -0.0002, 0.0002),
      fixAt: ago(7 * 60),
    },
  ];
  if (view === "seeker") {
    return [
      {
        id: "p-me",
        name: "Luca",
        role: "seeker",
        group: "self",
        position: near(at(5), 0.0001, 0.0001),
        heading: 95,
        accuracyM: 35,
        fixAt: ago(3),
      },
      ...seekers,
    ];
  }
  return [
    {
      id: "p-me",
      name: "Sofia",
      role: "hider",
      group: "self",
      position: near(at(8), 0.0002, -0.0001),
      heading: 310,
      accuracyM: 18,
      fixAt: ago(4),
    },
    ...seekers,
  ];
}

/** The hider's zone and the zone revealed by a Move. */
export function storyZones(map: StoryMap, view: StoryView): ZoneInput[] {
  const spots = spread(map, 12);
  const revealed: ZoneInput = {
    id: "z-revealed",
    variant: "revealed",
    center: (spots[11] ?? spots[0]!).at,
    radiusM: 250,
  };
  if (view === "seeker") return [revealed];
  return [
    hiderPrivate({
      id: "z-own",
      variant: "own" as const,
      center: (spots[8] ?? spots[0]!).at,
      radiusM: 250,
    }),
    revealed,
  ];
}

/** Elimination marks: most stations ruled out, a few left, one picked. */
export function storyStationStates(map: StoryMap): Map<string, StationState> {
  const states = new Map<string, StationState>();
  const ids = map.stationIds;
  ids.forEach((id, i) => {
    if (i % 5 !== 0 && i % 7 !== 0) states.set(id, "eliminated");
    else if (i % 10 === 0) states.set(id, "candidate");
  });
  const spots = spread(map, 12);
  const mark = (index: number, state: StationState): void => {
    const spot = spots[index];
    if (spot !== undefined) states.set(spot.id, state);
  };
  mark(3, "selected");
  mark(6, "timeTrap");
  mark(11, "revealed");
  return states;
}

/** Players spread over a big map, for the frame-rate story. */
export function storyCrowd(map: StoryMap, count: number): MapPlayer[] {
  const now = storyMapNow();
  const ages = [2, 10, 40, 70, 120, 300];
  const out: MapPlayer[] = [];
  const total = map.stationIds.length;
  for (let i = 0; i < count; i++) {
    const at = stationAt(map, Math.floor((i + 0.5) * total / count));
    out.push({
      id: `crowd-${i}`,
      name: String.fromCharCode(65 + i),
      role: i === 0 ? "hider" : "seeker",
      group: i === 0 ? "self" : i % 3 === 0 ? "seekers" : "team",
      position: near(at, 0.0004, 0.0002),
      heading: (i * 47) % 360,
      accuracyM: 15 + (i % 4) * 10,
      fixAt: now.subtract({ seconds: ages[i % ages.length]! }),
    });
  }
  return out;
}

/** Camera targets of the stories, found from the fixture map's own data. */
export const storyCameras = {
  /** The part of the map the story players are in. */
  players(map: StoryMap): CameraTarget {
    const spots = spread(map, 12).map((s) => s.at);
    const lons = spots.map((p) => p[0]);
    const lats = spots.map((p) => p[1]);
    return {
      bounds: [
        Math.min(...lons),
        Math.min(...lats),
        Math.max(...lons),
        Math.max(...lats),
      ],
      padding: FIT_PADDING * 2,
    };
  },
  /** Where the places of some categories are. */
  places(map: StoryMap, categories: readonly string[]): CameraTarget {
    const spots = map.scene.pois.features
      .filter((f) => categories.includes(f.properties.category))
      .map((f) => f.geometry.coordinates);
    const lons = spots.map((p) => p[0]);
    const lats = spots.map((p) => p[1]);
    return {
      bounds: [
        Math.min(...lons),
        Math.min(...lats),
        Math.max(...lons),
        Math.max(...lats),
      ],
      padding: FIT_PADDING * 2,
    };
  },
  /** The middle of the game area, zoomed to street level. */
  centre(map: StoryMap, zoom: number): CameraTarget {
    const [w, s, e, n] = map.scene.bbox;
    return { center: [(w + e) / 2, (s + n) / 2], zoom };
  },
};

// ---- Question overlays and elimination (DS-10b) --------------------------------

/** The game border of a story map, as the overlays clip to it. */
export function storyBorder(map: StoryMap): MultiPoly {
  return map.scene.border.features[0]!.geometry.coordinates as MultiPoly;
}

function nearestPois(
  map: StoryMap,
  category: string,
  to: Position,
  count: number,
): DiagramSite[] {
  const k = Math.cos(to[1] * Math.PI / 180);
  return map.scene.pois.features
    .filter((f) => f.properties.category === category)
    .map((f) => ({
      site: {
        id: f.properties.id,
        name: f.properties.name,
        at: f.geometry.coordinates,
      },
      d: Math.hypot(
        (f.geometry.coordinates[0] - to[0]) * k,
        f.geometry.coordinates[1] - to[1],
      ),
    }))
    .sort((a, b) => a.d - b.d)
    .slice(0, count)
    .map((x) => x.site);
}

/** Where the seekers asked in the question stories. */
export function storyAnchor(map: StoryMap): Position {
  const spots = spread(map, 12);
  return (spots[5] ?? spots[0]!).at;
}

/** One question of each kind, drawn on the Monaco map with the answer in the story. */
export function storyQuestion(
  map: StoryMap,
  variant: QuestionVariant,
): QuestionGeometry {
  const border = storyBorder(map);
  const spots = spread(map, 12).map((s) => s.at);
  const anchor = storyAnchor(map);
  const id = `story-${variant}`;
  switch (variant) {
    case "radar":
      return radarGeometry({ id, border, anchor, radiusM: 450, answer: "yes" });
    case "thermometer":
      return thermometerGeometry({
        id,
        border,
        start: spots[3]!,
        end: spots[7]!,
        answer: "hotter",
      });
    case "voronoi":
      return voronoiGeometry({
        id,
        border,
        anchor,
        sites: nearestPois(map, "museum", anchor, 6),
        answer: "yes",
      });
    case "measuring":
      return measuringGeometry({
        id,
        border,
        anchor,
        sites: nearestPois(map, "park", anchor, 5),
        answer: "closer",
      });
    case "tentacle": {
      const options = nearestPois(map, "museum", anchor, 4);
      return tentacleGeometry({
        id,
        border,
        anchor,
        radiusM: 700,
        options,
        answer: options[1]?.id ?? null,
      });
    }
    case "divisionMatch": {
      const holds = (level: number) =>
        map.scene.divisions.features.find((f) =>
          f.properties.level === level &&
          containsPoint(f.geometry.coordinates as MultiPoly, anchor)
        );
      const division = holds(3) ?? holds(2) ?? map.scene.divisions.features[0]!;
      return divisionGeometry({
        id,
        border,
        anchor,
        division: division.geometry.coordinates as MultiPoly,
        answer: "yes",
      });
    }
  }
}

/**
 * A seeker's or the hider's overlay of a story question. The hider stands in
 * the answered region.
 */
export function storyOverlay(
  geometry: QuestionGeometry,
  mode: OverlayMode,
  viewer: StoryView,
): QuestionOverlay {
  if (viewer === "seeker") return { geometry, mode, viewer: "seeker" };
  const answered = geometry.regions.find((r) => r.answered);
  const [w, s, e, n] = geometry.focus;
  const hiderAt: Position = answered?.labelAt ?? [(w + e) / 2, (s + n) / 2];
  return hiderPrivate({ geometry, mode, viewer: "hider" as const, hiderAt });
}

/** What the seekers' questions have ruled out, after the first `steps` of three. */
export interface StoryElimination {
  readonly mask: MultiPoly;
  readonly candidates: MultiPoly;
  readonly stationStates: Map<string, StationState>;
  readonly remaining: number;
  readonly total: number;
  /** Share of the game area that is ruled out, 0 to 1. */
  readonly share: number;
  /** The questions asked so far. */
  readonly asked: readonly QuestionGeometry[];
}

const stationEngines = new WeakMap<StoryMap, EliminationEngine>();

const FIXED = {
  generation: 0,
  enabled: true,
  possiblyFalse: false,
  inEndGame: false,
} as const;

/** The elimination engine's own mask for the first `steps` questions (02 §4.5). */
export function storyElimination(
  map: StoryMap,
  steps: number,
): StoryElimination {
  const answerMap = map.answerMap;
  if (answerMap === undefined) throw new Error("this map has no answer data");
  let engine = stationEngines.get(map);
  if (engine === undefined) {
    engine = new EliminationEngine(answerMap);
    stationEngines.set(map, engine);
  }
  const spots = spread(map, 12).map((s) => s.at);
  const pin = (p: Position) => ({ lon: p[0], lat: p[1], accuracyM: 8 });
  const border = storyBorder(map);
  const all: { constraint: Constraint; geometry: QuestionGeometry }[] = [
    {
      constraint: {
        ...FIXED,
        id: "q1",
        spec: {
          kind: "question",
          asked: {
            question: "radar.choose",
            anchor: pin(spots[3]!),
            distance: m(450),
          },
          answer: "no",
        },
      },
      geometry: radarGeometry({
        id: "q1",
        border,
        anchor: spots[3]!,
        radiusM: 450,
        answer: "no",
      }),
    },
    {
      constraint: {
        ...FIXED,
        id: "q2",
        spec: {
          kind: "question",
          asked: {
            question: "thermometer.t1",
            start: pin(spots[5]!),
            end: pin(spots[9]!),
          },
          answer: "hotter",
        },
      },
      geometry: thermometerGeometry({
        id: "q2",
        border,
        start: spots[5]!,
        end: spots[9]!,
        answer: "hotter",
      }),
    },
    {
      constraint: {
        ...FIXED,
        id: "q3",
        spec: {
          kind: "question",
          asked: {
            question: "radar.choose",
            anchor: pin(spots[10]!),
            distance: m(600),
          },
          answer: "yes",
        },
      },
      geometry: radarGeometry({
        id: "q3",
        border,
        anchor: spots[10]!,
        radiusM: 600,
        answer: "yes",
      }),
    },
  ];
  const used = all.slice(0, steps);
  const input: EliminationInput = {
    units: "metric",
    zoneRadius: m(250),
    generation: 0,
    constraints: used.map((u) => u.constraint),
    strict: false,
  };
  const result = engine.eliminate(input);
  const masks = engine.mask(input, result);
  const remaining = new Set(result.remaining);
  const states = new Map<string, StationState>();
  for (const id of map.stationIds) {
    states.set(id, remaining.has(id) ? "default" : "eliminated");
  }
  return {
    mask: masks.mask as MultiPoly,
    candidates: masks.candidates as MultiPoly,
    stationStates: states,
    remaining: result.remaining.length,
    total: result.total,
    share: areaShare(masks.mask as MultiPoly, border),
    asked: used.map((u) => u.geometry),
  };
}

/** A radar the seekers asked and the hider answered, as the seekers' map shows it. */
export interface StoryRadarAnswer {
  readonly geometry: QuestionGeometry;
  readonly mask: MultiPoly;
  readonly candidates: MultiPoly;
  readonly stationStates: Map<string, StationState>;
  readonly remaining: number;
  readonly total: number;
  readonly share: number;
}

/** The radius of the radar in the answered-radar stories, in metres. */
export const RADAR_STORY_M = 450;

/**
 * One radar at `storyAnchor`, answered `answer`: the diagram's result shape
 * and the engine's own mask for the same answer. The hider is inside the
 * circle after a "yes" and outside it after a "no".
 */
export function storyRadarAnswer(
  map: StoryMap,
  answer: "yes" | "no",
): StoryRadarAnswer {
  const answerMap = map.answerMap;
  if (answerMap === undefined) throw new Error("this map has no answer data");
  let engine = stationEngines.get(map);
  if (engine === undefined) {
    engine = new EliminationEngine(answerMap);
    stationEngines.set(map, engine);
  }
  const anchor = storyAnchor(map);
  const input: EliminationInput = {
    units: "metric",
    zoneRadius: m(100),
    generation: 0,
    constraints: [{
      ...FIXED,
      id: "radar",
      spec: {
        kind: "question",
        asked: {
          question: "radar.choose",
          anchor: { lon: anchor[0], lat: anchor[1], accuracyM: 8 },
          distance: m(RADAR_STORY_M),
        },
        answer,
      },
    }],
    strict: false,
  };
  const result = engine.eliminate(input);
  const masks = engine.mask(input, result);
  const remaining = new Set(result.remaining);
  const states = new Map<string, StationState>();
  for (const id of map.stationIds) {
    states.set(id, remaining.has(id) ? "default" : "eliminated");
  }
  const border = storyBorder(map);
  return {
    geometry: radarGeometry({
      id: `story-radar-${answer}`,
      border,
      anchor,
      radiusM: RADAR_STORY_M,
      answer,
    }),
    mask: masks.mask as MultiPoly,
    candidates: masks.candidates as MultiPoly,
    stationStates: states,
    remaining: result.remaining.length,
    total: result.total,
    share: areaShare(masks.mask as MultiPoly, border),
  };
}

// ---- Seekers' annotations (DS-24) -----------------------------------------------

/** A hand-drawn wobble from `a` to `b`, as a freehand line would come out. */
function wobble(a: Position, b: Position, steps: number): Position[] {
  const out: Position[] = [];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sway = Math.sin(t * Math.PI * 3) * 0.12;
    out.push([a[0] + dx * t - dy * sway, a[1] + dy * t + dx * sway]);
  }
  return out;
}

/** A rough ring of `corners` around a point, `r` degrees across. */
function blob(
  center: Position,
  r: number,
  corners: number,
  turn = 0,
): Position[] {
  const k = Math.cos(center[1] * Math.PI / 180);
  return Array.from({ length: corners }, (_, i) => {
    const angle = turn + 2 * Math.PI * i / corners;
    const rr = r * (0.8 + 0.25 * Math.sin(i * 2.3));
    return [
      center[0] + Math.cos(angle) * rr / k,
      center[1] + Math.sin(angle) * rr,
    ] as Position;
  });
}

/** Story annotation ids, as the contract makes them (`ann_<uuid>`). */
/** The seekers' own words on the story label (user text, never translated). */
const STORY_LABEL = "Harbour side";

const annId = (n: number): string =>
  `ann_00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * One annotation of every kind and every mark and purpose, around the middle
 * of the Monaco map: what a seeker team draws in an afternoon. The words are
 * the seekers' own (user text). One pin is not synced yet.
 */
export function storyAnnotations(map: StoryMap): AnnotationInput[] {
  const spots = spread(map, 12);
  const at = (i: number) => spots[i % spots.length]!.at;
  const marks = [
    "cleared",
    "eliminated",
    "suspect",
    "photo_match",
    "photo_mismatch",
  ] as const;
  const out: AnnotationInput[] = [
    {
      id: annId(1),
      shape: {
        kind: "area",
        purpose: "eliminate",
        ring: blob(near(at(2), -0.0015, 0.0006), 0.0011, 7),
        note: "Checked the whole block",
      },
    },
    {
      id: annId(2),
      shape: {
        kind: "area",
        purpose: "focus",
        ring: blob(near(at(7), 0.0012, -0.0004), 0.0012, 6, 0.4),
        note: null,
      },
    },
    {
      id: annId(3),
      shape: {
        kind: "area",
        purpose: "note",
        ring: blob(near(at(5), -0.0016, -0.0009), 0.0008, 5, 1.1),
        note: "Too many tourists",
      },
    },
    {
      id: annId(4),
      shape: {
        kind: "line",
        points: wobble(
          near(at(3), 0.0006, 0.0002),
          near(at(6), 0.0008, -0.0002),
          36,
        ),
        note: "Bus 2 route we took",
      },
    },
    {
      id: annId(5),
      shape: {
        kind: "pin",
        point: near(at(4), -0.0004, 0.0003),
        note: "Meet at the fountain",
      },
    },
    {
      id: annId(6),
      shape: { kind: "pin", point: near(at(8), 0.0006, 0.0002), note: null },
      pending: true,
    },
    {
      id: annId(7),
      shape: {
        kind: "label",
        point: near(at(5), 0.0012, 0.0007),
        text: STORY_LABEL,
      },
    },
  ];
  marks.forEach((mark, i) => {
    out.push({
      id: annId(10 + i),
      shape: {
        kind: "station",
        stationId: spots[(3 + i) % spots.length]!.id,
        mark,
        note: mark === "suspect" ? "Hider likes this one" : null,
      },
    });
  });
  return out;
}

/** The camera over the story annotations: all of them, as close as they fit. */
export function storyAnnotationCamera(map: StoryMap): CameraTarget {
  const stations = new Map(
    map.scene.stations.features.map((
      f,
    ) => [f.properties.id, f.geometry.coordinates]),
  );
  const points = storyAnnotations(map).flatMap((a): Position[] => {
    const s = a.shape;
    switch (s.kind) {
      case "pin":
      case "label":
        return [s.point];
      case "line":
        return [...s.points];
      case "area":
        return [...s.ring];
      case "station": {
        const at = stations.get(s.stationId);
        return at === undefined ? [] : [at];
      }
    }
  });
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return {
    bounds: [
      Math.min(...lons),
      Math.min(...lats),
      Math.max(...lons),
      Math.max(...lats),
    ],
    padding: FIT_PADDING * 1.5,
  };
}

/** A new annotation id, as the client makes it from the create's idempotency key. */
export function storyAnnotationId(n: number): string {
  return annId(100 + n);
}

/** The stories of what the answers rule out (`Map/Exclusion`). */
export type ExclusionStory =
  | "noAnswers"
  | "radarYes"
  | "radarNo"
  | "overlapping"
  | "thermometer"
  | "outside";

/**
 * The seekers' questions of an exclusion story and where the camera looks.
 * Around `storyAnchor`: a 450 m radar, two more that overlap it, or the
 * thermometer of the question stories. "outside" looks past the border.
 */
export function storyExclusion(
  map: StoryMap,
  story: ExclusionStory,
): { questions: QuestionOverlay[]; camera: CameraTarget } {
  const border = storyBorder(map);
  const anchor = storyAnchor(map);
  const radar = (
    id: string,
    at: Position,
    radiusM: number,
    answer: "yes" | "no",
  ) => radarGeometry({ id, border, anchor: at, radiusM, answer });
  const result = (geometry: QuestionGeometry): QuestionOverlay => ({
    geometry,
    mode: "result",
    viewer: "seeker",
  });
  const around = (geometries: readonly QuestionGeometry[]): CameraTarget => ({
    bounds: [
      Math.min(...geometries.map((g) => g.focus[0])),
      Math.min(...geometries.map((g) => g.focus[1])),
      Math.max(...geometries.map((g) => g.focus[2])),
      Math.max(...geometries.map((g) => g.focus[3])),
    ],
    padding: FIT_PADDING,
  });
  switch (story) {
    case "noAnswers": {
      const g = radar("pending", anchor, RADAR_STORY_M, "yes");
      return {
        questions: [{ geometry: g, mode: "preview", viewer: "seeker" }],
        camera: around([g]),
      };
    }
    case "radarYes":
    case "radarNo": {
      const answer = story === "radarYes" ? "yes" : "no";
      const g = radar(story, anchor, RADAR_STORY_M, answer);
      return { questions: [result(g)], camera: around([g]) };
    }
    case "overlapping": {
      const gs = [
        radar("wide", [anchor[0] + 0.002, anchor[1]], 1200, "yes"),
        radar("west", anchor, RADAR_STORY_M, "no"),
        radar(
          "east",
          [anchor[0] + 0.005, anchor[1] + 0.001],
          RADAR_STORY_M,
          "no",
        ),
      ];
      return { questions: gs.map(result), camera: around(gs) };
    }
    case "thermometer": {
      const g = storyQuestion(map, "thermometer");
      return { questions: [result(g)], camera: around([g]) };
    }
    case "outside": {
      const [w, s, e, n] = map.scene.bbox;
      const g = radar("edge", anchor, 900, "yes");
      const padLon = (e - w) * 0.35;
      const padLat = (n - s) * 0.35;
      return {
        questions: [result(g)],
        camera: {
          bounds: [w - padLon, s - padLat, e + padLon, n + padLat],
          padding: 0,
        },
      };
    }
  }
}
