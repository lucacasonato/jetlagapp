// The `features` part of the `layers` step: admin divisions (02 §1.8) and the
// point and line categories (02 §1.9, §1.10). Boundaries and large parks
// must be whole to assemble, so it reads an extract that keeps them whole.
//
// The author's decisions (`inputs.curation`) are applied after the rules, on
// every build.
import type { LayerFileKey } from "@jetlag/geo/format";
import type {
  BBoxDeg,
  BuildInputs,
  OrphanedDecision,
} from "@jetlag/maps-protocol";
import {
  type AdminPolygon,
  countryOf,
  defaultsFor,
  type Division,
  evaluateRules,
  GAME_LEVELS,
  type GameLevel,
} from "./admin.ts";
import { buildCurated, type CategoryResult } from "./candidates.ts";
import { FEATURE_CATEGORY_KEYS, osmFilters } from "./categories.ts";
import type { Geometry } from "./geometry.ts";
import {
  readOsmFeatures,
  readSeq,
  toQuantizedMultiLine,
  toQuantizedMultiPolygon,
  writeSeq,
} from "./seq.ts";
import { loadSignals } from "./signals.ts";
import { clipTargetOf, type FeatureTools } from "./tools.ts";
import { clipAreaOf } from "../area.ts";
import type { ObjectStore } from "../store.ts";

/** Geometry of layer files is simplified to 1 m (`LAYER_FILE_REQUIREMENTS`). */
const SIMPLIFY_M = 1;
/** Objects up to 100 m outside the border still show as "outside" in the queue. */
const PAD_DEG = 0.002;
/** `tags-filter` expression of the admin divisions. */
export const ADMIN_FILTER = ["r/boundary=administrative"] as const;

const ADMIN_TAGS = [
  "name",
  "admin_level",
  "boundary",
  "type",
  "ISO3166-1",
  "ISO3166-1:alpha2",
  "ISO3166-2",
];

export interface DivisionReport {
  level: GameLevel;
  applicable: boolean;
  /** The author's name for the level, when set. */
  name?: string;
  /**
   * Share of the land inside the border that the divisions cover, 0 to 100
   * (02 §1.11): sea does not count, foreign land inside the border does. The
   * physical step measures it (`withLandCoverage`); until then it is 0.
   */
  coveragePct: number;
  /** Polygons in the layer. */
  count: number;
  /** The rules are the country default, not the author's. */
  fromDefault: boolean;
}

export interface LayerOutput {
  layer: LayerFileKey;
  /** FlatGeobuf in the work directory. */
  path: string;
  features: number;
}

export interface FeatureStepResult {
  categories: CategoryResult[];
  /** Feature decisions of the author that matched nothing in this build. */
  orphans: OrphanedDecision[];
  divisions: DivisionReport[];
  /** ISO 3166-1 alpha-2 of the country the border centre lies in. */
  country?: string;
  /** Country defaults were used and the country is not one the table knows. */
  genericAdminDefaults: boolean;
  layers: LayerOutput[];
  /**
   * Divisions of game level 1 and 2 cut to the border plus a margin (GeoJSON
   * sequence of polygons), for the division borders (MAP-04c). A level
   * without divisions has no entry.
   */
  adminBorderSources: Partial<Record<1 | 2, string>>;
  /**
   * The divisions of each applicable game level with divisions (GeoJSON
   * sequence of polygons), for the land coverage measure. Other levels have
   * no entry and no coverage.
   */
  adminCoverageSources: Partial<Record<GameLevel, string>>;
}

/** Sets the land coverage of each level, as the physical step measured it. */
export function withLandCoverage(
  result: FeatureStepResult,
  coverage: Partial<Record<GameLevel, number>>,
): FeatureStepResult {
  return {
    ...result,
    divisions: result.divisions.map((d) => ({
      ...d,
      coveragePct: coverage[d.level] ?? 0,
    })),
  };
}

export interface FeatureStepArgs {
  inputs: BuildInputs;
  /**
   * The OSM extract: the region, or a cut of it to a box that contains
   * `pad(bbox)` and keeps the multipolygons and boundaries that touch the box
   * whole (`nearBoxOf` in `build.ts`).
   */
  source: string;
  work: string;
  store: ObjectStore;
  tools: FeatureTools;
  progress: (code: string, count?: number) => void;
}

/** The box the categories are exported from: the border's box plus `PAD_DEG`. */
export function pad(bbox: BBoxDeg): BBoxDeg {
  return [
    Math.max(-180, bbox[0] - PAD_DEG),
    Math.max(-90, bbox[1] - PAD_DEG),
    Math.min(180, bbox[2] + PAD_DEG),
    Math.min(90, bbox[3] + PAD_DEG),
  ];
}

