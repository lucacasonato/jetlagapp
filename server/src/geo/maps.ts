// Per-version map indexes for the server geo engine (05 §2.5.1).
//
// A map version is immutable and content-addressed. It is loaded from the
// object store on first use, shared by every game pinned to it, and dropped
// least-recently-used once no game holds it and the memory budget is over.
import {
  type AnswerMap,
  type ConditionMap,
  type Dem,
  type MapExtras,
  MapFileError,
  prepareAnswerMap,
  type PreparedMap,
  readBundle,
  readMapExtras,
} from "@jetlag/geo";
import {
  type LayerFileKey,
  layerStates,
  MapVersionId,
  parseMapManifest,
  POINT_CATEGORY_KEYS,
  sha256Hex,
} from "@jetlag/geo/format";
import type { MapManifest } from "@jetlag/geo/format";
import { MAP_LAYER_IDS, type MapLayerId, QUESTIONS } from "@jetlag/rules";
import type { BlobStore } from "../drivers/blob.ts";
import type { Logger } from "../log.ts";

/** Bytes of memory per stored game-data byte: unzipped bundle plus indexes. */
export const MEMORY_FACTOR = 8;

/** Default budget for all loaded versions (05 §2.5.1: 20 to 80 MB typical). */
export const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;

export type GeoMapErrorCode = "geo.map_not_found" | "geo.map_invalid";

export class GeoMapError extends Error {
  readonly code: GeoMapErrorCode;
  constructor(code: GeoMapErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GeoMapError";
    this.code = code;
  }
}

export type { MapExtras };

export type ExtrasLoader = (
  manifest: MapManifest,
  store: BlobStore,
) => Promise<MapExtras>;

/**
 * Loads no layer files, streets or DEM, so every layer that needs one reports
 * unavailable.
 */
export const noExtras: ExtrasLoader = () => Promise.resolve({ layers: {} });

/**
 * Reads the layer files, the street file and the DEM that the manifest lists
 * from the object store. Each must hash to its manifest entry. Entries the
 * pipeline did not produce stay unavailable.
 */
export const storeExtras: ExtrasLoader = async (manifest, store) => {
  try {
    return await readMapExtras(manifest, async (path) => {
      const blob = await store.get(path);
      return blob === null ? null : blob.bytes;
    });
  } catch (error) {
    if (error instanceof MapFileError) {
      throw new GeoMapError(
        "geo.map_invalid",
        `${error.fileId}: ${error.code}`,
        error,
      );
    }
    throw error;
  }
};

/** Throws when asked for elevation without a DEM. `layerAvailable` stops it first. */
const NO_DEM: Dem = {
  elevationM() {
    throw new Error("geo: elevation is unavailable on this map version");
  },
};

/** The map layers that come from a layer file, by catalog layer id. */
const LAYER_FILE_LAYERS: Partial<Record<MapLayerId, LayerFileKey>> = {
  high_speed_line: "high_speed_line",
  body_of_water: "body_of_water",
  coastline: "coastline",
  international_border: "international_border",
  admin_border_1: "admin_border_1",
  admin_border_2: "admin_border_2",
  admin_division_1: "admin_division_1",
  admin_division_2: "admin_division_2",
  admin_division_3: "admin_division_3",
  admin_division_4: "admin_division_4",
  landmass: "landmass",
  metro_line: "metro_line",
};

const POINT_LAYERS: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

/** One map version, loaded. Read-only and shared. */
export interface GeoMap {
  readonly mapVersionId: string;
  readonly geoAlgoVersion: string;
  readonly map: ConditionMap;
  readonly prepared: PreparedMap;
  /** Layers the engine can answer from on this version. */
  readonly layers: ReadonlySet<MapLayerId>;
  /** Estimated memory, for the budget. */
  readonly bytes: number;
}

