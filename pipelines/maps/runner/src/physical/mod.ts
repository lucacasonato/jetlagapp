// The physical layers of a map version (MAP-04b, 02 §2.3, §2.5): coastline,
// water bodies, international borders, named streets, and the DEM. They are
// written as layer artifacts that the manifest lists next to the bundle.
//
// What the geo side reads (manifest id: file, geometry, properties):
//   layer:coastline            .fgb  MultiLineString  id, name (always empty)
//                                    pieces of at most 5 km; width COASTLINE_WIDTH_M
//   layer:body_of_water        .fgb  MultiPolygon     id, name (empty for the sea)
//   layer:international_border .fgb  MultiLineString  id, name
//   layer:admin_border_1/2     .fgb  MultiLineString  id, name (always empty); pieces of at most 5 km
//   layer:landmass             .fgb  MultiPolygon     id, name (always empty)
//   streets                    .fgb  MultiLineString  id (`s{lowest way id}`), name, highway
//   dem                        .pmtiles  Terrarium PNG, zoom 8-13, zoom 13 is canonical
// All FlatGeobuf files are EPSG:4326 with a packed R-tree, clipped to the
// border (streets: border plus 1 km), simplified to 1 m and rounded to 1e-6
// degrees. A layer with no features inside the border has no file; the
// manifest entry is `absent` with the reason.
import { createHash } from "node:crypto";
import type { CategoryKey, LayerFileKey } from "@jetlag/geo/format";
import type {
  BBoxDeg,
  BuildInputs,
  CurationDecision,
  OrphanedDecision,
} from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import { PIPELINE_VERSION, type RunnerConfig } from "../config.ts";
import type { ObjectStore } from "../store.ts";
import type { Tools } from "../tools.ts";
import {
  COAST_FRAME_M,
  COAST_REVIEW_SHARE,
  COASTLINE_WIDTH_M,
  COPERNICUS_ATTRIBUTION,
  COPERNICUS_URL,
  DEM_SNAPSHOT_ID,
  STREET_BUFFER_M,
} from "./constants.ts";
import { buildDem, fetchDemSources } from "./dem.ts";
import { areaVerdicts, attachDecisions } from "./decisions.ts";
import { checkLayerFile, readFgbHeaderOf } from "./fgb.ts";
import { aeqdProj, clipRegionOf, expandBbox } from "./geometry.ts";
import { fetchLandZip, landCutKey } from "./land.ts";
import * as sql from "./sql.ts";

/** The tool that runs the coastline's stages, as pinned in the Dockerfile. */
/** `tags-filter` expressions of the water areas (read from the frame). */
export const WATER_FILTER = [
  "a/natural=water",
  "a/waterway=riverbank",
  "a/natural=bay",
  "a/natural=strait",
  "a/landuse=reservoir",
  "a/landuse=basin",
] as const;
/** `tags-filter` expression of the admin borders drawn on the map. */
export const BORDER_FILTER = ["w/boundary=administrative"] as const;
/** `tags-filter` expression of the streets. */
export const STREET_FILTER = ["w/highway"] as const;

const COAST_TOOL = "duckdb=2.0.1";

/**
 * Cache key of the coastline's stages (the water and the width tests) of a
 * border box. They depend on the frame's OSM water and land, the width, and
 * the rules of this pipeline version.
 */
export function coastCacheKey(
  sourceId: string,
  extractDate: string,
  bbox: BBoxDeg,
  widthM: number,
): string {
  const id = createHash("sha256")
    .update(JSON.stringify({
      sourceId,
      land: extractDate.slice(0, 7),
      bbox,
      widthM,
      pipeline: PIPELINE_VERSION,
      tool: COAST_TOOL,
    }))
    .digest("hex").slice(0, 32);
  return `sources/coast/${id}`;
}

/** What the manifest needs to know about a file of this step. */
export type ArtifactRole =
  | { role: "layer"; layer: LayerFileKey }
  | { role: "streets" }
  | { role: "dem" };

export interface PhysicalArtifact {
  /** Manifest id: `layer:coastline`, `streets`, `dem`. */
  id: string;
  role: ArtifactRole;
  /** File extension of the object key. */
  ext: "fgb" | "pmtiles";
  contentType: string;
  /** The file, in the build's work directory. */
  path: string;
  sha256: string;
  bytes: number;
}

