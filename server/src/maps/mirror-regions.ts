// The region of a build from our copy of the OSM planet (02 §2.2.1): every
// border builds from `planet`, and what it downloads is the pieces its frame
// touches, as the mirror's manifest in the maps bucket lists them. Geofabrik's
// index is asked only behind `MAP_REGIONS_GEOFABRIK_FALLBACK`, and only while
// the bucket has no mirror yet.
import {
  MIRROR_FRAME_M,
  MIRROR_REGION,
  MirrorCurrent,
  mirrorKeys,
  PiecesManifest,
  selectPieces,
  widenBox,
} from "@jetlag/maps-protocol";
import type { BlobStore } from "../drivers/blob.ts";
import type { BuildRegion } from "./regions.ts";

type Pair = [number, number];

/** What picks a build's region from its border. */
export interface RegionSource {
  /** Throws when it cannot tell; `undefined` when nothing covers the border. */
  regionFor(
    border: readonly (readonly Pair[])[],
  ): Promise<BuildRegion | undefined>;
}

/** The name the review step shows for the mirror's data. */
export const MIRROR_NAME = "OpenStreetMap";

export interface MirrorRegionOptions {
  /** The maps bucket; keys start with the bucket (`maps/osm/...`). */
  store: BlobStore;
  /** Used while the bucket has no mirror. Unset: such a border fails. */
  fallback?: RegionSource | undefined;
  now?: () => Temporal.Instant;
  /** How long a read manifest is kept. Default 10 minutes. */
  keepFor?: Temporal.Duration;
}

export class MirrorNotReady extends Error {
  constructor() {
    super("the OSM mirror has no current version");
    this.name = "MirrorNotReady";
  }
}

const key = (k: string) => `maps/${k}`;

export class MirrorRegionFinder implements RegionSource {
  readonly #store: BlobStore;
  readonly #fallback: RegionSource | undefined;
  readonly #now: () => Temporal.Instant;
  readonly #keepFor: Temporal.Duration;
  #held:
    | { readAt: Temporal.Instant; manifest: PiecesManifest | undefined }
    | undefined;

  constructor(options: MirrorRegionOptions) {
    this.#store = options.store;
    this.#fallback = options.fallback;
    this.#now = options.now ?? (() => Temporal.Now.instant());
    this.#keepFor = options.keepFor ?? Temporal.Duration.from({ minutes: 10 });
  }

  /** The current manifest, or undefined when the bucket has no mirror. */
  async #manifest(): Promise<PiecesManifest | undefined> {
    const held = this.#held;
    if (
      held !== undefined &&
      Temporal.Instant.compare(this.#now(), held.readAt.add(this.#keepFor)) < 0
    ) return held.manifest;
    const current = await this.#store.get(key(mirrorKeys.current));
    let manifest: PiecesManifest | undefined;
    if (current !== null) {
      const parsed = MirrorCurrent.parse(
        JSON.parse(new TextDecoder().decode(current.bytes)),
      );
      const blob = await this.#store.get(key(parsed.manifest.key));
      if (blob === null) throw new MirrorNotReady();
      manifest = PiecesManifest.parse(
        JSON.parse(new TextDecoder().decode(blob.bytes)),
      );
    }
    this.#held = { readAt: this.#now(), manifest };
    return manifest;
  }

  async regionFor(
    border: readonly (readonly Pair[])[],
  ): Promise<BuildRegion | undefined> {
    const corners = border.flat();
    if (corners.length === 0) return undefined;
    const manifest = await this.#manifest();
    if (manifest === undefined) {
      if (this.#fallback !== undefined) {
        return await this.#fallback.regionFor(border);
      }
      throw new MirrorNotReady();
    }
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const [x, y] of corners) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
    const pieces = selectPieces(
      manifest,
      widenBox([w, s, e, n], MIRROR_FRAME_M),
    );
    // The open sea far from any coast has no pieces: nothing to build from.
    if (pieces.length === 0) return undefined;
    return {
      path: MIRROR_REGION,
      name: MIRROR_NAME,
      bytes: pieces.reduce((sum, p) => sum + p.bytes, 0),
    };
  }
}
