// The real fixture map: Monaco, built end to end by the map pipeline from
// OpenStreetMap, a GTFS feed, a DEM and a basemap extract, then curated.
// Its files are committed in `packages/fixtures/maps/monaco` under their
// content-addressed names, and this loader checks every one of them against
// the manifest, and the manifest against `MONACO_MANIFEST_SHA256`.
// `maps/monaco/ATTRIBUTION.md` has the sources and licences. See
// `maps/monaco/README.md` for how the map was built and how to rebuild it.
//
// The loader is the same in Deno, Vitest and the gallery. Only the way the
// bytes are read differs: `@jetlag/fixtures/node` reads the directory next to
// this package, and the gallery passes a `reader` that fetches the files
// through Vite (`apps/gallery/src/fixture-map.ts`).
import {
  type AnswerMap,
  buildMapIndex,
  type MapExtras,
  type MapIndex,
  readBundle,
  readMapExtras,
} from "@jetlag/geo";
import {
  type MapBundle,
  type MapManifest,
  parseMapManifest,
  sha256Hex,
} from "@jetlag/geo/format";

export type RealMapName = "monaco";

/** SHA-256 of each real map's manifest file. Changing the map changes this. */
export const REAL_MAP_PINS: Readonly<Record<RealMapName, string>> = {
  monaco: "f95ad07d072c2949f5cb97a7ee2a04d75fe92112f8aae0b38adb212a2da086b8",
};

/** Reads one file of the map directory by name (`{sha256}.manifest.json`). */
export type RealMapReader = (name: string) => Promise<Uint8Array>;

export type RealFixtureMap = {
  readonly name: RealMapName;
  readonly manifest: MapManifest;
  /** SHA-256 of the manifest file: the pin. */
  readonly manifestSha256: string;
  /** The bundle file as it goes over the wire (gzip). */
  readonly bundleBytes: Uint8Array;
  readonly bundle: MapBundle;
  readonly index: MapIndex;
  /** Layer files, streets and DEM as read by the geo engine. */
  readonly extras: MapExtras;
  /** What `computeAnswer` takes. */
  readonly answerMap: AnswerMap;
  /** Every present file by manifest path, for publishing to a store. */
  readonly files: ReadonlyMap<string, Uint8Array>;
};

const base = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Loads a real fixture map (default: Monaco) from the files `reader` serves.
 * Throws when the manifest or a file does not match its hash. Deno, Node and
 * Vitest use `loadRealMapFromDisk` from `@jetlag/fixtures/node`.
 */
export function loadRealMap(
  options: { name?: RealMapName; reader: RealMapReader },
): Promise<RealFixtureMap> {
  return read(options.name ?? "monaco", options.reader);
}

async function read(
  name: RealMapName,
  reader: RealMapReader,
): Promise<RealFixtureMap> {
  const pin = REAL_MAP_PINS[name];
  const manifestName = `${pin}.manifest.json`;
  const manifestBytes = await reader(manifestName);
  if (await sha256Hex(manifestBytes) !== pin) {
    throw new Error(`${manifestName} does not match its pin`);
  }
  const manifest = parseMapManifest(
    JSON.parse(new TextDecoder().decode(manifestBytes)),
  );

  const files = new Map<string, Uint8Array>();
  const source = async (path: string) => {
    const bytes = await reader(base(path));
    files.set(path, bytes);
    return bytes;
  };
  const entry = manifest.files.find((f) => f.role === "bundle");
  if (entry === undefined || entry.status !== "present") {
    throw new Error("manifest has no bundle");
  }
  const bundleBytes = await source(entry.path);
  const bundle = await readBundle(bundleBytes, { manifest });
  // Verifies every layer, street and DEM file against the manifest.
  const extras = await readMapExtras(manifest, source);
  // The basemap is not read here, but it is part of the pinned map.
  for (const file of manifest.files) {
    if (file.status === "present" && !files.has(file.path)) {
      const bytes = await source(file.path);
      if (await sha256Hex(bytes) !== file.sha256) {
        throw new Error(`${file.id} does not match the manifest`);
      }
    }
  }
  const dem = extras.dem;
  if (dem === undefined) throw new Error("the map has no DEM");
  return {
    name,
    manifest,
    manifestSha256: pin,
    bundleBytes,
    bundle,
    index: buildMapIndex(bundle),
    extras,
    answerMap: {
      bundle,
      layers: extras.layers,
      ...(extras.streets === undefined ? {} : { streets: extras.streets }),
      dem,
    },
    files,
  };
}