export interface PhysicalResult {
  artifacts: PhysicalArtifact[];
  /** Layers with no features inside the border: the manifest says so. */
  absent: { id: string; reason: string }[];
  featureCounts: Partial<Record<CategoryKey, number>>;
  /** What the author has to decide (02 §1.10): goes into the candidates file. */
  review: PhysicalReview;
  /** Decisions on coastline and body of water items that this build does not have. */
  orphans: OrphanedDecision[];
  /**
   * Share of the land inside the border that the divisions of each game
   * level cover, 0 to 100 with one decimal (02 §1.11). Levels without
   * `adminCoverageSources` have no entry.
   */
  adminCoverage: Partial<Record<1 | 2 | 3 | 4, number>>;
  /** False when the DEM is flat sea level because no source tile covers the map. */
  demHasSource: boolean;
}

/** A stretch of shore whose narrowest channel is close to the coast width (02 §2.3 step 5). */
export interface CoastReviewSegment {
  /** Stable id of the stretch (hash of its geometry). */
  id: string;
  /** True when the main width counts it as coast, so it is in the layer. */
  included: boolean;
  lengthM: number;
  /** The narrowest channel is within this range, metres. */
  widthRangeM: [number, number];
  /** GeoJSON `LineString` in degrees. */
  geometry: { type: "LineString"; coordinates: [number, number][] };
  /** The author's decisions on it that this build applied, oldest first. */
  decisions?: CurationDecision[];
}

/** Water the rules do not decide alone (02 §1.9): small named water, large unnamed water. */
export interface WaterReviewItem {
  /** Id the feature would have in the layer file. */
  id: string;
  /** `osm:w123` or `osm:r123`. */
  ref: string;
  name?: string;
  areaM2: number;
  lonE6: number;
  latE6: number;
  confidence: "medium";
  signals: ("below_size_threshold" | "name_missing")[];
  /** The author's decisions on it that this build applied, oldest first. */
  decisions?: CurationDecision[];
}

export interface PhysicalReview {
  coastline: CoastReviewSegment[];
  bodyOfWater: WaterReviewItem[];
}

/** OSM source of an area id as `osmium export` numbers it: ways 2n, relations 2n+1. */
export function osmRefOfAreaId(id: string): string {
  const n = Number(id.slice(1));
  return n % 2 === 0 ? `osm:w${n / 2}` : `osm:r${(n - 1) / 2}`;
}

/** The DEM's attribution entry for the bundle (02 §2.7). */
export const DEM_ATTRIBUTION = {
  id: "dem",
  kind: "dem" as const,
  text: COPERNICUS_ATTRIBUTION,
  url: COPERNICUS_URL,
  license: "Copernicus DEM licence",
};

export { DEM_SNAPSHOT_ID };

export interface PhysicalContext {
  inputs: BuildInputs;
  /**
   * The OSM extract: the whole Geofabrik extract, or a cut of it to the coast
   * frame (`expandBbox(bbox, COAST_FRAME_M)`) that keeps multipolygons whole.
   */
  source: string;
  /**
   * A cut of `source` to a box that contains the border plus
   * `STREET_BUFFER_M`, for the borders and streets. Missing: they are cut
   * from the frame.
   */
  near?: string;
  /** Build the DEM while the vector layers are built (`BuildDeps.parallelLayers`). */
  parallel?: boolean;
  /** `YYYY-MM-DD` of that extract. */
  extractDate: string;
  /**
   * Names the OSM extract the frame was cut from, for the cache of the
   * coastline's stages. Missing: they are not cached.
   */
  sourceId?: string;
  work: string;
  store: ObjectStore;
  tools: Tools;
  config: Pick<RunnerConfig, "landBase" | "demBase" | "limits">;
  now: () => Temporal.Instant;
  fetchFn?: typeof fetch;
  /**
   * Division polygons of game level 1 and 2, cut to the border plus a margin
   * (GeoJSON sequence), for the division borders. Missing: no such level.
   * A promise when the feature step runs alongside.
   */
  adminBorderSources?:
    | Partial<Record<1 | 2, string>>
    | Promise<Partial<Record<1 | 2, string>>>;
  /**
   * Division polygons of each game level (GeoJSON sequence), for the land
   * coverage. Missing: the level has no coverage.
   */
  adminCoverageSources?:
    | Partial<Record<1 | 2 | 3 | 4, string>>
    | Promise<Partial<Record<1 | 2 | 3 | 4, string>>>;
  /** Reports progress as a code and a count. */
  progress: (code: string, count?: number) => void;
  /** The land polygons cut to the frame (`fetchLandCut`), when already started. */
  land?: Promise<string>;
  /** The DEM's source tiles (`fetchDemSources`), when already started. */
  demSources?: Promise<string[]>;
}

