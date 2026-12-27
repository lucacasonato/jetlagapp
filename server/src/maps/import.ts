// Importing a prebuilt map bundle as a published public map (SRV-21). Stacks
// that have no map pipeline or editor yet (staging) get their first playable
// map this way: an admin sends the files of a built map, such as the Monaco
// fixture, and the server checks them against the manifest, puts them in the
// maps bucket under the layout the pipeline uses, and publishes the version
// through the map library.
//
// The map has a fixed id (`map_fixture_<name>`) and the version is the one
// the manifest names, so repeating an import changes nothing: the same
// content is the same version. Changed content becomes the next version.
// Every call is written to `admin_audit`.
import type { DatabaseSync } from "node:sqlite";
import type {
  ImportFixtureInput,
  ImportFixtureReport,
  ProblemCode,
} from "@jetlag/api";
import { readBundle } from "@jetlag/geo";
import {
  type MapBundle,
  type MapManifest,
  parseMapManifest,
  sha256Hex,
  validationReport,
} from "@jetlag/geo/format";
import type { BuildSummary } from "@jetlag/maps-protocol";
import type { Clock } from "@jetlag/time";
import { adminAudit, adminIdOf } from "../auth/audit.ts";
import { normalizeEmail } from "../auth/email.ts";
import type { BlobStore } from "../drivers/blob.ts";
import type { Logger } from "../log.ts";
import { diffVersions, factsOf, loadVersion, type MapDiff } from "./facts.ts";
import type { MapLibrary } from "./library.ts";

