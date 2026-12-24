// Test harness for rooms: real storage, the real lifecycle runtime, the room
// service and the HTTP app, with bearer tokens `tok-<name>` for users
// `usr_<name>`.
import type { DatabaseSync } from "node:sqlite";
import type { Authenticator } from "../api/context.ts";
import { EntitlementService, insertEntitlement } from "../auth/entitlements.ts";
import { openStorage, type Storage } from "../db/mod.ts";
import { instantToDb } from "../db/time.ts";
import { gameDefinition, GameRuntime, SimTime } from "../game/mod.ts";
import { Logger } from "../log.ts";
import { StreamCatchup } from "../realtime/catchup.ts";
import { runtimeDirectory } from "../realtime/directory.ts";
import { StreamStore } from "../realtime/streams.ts";
import { type App, createApp } from "../server.ts";
import { gameConfigOf, runtimeStarter } from "./game.ts";
import { RoomService, type RoomServiceOptions } from "./service.ts";

export const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
export const SECRET = "room-test-secret-0123456789abcdef0123";
export const ZONE = "Europe/Zurich";
export const MAP = "mpv_1";

export const NAMES = ["ada", "bo", "cy", "di", "eve", "fay"] as const;
export type Name = (typeof NAMES)[number];
export const userId = (name: string) => `usr_${name}`;

/** A valid settings body. Day 1 starts the next morning in Zurich. */
export function settingsBody(
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: "Zurich weekend",
    mapVersionId: MAP,
    size: "M",
    units: "metric",
    timeZone: ZONE,
    schedule: {
      days: [{
        startsAt: "2026-12-24T09:00:00+01:00[Europe/Zurich]",
        endsAt: "2026-12-24T21:00:00+01:00[Europe/Zurich]",
      }],
      hardOutAt: null,
      hardOutRunPolicy: "score_as_found",
    },
    ...over,
  };
}

export function seedMapVersion(
  db: DatabaseSync,
  owner: string,
  id = MAP,
  status = "ready",
  visibility = "private",
): void {
  db.prepare(
    `INSERT OR IGNORE INTO player_maps (id, owner_user_id, title, visibility, created_at)
     VALUES (?, ?, 'Zurich', ?, ?)`,
  ).run(`map_${id}`, owner, visibility, instantToDb(T0));
  db.prepare(
    `INSERT INTO player_map_versions (id, map_id, version, definition_json, status)
     VALUES (?, ?, 1, '{}', ?)`,
  ).run(id, `map_${id}`, status);
}

export interface Reply {
  status: number;
  // deno-lint-ignore no-explicit-any
  body: any;
}