/**
 * The land polygons of the month cut to `frame` (FlatGeobuf) at `path`. The
 * cut is cached next to the month's zip: a rebuild of the same map does not
 * fetch the whole zip (about 900 MB) again.
 */
export async function fetchLandCut(options: {
  store: ObjectStore;
  tools: Pick<Tools, "cutLand">;
  config: Pick<RunnerConfig, "landBase" | "limits">;
  extractDate: string;
  frame: BBoxDeg;
  path: string;
  now: () => Temporal.Instant;
  fetchFn?: typeof fetch | undefined;
}): Promise<string> {
  const { store, path } = options;
  const cutKey = landCutKey(options.extractDate, options.frame);
  if (await store.downloadTo(cutKey, path)) return path;
  const zip = `${path}.zip`;
  await fetchLandZip({
    store,
    settings: options.config,
    extractDate: options.extractDate,
    path: zip,
    now: options.now,
    fetchFn: options.fetchFn,
  });
  await options.tools.cutLand(zip, path, options.frame);
  await Deno.remove(zip);
  await store.putFile(cutKey, path, "application/octet-stream");
  return path;
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  const file = await Deno.open(path, { read: true });
  for await (const chunk of file.readable) hash.update(chunk);
  return hash.digest("hex");
}

async function describe(
  path: string,
): Promise<{ sha256: string; bytes: number }> {
  return { sha256: await hashFile(path), bytes: (await Deno.stat(path)).size };
}

interface LayerEntry {
  table: string;
  id: string;
  layer: LayerFileKey | undefined;
  category: CategoryKey;
  columns: readonly string[];
  geometry: "MULTILINESTRING" | "MULTIPOLYGON";
  geometryType: "MultiLineString" | "MultiPolygon";
  /** The coastline's script also reads the databases of its stages. */
  script: (p: sql.SqlParams, stages: sql.CoastStages) => string;
  empty: string;
}

const LAYER_ENTRIES: readonly LayerEntry[] = [
  {
    table: "coastline_out",
    id: "layer:coastline",
    layer: "coastline",
    category: "coastline",
    columns: ["id", "name"],
    geometry: "MULTILINESTRING",
    geometryType: "MultiLineString",
    script: sql.coastlineSql,
    empty: "no coast inside the border",
  },
  {
    table: "water_out",
    id: "layer:body_of_water",
    layer: "body_of_water",
    category: "body_of_water",
    columns: ["id", "name"],
    geometry: "MULTIPOLYGON",
    geometryType: "MultiPolygon",
    script: sql.waterSql,
    empty: "no water inside the border",
  },
  {
    table: "borders_out",
    id: "layer:international_border",
    layer: "international_border",
    category: "international_border",
    columns: ["id", "name"],
    geometry: "MULTILINESTRING",
    geometryType: "MultiLineString",
    script: sql.bordersSql,
    empty: "no land border inside the border",
  },
  {
    table: "landmass_out",
    id: "layer:landmass",
    layer: "landmass",
    category: "landmass",
    columns: ["id", "name"],
    geometry: "MULTIPOLYGON",
    geometryType: "MultiPolygon",
    script: sql.landmassSql,
    empty: "no land inside the border",
  },
  {
    table: "streets_out",
    id: "streets",
    layer: undefined,
    category: "street",
    columns: ["id", "name", "highway"],
    geometry: "MULTILINESTRING",
    geometryType: "MultiLineString",
    script: sql.streetsSql,
    empty: "no named streets inside the border",
  },
];

/** The division borders of one game level: only when the level has divisions. */
function adminBorderEntry(level: 1 | 2, file: string): LayerEntry {
  return {
    table: `admin_border_${level}_out`,
    id: `layer:admin_border_${level}`,
    layer: `admin_border_${level}` as LayerFileKey,
    category: `admin_border_${level}` as CategoryKey,
    columns: ["id", "name"],
    geometry: "MULTILINESTRING",
    geometryType: "MultiLineString",
    script: (p) => sql.adminBorderSql(p, level, file),
    empty: "no division border inside the border",
  };
}

