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
} from "@jetlag/geo/format";
import type { ClipPolygon } from "@jetlag/geo";
import type { BuildInputs, SignalSources } from "@jetlag/maps-protocol";
import { clipAreaOf } from "./area.ts";
import type { BundleFeatures } from "./features/output.ts";
import { bboxAreaKm2 } from "./sources.ts";
import { GEO_ALGO_VERSION, PIPELINE_VERSION } from "./config.ts";
import type { TransitLayer } from "./transit/layer.ts";
import { metroLineIds } from "./transit/metro.ts";
import { DEM_ATTRIBUTION, DEM_SNAPSHOT_ID } from "./physical/mod.ts";
import type { PhysicalResult } from "./physical/mod.ts";
import { ELEV_RADII_M, type StationIndex } from "./station-index/mod.ts";
import {
  type BuildFacts,
  type BundleBody,
  NO_FACTS,
} from "./validate/facts.ts";
import { validateBuild } from "./validate/registry.ts";

const EMPTY_FEATURES = {
  id: [],
  name: [],
  lonE6: [],
  latE6: [],
  openingHours: [],
  tz: [],
  provenance: [],
};

/**
 * Polygons as the bundle keeps them: open rings on the 1e-6 degree grid,
 * outer ring first. Rings that collapse on the grid are dropped.
 */
export function packPolygons(
  polygons: readonly ClipPolygon[],
): { rings: number[][] }[] {
  const out: { rings: number[][] }[] = [];
  for (const polygon of polygons) {
    const rings: number[][] = [];
    polygon.forEach((ring, i) => {
      const points: [number, number][] = [];
      for (const [lon, lat] of ring.slice(0, -1)) {
        const p: [number, number] = [degToE6(lon), degToE6(lat)];
        const last = points.at(-1);
        if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) {
          points.push(p);
        }
      }
      const first = points[0];
      const last = points.at(-1);
      if (
        points.length > 1 && first![0] === last![0] && first![1] === last![1]
      ) {
        points.pop();
      }
      if (points.length < 3) {
        // A hole that collapsed is gone; so is a polygon with no outer ring.
        if (i === 0) rings.length = 0;
        return;
      }
      if (i === 0 || rings.length > 0) rings.push(packCoords(points));
    });
    if (rings.length > 0) out.push({ rings });
  }
  return out;
}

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
  osmSequence?: number,
): SourceSnapshot {
  return {
    osmReplicationAt: osmReplicationAt.toString(),
    ...(osmSequence === undefined ? {} : { osmSequence }),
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
      // Merges and splits decide the stations themselves, so none has a parent.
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
  dropped: { outside: 0, excluded: [] },
};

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
      Object.entries(index.nearest).map(([key, cols]) => [key, {
        dCm: cols.dCm,
        feature: cols.feature.map(ref),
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
 * layer, and the feature tables of the feature step. The validation report,
 * question availability and deck recommendations are computed from these
 * tables and `facts` (validate/). TODO(MAP-06a): rules page data comes from
 * the publish request.
 */
export function makeBundle(
  inputs: BuildInputs,
  snapshot: SourceSnapshot,
  mapVersionId: MapVersionId,
  features?: BundleFeatures,
  layer: TransitLayer = EMPTY_LAYER,
  physical?: Pick<PhysicalResult, "featureCounts" | "demHasSource">,
  stationIndex?: StationIndex,
  facts: BuildFacts = NO_FACTS,
): MapBundle {
  const strings = new StringTable();
  for (const text of features?.strings ?? []) strings.add(text);
  const transit = transitTables(layer, strings);
  const n = layer.stations.length;
  const featureIndex = featureIndexTables(
    n,
    stationIndex,
    strings,
  ) as BundleBody["featureIndex"];
  const [minLon, minLat, maxLon, maxLat] = inputs.border.bbox.map(degToE6) as [
    number,
    number,
    number,
    number,
  ];
  // The border the author drew, with its cut-outs; the box when none is stored.
  const area = clipAreaOf(inputs);
  const areaM2 = area.drawn
    ? Math.round(area.areaM2)
    : Math.round(bboxAreaKm2(inputs.border.bbox) * 1_000_000);
  const border = area.drawn ? packPolygons(area.border) : [{
    rings: [packCoords([
      [minLon, minLat],
      [maxLon, minLat],
      [maxLon, maxLat],
      [minLon, maxLat],
    ])],
  }];
  const zoneIds = new Set<string>();
  const exclusions = area.exclusions.flatMap((zone) => {
    const polygons = packPolygons(zone.polygons);
    if (polygons.length === 0 || zoneIds.has(zone.id)) return [];
    zoneIds.add(zone.id);
    const label = inputs.exclusions?.find((z) => z.id === zone.id)?.label;
    // The zones have no time window in the inputs, so each one is always on.
    return [{
      id: zone.id,
      name: label === undefined ? -1 : strings.add(label),
      polygons,
    }];
  });
  const featureCounts = {
    ...Object.fromEntries(CATEGORY_KEYS.map((key) => [key, 0])),
    ...features?.featureCounts,
    ...physical?.featureCounts,
    // The metro line layer has a feature per line of a metro mode.
    metro_line: metroLineIds(layer.network, area).length,
  } as Record<CategoryKey, number>;

  const body: BundleBody = {
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: snapshot.pipelineVersion,
    geoAlgoVersion: snapshot.geoAlgoVersion,
    primaryTimeZone: inputs.primaryTimeZone,
    bbox: [minLon, minLat, maxLon, maxLat],
    strings: strings.list,
    border: { polygons: border, areaM2 },
    exclusions,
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
        ...(inputs.categories?.[key]?.authorDefinition === undefined
          ? {}
          : { authorDefinition: inputs.categories[key]!.authorDefinition }),
        options: built?.options ?? {},
        ...((POINT_CATEGORY_KEYS as readonly string[]).includes(key)
          ? { features: built?.features ?? EMPTY_FEATURES }
          : {}),
      };
    }),
    featureIndex,
    rules: {
      intro: "",
      versionNumber: 1,
      // Fixed to the data's date so the bundle's hash depends on the inputs only.
      publishedAt: snapshot.osmReplicationAt,
      changelog: "",
      featuresInExclusionsCount: area.featuresInExclusionsCount,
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
  };
  return MapBundleSchema.parse({
    ...body,
    ...validateBuild({
      bundle: body,
      snapshot,
      // The physical result alone also says whether there is a DEM.
      facts: physical !== undefined && facts.dem === "not_built"
        ? { ...facts, dem: physical.demHasSource ? "present" : "missing" }
        : facts,
      transit: {
        reviewQueue: layer.reviewQueue.length,
        orphans: layer.orphans.length,
        outsideBorder: layer.dropped.outside,
        inExclusion: layer.dropped.excluded,
      },
      borderInvalid: area.invalid,
    }),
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
