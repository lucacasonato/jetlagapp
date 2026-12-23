// The physical layers of a map version (MAP-04b, 02 §2.3, §2.5): coastline,
// water bodies, international borders, named streets, and the DEM. They are
// written as layer artifacts that the manifest lists next to the bundle.
//
// What the geo side reads (manifest id: file, geometry, properties):
//   layer:coastline            .fgb  MultiLineString  id, name (always empty)
//                                    pieces of at most 5 km; width COASTLINE_WIDTH_M
//   layer:body_of_water        .fgb  MultiPolygon     id, name (empty for the sea)
//   layer:international_border .fgb  MultiLineString  id, name
//   streets                    .fgb  MultiLineString  id (`s{lowest way id}`), name, highway
//   dem                        .pmtiles  Terrarium PNG, zoom 8-13, zoom 13 is canonical
// All FlatGeobuf files are EPSG:4326 with a packed R-tree, clipped to the
// border (streets: border plus 1 km), simplified to 1 m and rounded to 1e-6
// degrees. A layer with no features inside the border has no file; the
// manifest entry is `absent` with the reason.
import { createHash } from "node:crypto";
import type { CategoryKey, LayerFileKey } from "@jetlag/geo/format";
import type { BuildInputs } from "@jetlag/maps-protocol";
import { BuildFailure } from "../errors.ts";
import type { RunnerConfig } from "../config.ts";
import type { ObjectStore } from "../store.ts";
import type { Tools } from "../tools.ts";
import {
  COAST_FRAME_M,
  COASTLINE_WIDTH_M,
  COPERNICUS_ATTRIBUTION,
  COPERNICUS_URL,
  DEM_SNAPSHOT_ID,
  STREET_BUFFER_M,
} from "./constants.ts";
import { buildDem, findDemSources } from "./dem.ts";
import { checkLayerFile, readFgbHeaderOf } from "./fgb.ts";
import { aeqdProj, clipRegionOf, expandBbox } from "./geometry.ts";
import { fetchLandZip } from "./land.ts";
import * as sql from "./sql.ts";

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
  /** False when the DEM is flat sea level because no source tile covers the map. */
  demHasSource: boolean;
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
  /** The whole Geofabrik extract. */
  source: string;
  /** `YYYY-MM-DD` of that extract. */
  extractDate: string;
  work: string;
  store: ObjectStore;
  tools: Tools;
  config: Pick<RunnerConfig, "landBase" | "demBase" | "limits">;
  now: () => Temporal.Instant;
  fetchFn?: typeof fetch;
  /** Reports progress as a code and a count. */
  progress: (code: string, count?: number) => void;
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

const LAYER_ENTRIES = [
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
] as const;

const EXPORT_NAME: Record<string, string> = {
  "layer:coastline": "coastline",
  "layer:body_of_water": "body_of_water",
  "layer:international_border": "international_border",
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

  // 1. Land polygons for the frame.
  const landZip = `${dir}/land.zip`;
  const landCut = `${dir}/land.fgb`;
  progress("layers.land");
  await fetchLandZip({
    store: ctx.store,
    settings: ctx.config,
    extractDate: ctx.extractDate,
    path: landZip,
    now: ctx.now,
    fetchFn: ctx.fetchFn,
  });
  await tools.cutLand(landZip, landCut, frame);
  await Deno.remove(landZip);

  // 2. OSM objects. Water comes from an extract of the frame that keeps
  //    multipolygon relations whole; borders and streets from a smaller one.
  progress("layers.osm");
  const framePbf = `${dir}/frame.osm.pbf`;
  const nearPbf = `${dir}/near.osm.pbf`;
  await tools.extract(ctx.source, framePbf, frame, "smart");
  await tools.extract(
    framePbf,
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
  const waterFile = await exported("water", framePbf, [
    "a/natural=water",
    "a/waterway=riverbank",
    "a/natural=bay",
    "a/natural=strait",
    "a/landuse=reservoir",
    "a/landuse=basin",
  ], "polygon");
  const bordersFile = await exported(
    "borders",
    nearPbf,
    ["w/boundary=administrative"],
    "linestring",
  );
  const streetsFile = await exported(
    "streets",
    nearPbf,
    ["w/highway"],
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
  const artifacts: PhysicalArtifact[] = [];
  const absent: { id: string; reason: string }[] = [];
  const featureCounts: PhysicalResult["featureCounts"] = {};
  for (const entry of LAYER_ENTRIES) {
    await run(entry.script(params));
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
  await Deno.remove(database).catch(() => {});

  // 4. The DEM.
  const sources = await findDemSources(ctx.config.demBase, bbox, ctx.fetchFn);
  progress("layers.dem_sources", sources.length);
  const dem = await buildDem({
    bbox,
    sources,
    tools,
    scratchDir: dir,
    onZoom: (z, tiles) => progress(`layers.dem_z${z}`, tiles),
  });
  const demPath = `${dir}/dem.pmtiles`;
  await Deno.writeFile(demPath, dem.archive);
  artifacts.push({
    id: "dem",
    role: { role: "dem" },
    ext: "pmtiles",
    contentType: "application/octet-stream",
    path: demPath,
    ...await describe(demPath),
  });

  return { artifacts, absent, featureCounts, demHasSource: dem.hasSource };
}
