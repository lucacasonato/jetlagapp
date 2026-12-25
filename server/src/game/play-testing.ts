// Test support for games on the whole server: the Monaco fixture map in an
// object store, a client of the HTTP app with real sessions, and a ready room
// of two teams of two.
import { parseMapManifest } from "@jetlag/geo/format";
import { fsReader } from "../../../packages/fixtures/node/real-map.ts";
import { monacoPackSource } from "../../../packages/client/src/geo/cases.ts";
import type { Auth } from "../auth/mod.ts";
import { insertEntitlement } from "../auth/entitlements.ts";
import type { Storage } from "../db/mod.ts";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { seedMapVersion } from "../rooms/testing.ts";
import type { App } from "../server.ts";

export const NAMES = ["ada", "bo", "cy", "di"] as const;
export type Name = (typeof NAMES)[number];

export interface Reply {
  status: number;
  // deno-lint-ignore no-explicit-any
  body: any;
  text: string;
}

let keys = 0;
export const nextKey = (): string =>
  `01924f4e-0000-7000-8000-${String(++keys).padStart(12, "0")}`;

/** The Monaco fixture map as the pipeline publishes it, and its version id. */
export async function monacoStore(): Promise<
  { store: MemoryBlobStore; id: string }
> {
  const source = await monacoPackSource(fsReader("monaco"));
  const manifest = parseMapManifest(
    JSON.parse(new TextDecoder().decode(source.manifest)),
  );
  const store = new MemoryBlobStore();
  await store.put(
    `maps/pm/${manifest.mapVersionId}/${source.manifestSha256}.manifest.json`,
    source.manifest,
  );
  for (const file of manifest.files) {
    if (file.status !== "present" || file.role === "basemap") continue;
    await store.put(file.path, (await source.read(file.path))!);
  }
  return { store, id: manifest.mapVersionId };
}

/** The four players, with accounts, the base game and a session each. */
export class People {
  readonly users = new Map<Name, string>();
  readonly tokens = new Map<Name, string>();
  /** Everything each person received over HTTP. */
  readonly received = new Map<Name, string[]>(NAMES.map((n) => [n, []]));

  constructor(
    readonly storage: Storage,
    readonly auth: Auth,
    start: Temporal.Instant,
  ) {
    for (const name of NAMES) {
      this.users.set(
        name,
        auth.accounts.createUser({
          displayName: name.toUpperCase(),
          locale: "en",
          verified: true,
        }),
      );
      insertEntitlement(
        storage.main,
        this.users.get(name)!,
        "base",
        "admin",
        start,
      );
    }
  }

  /** A new session for `name` (a new device each time), so a long game keeps its token fresh. */
  async signIn(name: Name): Promise<void> {
    const session = await this.auth.sessions.createSession(
      this.users.get(name)!,
      { platform: "ios" },
    );
    this.tokens.set(name, session.accessToken);
  }

  async signInAll(): Promise<void> {
    for (const name of NAMES) await this.signIn(name);
  }

  seedMap(mapVersionId: string): void {
    seedMapVersion(this.storage.main, this.users.get("ada")!, mapVersionId);
  }

  /** One request to the app as `name`. Writes get a fresh idempotency key. */
  caller(app: App) {
    return async (
      name: Name | null,
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<Reply> => {
      const response = await app.handler(
        new Request(`http://localhost${path}`, {
          method,
          headers: {
            ...(name === null
              ? {}
              : { authorization: `Bearer ${this.tokens.get(name)}` }),
            ...(method === "GET" ? {} : {
              "idempotency-key": nextKey(),
              "content-type": "application/json",
            }),
            ...headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        { remoteAddr: { hostname: "203.0.113.7" } },
      );
      const text = await response.text();
      if (name !== null) this.received.get(name)!.push(text);
      return {
        status: response.status,
        body: text === "" ? null : JSON.parse(text),
        text,
      };
    };
  }
}

export type Call = ReturnType<People["caller"]>;

/** Throws unless the reply is a success. */
export async function ok(reply: Promise<Reply>): Promise<Reply> {
  const r = await reply;
  if (r.status >= 300) throw new Error(`${r.status} ${r.text}`);
  return r;
}

/**
 * A room on the Monaco map in which ada and bo (Reds) play against cy and di
 * (Blues), everybody ready. The deck is four curses: two of them cost one
 * discarded card and nothing else, so a test can cast one whatever the seed.
 */
export async function readyMonacoRoom(
  call: Call,
  people: People,
  mapVersionId: string,
  settings: Record<string, unknown> = {},
): Promise<{ gameId: string; teamA: string; teamB: string }> {
  const created = await ok(call("ada", "POST", "/v1/rooms", {
    ...settings,
    name: "Monaco",
    mapVersionId,
    size: "S",
    units: "metric",
    timeZone: "Europe/Monaco",
    deck: {
      entries: [
        "curse_right_turn",
        "curse_overflowing_chalice",
        "curse_jammed_door",
        "curse_urban_explorer",
      ].map((defId) => ({ defId, count: 1 })),
    },
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  }));
  const gameId: string = created.body.id;
  const invite = await ok(
    call("ada", "POST", `/v1/rooms/${gameId}/invites`, {}),
  );
  const teamA = (await ok(
    call("ada", "POST", `/v1/rooms/${gameId}/teams`, {
      name: "Reds",
      color: "#cc0000",
    }),
  )).body.id;
  const teamB = (await ok(
    call("ada", "POST", `/v1/rooms/${gameId}/teams`, {
      name: "Blues",
      color: "blue",
    }),
  )).body.id;
  for (const name of ["bo", "cy", "di"] as Name[]) {
    await ok(call(name, "POST", `/v1/invites/${invite.body.token}/accept`));
  }
  const team = { ada: teamA, bo: teamA, cy: teamB, di: teamB } as const;
  for (const name of NAMES) {
    await ok(
      call(
        "ada",
        "PUT",
        `/v1/rooms/${gameId}/members/${people.users.get(name)}`,
        { teamId: team[name] },
      ),
    );
  }
  for (const name of NAMES) {
    await ok(call(name, "PUT", `/v1/rooms/${gameId}/readiness`, {
      ready: true,
      report: {
        client: "native",
        notifications: "granted",
        location: "precise",
        appVersionSupported: true,
        offlinePack: "ready",
        offlinePackMapVersionId: mapVersionId,
        bundleMapVersionId: mapVersionId,
      },
    }));
  }
  return { gameId, teamA, teamB };
}