function intOrUndefined(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

async function readAdmin(path: string): Promise<AdminPolygon[]> {
  const out: AdminPolygon[] = [];
  for await (const { geometry, properties: p } of readSeq(path)) {
    if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") {
      continue;
    }
    const type = String(p["@type"]);
    const id = intOrUndefined(p["@id"]);
    // Closed ways that carry boundary tags are parts of relations: skip them.
    if (id === undefined || type !== "relation") continue;
    const osmLevel = intOrUndefined(p.admin_level);
    if (osmLevel === undefined) continue;
    const iso = p["ISO3166-1:alpha2"] ?? p["ISO3166-1"] ??
      (typeof p["ISO3166-2"] === "string"
        ? p["ISO3166-2"].split("-")[0]
        : undefined);
    const name = typeof p.name === "string" && p.name !== ""
      ? p.name
      : undefined;
    out.push({
      ref: `osm:r${id}`,
      relationId: id,
      osmLevel,
      ...(name === undefined ? {} : { name }),
      ...(typeof iso === "string" ? { iso } : {}),
      geometry,
    });
  }
  return out.sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}

async function readCustom(path: string): Promise<AdminPolygon[]> {
  const out: AdminPolygon[] = [];
  for await (const { geometry, properties: p } of readSeq(path)) {
    out.push({
      ref: String(p.ref),
      ruleIndex: Number(p.rule),
      gameLevel: Number(p.level),
      ...(typeof p.name === "string" && p.name !== "" ? { name: p.name } : {}),
      geometry,
    });
  }
  return out;
}

