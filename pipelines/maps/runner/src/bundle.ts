import {
  artifactKey,
  BUNDLE_FORMAT,
  BUNDLE_FORMAT_VERSION,
  canonicalJson,
  CATEGORY_KEYS,
  type CategoryKey,
  computeMapVersionId,
  degToE6,
  deltaEncode,
  type FeedVersionRef,
  FIXED_LAYER_KEYS,
  graphemeCount,
  LAYER_FILE_KEYS,
  type LayerFileKey,
  MANIFEST_FORMAT,
  MANIFEST_FORMAT_VERSION,
  type MapBundle,
  MapBundle as MapBundleSchema,
  type MapManifest,
  MapManifest as MapManifestSchema,
  type MapVersionId,
  NEAR_LAYER_KEYS,
  packCoords,
  POINT_CATEGORY_KEYS,
  sha256Hex,
  type SourceSnapshot,
  TRANSIT_MODES,
  type ValidationEntry,
} from "@jetlag/geo/format";
import type { BuildInputs, SignalSources } from "@jetlag/maps-protocol";
import type { BundleFeatures } from "./features/output.ts";
import { bboxAreaKm2 } from "./sources.ts";
import { GEO_ALGO_VERSION, PIPELINE_VERSION } from "./config.ts";
import type { TransitLayer } from "./transit/layer.ts";
import { DEM_ATTRIBUTION, DEM_SNAPSHOT_ID } from "./physical/mod.ts";
import type { PhysicalResult } from "./physical/mod.ts";
import { ELEV_RADII_M, type StationIndex } from "./station-index/mod.ts";

const EMPTY_FEATURES = {
  id: [],
  name: [],
  lonE6: [],
  latE6: [],
  openingHours: [],
  tz: [],
  provenance: [],
};

/** Strings of the bundle, each stored once (02 §2.5). */
class StringTable {
  readonly list: string[] = [];
  readonly #index = new Map<string, number>();
  add(text: string): number {
    let i = this.#index.get(text);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(text);
      this.#index.set(text, i);
    }
    return i;
  }
}

export function makeSnapshot(
  osmReplicationAt: Temporal.Instant,
  basemapBuild: string,
  signals?: SignalSources,
  feeds: readonly FeedVersionRef[] = [],
): SourceSnapshot {
  return {
    osmReplicationAt: osmReplicationAt.toString(),
    feeds: feeds.toSorted((a, b) =>
      a.feedId < b.feedId ? -1 : a.feedId > b.feedId ? 1 : 0
    ),
    dem: DEM_SNAPSHOT_ID,
    basemapBuild,
    ...(signals?.overtureRelease === undefined
      ? {}
      : { overtureRelease: signals.overtureRelease }),
    ...(signals?.wikidataDumpAt === undefined
      ? {}
      : { wikidataDumpAt: signals.wikidataDumpAt }),
    pipelineVersion: PIPELINE_VERSION,
    geoAlgoVersion: GEO_ALGO_VERSION,
  };
}

export function versionIdOf(
  inputs: BuildInputs,
  snapshot: SourceSnapshot,
): Promise<MapVersionId> {
  return computeMapVersionId({ inputs, sourceSnapshot: snapshot });
}

