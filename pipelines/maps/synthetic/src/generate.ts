import {
  artifactKey,
  BUNDLE_FORMAT,
  BUNDLE_FORMAT_VERSION,
  canonicalJson,
  CATEGORY_KEYS,
  type CategoryEntry,
  type CategoryKey,
  computeMapVersionId,
  degToE6,
  deltaEncode,
  e6ToDeg,
  graphemeCount,
  LAYER_FILE_KEYS,
  MANIFEST_FORMAT,
  MANIFEST_FORMAT_VERSION,
  type MapBundle,
  MapBundle as MapBundleSchema,
  type MapManifest,
  MapManifest as MapManifestSchema,
  METRO_LAYER_PREFIX,
  NEAR_LAYER_KEYS,
  packCoords,
  POINT_CATEGORY_KEYS,
  type PointCategoryKey,
  type QuestionAvailability,
  sha256Hex,
  type SourceSnapshot,
  TRANSIT_MODES,
  type ValidationEntry,
} from "@jetlag/geo/format";
import { gzip } from "./gzip.ts";
import { makeName, OPENING_HOURS } from "./names.ts";
import {
  distToPolyline,
  mortonKey,
  signedDistToRect,
  type XY,
} from "./plane.ts";
import { type PresetName, PRESETS } from "./presets.ts";
import { Rng } from "./rng.ts";
import { buildTransit } from "./transit.ts";
import { buildWorld } from "./world.ts";

/** Bumped when the generator's output changes for the same seed. */
export const GENERATOR_VERSION = "1";

export type GenerateOptions = {
  preset: PresetName;
  seed?: string | number;
};

export type SyntheticMap = {
  preset: PresetName;
  seed: string;
  bundle: MapBundle;
  manifest: MapManifest;
  /** Content-addressed files, ready to write under an output directory. */
  files: { key: string; bytes: Uint8Array }[];
  /** Bundle file size as it goes over the wire (gzip). */
  bundleBytes: number;
};

class StringTable {
  readonly list: string[] = [];
  readonly #index = new Map<string, number>();
  add(s: string): number {
    let i = this.#index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.#index.set(s, i);
    }
    return i;
  }
}

const SUFFIX: Partial<
  Record<PointCategoryKey, { latin: string; kanji: string }>
> = {
  museum: { latin: " Museum", kanji: "博物館" },
  park: { latin: " Park", kanji: "公園" },
  hospital: { latin: " Spital", kanji: "病院" },
  library: { latin: " Bibliothek", kanji: "図書館" },
  zoo: { latin: " Zoo", kanji: "動物園" },
  golf_course: { latin: " Golf", kanji: "ゴルフ場" },
};

const HAS_HOURS: PointCategoryKey[] = [
  "museum",
  "library",
  "movie_theater",
  "post_office",
];
const UNNAMED_SHARE: Partial<Record<PointCategoryKey, number>> = {
  bridge: 0.6,
  park: 0.05,
  mountain: 0.02,
};
const RURAL: Partial<
  Record<PointCategoryKey, { uniformShare: number; sigmaScale: number }>
> = {
  mountain: { uniformShare: 0.7, sigmaScale: 1.5 },
  golf_course: { uniformShare: 0.4, sigmaScale: 1.3 },
  park: { uniformShare: 0.2, sigmaScale: 1.1 },
  commercial_airport: { uniformShare: 0.5, sigmaScale: 1 },
};

const ELEV_RADII_M = [402.336, 500, 804.672, 1000];
const NEAR_RMAX_M = 1500;

