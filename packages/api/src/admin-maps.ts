// Admin routes for maps (SRV-21). One imports a prebuilt map bundle, such as
// the Monaco fixture, as a published public map. It is for stacks that have
// no map pipeline or editor yet. The caller sends the files: the server image
// does not carry the fixtures. Each call is written to `admin_audit`.
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zMapId, zMapVersionId } from "./maps.ts";

/** Names a fixture, such as `monaco`. It also names the map: `map_fixture_<name>`. */
export const zFixtureName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/** At most this many bytes of base64 in one file of an import. */
export const MAX_IMPORT_BYTES = 24 * 1024 * 1024;

export const zImportFixtureRequest = z.object({
  fixture: zFixtureName,
  /** Title of the map when it is created. Defaults to the capitalised fixture name. */
  title: z.string().trim().min(1).max(120).optional(),
  /**
   * The email address of an admin who owns the map. Defaults to the caller. A
   * map that exists already keeps its owner, and a different one is refused.
   */
  owner: z.string().max(254).optional(),
  /** Check everything and say what would happen, change nothing. */
  dryRun: z.boolean(),
  /** Needed on a production server. Staging and local never need it. */
  allowProduction: z.boolean().default(false),
  /** The manifest file (`{sha256}.manifest.json`) as base64. */
  manifest: z.string().min(1).max(MAX_IMPORT_BYTES),
  /** Every present file of the manifest, by its manifest path. */
  files: z.array(
    z.object({
      path: z.string().min(1).max(512),
      /** The file as base64. */
      data: z.string().max(MAX_IMPORT_BYTES),
    }).strict(),
  ).min(1).max(256),
}).strict();
export type ImportFixtureRequest = z.input<typeof zImportFixtureRequest>;
/** The request after defaults are applied, as the server reads it. */
export type ImportFixtureInput = z.output<typeof zImportFixtureRequest>;

export const zImportFixtureReport = z.object({
  fixture: zFixtureName,
  dryRun: z.boolean(),
  /**
   * `created`: a new map with its first version. `new_version`: the map
   * existed, and this content is its next version. `unchanged`: this version
   * is already published in the map, so no row changed.
   */
  outcome: z.enum(["created", "new_version", "unchanged"]),
  mapId: zMapId,
  versionId: zMapVersionId,
  /** Number of the version in the map. */
  number: z.number().int().min(1),
  ownerId: z.string(),
  visibility: z.enum(["private", "unlisted", "public"]),
  files: z.object({
    /** Files in the manifest, with the manifest itself. */
    total: z.number().int().min(0),
    /** Files this call put in the bucket (those it would, for a dry run). */
    uploaded: z.number().int().min(0),
    /** Files that were there already. */
    present: z.number().int().min(0),
    bytes: z.number().int().min(0),
  }).strict(),
  stationCount: z.number().int().min(0),
  /** Warnings of the bundle's validation report. They do not block an import. */
  warnings: z.number().int().min(0),
}).strict();
export type ImportFixtureReport = z.infer<typeof zImportFixtureReport>;

export const adminMapRoutes = {
  importFixture: route({
    method: "POST",
    path: "/admin/maps/import-fixture",
    summary: "Import a prebuilt map bundle as a published public map",
    tags: ["admin"],
    policy: { kind: "admin", scope: "maps" },
    input: zImportFixtureRequest,
    output: zImportFixtureReport,
    errors: problemErrors(
      "admin.production_refused",
      "admin.import_unavailable",
      "admin.import_invalid",
      "admin.owner_invalid",
      "admin.import_conflict",
      "server.unavailable",
    ),
  }),
};