/** The bytes of a base64 string, or `null` if it is not base64. */
function base64ToBytes(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** A refusal of the import, which the route turns into a problem. */
export class AdminImportError extends Error {
  constructor(
    readonly code: Extract<
      ProblemCode,
      | "admin.production_refused"
      | "admin.import_unavailable"
      | "admin.import_invalid"
      | "admin.owner_invalid"
      | "admin.import_conflict"
    >,
  ) {
    super(code);
    this.name = "AdminImportError";
  }
}

export interface MapImporterOptions {
  db: DatabaseSync;
  clock: Clock;
  library: MapLibrary;
  /** The maps bucket. */
  store: BlobStore;
  logger?: Logger;
  /** `APP_ENV=production`: an import then needs `allowProduction`. */
  production?: boolean;
}

/** The map id of a fixture. */
export const fixtureMapId = (fixture: string): string =>
  `map_fixture_${fixture}`;

const titleOf = (fixture: string): string =>
  fixture.charAt(0).toUpperCase() + fixture.slice(1).replaceAll("-", " ");

export class MapImporter {
  readonly #options: MapImporterOptions;

  constructor(options: MapImporterOptions) {
    this.#options = options;
  }

  /** The `admin_users` id of a user, or `null` when they are no active admin. */
  adminId(userId: string): string | null {
    return adminIdOf(this.#options.db, userId);
  }

  async importFixture(
    adminId: string,
    callerUserId: string,
    input: ImportFixtureInput,
  ): Promise<ImportFixtureReport> {
    const { db, clock, library, store } = this.#options;
    const production = this.#options.production === true;
    const audit = (
      kind: string,
      details: Record<string, string | number | boolean>,
    ) => adminAudit(db, clock.now(), { adminId, kind, details });
    const { fixture, dryRun } = input;
    if (production && !input.allowProduction) {
      audit("maps.import_refused", { fixture, dryRun });
      throw new AdminImportError("admin.production_refused");
    }

    const loaded = await this.#read(input);
    const { manifest, bundle } = loaded;
    const versionId = manifest.mapVersionId;
    const manifestPath =
      `maps/pm/${versionId}/${loaded.manifestSha256}.manifest.json`;
    const report = validationReport(bundle.validation);
    if (report.blocksPublishing) {
      throw new AdminImportError("admin.import_invalid");
    }

    // Who owns the map, and whether the map and the version fit.
    const requested = input.owner === undefined
      ? null
      : this.#ownerOf(input.owner);
    const mapId = fixtureMapId(fixture);
    const map = library.find(mapId);
    if (map !== null && requested !== null && map.ownerId !== requested) {
      throw new AdminImportError("admin.import_conflict");
    }
    const ownerId = map?.ownerId ?? requested ?? callerUserId;
    const existing = library.version(versionId);
    if (existing !== null) {
      // The same id must be the same content, in this map.
      if (
        existing.mapId !== mapId || existing.lifecycle === "preview" ||
        existing.manifestSha256 !== loaded.manifestSha256
      ) {
        throw new AdminImportError("admin.import_conflict");
      }
    }

    // The files first: a version row never points at files that are missing.
    const uploads: { key: string; bytes: Uint8Array; contentType?: string }[] =
      [{
        key: manifestPath,
        bytes: loaded.manifestBytes,
        contentType: "application/json",
      }];
    for (const file of manifest.files) {
      if (file.status !== "present") continue;
      uploads.push({ key: file.path, bytes: loaded.files.get(file.path)! });
    }
    let uploaded = 0;
    let present = 0;
    let bytes = 0;
    for (const upload of uploads) {
      bytes += upload.bytes.byteLength;
      // Keys are content-addressed: a key that is there holds these bytes.
      const head = await store.head(upload.key);
      if (head !== null && head.size === upload.bytes.byteLength) {
        present++;
        continue;
      }
      uploaded++;
      if (dryRun) continue;
      await store.put(
        upload.key,
        upload.bytes,
        upload.contentType === undefined
          ? {}
          : { contentType: upload.contentType },
      );
    }

    let outcome: ImportFixtureReport["outcome"] = "unchanged";
    let number = existing?.number ??
      (library.lastPublished(mapId)?.number ?? 0) + 1;
    if (existing === null) {
      outcome = map === null ? "created" : "new_version";
      if (!dryRun) {
        if (map === null) {
          library.create(ownerId, {
            title: input.title ?? titleOf(fixture),
            description: `Imported from the ${fixture} fixture.`,
            visibility: "public",
          }, { id: mapId });
        }
        const summary: BuildSummary = {
          mapVersionId: versionId as BuildSummary["mapVersionId"],
          manifestPath,
          manifestSha256: loaded.manifestSha256,
          cached: false,
          stationCount: bundle.stats.stationCount,
          gameDataBytes: manifest.sizes.gameDataBytes,
          basemapBytes: manifest.files.reduce(
            (n, f) =>
              f.status === "present" && f.part === "basemap" ? n + f.bytes : n,
            0,
          ),
        };
        const version = library.addPublished(mapId, {
          versionId,
          publishedBy: ownerId,
          changelog: `Imported from the ${fixture} fixture.`,
          summary,
          facts: factsOf({ manifest, bundle }, summary),
          diff: await this.#diff(mapId, bundle),
        });
        number = version.number;
      }
    }

    audit("maps.import", {
      fixture,
      dryRun,
      production,
      outcome,
      mapId,
      versionId,
      uploaded,
      present,
    });
    this.#options.logger?.info("map.imported", {
      mapId,
      versionId,
      outcome,
      dryRun,
      uploaded,
    });
    return {
      fixture,
      dryRun,
      outcome,
      mapId,
      versionId: versionId as ImportFixtureReport["versionId"],
      number,
      ownerId,
      visibility: library.find(mapId)?.visibility ?? "public",
      files: { total: uploads.length, uploaded, present, bytes },
      stationCount: bundle.stats.stationCount,
      warnings: report.warnings,
    };
  }

  /** Decodes the request and checks it: every file against the manifest. */
  async #read(input: ImportFixtureInput): Promise<{
    manifest: MapManifest;
    manifestBytes: Uint8Array;
    manifestSha256: string;
    bundle: MapBundle;
    files: Map<string, Uint8Array>;
  }> {
    const invalid = () => new AdminImportError("admin.import_invalid");
    const manifestBytes = base64ToBytes(input.manifest);
    if (manifestBytes === null) throw invalid();
    let manifest: MapManifest;
    try {
      manifest = parseMapManifest(
        JSON.parse(new TextDecoder().decode(manifestBytes)),
      );
    } catch {
      throw invalid();
    }
    const prefix = `maps/pm/${manifest.mapVersionId}/`;
    const files = new Map<string, Uint8Array>();
    for (const file of input.files) {
      const data = base64ToBytes(file.data);
      if (
        data === null || files.has(file.path) || !file.path.startsWith(prefix)
      ) throw invalid();
      files.set(file.path, data);
    }
    const expected = manifest.files.filter((f) => f.status === "present");
    if (files.size !== expected.length) throw invalid();
    for (const file of expected) {
      const data = files.get(file.path);
      if (
        data === undefined || data.byteLength !== file.bytes ||
        await sha256Hex(data) !== file.sha256
      ) throw invalid();
    }
    const entry = expected.find((f) => f.role === "bundle");
    if (entry === undefined) throw invalid();
    let bundle: MapBundle;
    try {
      bundle = await readBundle(files.get(entry.path)!, { manifest });
    } catch {
      throw invalid();
    }
    return {
      manifest,
      manifestBytes,
      manifestSha256: await sha256Hex(manifestBytes),
      bundle,
      files,
    };
  }

  /** The user id of an active admin with this email address. */
  #ownerOf(email: string): string {
    const row = this.#options.db.prepare(
      `SELECT a.user_id AS id FROM admin_users a
         JOIN user_contacts c ON c.user_id = a.user_id
         JOIN users u ON u.id = a.user_id
        WHERE c.kind = 'email' AND c.value_normalized = ?
          AND c.verified_at IS NOT NULL AND a.disabled_at IS NULL
          AND u.deleted_at IS NULL`,
    ).get(normalizeEmail(email)) as { id: string } | undefined;
    if (row === undefined) throw new AdminImportError("admin.owner_invalid");
    return row.id;
  }

  /** The changes against the map's last version. The version is fine without. */
  async #diff(mapId: string, bundle: MapBundle): Promise<MapDiff | null> {
    const { library, store } = this.#options;
    const previous = library.lastPublished(mapId);
    if (previous === null) return diffVersions(null, { bundle, inputs: {} });
    if (previous.manifestPath === null || previous.manifestSha256 === null) {
      return null;
    }
    try {
      const old = await loadVersion(
        store,
        previous.manifestPath,
        previous.manifestSha256,
      );
      return diffVersions(
        { id: previous.id, bundle: old.bundle, inputs: previous.definition },
        { bundle, inputs: {} },
      );
    } catch {
      return null;
    }
  }
}