/**
 * The layers the engine can answer from on this version.
 *
 * What the questions need from each layer is the bundle's own report
 * (`layerStates`, MAP-05): a layer is available unless it is `disabled`, so a
 * layer with no features answers null rather than being unavailable. The data
 * that cannot be empty must still be loaded: the street file and the DEM
 * always, a layer file unless the layer is `alwaysNull` (an absent file reads
 * as no features). A layer that no question needs has no state; it follows the
 * category flag, as before.
 */
function availableLayers(map: ConditionMap): Set<MapLayerId> {
  const { bundle } = map;
  const enabled = new Set(
    bundle.categories.filter((c) => c.enabled).map((c) => c.key as string),
  );
  const states = layerStates(bundle.questionAvailability, QUESTIONS);
  const out = new Set<MapLayerId>();
  for (const layer of MAP_LAYER_IDS) {
    const state = states.get(layer)?.state;
    const declared = state !== undefined
      ? state !== "disabled"
      // Curated but empty counts as available (01 §4.1).
      : layer === "patterns"
      ? bundle.patterns.line.length > 0
      : enabled.has(layer);
    let ok: boolean;
    if (layer === "patterns" || POINT_LAYERS.has(layer)) {
      ok = declared;
    } else if (layer === "street") {
      ok = declared && map.streets !== undefined;
    } else if (layer === "elevation") {
      ok = declared && map.dem !== NO_DEM;
    } else {
      const file = LAYER_FILE_LAYERS[layer];
      ok = file !== undefined && declared &&
        (state === "alwaysNull" || map.layers[file] !== undefined);
    }
    if (ok) out.add(layer);
  }
  return out;
}

/** Builds a `GeoMap` from a decoded bundle and its extras. */
export function buildGeoMap(
  bundle: AnswerMap["bundle"],
  extras: MapExtras,
  bytes: number,
): GeoMap {
  const map: ConditionMap = {
    bundle,
    layers: extras.layers,
    ...(extras.streets === undefined ? {} : { streets: extras.streets }),
    dem: extras.dem ?? NO_DEM,
  };
  return {
    mapVersionId: bundle.mapVersionId,
    geoAlgoVersion: bundle.geoAlgoVersion,
    map,
    prepared: prepareAnswerMap(map),
    layers: availableLayers(map),
    bytes,
  };
}

/** A hold on a loaded version. Release it when the game no longer needs it. */
export interface MapLease {
  readonly map: GeoMap;
  release(): void;
}

export interface GeoMapsOptions {
  store: BlobStore;
  /** Budget for versions no game holds. Held versions are never evicted. */
  maxBytes?: number;
  extras?: ExtrasLoader;
  logger?: Logger;
}

interface Entry {
  map: GeoMap;
  refs: number;
  /** Last use order. Higher is more recent. */
  used: number;
}

const MANIFEST_SUFFIX = ".manifest.json";

export class GeoMaps {
  readonly #store: BlobStore;
  readonly #maxBytes: number;
  readonly #extras: ExtrasLoader;
  readonly #logger: Logger | undefined;
  readonly #entries = new Map<string, Entry>();
  readonly #loading = new Map<string, Promise<GeoMap>>();
  #tick = 0;

  constructor(options: GeoMapsOptions) {
    this.#store = options.store;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#extras = options.extras ?? storeExtras;
    this.#logger = options.logger;
  }

  /** Bytes held by loaded versions. */
  get bytes(): number {
    let total = 0;
    for (const e of this.#entries.values()) total += e.map.bytes;
    return total;
  }

  /** Ids of the loaded versions, least recently used first. */
  loaded(): string[] {
    return [...this.#entries].sort((a, b) => a[1].used - b[1].used)
      .map(([id]) => id);
  }

  /** The version, loaded on demand and held until the lease is released. */
  async acquire(mapVersionId: string): Promise<MapLease> {
    let entry = this.#entries.get(mapVersionId);
    if (entry === undefined) {
      let pending = this.#loading.get(mapVersionId);
      if (pending === undefined) {
        pending = this.#load(mapVersionId).finally(() => {
          this.#loading.delete(mapVersionId);
        });
        this.#loading.set(mapVersionId, pending);
      }
      const map = await pending;
      entry = this.#entries.get(mapVersionId);
      if (entry === undefined) {
        entry = { map, refs: 0, used: 0 };
        this.#entries.set(mapVersionId, entry);
      }
    }
    entry.refs++;
    entry.used = ++this.#tick;
    this.#evict();
    let released = false;
    const held = entry;
    return {
      map: held.map,
      release: () => {
        if (released) return;
        released = true;
        held.refs--;
        held.used = ++this.#tick;
        this.#evict();
      },
    };
  }