const EXPORT_NAME: Record<string, string> = {
  "layer:coastline": "coastline",
  "layer:body_of_water": "body_of_water",
  "layer:international_border": "international_border",
  "layer:admin_border_1": "admin_border_1",
  "layer:admin_border_2": "admin_border_2",
  "layer:landmass": "landmass",
  streets: "streets",
};

/** Builds every physical layer and the DEM into `{work}/physical`. */
export async function buildPhysicalLayers(
  ctx: PhysicalContext,
): Promise<PhysicalResult> {
  const { inputs, tools, work, progress } = ctx;
  const dir = `${work}/physical`;
  await Deno.mkdir(dir, { recursive: true });
  const bbox = inputs.border.bbox;
  const region = clipRegionOf(inputs);
  const frame = expandBbox(bbox, COAST_FRAME_M);
  const params: sql.SqlParams = {
    proj: aeqdProj(bbox),
    region,
    frame,
    widthM: COASTLINE_WIDTH_M,
    verdicts: areaVerdicts(inputs.curation?.decisions ?? []),
  };
  const database = `${dir}/layers.duckdb`;
  const run = (script: string) => tools.duckdb({ database, script });
  const count = async (table: string): Promise<number> => {
    const out = await tools.duckdb({
      database,
      script: sql.countSql(table),
      json: true,
    });
    return (JSON.parse(out) as { n: number }[])[0]?.n ?? 0;
  };

  // The DEM needs nothing of the vector layers: with the memory for it, it
  // runs while they are built (`parallel`). Its progress is reported after
  // theirs either way, in the order of a sequential build.
  const demProgress: [string, number][] = [];
  const buildDemFile = async () => {
    const sources = await (ctx.demSources ?? fetchDemSources({
      base: ctx.config.demBase,
      bbox,
      store: ctx.store,
      dir,
      fetchFn: ctx.fetchFn,
    }));
    demProgress.push(["layers.dem_sources", sources.length]);
    const dem = await buildDem({
      bbox,
      sources,
      tools,
      scratchDir: dir,
      onZoom: (z, tiles) => demProgress.push([`layers.dem_z${z}`, tiles]),
    });
    const demPath = `${dir}/dem.pmtiles`;
    await Deno.writeFile(demPath, dem.archive);
    return { dem, demPath, described: await describe(demPath) };
  };
  const demTask = ctx.parallel ? buildDemFile() : null;
  // Awaited below; this only keeps a failure from being unhandled meanwhile.
  demTask?.catch(() => {});

  // 1. Land polygons for the frame: fetched while the extract is cut, when
  //    the build started it (`land`).
  progress("layers.land");
  const landCut = await (ctx.land ?? fetchLandCut({
    ...ctx,
    frame,
    path: `${dir}/land.fgb`,
  }));

  // 2. OSM objects. Water comes from an extract of the frame that keeps
  //    multipolygon relations whole; borders and streets from a smaller one.
  progress("layers.osm");
  const framePbf = `${dir}/frame.osm.pbf`;
  const nearPbf = `${dir}/near.osm.pbf`;
  await tools.extract(ctx.source, framePbf, frame, "smart");
  await tools.extract(
    ctx.near ?? framePbf,
    nearPbf,
    expandBbox(bbox, STREET_BUFFER_M),
    "complete_ways",
  );
  const exported = async (
    name: string,
    input: string,
    filters: string[],
    geometry: "linestring" | "polygon",
  ): Promise<string | null> => {
    const out = `${dir}/${name}.ndjson`;
    const n = await tools.osmExport(input, out, {
      filters,
      geometry,
      scratchDir: dir,
    });
    return n === 0 ? null : out;
  };
  const waterFile = await exported(
    "water",
    framePbf,
    [...WATER_FILTER],
    "polygon",
  );
  const bordersFile = await exported(
    "borders",
    nearPbf,
    [...BORDER_FILTER],
    "linestring",
  );
  const streetsFile = await exported(
    "streets",
    nearPbf,
    [...STREET_FILTER],
    "linestring",
  );
  await Deno.remove(framePbf);
  await Deno.remove(nearPbf);

  // 3. The layers, in dependency order: borders and water use the coast's tables.
  await run(sql.setupSql(params, {
    landPath: landCut,
    waterFile,
    bordersFile,
    streetsFile,
  }));
  // The coastline's stages: the water and the three width tests are
  // independent, each in a database of its own, so they can run at once.
  // They read only the frame's OSM water and land, so a rebuild of the same
  // border takes them from the bucket.
  const stages: sql.CoastStages = {
    water: `${dir}/coast-water.duckdb`,
    zones: {
      "": `${dir}/coast-zone.duckdb`,
      _lo: `${dir}/coast-zone_lo.duckdb`,
      _hi: `${dir}/coast-zone_hi.duckdb`,
    },
  };
  const stageFiles: [string, string][] = [
    ["water", stages.water],
    ...Object.entries(stages.zones).map(([suffix, path]): [string, string] => [
      `zone${suffix}`,
      path,
    ]),
  ];
  const coastKey = ctx.sourceId === undefined
    ? undefined
    : coastCacheKey(ctx.sourceId, ctx.extractDate, bbox, params.widthM);
  const fromCache = coastKey !== undefined &&
    await ctx.store.head(`${coastKey}.json`) !== null &&
    (await Promise.all(
      stageFiles.map(([name, path]) =>
        ctx.store.downloadTo(`${coastKey}/${name}.duckdb`, path)
      ),
    )).every(Boolean);
  if (!fromCache) {
    await run(sql.coastPrepareSql(params));
    const stageRuns = [
      () =>
        tools.duckdb({
          database: stages.water,
          script: sql.coastWaterSql(params, database),
        }),
      ...sql.coastZones(params).map((zone) => () =>
        tools.duckdb({
          database: stages.zones[zone.suffix],
          script: sql.coastZoneSql(params, database, zone),
        })
      ),
    ];
    // At the same time only with the memory for it: each takes up to 2.5 GB.
    if (ctx.parallel) await Promise.all(stageRuns.map((f) => f()));
    else for (const f of stageRuns) await f();
    if (coastKey !== undefined) {
      for (const [name, path] of stageFiles) {
        await ctx.store.putFile(
          `${coastKey}/${name}.duckdb`,
          path,
          "application/octet-stream",
        );
      }
      // Last: it marks the stages complete.
      await ctx.store.putBytes(
        `${coastKey}.json`,
        new TextEncoder().encode("{}"),
        "application/json",
      );
    }
  }
  const artifacts: PhysicalArtifact[] = [];
  const absent: { id: string; reason: string }[] = [];
  const featureCounts: PhysicalResult["featureCounts"] = {};
  // The division borders come after the international ones: they use the same coast mask.
  const entries = [...LAYER_ENTRIES];
  const after = entries.findIndex((e) => e.id === "layer:international_border");
  const borderEntries: LayerEntry[] = [];
  // The feature step may still be running: wait for its divisions only now.
  const adminBorderSources = await ctx.adminBorderSources;
  for (const level of [1, 2] as const) {
    const file = adminBorderSources?.[level];
    if (file !== undefined) borderEntries.push(adminBorderEntry(level, file));
    else {
      absent.push({
        id: `layer:admin_border_${level}`,
        reason: "no divisions at this level",
      });
      featureCounts[`admin_border_${level}`] = 0;
    }
  }
  entries.splice(after + 1, 0, ...borderEntries);
  for (const entry of entries) {
    await run(entry.script(params, stages));
    const n = await count(entry.table);
    progress(`layers.${EXPORT_NAME[entry.id]}`, n);
    featureCounts[entry.category] = n;
    if (n === 0) {
      absent.push({ id: entry.id, reason: entry.empty });
      continue;
    }
    const path = `${dir}/${EXPORT_NAME[entry.id]}.fgb`;
    await run(
      sql.exportSql(
        params,
        entry.table,
        entry.columns,
        entry.geometry,
        EXPORT_NAME[entry.id]!,
        path,
      ),
    );
    const problems = checkLayerFile(
      await readFgbHeaderOf(path),
      { geometry: entry.geometryType, columns: entry.columns },
    );
    if (problems.length > 0) {
      throw new BuildFailure("internal", {
        what: "layer.invalid",
        layer: entry.id,
      }, { cause: new Error(problems.join("; ")) });
    }
    artifacts.push({
      id: entry.id,
      role: entry.layer === undefined
        ? { role: "streets" }
        : { role: "layer", layer: entry.layer },
      ext: "fgb",
      contentType: "application/octet-stream",
      path,
      ...await describe(path),
    });
  }
  const adminCoverage = await readAdminCoverage(
    tools,
    database,
    params,
    await ctx.adminCoverageSources ?? {},
  );
  const review = await readReview(tools, database);
  const orphans = attachDecisions(review, inputs.curation?.decisions ?? []);
  progress("layers.review.coastline", review.coastline.length);
  progress("layers.review.body_of_water", review.bodyOfWater.length);
  for (const db of [database, stages.water, ...Object.values(stages.zones)]) {
    await Deno.remove(db).catch(() => {});
  }

  // 4. The DEM, started at the beginning when in parallel.
  const { dem, demPath, described } = await (demTask ?? buildDemFile());
  for (const [code, count] of demProgress) progress(code, count);
  artifacts.push({
    id: "dem",
    role: { role: "dem" },
    ext: "pmtiles",
    contentType: "application/octet-stream",
    path: demPath,
    ...described,
  });

  return {
    artifacts,
    absent,
    featureCounts,
    review,
    orphans,
    adminCoverage,
    demHasSource: dem.hasSource,
  };
}

