// Read-only admin routes for one game (05 §6.6): the stored event log, the
// state the server holds, the seed commitment and reveal, and the geo replay
// check. The admin CLI refolds the log with `@jetlag/rules` and compares. Each
// call is written to `admin_audit`; payloads never are.
import { zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";

const zGameId = z.string().min(1).max(64);

/** JSON as the server stores it. Temporal values are `$instant`-style objects. */
export type AdminJson =
  | null
  | boolean
  | number
  | string
  | readonly AdminJson[]
  | { readonly [key: string]: AdminJson };
export const zAdminJson: z.ZodType<AdminJson> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(zAdminJson),
    z.record(z.string(), zAdminJson),
  ])
);

export const zAdminGame = z.object({
  gameId: z.string(),
  rulesVersion: z.string(),
  geoEngineVersion: z.string(),
  contentVersion: z.string(),
  /** From the `games` row. The `GameStarted` event carries the same value. */
  seedCommitment: z.string(),
  startedAt: zInstant,
  endedAt: zInstant.nullable(),
  lastSeq: z.number().int().min(0),
  /** The rules machine that folds this game's events, such as `game`. */
  machine: z.string(),
  stateSchemaVersion: z.number().int(),
  eventSchemaVersion: z.number().int(),
  /** State of the game before its first event, in the storage encoding. */
  initialState: zAdminJson,
}).strict();
export type AdminGame = z.infer<typeof zAdminGame>;
/** As it arrives over HTTP: instants are strings. */
export type AdminGameWire = z.input<typeof zAdminGame>;

export const zAdminEvent = z.object({
  seq: z.number().int().min(1),
  type: z.string(),
  schemaVersion: z.number().int(),
  at: zInstant,
  receivedAt: zInstant.optional(),
  actorUserId: z.string().optional(),
  requestId: z.string().optional(),
  /** The stored envelope: actor, visibility, run and payload. */
  payload: zAdminJson,
}).strict();
export type AdminEvent = z.infer<typeof zAdminEvent>;
/** As it arrives over HTTP: instants are strings. */
export type AdminEventWire = z.input<typeof zAdminEvent>;

export const zAdminEventPage = z.object({
  items: z.array(zAdminEvent),
  nextCursor: z.string().nullable(),
}).strict();
export type AdminEventPage = z.infer<typeof zAdminEventPage>;
/** As it arrives over HTTP: instants are strings. */
export type AdminEventPageWire = z.input<typeof zAdminEventPage>;

export const zAdminState = z.object({
  /** The state is the fold of events 1 to `seq`. */
  seq: z.number().int().min(0),
  /** `live` is the running actor, `stored` a fold of snapshot and log. */
  source: z.enum(["live", "stored"]),
  state: zAdminJson,
}).strict();
export type AdminState = z.infer<typeof zAdminState>;
/** As it arrives over HTTP: instants are strings. */
export type AdminStateWire = z.input<typeof zAdminState>;

export const zAdminSeed = z.object({
  commitment: z.string(),
  /** Lowercase hex, 32 bytes. Only for a game that has ended. */
  seed: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type AdminSeed = z.infer<typeof zAdminSeed>;
/** As it arrives over HTTP: instants are strings. */
export type AdminSeedWire = z.input<typeof zAdminSeed>;

export const zGeoMismatch = z.object({
  id: z.number().int(),
  kind: z.enum(["answer", "conditions"]),
  subject: z.string(),
  at: zInstant,
  mapVersionId: z.string(),
  geoAlgoVersion: z.string(),
  engineVersion: z.string(),
}).strict();

export const zGeoReport = z.object({
  checked: z.number().int(),
  mismatches: z.array(zGeoMismatch),
  /** Engine version of this server. Entries from other versions can differ legitimately. */
  engineVersion: z.string(),
}).strict();
export type GeoReport = z.infer<typeof zGeoReport>;
/** As it arrives over HTTP: instants are strings. */
export type GeoReportWire = z.input<typeof zGeoReport>;

const gameInput = z.object({ gameId: zGameId });

export const adminGameRoutes = {
  get: route({
    method: "GET",
    path: "/admin/games/{gameId}",
    summary: "Facts about one game for replay",
    tags: ["admin"],
    policy: { kind: "admin", scope: "games" },
    secretOutput: true,
    input: gameInput,
    output: zAdminGame,
    errors: problemErrors("admin.game_not_found", "server.unavailable"),
  }),
  events: route({
    method: "GET",
    path: "/admin/games/{gameId}/events",
    summary: "The stored event log, oldest first",
    tags: ["admin"],
    policy: { kind: "admin", scope: "games" },
    secretOutput: true,
    input: gameInput.extend({
      /** The last `seq` already read. */
      cursor: z.string().regex(/^\d{1,12}$/).optional(),
      limit: z.coerce.number().int().min(1).max(1000).default(500),
    }),
    output: zAdminEventPage,
    errors: problemErrors("admin.game_not_found", "server.unavailable"),
  }),
  state: route({
    method: "GET",
    path: "/admin/games/{gameId}/state",
    summary: "The state the server holds for a game",
    tags: ["admin"],
    policy: { kind: "admin", scope: "games" },
    secretOutput: true,
    input: gameInput,
    output: zAdminState,
    errors: problemErrors("admin.game_not_found", "server.unavailable"),
  }),
  seed: route({
    method: "GET",
    path: "/admin/games/{gameId}/seed",
    summary: "The revealed RNG seed of a game that has ended",
    tags: ["admin"],
    policy: { kind: "admin", scope: "games" },
    secretOutput: true,
    input: gameInput,
    output: zAdminSeed,
    errors: problemErrors(
      "admin.game_not_found",
      "admin.game_not_ended",
      "admin.seed_unavailable",
      "server.unavailable",
    ),
  }),
  geo: route({
    method: "GET",
    path: "/admin/games/{gameId}/geo-check",
    summary: "Recompute the logged geo answers and compare them",
    tags: ["admin"],
    policy: { kind: "admin", scope: "games" },
    input: gameInput,
    output: zGeoReport,
    errors: problemErrors(
      "admin.game_not_found",
      "admin.geo_unavailable",
      "server.unavailable",
    ),
  }),
};