export interface RoomHarness {
  storage: Storage;
  sim: SimTime;
  runtime: GameRuntime<never, never, never>;
  rooms: RoomService;
  entitlements: EntitlementService;
  catchup: StreamCatchup;
  app: App;
  /** Every response body so far, with who got it. The canary tests search it. */
  transcript: { user: string | null; label: string; text: string }[];
  /** One request as `name`. Writes get a fresh idempotency key. */
  call(
    name: string | null,
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  /** Everything the tests need after `call`, as the readiness report of a ready device. */
  stop(): Promise<void>;
}

let keys = 0;
const nextKey = () =>
  `01924f4e-0000-7000-8000-${String(++keys).padStart(12, "0")}`;

export const goodReport = (mapVersionId = MAP) => ({
  client: "native",
  notifications: "granted",
  location: "precise",
  appVersionSupported: true,
  offlinePack: "ready",
  offlinePackMapVersionId: mapVersionId,
  bundleMapVersionId: mapVersionId,
});

export async function roomHarness(
  options: {
    /** Users with the base game. Default: everyone. */
    base?: readonly Name[];
    expansion?: readonly Name[];
    room?: Partial<RoomServiceOptions>;
  } = {},
): Promise<RoomHarness> {
  const storage = openStorage(":memory:");
  const sim = new SimTime(T0);
  const db = storage.main;
  for (const name of NAMES) {
    db.prepare(
      `INSERT INTO users (id, display_name, locale, default_units, created_at, verified_at)
       VALUES (?, ?, 'en', 'metric', ?, ?)`,
    ).run(userId(name), name.toUpperCase(), instantToDb(T0), instantToDb(T0));
  }
  for (const name of options.base ?? NAMES) {
    insertEntitlement(db, userId(name), "base", "admin", T0);
  }
  for (const name of options.expansion ?? []) {
    insertEntitlement(db, userId(name), "exp1", "admin", T0);
  }
  seedMapVersion(db, userId("ada"));

  const entitlements = new EntitlementService({ db, clock: sim.clock });
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition: gameDefinition(gameConfigOf(db)),
  });
  await runtime.start();
  const rooms = new RoomService({
    db,
    clock: sim.clock,
    secret: SECRET,
    linkOrigin: "https://app.test",
    entitlements,
    games: runtimeStarter(runtime),
    ...options.room,
  });
  const streams = new StreamStore(db);
  const catchup = new StreamCatchup({
    games: runtimeDirectory(runtime, (state) => state),
    members: rooms,
    streams,
  });
  const authenticator: Authenticator = {
    authenticate(request) {
      const token = request.headers.get("authorization")?.slice(7);
      if (token === undefined || !token.startsWith("tok-")) {
        return Promise.resolve(null);
      }
      const id = `usr_${token.slice(4)}`;
      return Promise.resolve({
        kind: "user",
        userId: id,
        sessionId: `ses_${id}`,
        deviceId: null,
        emailVerified: true,
        entitlements: entitlements.products(id),
        adminScopes: [],
        sessionScope: "user",
        strongAuthAt: null,
      });
    },
  };
  const app = createApp({
    logger: new Logger({ clock: sim.clock, sink: () => {} }),
    api: { clock: sim.clock, authenticator, rooms },
  });
  const transcript: RoomHarness["transcript"] = [];
  return {
    storage,
    sim,
    transcript,
    runtime: runtime as unknown as GameRuntime<never, never, never>,
    rooms,
    entitlements,
    catchup,
    app,
    async call(name, method, path, body, headers = {}) {
      const request = new Request(`http://localhost${path}`, {
        method,
        headers: {
          ...(name === null ? {} : { authorization: `Bearer tok-${name}` }),
          ...(method === "GET" ? {} : {
            "idempotency-key": nextKey(),
            "content-type": "application/json",
          }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const response = await app.handler(request, {
        remoteAddr: { hostname: "203.0.113.7" },
      });
      const text = await response.text();
      transcript.push({ user: name, label: `${method} ${path}`, text });
      return {
        status: response.status,
        body: text === "" ? null : JSON.parse(text),
      };
    },
    async stop() {
      await runtime.stop();
      storage.close();
    },
  };
}

/**
 * A room as `ada`, with `bo`, `cy` and `di` joined through an invite, two
 * teams, everybody ready: ada and bo against cy and di.
 */
export async function readyRoom(h: RoomHarness): Promise<{
  roomId: string;
  teamA: string;
  teamB: string;
}> {
  const created = await h.call("ada", "POST", "/v1/rooms", settingsBody());
  if (created.status !== 200) throw new Error(JSON.stringify(created));
  const roomId = created.body.id as string;
  const invite = await h.call("ada", "POST", `/v1/rooms/${roomId}/invites`, {});
  const a = await h.call("ada", "POST", `/v1/rooms/${roomId}/teams`, {
    name: "Reds",
    color: "#cc0000",
  });
  const b = await h.call("ada", "POST", `/v1/rooms/${roomId}/teams`, {
    name: "Blues",
    color: "blue",
  });
  for (const name of ["bo", "cy", "di"]) {
    const joined = await h.call(
      name,
      "POST",
      `/v1/invites/${invite.body.token}/accept`,
    );
    if (joined.status !== 200) throw new Error(JSON.stringify(joined));
  }
  const place: [string, string][] = [
    ["ada", a.body.id],
    ["bo", a.body.id],
    ["cy", b.body.id],
    ["di", b.body.id],
  ];
  for (const [name, team] of place) {
    await h.call(
      "ada",
      "PUT",
      `/v1/rooms/${roomId}/members/${userId(name)}`,
      { teamId: team },
    );
  }
  for (const [name] of place) {
    const r = await h.call(name, "PUT", `/v1/rooms/${roomId}/readiness`, {
      ready: true,
      report: goodReport(),
    });
    if (r.status !== 200) throw new Error(JSON.stringify(r));
  }
  return { roomId, teamA: a.body.id, teamB: b.body.id };
}