/** Station, line and pattern tables of a transit layer (02 §1.6, §2.9). */
function transitTables(layer: TransitLayer, strings: StringTable) {
  const { stations, network } = layer;
  return {
    stations: {
      id: stations.map((s) => s.id),
      name: stations.map((s) => strings.add(s.name)),
      nameLength: stations.map((s) => graphemeCount(s.name)),
      lonE6: deltaEncode(stations.map((s) => degToE6(s.lon))),
      latE6: deltaEncode(stations.map((s) => degToE6(s.lat))),
      tz: stations.map((s) => strings.add(s.tz)),
      // TODO(MAP-06b): parent stations come from the author's split and merge decisions.
      parent: stations.map(() => -1),
      modes: stations.map((s) => s.modes),
    },
    lines: {
      id: network.lines.map((l) => l.id),
      name: network.lines.map((l) => strings.add(l.name)),
      color: network.lines.map((l) => l.color),
      mode: network.lines.map((l) => TRANSIT_MODES.indexOf(l.mode)),
    },
    patterns: {
      line: network.patterns.map((p) => p.line),
      headsign: network.patterns.map((p) =>
        p.headsign === null ? -1 : strings.add(p.headsign)
      ),
      station: network.patterns.map((p) => p.stations),
      stops: network.patterns.map((p) => p.stops),
      shape: network.patterns.map((p) =>
        packCoords(p.shape.map(([lon, lat]) => [degToE6(lon), degToE6(lat)]))
      ),
      source: network.patterns.map((p) => p.source),
      tripCount: network.patterns.map((p) => p.tripCount),
      weekdayMask: network.patterns.map((p) => p.weekdayMask),
      serviceStart: network.patterns.map((p) => p.serviceStart),
      serviceEnd: network.patterns.map((p) => p.serviceEnd),
    },
  };
}

export const EMPTY_LAYER: TransitLayer = {
  stations: [],
  network: { lines: [], patterns: [], orphans: [] },
  attribution: [],
  feeds: [],
  reviewQueue: [],
  orphans: [],
  unnamed: 0,
};

/** Validation entries that only the transit layer can produce. MAP-05 adds the rest. */
function transitValidation(layer: TransitLayer): ValidationEntry[] {
  const out: ValidationEntry[] = [];
  if (layer.stations.length === 0) {
    out.push({
      code: "NO_STATIONS",
      severity: "error",
      params: {},
      featureRefs: [],
    });
  }
  if (layer.reviewQueue.length > 0) {
    out.push({
      code: "REVIEW_QUEUE_UNRESOLVED",
      severity: "warning",
      params: { count: layer.reviewQueue.length },
      featureRefs: [],
    });
  }
  if (layer.orphans.length > 0) {
    out.push({
      code: "ORPHANED_DECISIONS",
      severity: "warning",
      params: { count: layer.orphans.length },
      featureRefs: [],
    });
  }
  return out;
}

/**
 * The feature index tables (02 §2.5). Without an index (tests) every column is
 * zero or empty, which is valid.
 */
function featureIndexTables(
  n: number,
  index: StationIndex | undefined,
  strings: StringTable,
) {
  const ref = (id: string) => id === "" ? -1 : strings.add(id);
  if (index === undefined) {
    return {
      nearest: {},
      near: Object.fromEntries(
        NEAR_LAYER_KEYS.map((
          key,
        ) => [key, { start: new Array(n + 1).fill(0), feature: [], dCm: [] }]),
      ),
      elev: {
        radiiM: ELEV_RADII_M,
        centerDm: new Array(n).fill(0),
        minAbsDm: ELEV_RADII_M.map(() => new Array(n).fill(0)),
        maxAbsDm: ELEV_RADII_M.map(() => new Array(n).fill(0)),
      },
    };
  }
  return {
    nearest: Object.fromEntries(
      FIXED_LAYER_KEYS.map((key) => [key, {
        dCm: index.nearest[key].dCm,
        feature: index.nearest[key].feature.map(ref),
      }]),
    ),
    near: Object.fromEntries(
      NEAR_LAYER_KEYS.map((key) => [key, {
        start: index.near[key].start,
        feature: index.near[key].feature.map(ref),
        dCm: index.near[key].dCm,
      }]),
    ),
    elev: index.elev,
  };
}

/**
 * The bundle of a build: the border (the bbox), the transit tables of the
 * layer, and the feature tables of the feature step. TODO(MAP-05): the full
 * validation report. TODO(MAP-06a): rules page data comes from the publish
 * request.
 */