  #evict(): void {
    let total = this.bytes;
    if (total <= this.#maxBytes) return;
    const idle = [...this.#entries].filter(([, e]) => e.refs === 0)
      .sort((a, b) => a[1].used - b[1].used);
    for (const [id, e] of idle) {
      if (total <= this.#maxBytes) break;
      this.#entries.delete(id);
      total -= e.map.bytes;
      this.#logger?.info("geo.map.evicted", {
        mapVersionId: id,
        bytes: e.map.bytes,
      });
    }
  }

  async #load(mapVersionId: string): Promise<GeoMap> {
    try {
      const map = await this.#read(mapVersionId);
      this.#logger?.info("geo.map.loaded", {
        mapVersionId,
        bytes: map.bytes,
      });
      return map;
    } catch (error) {
      this.#logger?.warn("geo.map.load_failed", {
        mapVersionId,
        errorName: error instanceof Error ? error.name : "unknown",
        errorCode: error instanceof GeoMapError
          ? error.code
          : (error as { code?: string }).code,
      });
      throw error;
    }
  }

  async #read(mapVersionId: string): Promise<GeoMap> {
    if (!MapVersionId.safeParse(mapVersionId).success) {
      throw new GeoMapError("geo.map_not_found", "not a map version id");
    }
    const manifest = await this.#manifest(mapVersionId);
    const entry = manifest.files.find((f) => f.role === "bundle");
    if (entry === undefined || entry.status !== "present") {
      throw new GeoMapError("geo.map_invalid", "manifest has no bundle");
    }
    const blob = await this.#store.get(entry.path);
    if (blob === null) {
      throw new GeoMapError("geo.map_invalid", "bundle file is missing");
    }
    let bundle;
    try {
      bundle = await readBundle(blob.bytes, { manifest });
    } catch (error) {
      throw new GeoMapError("geo.map_invalid", "bundle is unreadable", error);
    }
    const extras = await this.#extras(manifest, this.#store);
    let stored = 0;
    for (const f of manifest.files) {
      if (f.status === "present" && f.part === "gameData") stored += f.bytes;
    }
    return buildGeoMap(bundle, extras, stored * MEMORY_FACTOR);
  }

  async #manifest(mapVersionId: string): Promise<MapManifest> {
    const keys = await this.#store.list(`maps/pm/${mapVersionId}/`);
    const key = keys.find((k) => k.key.endsWith(MANIFEST_SUFFIX));
    if (key === undefined) {
      throw new GeoMapError("geo.map_not_found", "no manifest for the version");
    }
    const blob = await this.#store.get(key.key);
    if (blob === null) {
      throw new GeoMapError("geo.map_not_found", "no manifest for the version");
    }
    const sha = key.key.slice(
      key.key.lastIndexOf("/") + 1,
      -MANIFEST_SUFFIX.length,
    );
    if (sha !== await sha256Hex(blob.bytes)) {
      throw new GeoMapError("geo.map_invalid", "manifest hash mismatch");
    }
    let manifest: MapManifest;
    try {
      manifest = parseMapManifest(
        JSON.parse(new TextDecoder().decode(blob.bytes)),
      );
    } catch (error) {
      throw new GeoMapError("geo.map_invalid", "manifest is invalid", error);
    }
    if (manifest.mapVersionId !== mapVersionId) {
      throw new GeoMapError(
        "geo.map_invalid",
        "manifest is for another version",
      );
    }
    return manifest;
  }
}