const COAST_WIDTH_RANGE_M: [number, number] = [
  COASTLINE_WIDTH_M * (1 - COAST_REVIEW_SHARE),
  COASTLINE_WIDTH_M * (1 + COAST_REVIEW_SHARE),
];

/** Reads the review tables the layer scripts left in the database. */
/** `covered` over `total`, as a percentage with one decimal. No land: 0. */
export function coveragePctOf(covered: number, total: number): number {
  if (!(total > 0) || !(covered > 0)) return 0;
  return Math.min(100, Math.round(1000 * covered / total) / 10);
}

/** Measures the land coverage of the division polygons, in the layers' database. */
async function readAdminCoverage(
  tools: Tools,
  database: string,
  params: sql.SqlParams,
  sources: Partial<Record<1 | 2 | 3 | 4, string>>,
): Promise<PhysicalResult["adminCoverage"]> {
  const files: Record<number, string> = {};
  for (const level of [1, 2, 3, 4] as const) {
    const file = sources[level];
    if (file !== undefined) files[level] = file;
  }
  const levels = Object.keys(files).map(Number);
  if (levels.length === 0) return {};
  await tools.duckdb({
    database,
    script: sql.adminCoverageSql(params, files),
  });
  const out = (await tools.duckdb({
    database,
    script: `LOAD spatial;\n${sql.adminCoverageQuery(levels)}`,
    json: true,
  })).trim();
  const rows = out === "" ? [] : JSON.parse(out) as {
    level: 1 | 2 | 3 | 4;
    covered: number;
    total: number;
  }[];
  const coverage: PhysicalResult["adminCoverage"] = {};
  for (const r of rows) coverage[r.level] = coveragePctOf(r.covered, r.total);
  return coverage;
}