export function makeBundle(
  inputs: BuildInputs,
  snapshot: SourceSnapshot,
  mapVersionId: MapVersionId,
  features?: BundleFeatures,
  layer: TransitLayer = EMPTY_LAYER,
  physical?: Pick<PhysicalResult, "featureCounts" | "demHasSource">,
  stationIndex?: StationIndex,
): MapBundle {
  const strings = new StringTable();
  for (const text of features?.strings ?? []) strings.add(text);
  const transit = transitTables(layer, strings);
  const n = layer.stations.length;
  const featureIndex = featureIndexTables(n, stationIndex, strings);
  const [minLon, minLat, maxLon, maxLat] = inputs.border.bbox.map(degToE6) as [
    number,
    number,
    number,
    number,
  ];
  const areaM2 = Math.round(bboxAreaKm2(inputs.border.bbox) * 1_000_000);
  const featureCounts = {
    ...Object.fromEntries(CATEGORY_KEYS.map((key) => [key, 0])),
    ...features?.featureCounts,
    ...physical?.featureCounts,
  } as Record<CategoryKey, number>;

  return MapBundleSchema.parse({
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: snapshot.pipelineVersion,
    geoAlgoVersion: snapshot.geoAlgoVersion,
    primaryTimeZone: inputs.primaryTimeZone,
    bbox: [minLon, minLat, maxLon, maxLat],
    strings: strings.list,
    border: {
      polygons: [{
        rings: [packCoords([
          [minLon, minLat],
          [maxLon, minLat],
          [maxLon, maxLat],
          [minLon, maxLat],
        ])],
      }],
      areaM2,
    },
    exclusions: [],
    divisions: features?.divisions ?? [1, 2, 3, 4].map((level) => ({
      level,
      applicable: false,
      name: -1,
      coveragePct: 0,
    })),
    stations: transit.stations,
    lines: transit.lines,
    patterns: transit.patterns,
    categories: CATEGORY_KEYS.map((key) => {
      const built = features?.categories.get(
        key as Parameters<typeof features.categories.get>[0],
      );
      return {
        key,
        enabled: built?.enabled ?? true,
        definitionKey: `map.category.${key}.definition`,
        options: built?.options ?? {},
        ...((POINT_CATEGORY_KEYS as readonly string[]).includes(key)
          ? { features: built?.features ?? EMPTY_FEATURES }
          : {}),
      };
    }),
    featureIndex,
    questionAvailability: {},
    validation: [
      ...transitValidation(layer),
      // No GLO-30 tile covers the map: the DEM is flat sea level.
      ...(physical && !physical.demHasSource
        ? [{
          code: "DEM_MISSING" as const,
          severity: "error" as const,
          params: {},
          featureRefs: [],
        }]
        : []),
    ],
    deckRecommendations: [],
    rules: {
      intro: "",
      versionNumber: 1,
      // Fixed to the data's date so the bundle's hash depends on the inputs only.
      publishedAt: snapshot.osmReplicationAt,
      changelog: "",
      featuresInExclusionsCount: true,
      anchorMode: "station",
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
      ...layer.attribution,
      ...(physical?.demHasSource ? [DEM_ATTRIBUTION] : []),
    ],
    stats: { stationCount: n, areaM2, featureCounts },
  });
}

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface PresentFile {
  /** `maps/pm/{mapVersionId}/{sha256}.{ext}`: bucket `maps`, then the object key. */
  path: string;
  sha256: string;
  bytes: number;
}

/** Bundle bytes as stored: canonical JSON, gzip. */
export async function encodeBundle(
  bundle: MapBundle,
): Promise<PresentFile & { data: Uint8Array }> {
  const data = await gzip(new TextEncoder().encode(canonicalJson(bundle)));
  const sha256 = await sha256Hex(data);
  return {
    data,
    sha256,
    bytes: data.byteLength,
    path: artifactKey(bundle.mapVersionId, sha256, "json.gz"),
  };
}