export async function runFeatureStep(
  args: FeatureStepArgs,
): Promise<FeatureStepResult> {
  const { inputs, source, work, store, tools, progress } = args;
  const bbox = inputs.border.bbox;
  // Layers are cut to the drawn border; the unclipped reads below stay boxes.
  const area = clipAreaOf(inputs);
  const borderTarget = clipTargetOf(area, area.border);
  const featureTarget = clipTargetOf(area, area.featureArea);
  const signals = await loadSignals(store, inputs.signals, inputs.region);
  const layers: LayerOutput[] = [];

  // ---- Categories ----
  const enabled = FEATURE_CATEGORY_KEYS.filter((key) =>
    inputs.categories?.[key]?.enabled !== false
  );
  progress("features.export");
  const poiSeq = enabled.length === 0 ? undefined : await tools.exportOsm(
    source,
    work,
    "poi",
    pad(bbox),
    osmFilters(enabled),
  );
  const osm = poiSeq ? await readOsmFeatures(poiSeq) : [];
  progress("features.objects", osm.length);

  const { categories: built, orphans } = buildCurated({
    features: osm,
    bbox,
    area,
    config: inputs.categories,
    signals,
    ...(inputs.curation === undefined
      ? {}
      : { decisions: inputs.curation.decisions }),
  });
  const categories = FEATURE_CATEGORY_KEYS.map((key) => built.get(key)!);
  progress("features.orphaned_decisions", orphans.length);
  for (const c of categories) {
    progress(
      `features.category.${c.key}`,
      c.candidates.filter((x) => x.status === "included").length,
    );
  }

  // The high-speed line layer: the included ways, clipped to the border.
  const hsl = categories.find((c) => c.key === "high_speed_line")!;
  const hslIds = new Set(
    hsl.candidates.filter((c) => c.status === "included").map((c) => c.id),
  );
  if (hslIds.size > 0) {
    const lines = osm.filter((f) =>
      hslIds.has(f.ref) && f.geometry.type === "LineString"
    );
    const input = `${work}/high_speed_line.in.geojsonseq`;
    const clipped = `${work}/high_speed_line.clipped.geojsonseq`;
    await writeSeq(
      input,
      lines.map((f) => ({
        geometry: f.geometry,
        properties: {
          id: f.ref,
          ...(f.tags.name === undefined ? {} : { name: f.tags.name }),
        },
      })),
    );
    await tools.clip(input, clipped, featureTarget, "line", SIMPLIFY_M);
    const features = [];
    for await (const { geometry, properties } of readSeq(clipped)) {
      const coordinates = toQuantizedMultiLine(geometry);
      if (!coordinates) continue;
      features.push({
        geometry: { type: "MultiLineString", coordinates },
        properties: {
          id: String(properties.id),
          ...(typeof properties.name === "string"
            ? { name: properties.name }
            : {}),
        },
      });
    }
    features.sort((a, b) => (a.properties.id < b.properties.id ? -1 : 1));
    const layerSeq = `${work}/high_speed_line.layer.geojsonseq`;
    if (await writeSeq(layerSeq, features) > 0) {
      const path = `${work}/layer-high_speed_line.fgb`;
      await tools.toFlatGeobuf(layerSeq, path, "high_speed_line", "line");
      layers.push({
        layer: "high_speed_line",
        path,
        features: features.length,
      });
    }
  }

  // ---- Admin divisions ----
  progress("features.admin");
  const adminSeq = await tools.exportOsm(
    source,
    work,
    "admin",
    bbox,
    ADMIN_FILTER,
    { tags: ADMIN_TAGS, polygonsOnly: true },
  );
  const adminClipped = `${work}/admin.clipped.geojsonseq`;
  await tools.clip(adminSeq, adminClipped, borderTarget, "polygon", SIMPLIFY_M);
  const polygons = await readAdmin(adminClipped);
  // The same boundaries a little beyond the border: the edge of the border is
  // only a division border where a division really ends there.
  const adminPadded = `${work}/admin.padded.geojsonseq`;
  await tools.clip(adminSeq, adminPadded, pad(bbox), "polygon", SIMPLIFY_M);
  const paddedPolygons = await readAdmin(adminPadded);

  // Author polygons go through the same clipping.
  const customIn: {
    geometry: Geometry;
    properties: Record<string, unknown>;
  }[] = [];
  for (const level of GAME_LEVELS) {
    const config = inputs.adminLevels?.[String(level) as "1"];
    config?.rules.forEach((rule, ruleIndex) => {
      if (rule.kind !== "custom") return;
      rule.features.features.forEach((f, i) => {
        customIn.push({
          geometry: f.geometry as Geometry,
          properties: {
            ref: `custom:${level}:${ruleIndex}:${i}`,
            level,
            rule: ruleIndex,
            ...(f.properties?.name ? { name: f.properties.name } : {}),
          },
        });
      });
    });
  }
  let custom: AdminPolygon[] = [];
  let paddedCustom: AdminPolygon[] = [];
  if (customIn.length > 0) {
    const input = `${work}/custom.in.geojsonseq`;
    const clipped = `${work}/custom.clipped.geojsonseq`;
    const padded = `${work}/custom.padded.geojsonseq`;
    await writeSeq(input, customIn);
    await tools.clip(input, clipped, borderTarget, "polygon", SIMPLIFY_M);
    custom = await readCustom(clipped);
    await tools.clip(input, padded, pad(bbox), "polygon", SIMPLIFY_M);
    paddedCustom = await readCustom(padded);
  }

  const country = countryOf(polygons, bbox);
  const defaults = defaultsFor(country);
  const divisions: DivisionReport[] = [];
  const adminBorderSources: FeatureStepResult["adminBorderSources"] = {};
  const adminCoverageSources: FeatureStepResult["adminCoverageSources"] = {};
  let usedDefaults = false;
  for (const level of GAME_LEVELS) {
    const config = inputs.adminLevels?.[String(level) as "1"];
    const rules = config ? config.rules : defaults.rules[level];
    const { divisions: found, notApplicable } = evaluateRules(
      rules,
      polygons,
      custom.filter((p) => p.gameLevel === level),
    );
    // A default that finds nothing here means "no such division", not a gap.
    const applicable = !notApplicable &&
      (config !== undefined || found.length > 0);
    if (!config) usedDefaults = true;
    divisions.push({
      level,
      applicable,
      ...(config?.name === undefined ? {} : { name: config.name }),
      coveragePct: 0,
      count: applicable ? found.length : 0,
      fromDefault: config === undefined,
    });
    progress(`features.admin.level.${level}`, found.length);
    if (applicable && found.length > 0 && (level === 1 || level === 2)) {
      const { divisions: wide } = evaluateRules(
        rules,
        paddedPolygons,
        paddedCustom.filter((p) => p.gameLevel === level),
      );
      const path = `${work}/admin_border_${level}.polygons.geojsonseq`;
      const n = await writeSeq(
        path,
        wide.flatMap((d) =>
          d.geometry.type === "Polygon" || d.geometry.type === "MultiPolygon"
            ? [{ geometry: d.geometry, properties: { id: d.id } }]
            : []
        ),
      );
      if (n > 0) adminBorderSources[level] = path;
    }
    if (applicable && found.length > 0) {
      const path = `${work}/admin_cover_${level}.polygons.geojsonseq`;
      const n = await writeSeq(
        path,
        found.flatMap((d) =>
          d.geometry.type === "Polygon" || d.geometry.type === "MultiPolygon"
            ? [{ geometry: d.geometry, properties: { id: d.id } }]
            : []
        ),
      );
      if (n > 0) adminCoverageSources[level] = path;
      const layer = `admin_division_${level}` as LayerFileKey;
      const written = await writeDivisionLayer(
        tools,
        work,
        layer,
        level,
        found,
      );
      if (written) layers.push(written);
    }
  }

  return {
    categories,
    orphans,
    divisions,
    ...(country === undefined ? {} : { country }),
    genericAdminDefaults: usedDefaults && !defaults.known,
    layers,
    adminBorderSources,
    adminCoverageSources,
  };
}

async function writeDivisionLayer(
  tools: FeatureTools,
  work: string,
  layer: LayerFileKey,
  level: GameLevel,
  divisions: readonly Division[],
): Promise<LayerOutput | null> {
  const features = [];
  for (const d of divisions) {
    const coordinates = toQuantizedMultiPolygon(d.geometry);
    if (!coordinates) continue;
    features.push({
      geometry: { type: "MultiPolygon", coordinates },
      properties: { id: d.id, name: d.name ?? d.id, level },
    });
  }
  if (features.length === 0) return null;
  const seq = `${work}/${layer}.geojsonseq`;
  await writeSeq(seq, features);
  const path = `${work}/layer-${layer}.fgb`;
  await tools.toFlatGeobuf(seq, path, layer, "polygon");
  return { layer, path, features: features.length };
}
