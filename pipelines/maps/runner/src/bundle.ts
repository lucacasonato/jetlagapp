import {
  artifactKey,
  BUNDLE_FORMAT,
  BUNDLE_FORMAT_VERSION,
  canonicalJson,
  CATEGORY_KEYS,
  type CategoryKey,
  computeMapVersionId,
  degToE6,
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
} from "@jetlag/geo/format";
import type { BuildInputs, SignalSources } from "@jetlag/maps-protocol";
import type { BundleFeatures } from "./features/output.ts";
import { bboxAreaKm2 } from "./sources.ts";
import { GEO_ALGO_VERSION, PIPELINE_VERSION } from "./config.ts";

/** Radii of the elevation index (m). TODO(MAP-04b): from the unit sets once there is a DEM. */
const ELEV_RADII_M = [402.336, 500, 804.672, 1000];

const EMPTY_FEATURES = {
  id: [],
  name: [],
  lonE6: [],
  latE6: [],
  openingHours: [],
  tz: [],
  provenance: [],
};

export function makeSnapshot(
  osmReplicationAt: Temporal.Instant,
  basemapBuild: string,
  signals?: SignalSources,
): SourceSnapshot {
  return {
    osmReplicationAt: osmReplicationAt.toString(),
    feeds: [],
    dem: "none",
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

/**
 * The bundle of a skeleton build: the border (the bbox) and no stations or
 * features yet. It validates against the format and carries `NO_STATIONS`.
 * `features` (MAP-04a) fills the point categories and the divisions.
 * TODO(MAP-03): stations, lines and patterns.
 * TODO(MAP-06a): rules page data comes from the publish request.
 */
export function makeBundle(
  inputs: BuildInputs,
  snapshot: SourceSnapshot,
  mapVersionId: MapVersionId,
  features?: BundleFeatures,
): MapBundle {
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
  } as Record<CategoryKey, number>;

  return MapBundleSchema.parse({
    format: BUNDLE_FORMAT,
    formatVersion: BUNDLE_FORMAT_VERSION,
    mapVersionId,
    pipelineVersion: snapshot.pipelineVersion,
    geoAlgoVersion: snapshot.geoAlgoVersion,
    primaryTimeZone: inputs.primaryTimeZone,
    bbox: [minLon, minLat, maxLon, maxLat],
    strings: features?.strings ?? [],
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
    stations: {
      id: [],
      name: [],
      nameLength: [],
      lonE6: [],
      latE6: [],
      tz: [],
      parent: [],
      modes: [],
    },
    lines: { id: [], name: [], color: [], mode: [] },
    patterns: {
      line: [],
      headsign: [],
      station: [],
      stops: [],
      shape: [],
      source: [],
      tripCount: [],
      weekdayMask: [],
      serviceStart: [],
      serviceEnd: [],
    },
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
    featureIndex: {
      nearest: {},
      near: Object.fromEntries(
        NEAR_LAYER_KEYS.map((
          key,
        ) => [key, { start: [0], feature: [], dCm: [] }]),
      ),
      elev: {
        radiiM: ELEV_RADII_M,
        centerDm: [],
        minAbsDm: ELEV_RADII_M.map(() => []),
        maxAbsDm: ELEV_RADII_M.map(() => []),
      },
    },
    questionAvailability: {},
    validation: [{
      code: "NO_STATIONS",
      severity: "error",
      params: {},
      featureRefs: [],
    }],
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
    ],
    stats: { stationCount: 0, areaM2, featureCounts },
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

export async function encodeManifest(options: {
  mapVersionId: MapVersionId;
  snapshot: SourceSnapshot;
  bundle: MapBundle;
  bundleFile: PresentFile;
  basemapFile: PresentFile;
  basemapMaxZoom: number;
  /** Layer files this build produced; the other layers stay absent. */
  layerFiles?: Partial<Record<LayerFileKey, PresentFile>>;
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
  const gameDataBytes = bundleFile.bytes +
    Object.values(layerFiles).reduce((n, f) => n + f.bytes, 0);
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
          : {
            ...absent(`layer:${layer}`, "gameData"),
            role: "layer" as const,
            layer,
          };
      }),
      { ...absent("streets", "gameData"), role: "streets" as const },
      {
        ...absent("overlay_tiles", "gameData"),
        role: "overlay_tiles" as const,
      },
      { ...absent("dem", "gameData"), role: "dem" as const },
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