async function readReview(
  tools: Tools,
  database: string,
): Promise<PhysicalReview> {
  const query = async <T>(script: string): Promise<T[]> => {
    const out = (await tools.duckdb({ database, script, json: true })).trim();
    return out === "" ? [] : JSON.parse(out) as T[];
  };
  const coast = await query<
    { id: string; included: boolean; lengthM: number; geometry: string }
  >(sql.coastReviewQuery);
  const water = await query<
    {
      id: string;
      name: string | null;
      areaM2: number;
      lon: number;
      lat: number;
    }
  >(sql.waterReviewQuery);
  return {
    coastline: coast.map((c) => ({
      id: c.id,
      included: c.included,
      lengthM: c.lengthM,
      widthRangeM: COAST_WIDTH_RANGE_M,
      geometry: JSON.parse(c.geometry),
    })),
    bodyOfWater: water.map((w) => ({
      id: w.id,
      ref: osmRefOfAreaId(w.id),
      ...(w.name === null ? {} : { name: w.name }),
      areaM2: w.areaM2,
      lonE6: Math.round(w.lon * 1e6),
      latE6: Math.round(w.lat * 1e6),
      confidence: "medium" as const,
      signals: [w.name === null ? "name_missing" : "below_size_threshold"],
    })),
  };
}
