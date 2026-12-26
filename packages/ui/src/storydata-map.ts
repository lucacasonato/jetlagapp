// Fixture data for the map stories (DS-10a): the Monaco map (MAP-08) with its
// real basemap, players at every age, zones and elimination states, and the
// large synthetic map for frame-rate measurements. The map files are loaded by
// URL from the fixtures package, so a story asks for them with `await`.

import {
  loadFixtureMap,
  loadRealMap,
  type MapGenerator,
  type RealFixtureMap,
} from "@jetlag/fixtures";
import {
  type BasemapSource,
  buildScene,
  bytesSource,
  type CameraTarget,
  FIT_PADDING,
  hiderPrivate,
  type MapScene,
  type Position,
  type StationState,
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