const QUESTION_IDS = [
  "matching.admin_1",
  "matching.admin_2",
  "matching.admin_3",
  "matching.admin_4",
  "matching.amusement_park",
  "matching.aquarium",
  "matching.commercial_airport",
  "matching.foreign_consulate",
  "matching.golf_course",
  "matching.hospital",
  "matching.landmass",
  "matching.library",
  "matching.mountain",
  "matching.movie_theater",
  "matching.museum",
  "matching.park",
  "matching.station_name_length",
  "matching.street_or_path",
  "matching.transit_line",
  "matching.zoo",
  "measuring.admin_1_border",
  "measuring.admin_2_border",
  "measuring.amusement_park",
  "measuring.aquarium",
  "measuring.body_of_water",
  "measuring.coastline",
  "measuring.commercial_airport",
  "measuring.foreign_consulate",
  "measuring.golf_course",
  "measuring.high_speed_line",
  "measuring.hospital",
  "measuring.international_border",
  "measuring.library",
  "measuring.mountain",
  "measuring.movie_theater",
  "measuring.museum",
  "measuring.park",
  "measuring.rail_station",
  "measuring.sea_level",
  "measuring.zoo",
  "radar.choose",
  "radar.r1",
  "radar.r2",
  "radar.r3",
  "radar.r4",
  "radar.r5",
  "radar.r6",
  "radar.r7",
  "radar.r8",
  "radar.r9",
  "tentacle.amusement_parks",
  "tentacle.aquariums",
  "tentacle.hospitals",
  "tentacle.libraries",
  "tentacle.metro_lines",
  "tentacle.movie_theaters",
  "tentacle.museums",
  "tentacle.zoos",
  "thermometer.t1",
  "thermometer.t2",
  "thermometer.t3",
  "thermometer.t4",
  "photo.sky",
  "photo.tree",
  "photo.you",
];

const TENTACLE_CATEGORY: Record<string, string> = {
  amusement_parks: "amusement_park",
  aquariums: "aquarium",
  hospitals: "hospital",
  libraries: "library",
  movie_theaters: "movie_theater",
  museums: "museum",
  zoos: "zoo",
};

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function elevationM(x: number, y: number, halfH: number): number {
  const inland = Math.min(1, Math.max(0, (y + halfH * 0.95) / (halfH * 0.4)));
  const hills = 180 + 140 * Math.sin(x / 60_000) * Math.cos(y / 45_000) +
    60 * Math.sin(x / 9_000 + y / 13_000) + 25 * Math.sin(y / 2_100);
  return Math.max(0, hills) * inland + 2 * Math.sin(x / 3_000);
}

