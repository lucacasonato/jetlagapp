// The map authoring services (02 §1.12): maps and versions, drafts, builds and
// publishing, sandbox rooms.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import type { BlobStore } from "../drivers/blob.ts";
import type { Logger } from "../log.ts";
import {
  type BuildProgress,
  MapAuthoring,
  type SandboxRooms,
} from "./authoring.ts";
import type { MapBuilds } from "./builds.ts";
import { MapAccessSigner } from "./access.ts";
import { collectBlobs } from "./blobs.ts";
import { MapCuration } from "./curation.ts";
import { DraftStore } from "./drafts.ts";
import { MapImporter } from "./import.ts";
import { MapLibrary } from "./library.ts";
import type { PlaceSearch } from "./places.ts";
import type { RegionSource } from "./mirror-regions.ts";

export * from "./access.ts";
export * from "./authoring.ts";
export * from "./blobs.ts";
export * from "./builds.ts";
export * from "./curation.ts";
export * from "./draft-doc.ts";
export * from "./drafts.ts";
export * from "./errors.ts";
export * from "./facts.ts";
export * from "./import.ts";
export * from "./library.ts";
export * from "./patch.ts";
export * from "./places.ts";
export * from "./regions.ts";

export interface Maps {
  library: MapLibrary;
  drafts: DraftStore;
  /** Review queues, decisions and category definitions. The queues need the maps bucket. */
  curation: MapCuration;
  /** Signed URLs for a version's files. Needs a maps bucket that can sign. */
  access?: MapAccessSigner;
  /** Imports a prebuilt map bundle (SRV-21). Needs the maps bucket. */
  importer?: MapImporter;
  /** Needs the map pipeline and the maps bucket. Without them the build, publish and sandbox routes answer 503. */
  authoring?: MapAuthoring;
  /** The border step's place search (02 §1.3). Without it the route answers 503. */
  places?: PlaceSearch;
  /** Deletes expired sandbox rooms and previews, and collects old versions. */
  sweep(): { sandboxes: number; versions: number };
  /** Deletes the bucket files of versions that are gone, after their wait. Needs the maps bucket. */
  collectBlobs?(): Promise<number>;
}

export function createMaps(options: {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger;
  builds?: MapBuilds;
  store?: BlobStore;
  /** Creates sandbox rooms. Needed with `builds` and `store`. */
  rooms?: SandboxRooms;
  /** `APP_ENV=production`: importing a map then needs `allowProduction`. */
  production?: boolean;
  /** The relay of `map.build.progress` to the author. */
  progress?: (userId: string, progress: BuildProgress) => void;
  /** The place search of the border step. */
  places?: PlaceSearch;
  /** Picks a build's region from its border (our OSM mirror). */
  regions?: RegionSource;
  /** The pipeline's extract cap, for the review step's warning. */
  extractCapBytes?: number;
  newId?: () => string;
}): Maps {
  const { db, clock } = options;
  const drafts = new DraftStore({ db, clock });
  const library = new MapLibrary({
    db,
    clock,
    drafts,
    ...(options.newId === undefined ? {} : { newId: options.newId }),
  });
  const authoring = options.builds !== undefined &&
      options.store !== undefined && options.rooms !== undefined
    ? new MapAuthoring({
      db,
      clock,
      library,
      drafts,
      builds: options.builds,
      store: options.store,
      rooms: options.rooms,
      ...(options.progress === undefined ? {} : { progress: options.progress }),
      ...(options.regions === undefined ? {} : { regions: options.regions }),
      ...(options.extractCapBytes === undefined
        ? {}
        : { extractCapBytes: options.extractCapBytes }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    })
    : undefined;
  const curation = new MapCuration({
    db,
    clock,
    library,
    drafts,
    ...(options.store === undefined ? {} : { store: options.store }),
    regionFromBorder: options.regions !== undefined,
  });
  return {
    library,
    drafts,
    curation,
    ...(options.store === undefined
      ? {}
      : { access: new MapAccessSigner({ store: options.store, clock }) }),
    ...(options.store === undefined ? {} : {
      importer: new MapImporter({
        db,
        clock,
        library,
        store: options.store,
        production: options.production === true,
        ...(options.logger === undefined ? {} : { logger: options.logger }),
      }),
    }),
    ...(authoring === undefined ? {} : { authoring }),
    ...(options.places === undefined ? {} : { places: options.places }),
    ...(options.store === undefined ? {} : {
      collectBlobs: () =>
        collectBlobs({
          db,
          clock,
          store: options.store!,
          logger: options.logger,
        }),
    }),
    sweep: () =>
      authoring === undefined
        ? { sandboxes: 0, versions: library.collect().length }
        : authoring.sweep(),
  };
}