const absent = (id: string, part: "gameData" | "basemap") => ({
  id,
  part,
  status: "absent" as const,
  reason: "not produced yet",
});

/**
 * Replaces the "not produced yet" placeholder of a manifest file: the file
 * itself, or the reason why the layer has no file.
 */
export type FileOverride =
  | ({ status: "present" } & PresentFile)
  | { status: "absent"; reason: string };

export async function encodeManifest(options: {
  mapVersionId: MapVersionId;
  snapshot: SourceSnapshot;
  bundle: MapBundle;
  bundleFile: PresentFile;
  basemapFile: PresentFile;
  basemapMaxZoom: number;
  /** Layer files this build produced; the other layers stay absent. */
  layerFiles?: Partial<Record<LayerFileKey, PresentFile>>;
  /** Other game-data files by manifest id (`layer:coastline`, `streets`, `dem`, ...). */
  files?: Record<string, FileOverride>;
}): Promise<PresentFile & { data: Uint8Array; manifest: MapManifest }> {
  const { mapVersionId, snapshot, bundle } = options;
  const only = ({ path, sha256, bytes }: PresentFile): PresentFile => ({
    path,
    sha256,
    bytes,
  });
  const bundleFile = only(options.bundleFile);
  const basemapFile = only(options.basemapFile);
  const layerFiles = options.layerFiles ?? {};
  const overrides = options.files ?? {};
  // The placeholder of a game-data file, or what the build says about it.
  const gameFile = <R extends Record<string, unknown>>(id: string, role: R) => {
    const o = overrides[id];
    if (o?.status === "present") {
      return {
        id,
        part: "gameData" as const,
        ...only(o),
        status: "present" as const,
        ...role,
      };
    }
    return {
      ...absent(id, "gameData"),
      ...(o?.status === "absent" ? { reason: o.reason } : {}),
      ...role,
    };
  };
  const gameDataBytes = bundleFile.bytes +
    Object.values(layerFiles).reduce((n, f) => n + f.bytes, 0) +
    Object.values(overrides).reduce(
      (n, o) => n + (o.status === "present" ? o.bytes : 0),
      0,
    );
  const manifest = MapManifestSchema.parse({
    format: MANIFEST_FORMAT,
    formatVersion: MANIFEST_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: snapshot.pipelineVersion,
    geoAlgoVersion: snapshot.geoAlgoVersion,
    sourceSnapshot: snapshot,
    stats: bundle.stats,
    sizes: {
      gameDataBytes,
      basemapBytesByMaxZoom: {
        [String(options.basemapMaxZoom)]: basemapFile.bytes,
      },
    },
    files: [
      {
        id: "bundle",
        part: "gameData",
        status: "present",
        role: "bundle",
        encoding: "json+gzip",
        ...bundleFile,
      },
      ...LAYER_FILE_KEYS.map((layer) => {
        const file = layerFiles[layer];
        return file
          ? {
            id: `layer:${layer}`,
            part: "gameData" as const,
            status: "present" as const,
            role: "layer" as const,
            layer,
            ...only(file),
          }
          : gameFile(`layer:${layer}`, { role: "layer" as const, layer });
      }),
      gameFile("streets", { role: "streets" as const }),
      {
        ...absent("overlay_tiles", "gameData"),
        role: "overlay_tiles" as const,
      },
      gameFile("dem", { role: "dem" as const }),
      { ...absent("geo_index", "gameData"), role: "geo_index" as const },
      {
        id: "basemap",
        part: "basemap",
        status: "present",
        role: "basemap",
        maxZoom: options.basemapMaxZoom,
        ...basemapFile,
      },
    ],
  });
  const data = new TextEncoder().encode(canonicalJson(manifest));
  const sha256 = await sha256Hex(data);
  return {
    manifest,
    data,
    sha256,
    bytes: data.byteLength,
    path: artifactKey(mapVersionId, sha256, "manifest.json"),
  };
}