export async function generateSyntheticMap(
  opts: GenerateOptions,
): Promise<SyntheticMap> {
  const preset = PRESETS[opts.preset];
  const seed = String(opts.seed ?? 1);
  const root = new Rng(
    `jetlag-synthetic/${GENERATOR_VERSION}/${preset.name}/${seed}`,
  );
  const strings = new StringTable();
  strings.add("");

  const world = buildWorld(preset, root.fork("world"));
  const { plane, layers } = world;
  const halfH = (world.bbox.y1 - world.bbox.y0) / 2;

  // ---- Stations ----
  const sRng = root.fork("stations");
  type Pt = { x: number; y: number; lon: number; lat: number };
  const seen = new Set<string>();
  const pts: Pt[] = [];
  const quantize = (x: number, y: number): Pt => {
    const [lon, lat] = plane.toLonLat(x, y);
    const lonE6 = degToE6(lon);
    const latE6 = degToE6(lat);
    const [qx, qy] = plane.toXY(e6ToDeg(lonE6), e6ToDeg(latE6));
    return { x: qx, y: qy, lon: lonE6, lat: latE6 };
  };
  while (pts.length < preset.stationCount) {
    const [x, y] = world.sample(sRng);
    const p = quantize(x, y);
    const k = `${p.lon},${p.lat}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pts.push(p);
  }
  pts.sort((a, b) =>
    mortonKey(a.x, a.y, world.bbox) - mortonKey(b.x, b.y, world.bbox) ||
    a.lon - b.lon || a.lat - b.lat
  );
  const N = pts.length;
  const idWidth = String(N).length;

  const stationNames: string[] = [];
  const used = new Set<string>();
  for (let i = 0; i < N; i++) {
    let name = makeName(sRng, preset.script);
    for (let t = 0; t < 8 && used.has(name); t++) {
      name = makeName(sRng, preset.script);
    }
    used.add(name);
    stationNames.push(name);
  }
  const parent: number[] = new Array(N).fill(-1);
  for (let i = 1; i < N; i++) {
    const d = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    if (d < 400 && parent[i - 1] === -1 && sRng.chance(0.3)) parent[i] = i - 1;
  }

  // ---- Transit ----
  const transit = buildTransit(preset, root.fork("transit"), plane, pts);

  const tzRef = strings.add(preset.tz);
  const stations = {
    id: pts.map((_, i) => `st_${pad(i + 1, idWidth)}`),
    name: stationNames.map((s) => strings.add(s)),
    nameLength: stationNames.map((s) => graphemeCount(s)),
    lonE6: deltaEncode(pts.map((p) => p.lon)),
    latE6: deltaEncode(pts.map((p) => p.lat)),
    tz: pts.map(() => tzRef),
    parent,
    modes: transit.stationModes,
  };
  const lines = {
    id: transit.lines.map((l) => l.id),
    name: transit.lines.map((l) => strings.add(l.name)),
    color: transit.lines.map((l) => l.color),
    mode: transit.lines.map((l) => TRANSIT_MODES.indexOf(l.mode)),
  };
  const patterns = {
    line: transit.patterns.map((p) => p.line),
    headsign: transit.patterns.map((p) =>
      strings.add(stationNames[p.headsignStation]!)
    ),
    station: transit.patterns.map((p) => p.stations),
    stops: transit.patterns.map((p) => p.stops),
    shape: transit.patterns.map((p) => packCoords(p.shape)),
    source: transit.patterns.map((p) => p.source),
    tripCount: transit.patterns.map((p) => p.tripCount),
    weekdayMask: transit.patterns.map((p) => p.weekdayMask),
    serviceStart: transit.patterns.map((p) => p.serviceStart),
    serviceEnd: transit.patterns.map((p) => p.serviceEnd),
  };

  // ---- Point features ----
  const fRng = root.fork("features");
  type Feat = {
    x: number;
    y: number;
    lon: number;
    lat: number;
    name: string | null;
    hours: string | null;
  };
  const featureTables = new Map<
    PointCategoryKey,
    ReturnType<typeof buildFeatureTable>
  >();

  function buildFeatureTable(key: PointCategoryKey, feats: Feat[]) {
    feats.sort((a, b) =>
      mortonKey(a.x, a.y, world.bbox) - mortonKey(b.x, b.y, world.bbox) ||
      a.lon - b.lon || a.lat - b.lat
    );
    const w = String(feats.length).length;
    return {
      id: feats.map((_, i) => `${key}_${pad(i + 1, w)}`),
      name: feats.map((f) => (f.name === null ? -1 : strings.add(f.name))),
      lonE6: deltaEncode(feats.map((f) => f.lon)),
      latE6: deltaEncode(feats.map((f) => f.lat)),
      openingHours: feats.map((
        f,
      ) => (f.hours === null ? -1 : strings.add(f.hours))),
      tz: feats.map(() => -1),
      provenance: feats.map(() => {
        const r = fRng.next();
        const ref = r < 0.03
          ? "manual"
          : r < 0.15
          ? `wikidata:Q${fRng.int(1000, 99_999_999)}`
          : `osm:${fRng.pick(["n", "w", "r"])}${
            fRng.int(1_000_000, 9_999_999_999)
          }`;
        return strings.add(ref);
      }),
    };
  }

  for (const key of POINT_CATEGORY_KEYS) {
    const feats: Feat[] = [];
    if (key === "rail_station" || key === "any_transit_stop") {
      const share = key === "rail_station"
        ? preset.railStationShare
        : preset.anyStopShare;
      const count = Math.round(N * share);
      for (let i = 0; i < count; i++) {
        const base = pts[fRng.int(0, N - 1)]!;
        const p = quantize(
          base.x + fRng.gauss() * 120,
          base.y + fRng.gauss() * 120,
        );
        const near = stationNames[fRng.int(0, N - 1)]!;
        feats.push({
          ...p,
          name: fRng.chance(0.8) ? near : makeName(fRng, preset.script),
          hours: null,
        });
      }
    } else {
      const count = preset.poiCounts[key];
      const rural = RURAL[key];
      for (let i = 0; i < count; i++) {
        const [x, y] = world.sample(fRng, rural);
        const p = quantize(x, y);
        let name: string | null = null;
        if (!fRng.chance(UNNAMED_SHARE[key] ?? 0.01)) {
          name = makeName(fRng, preset.script);
          const suffix = SUFFIX[key];
          if (suffix) {
            name += preset.script === "latin" ? suffix.latin : suffix.kanji;
          }
        }
        const hours = HAS_HOURS.includes(key) && fRng.chance(0.9)
          ? fRng.pick(OPENING_HOURS)
          : key === "hospital"
          ? "24/7"
          : null;
        feats.push({ ...p, name, hours });
      }
    }
    featureTables.set(key, buildFeatureTable(key, feats));
  }

  // ---- Feature index (planar approximation, see plane.ts) ----
  const metroLines = transit.lines
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.mode === "metro");
  const metroShapes = metroLines.map(({ l, i }) => {
    const pat = transit.patterns.find((p) => p.line === i)!;
    return {
      id: l.id,
      line: pat.shape.map(([lo, la]): XY =>
        plane.toXY(e6ToDeg(lo), e6ToDeg(la))
      ),
    };
  });

  type Nearest = { dCm: number[]; feature: number[] };
  const nearest: Record<string, Nearest> = {};
  const nearestOf = (key: string, feats: { id: string; line: XY[] }[]) => {
    const out: Nearest = { dCm: [], feature: [] };
    for (const p of pts) {
      let best = Infinity;
      let bestId = "";
      for (const f of feats) {
        const d = distToPolyline(p.x, p.y, f.line);
        if (d < best || (d === best && f.id < bestId)) {
          best = d;
          bestId = f.id;
        }
      }
      if (feats.length === 0) {
        out.dCm.push(-1);
        out.feature.push(-1);
      } else {
        out.dCm.push(Math.round(best * 100));
        out.feature.push(strings.add(bestId));
      }
    }
    nearest[key] = out;
  };
  nearestOf("coastline", layers.coastline);
  nearestOf("international_border", layers.international_border);
  nearestOf("admin_border_1", layers.admin_border_1);
  nearestOf("admin_border_2", layers.admin_border_2);
  nearestOf("high_speed_line", layers.high_speed_line);
  {
    const out: Nearest = { dCm: [], feature: [] };
    for (const p of pts) {
      let best = Infinity;
      let bestId = "";
      for (const w of layers.water) {
        const d = Math.max(0, signedDistToRect(p.x, p.y, w.rect));
        if (d < best || (d === best && w.id < bestId)) {
          best = d;
          bestId = w.id;
        }
      }
      if (layers.water.length === 0) {
        out.dCm.push(-1);
        out.feature.push(-1);
      } else {
        out.dCm.push(Math.round(best * 100));
        out.feature.push(strings.add(bestId));
      }
    }
    nearest["body_of_water"] = out;
  }
  for (const m of metroShapes) nearestOf(`${METRO_LAYER_PREFIX}${m.id}`, [m]);

  const near: Record<
    string,
    { start: number[]; feature: number[]; dCm: number[] }
  > = {};
  const bw = world.bbox.x1 - world.bbox.x0;
  const bh = world.bbox.y1 - world.bbox.y0;
  NEAR_LAYER_KEYS.forEach((layerKey) => {
    const cols = { start: [0], feature: [] as number[], dCm: [] as number[] };
    const level = layerKey === "landmass" ? 0 : Number(layerKey.slice(-1));
    const cells = level === 0 ? layers.landmass : layers.divisions[level - 1]!;
    const g = level === 0 ? 0 : preset.divisionGrid[level - 1]!;
    const byId = new Map(cells.map((c) => [c.id, c]));
    for (const p of pts) {
      const hits: { id: string; d: number }[] = [];
      if (level === 0) {
        for (const c of cells) {
          const d = signedDistToRect(p.x, p.y, c.rect);
          if (d <= NEAR_RMAX_M) hits.push({ id: c.id, d });
        }
      } else if (g > 0) {
        const ci = Math.floor(((p.x - world.bbox.x0) / bw) * g);
        const cj = Math.floor(((p.y - world.bbox.y0) / bh) * g);
        for (let i = ci - 1; i <= ci + 1; i++) {
          for (let j = cj - 1; j <= cj + 1; j++) {
            const c = byId.get(`d${level}_${i}_${j}`);
            if (!c) continue;
            const d = signedDistToRect(p.x, p.y, c.rect);
            if (d <= NEAR_RMAX_M) hits.push({ id: c.id, d });
          }
        }
      }
      hits.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const h of hits) {
        cols.feature.push(strings.add(h.id));
        cols.dCm.push(Math.round(h.d * 100));
      }
      cols.start.push(cols.feature.length);
    }
    near[layerKey] = cols;
  });

  const centerDm: number[] = [];
  const minAbsDm: number[][] = ELEV_RADII_M.map(() => []);
  const maxAbsDm: number[][] = ELEV_RADII_M.map(() => []);
  for (const p of pts) {
    const e0 = elevationM(p.x, p.y, halfH);
    centerDm.push(Math.round(e0 * 10));
    ELEV_RADII_M.forEach((r, ri) => {
      let lo = Math.abs(e0);
      let hi = Math.abs(e0);
      for (const f of [0.5, 1]) {
        for (let k = 0; k < 8; k++) {
          const t = (Math.PI / 4) * k;
          const e = Math.abs(
            elevationM(
              p.x + r * f * Math.cos(t),
              p.y + r * f * Math.sin(t),
              halfH,
            ),
          );
          lo = Math.min(lo, e);
          hi = Math.max(hi, e);
        }
      }
      minAbsDm[ri]!.push(Math.round(lo * 10));
      maxAbsDm[ri]!.push(Math.round(hi * 10));
    });
  }

  // ---- Categories and counts ----
  const featureCounts: Record<string, number> = {};
  const categories: CategoryEntry[] = CATEGORY_KEYS.map((key) => {
    const table = featureTables.get(key as PointCategoryKey);
    featureCounts[key] = table ? table.id.length : 0;
    const options: Record<string, boolean | number> = {};
    if (key === "foreign_consulate") options["embassiesCount"] = false;
    if (key === "park") options["minParkAreaHa"] = 0.5;
    if (key === "mountain") options["minProminenceM"] = 100;
    if (key === "museum") options["galleriesCount"] = false;
    if (key === "any_transit_stop") options["onlyGameStations"] = false;
    return {
      key,
      enabled: true,
      definitionKey: `map.category.${key}.definition`,
      options,
      ...(table ? { features: table } : {}),
    };
  });
  featureCounts["coastline"] = layers.coastline.length;
  featureCounts["international_border"] = layers.international_border.length;
  featureCounts["admin_border_1"] = layers.admin_border_1.length;
  featureCounts["admin_border_2"] = layers.admin_border_2.length;
  featureCounts["high_speed_line"] = layers.high_speed_line.length;
  featureCounts["body_of_water"] = layers.water.length;
  featureCounts["landmass"] = layers.landmass.length;
  featureCounts["metro_line"] = metroLines.length;
  layers.divisions.forEach((
    cells,
    i,
  ) => (featureCounts[`admin_division_${i + 1}`] = cells.length));
  const count = (k: string) => featureCounts[k] ?? 0;

  // ---- Question availability ----
  const availability: Record<string, QuestionAvailability> = {};
  const hasPatterns = transit.patterns.length > 0;
  for (const q of QUESTION_IDS) {
    const [family, slug] = q.split(".") as [string, string];
    let a: QuestionAvailability = { state: "available" };
    const emptyNull = (c: string): QuestionAvailability =>
      count(c) === 0
        ? { state: "alwaysNull", reason: "category_empty" }
        : { state: "available" };
    if (family === "matching" || family === "measuring") {
      if (slug.startsWith("admin_") && family === "matching") {
        const level = Number(slug.slice(-1));
        if (preset.divisionGrid[level - 1] === 0) {
          a = { state: "disabled", reason: "level_not_applicable" };
        } else if (layers.divisionCoveragePct[level - 1]! < 50) {
          a = { state: "disabled", reason: "coverage_below_half" };
        }
      } else if (slug === "street_or_path") {
        a = { state: "disabled", reason: "street_layer_empty" };
      } else if (slug === "transit_line") {
        if (!hasPatterns) a = { state: "disabled", reason: "no_stop_patterns" };
      } else if (slug === "admin_1_border") a = emptyNull("admin_border_1");
      else if (slug === "admin_2_border") a = emptyNull("admin_border_2");
      else if ((CATEGORY_KEYS as readonly string[]).includes(slug)) {
        a = emptyNull(slug);
      }
    } else if (family === "tentacle") {
      a = slug === "metro_lines"
        ? emptyNull("metro_line")
        : emptyNull(TENTACLE_CATEGORY[slug]!);
    }
    availability[q] = a;
  }

  // ---- Validation and deck recommendations ----
  const validation: ValidationEntry[] = [];
  const deckRecommendations: {
    card: string;
    reason: ValidationEntry["code"];
  }[] = [];
  for (const key of POINT_CATEGORY_KEYS) {
    if (count(key) === 0) {
      validation.push({
        code: "CATEGORY_EMPTY",
        severity: "warning",
        params: { category: key },
        featureRefs: [],
      });
    }
  }
  const dupNames = new Map<string, string[]>();
  stationNames.forEach((n, i) =>
    dupNames.set(n, [...(dupNames.get(n) ?? []), stations.id[i]!])
  );
  const dups = [...dupNames.values()].filter((ids) => ids.length > 1);
  if (dups.length > 0) {
    validation.push({
      code: "STATION_NAME_DUPLICATE",
      severity: "warning",
      params: { count: dups.length },
      featureRefs: dups.slice(0, 20).flat().sort(),
    });
  }
  if (transit.unserved.length > 0) {
    validation.push({
      code: "STATION_NO_PATTERN",
      severity: "warning",
      params: { count: transit.unserved.length },
      featureRefs: transit.unserved.slice(0, 20).map((i) => stations.id[i]!),
    });
  }
  const recommend = (code: ValidationEntry["code"], card: string) => {
    validation.push({
      code,
      severity: code === "NO_BRIDGES" ? "warning" : "info",
      params: {},
      featureRefs: [],
    });
    deckRecommendations.push({ card, reason: code });
  };
  if (count("bridge") === 0) recommend("NO_BRIDGES", "curse.bridge_troll");
  if (count("commercial_airport") === 0) {
    recommend("NO_COMMERCIAL_AIRPORT", "curse.planespotter");
  }
  if (count("post_office") === 0) {
    recommend("NO_POST_OFFICE", "curse.post_office");
  }
  if (count("museum") === 0) recommend("NO_MUSEUM", "curse.curious_explorer");
  if (count("body_of_water") === 0) recommend("NO_WATER", "curse.water_weight");
  for (const [q, a] of Object.entries(availability)) {
    if (a.state === "disabled") {
      validation.push({
        code: "QUESTION_DISABLED",
        severity: "info",
        params: { question: q, reason: a.reason ?? "" },
        featureRefs: [],
      });
    }
  }

  // ---- Source snapshot and version id ----
  const feedSha = await sha256Hex(`synthetic-feed/${preset.name}/${seed}`);
  const sourceSnapshot: SourceSnapshot = {
    osmReplicationAt: "2026-12-01T00:00:00Z",
    feeds: [{
      catalog: "manual",
      feedId: "synthetic",
      sha256: feedSha,
      fetchedAt: "2026-12-01T00:00:00Z",
    }],
    dem: "synthetic",
    basemapBuild: "20261201",
    pipelineVersion: `synthetic-${GENERATOR_VERSION}`,
    geoAlgoVersion: "0",
  };
  const mapVersionId = await computeMapVersionId({
    inputs: {
      synthetic: {
        preset: preset.name,
        seed,
        generatorVersion: GENERATOR_VERSION,
      },
    },
    sourceSnapshot,
  });

  // ---- Bundle ----
  const divisionNames = preset.script === "latin"
    ? ["canton", "district", "commune", ""]
    : ["region", "prefecture", "city", "ward"];
  const bundle: MapBundle = {
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: sourceSnapshot.pipelineVersion,
    geoAlgoVersion: sourceSnapshot.geoAlgoVersion,
    primaryTimeZone: preset.tz,
    bbox: world.bboxE6,
    strings: strings.list, // finalised below
    border: {
      polygons: [{ rings: [packCoords(world.borderE6)] }],
      areaM2: Math.round(world.areaM2),
    },
    exclusions: world.exclusions.map((e) => ({
      id: e.id,
      name: -1,
      polygons: [{ rings: [packCoords(e.polygonE6)] }],
      ...(e.windows ? { windows: e.windows } : {}),
    })),
    divisions: layers.divisionCoveragePct.map((pct, i) => ({
      level: i + 1,
      applicable: preset.divisionGrid[i]! > 0,
      name: preset.divisionGrid[i]! > 0 ? strings.add(divisionNames[i]!) : -1,
      coveragePct: pct,
    })),
    stations,
    lines,
    patterns,
    categories,
    featureIndex: {
      nearest,
      near: near as MapBundle["featureIndex"]["near"],
      elev: { radiiM: ELEV_RADII_M, centerDm, minAbsDm, maxAbsDm },
    },
    questionAvailability: availability,
    validation,
    deckRecommendations,
    rules: {
      intro:
        "Synthetic map for tests. The places, names and numbers are made up.",
      versionNumber: 1,
      publishedAt: "2026-12-22T12:00:00Z",
      changelog: "Generated by the synthetic map generator.",
      featuresInExclusionsCount: true,
      anchorMode: "station",
      recommendedSize: preset.recommendedSize,
    },
    attribution: [
      {
        id: "osm",
        kind: "osm",
        text: "© OpenStreetMap contributors",
        url: "https://www.openstreetmap.org/copyright",
        license: "ODbL-1.0",
      },
      {
        id: "protomaps",
        kind: "basemap",
        text: "Protomaps",
        url: "https://protomaps.com",
      },
      { id: "dem", kind: "dem", text: "Copernicus DEM" },
      {
        id: "synthetic",
        kind: "other",
        text: "Synthetic data, not a real place.",
      },
    ],
    stats: {
      stationCount: N,
      areaM2: Math.round(world.areaM2),
      featureCounts: featureCounts as Record<CategoryKey, number>,
    },
  };

  const parsed = MapBundleSchema.parse(bundle);
  const bundleBytes = await gzip(
    new TextEncoder().encode(canonicalJson(parsed)),
  );
  const bundleSha = await sha256Hex(bundleBytes);
  const bundleKey = artifactKey(mapVersionId, bundleSha, "json.gz");

  const absent = (id: string, part: "gameData" | "basemap") => ({
    id,
    part,
    status: "absent" as const,
    reason: "not produced by the synthetic generator",
  });
  const manifest = MapManifestSchema.parse({
    format: MANIFEST_FORMAT,
    formatVersion: MANIFEST_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: sourceSnapshot.pipelineVersion,
    geoAlgoVersion: sourceSnapshot.geoAlgoVersion,
    synthetic: { preset: preset.name, seed },
    sourceSnapshot,
    stats: parsed.stats,
    sizes: { gameDataBytes: bundleBytes.length, basemapBytesByMaxZoom: {} },
    files: [
      {
        id: "bundle",
        part: "gameData",
        status: "present",
        role: "bundle",
        encoding: "json+gzip",
        path: bundleKey,
        sha256: bundleSha,
        bytes: bundleBytes.length,
      },
      ...LAYER_FILE_KEYS.map((layer) => ({
        ...absent(`layer:${layer}`, "gameData"),
        role: "layer" as const,
        layer,
      })),
      { ...absent("streets", "gameData"), role: "streets" as const },
      {
        ...absent("overlay_tiles", "gameData"),
        role: "overlay_tiles" as const,
      },
      { ...absent("dem", "gameData"), role: "dem" as const },
      { ...absent("geo_index", "gameData"), role: "geo_index" as const },
      {
        ...absent("basemap", "basemap"),
        role: "basemap" as const,
        maxZoom: preset.basemapMaxZoom,
      },
    ],
  });
  const manifestBytes = new TextEncoder().encode(canonicalJson(manifest));
  const manifestSha = await sha256Hex(manifestBytes);

  return {
    preset: preset.name,
    seed,
    bundle: parsed,
    manifest,
    bundleBytes: bundleBytes.length,
    files: [
      { key: bundleKey, bytes: bundleBytes },
      {
        key: artifactKey(mapVersionId, manifestSha, "manifest.json"),
        bytes: manifestBytes,
      },
    ],
  };
}
