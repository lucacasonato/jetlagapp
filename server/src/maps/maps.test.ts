// deno-lint-ignore-file no-explicit-any
// Map authoring through the whole HTTP stack (MAP-06a): maps, drafts with
// undo, builds, publishing, versions, sharing, forking and sandbox rooms. The
// pipeline is a fake that publishes the golden bundle under the version id of
// the inputs it is given.
import { assert, assertEquals } from "@std/assert";
import type {
  BuildEvent,
  BuildRequest,
  SubmitResponse,
} from "@jetlag/maps-protocol";
import type { MapBundle, ValidationEntry } from "@jetlag/geo/format";
import type { Problem } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import { zMapBuildEvent } from "@jetlag/api/realtime";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import { RoomService } from "../rooms/mod.ts";
import { createApp } from "../server.ts";
import { createTestAuth } from "../auth/testing.ts";
import { buildGoldenMap, publishBundle } from "../geo/testing.ts";
import { MapBuilds } from "./builds.ts";
import { RegionFinder } from "./regions.ts";
import {
  applyPatch,
  type BuildProgress,
  createMaps,
  DraftStore,
  MAX_UNDO_OPS,
  progressEventOf,
} from "./mod.ts";

/**
 * A store that signs URLs like the maps bucket does. Signing is local: the
 * bytes are in memory and no request goes out.
 */
class SigningMemoryStore extends MemoryBlobStore {
  readonly #signer: S3ObjectStorage;
  constructor(clock: Clock) {
    super();
    this.#signer = new S3ObjectStorage({
      endpoint: "https://maps.storage.test",
      bucket: "maps",
      region: "us-east-1",
      accessKeyId: "maps-access",
      secretAccessKey: "maps-secret",
    }, clock);
  }
  presignGet(
    key: string,
    options: { expires: Temporal.Duration; signedAt?: Temporal.Instant },
  ) {
    return this.#signer.presignGet(key, options);
  }
}

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

const BORDER = [7.4, 43.7, 7.5, 43.8];

/** A pipeline that builds every request into the golden map under its own version id. */
function fakePipeline(
  store: MemoryBlobStore,
  bundle: MapBundle,
  state: {
    validation: ValidationEntry[];
    requests: BuildRequest[];
    /** New jobs stay running until this is false again. */
    hold?: boolean;
  },
) {
  const jobs = new Map<string, BuildEvent[]>();
  const held = new Map<string, BuildEvent[]>();
  return {
    async submit(request: BuildRequest): Promise<SubmitResponse> {
      state.requests.push(request);
      const existing = jobs.get(request.inputHash);
      if (existing === undefined) {
        const mapVersionId = `mv_${request.inputHash}` as MapBundle[
          "mapVersionId"
        ];
        // The bundle is the golden one, with its own id and the scripted
        // validation entries.
        const built = {
          ...bundle,
          mapVersionId,
          validation: state.validation,
          stats: { ...bundle.stats },
        };
        const manifestKey = await publishBundle(store, built);
        const sha = manifestKey.split("/").at(-1)!.split(".")[0]!;
        const base = {
          at: "2026-12-23T10:00:00Z",
          buildId: request.buildId,
          inputHash: request.inputHash,
          attempt: 1,
        };
        const events: BuildEvent[] = [
          { ...base, seq: 1, type: "job.queued" },
          {
            ...base,
            seq: 2,
            type: "job.succeeded",
            result: {
              mapVersionId,
              manifestPath: manifestKey,
              manifestSha256: sha,
              cached: false,
              stationCount: built.stats.stationCount,
              gameDataBytes: 1234,
              basemapBytes: 0,
            },
          },
        ];
        if (state.hold === true) {
          jobs.set(request.inputHash, events.slice(0, 1));
          held.set(request.inputHash, events);
        } else jobs.set(request.inputHash, events);
      }
      return {
        status: {
          inputHash: request.inputHash,
          buildId: request.buildId,
          state: "running",
          attempt: 1,
          lastSeq: 0,
        },
        created: existing === undefined,
      };
    },
    async *events(inputHash: string, after: number) {
      while (true) {
        for (const event of jobs.get(inputHash) ?? []) {
          if (event.seq > after) {
            yield event;
            after = event.seq;
          }
        }
        const rest = held.get(inputHash);
        if (rest === undefined) return;
        if (state.hold === true) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        } else {
          jobs.set(inputHash, rest);
          held.delete(inputHash);
        }
      }
    },
  };
}

async function setup(
  options: {
    progress?: (userId: string, progress: BuildProgress) => void;
    /** A store that cannot sign, like the local files one. */
    unsigned?: boolean;
    /** Picks the build's region from the border. */
    regions?: RegionFinder;
  } = {},
) {
  const t = createTestAuth();
  const store = options.unsigned === true
    ? new MemoryBlobStore()
    : new SigningMemoryStore(t.clock);
  const golden = await buildGoldenMap();
  const state = {
    validation: [
      {
        code: "CATEGORY_EMPTY",
        severity: "warning",
        params: { category: "museum" },
        featureRefs: [],
      },
      {
        code: "QUESTION_DISABLED",
        severity: "info",
        params: { question: "q" },
        featureRefs: [],
      },
    ] as ValidationEntry[],
    requests: [] as BuildRequest[],
    hold: false,
  };
  const client = fakePipeline(store, golden.bundle, state);
  const builds = new MapBuilds({
    client,
    logger: t.logger,
    retryDelay: Temporal.Duration.from({ milliseconds: 1 }),
  });
  const rooms = new RoomService({
    db: t.storage.main,
    clock: t.clock,
    secret: "maps-test-secret-0123456789abcdef0123",
    linkOrigin: "https://app.test",
    entitlements: t.auth.entitlements,
    games: { submit: () => Promise.reject(new Error("no games here")) },
  });
  const maps = createMaps({
    db: t.storage.main,
    clock: t.clock,
    logger: t.logger,
    builds,
    store,
    rooms,
    ...(options.progress === undefined ? {} : { progress: options.progress }),
    ...(options.regions === undefined ? {} : { regions: options.regions }),
    extractCapBytes: 1_000_000,
  });
  rooms.attachMaps(maps.library);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, trustedProxyHops: 1, maps, rooms },
  });

  // One session per user, as a client has. The edit lock belongs to it.
  const sessions = new Map<string, { token: string; at: Temporal.Instant }>();
  async function tokenOf(who: string): Promise<string> {
    const known = sessions.get(who);
    const now = t.clock.now();
    if (
      known !== undefined &&
      Temporal.Instant.compare(
          now,
          known.at.add(Temporal.Duration.from({ minutes: 10 })),
        ) < 0
    ) return known.token;
    const session = await t.auth.sessions.createSession(who, {
      platform: "ios",
    });
    sessions.set(who, { token: session.accessToken, at: now });
    return session.accessToken;
  }

  async function call(
    who: string | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const headers = new Headers();
    if (who !== null) {
      headers.set("authorization", `Bearer ${await tokenOf(who)}`);
    }
    if (method !== "GET") headers.set("idempotency-key", key());
    if (body !== undefined) headers.set("content-type", "application/json");
    return await app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  }

  async function ok<T = Record<string, unknown>>(
    res: Response,
    status = 200,
  ): Promise<T> {
    assertEquals(res.status, status, await res.clone().text());
    return await res.json() as T;
  }

  async function refused(res: Response, status: number, code: string) {
    const problem = await res.json() as Problem;
    assertEquals([res.status, problem.code], [status, code]);
    return problem;
  }

  function user(name: string, options: { base?: boolean } = {}): string {
    const id = t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
    if (options.base !== false) {
      t.auth.entitlements.grant(id, "base", "admin", "test");
    }
    return id;
  }

  /** A map whose draft has everything a build needs. */
  async function readyMap(
    owner: string,
    title = "Monaco",
  ): Promise<{ id: string; revision: number }> {
    const map = await ok<{ id: string }>(
      await call(owner, "POST", "/v1/maps", { title }),
    );
    const edit = await ok<{ revision: number }>(
      await call(owner, "POST", `/v1/maps/${map.id}/draft/edits`, {
        baseRevision: 0,
        patch: [
          { op: "add", path: "/region", value: "europe/monaco" },
          { op: "add", path: "/border", value: { bbox: BORDER } },
          { op: "add", path: "/primaryTimeZone", value: "Europe/Monaco" },
          { op: "add", path: "/basemapBuild", value: "20261222" },
        ],
      }),
    );
    return { id: map.id, revision: edit.revision };
  }

  /** Starts a build and waits for the pipeline to finish it. */
  async function build(owner: string, mapId: string) {
    const started = await ok<{ id: string }>(
      await call(owner, "POST", `/v1/maps/${mapId}/builds`),
    );
    await new Promise((r) => setTimeout(r, 20));
    return await ok<Record<string, any>>(
      await call(owner, "GET", `/v1/maps/${mapId}/builds/${started.id}`),
    );
  }

  return {
    t,
    store,
    state,
    client,
    maps,
    rooms,
    app,
    call,
    ok,
    refused,
    user,
    readyMap,
    build,
  };
}

// ---- Patches ----

Deno.test("patches add, replace and remove, and the inverse restores the document", () => {
  const doc = { a: 1, list: [1, 2, 3], nested: { x: "y" } };
  const result = applyPatch(doc, [
    { op: "add", path: "/list/-", value: 4 },
    { op: "add", path: "/list/0", value: 0 },
    { op: "replace", path: "/a", value: 2 },
    { op: "remove", path: "/nested/x" },
    { op: "add", path: "/nested/z", value: [true] },
  ]);
  assertEquals(result.doc, {
    a: 2,
    list: [0, 1, 2, 3, 4],
    nested: { z: [true] },
  });
  assertEquals(applyPatch(result.doc, result.inverse).doc, doc);
  // The input is not changed.
  assertEquals(doc.list, [1, 2, 3]);
});

Deno.test("patches refuse paths that do not fit and keys that reach the prototype", () => {
  const doc = { a: [1], b: {} };
  for (
    const op of [
      { op: "replace", path: "/missing", value: 1 },
      { op: "remove", path: "/a/5" },
      { op: "add", path: "/a/3", value: 1 },
      { op: "add", path: "/a/01", value: 1 },
      { op: "add", path: "/b/__proto__", value: { polluted: true } },
      { op: "add", path: "/b/constructor/prototype", value: 1 },
      { op: "add", path: "", value: 1 },
      { op: "add", path: "a", value: 1 },
      { op: "add", path: "/x/y", value: 1 },
    ] as const
  ) {
    let thrown = false;
    try {
      applyPatch(doc, [op]);
    } catch {
      thrown = true;
    }
    assert(thrown, JSON.stringify(op));
  }
  assertEquals(({} as Record<string, unknown>)["polluted"], undefined);
});

// ---- Maps, sharing and entitlements ----

Deno.test("creating and editing a map needs the base unlock, reading a shared one does not", async () => {
  const s = await setup();
  const author = s.user("Author");
  const locked = s.user("Locked", { base: false });

  const none = await s.call(locked, "POST", "/v1/maps", { title: "Mine" });
  const problem = await s.refused(none, 403, "auth.entitlement_required");
  assertEquals(problem.params["entitlement"], "base");

  const map = await s.ok<{ id: string; visibility: string; mine: boolean }>(
    await s.call(author, "POST", "/v1/maps", { title: "Zürich" }),
  );
  assertEquals([map.visibility, map.mine], ["private", true]);

  // A private map does not exist for others.
  await s.refused(
    await s.call(locked, "GET", `/v1/maps/${map.id}`),
    404,
    "map.not_found",
  );
  await s.refused(
    await s.call(locked, "GET", `/v1/maps/${map.id}/draft`),
    404,
    "map.not_found",
  );

  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "unlisted",
      description: "Trains and trams",
      recommendedSize: "M",
    }),
  );
  const seen = await s.ok<{ mine: boolean; draftRevision: unknown }>(
    await s.call(locked, "GET", `/v1/maps/${map.id}`),
  );
  assertEquals([seen.mine, seen.draftRevision], [false, null]);

  // Seeing it does not allow changing it, or reading its draft.
  const other = s.user("Other");
  await s.refused(
    await s.call(other, "PATCH", `/v1/maps/${map.id}`, { title: "Mine now" }),
    403,
    "auth.forbidden",
  );
  await s.refused(
    await s.call(other, "GET", `/v1/maps/${map.id}/draft`),
    403,
    "auth.forbidden",
  );
  await s.refused(
    await s.call(locked, "PATCH", `/v1/maps/${map.id}`, { title: "x" }),
    403,
    "auth.entitlement_required",
  );

  const list = await s.ok<{ items: { id: string }[] }>(
    await s.call(author, "GET", "/v1/maps"),
  );
  assertEquals(list.items.map((m) => m.id), [map.id]);
  assertEquals(
    (await s.ok<{ items: unknown[] }>(await s.call(other, "GET", "/v1/maps")))
      .items,
    [],
  );
});

// ---- Drafts ----

Deno.test("a draft autosaves, undoes and redoes, and the history survives a restart", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  assertEquals(map.revision, 1);

  const edit = (baseRevision: number, patch: unknown[], label?: string) =>
    s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision,
      patch,
      ...(label === undefined ? {} : { label }),
    });

  const second = await s.ok<
    { revision: number; canUndo: boolean; canRedo: boolean }
  >(
    await edit(
      1,
      [{ op: "replace", path: "/region", value: "europe/malta" }],
      "Region",
    ),
  );
  assertEquals([second.revision, second.canUndo, second.canRedo], [
    2,
    true,
    false,
  ]);

  // A client that is behind is told the current revision.
  const stale = await s.refused(
    await edit(1, [{ op: "remove", path: "/region" }]),
    409,
    "map.draft_conflict",
  );
  assertEquals(stale.params["revision"], 2);

  // The draft reads back what was saved.
  const draft = await s.ok<
    { revision: number; document: Record<string, unknown> }
  >(
    await s.call(author, "GET", `/v1/maps/${map.id}/draft`),
  );
  assertEquals([draft.revision, draft.document["region"]], [2, "europe/malta"]);

  // The history is in the database: a new store instance sees it.
  const reloaded = new DraftStore({ db: s.t.storage.main, clock: s.t.clock });
  assert(reloaded.get(map.id, null)!.canUndo);

  const undone = await s.ok<{ revision: number; canRedo: boolean }>(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: 2,
    }),
  );
  assertEquals([undone.revision, undone.canRedo], [3, true]);
  assertEquals(reloaded.get(map.id, null)!.document["region"], "europe/monaco");

  const redone = await s.ok<{ revision: number }>(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/redo`, {
      baseRevision: 3,
    }),
  );
  assertEquals(redone.revision, 4);
  assertEquals(reloaded.get(map.id, null)!.document["region"], "europe/malta");

  // A new edit ends the redo stack.
  await s.call(author, "POST", `/v1/maps/${map.id}/draft/undo`, {
    baseRevision: 4,
  });
  await s.ok(
    await edit(5, [{
      op: "replace",
      path: "/region",
      value: "europe/andorra",
    }]),
  );
  await s.refused(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/redo`, {
      baseRevision: 6,
    }),
    409,
    "map.nothing_to_redo",
  );

  // Undo walks back to the first edit and stops at the start.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: 6,
    }),
  );
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: 7,
    }),
  );
  await s.refused(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: 8,
    }),
    409,
    "map.nothing_to_undo",
  );
  assertEquals(reloaded.get(map.id, null)!.document["region"], undefined);
});

Deno.test("a patch that breaks the draft is refused and changes nothing", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const edit = (patch: unknown[]) =>
    s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch,
    });

  const bad = await s.refused(
    await edit([{
      op: "replace",
      path: "/border",
      value: { bbox: [1, 1, 0, 0] },
    }]),
    422,
    "map.draft_invalid",
  );
  assertEquals(bad.errors![0]!.pointer, "/border/bbox");
  const path = await s.refused(
    await edit([{ op: "remove", path: "/nothing/here" }]),
    422,
    "map.patch_invalid",
  );
  assertEquals(path.errors![0]!.pointer, "/nothing/here");
  await s.refused(
    await edit([{ op: "add", path: "/__proto__/x", value: 1 }]),
    422,
    "map.patch_invalid",
  );
  const draft = await s.ok<{ revision: number }>(
    await s.call(author, "GET", `/v1/maps/${map.id}/draft`),
  );
  assertEquals(draft.revision, map.revision);

  // A patch that changes nothing keeps the revision and the history.
  const same = await s.ok<{ revision: number }>(
    await edit([{ op: "replace", path: "/region", value: "europe/monaco" }]),
  );
  assertEquals(same.revision, map.revision);
});

Deno.test("only one session edits a draft, and another can take over", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const edit = (baseRevision: number, session: string) =>
    s.app.handler(
      new Request(`http://localhost/v1/maps/${map.id}/draft/edits`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
          "idempotency-key": key(),
        },
        body: JSON.stringify({
          baseRevision,
          patch: [{
            op: "replace",
            path: "/region",
            value: `europe/r${baseRevision}`,
          }],
        }),
      }),
    );
  // `call` signs in per request, which is a new session each time. These two
  // are fixed.
  const first =
    (await s.t.auth.sessions.createSession(author, { platform: "ios" }))
      .accessToken;
  const second =
    (await s.t.auth.sessions.createSession(author, { platform: "web" }))
      .accessToken;

  const lockAs = (session: string, takeOver: boolean) =>
    s.app.handler(
      new Request(`http://localhost/v1/maps/${map.id}/draft/lock`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
          "idempotency-key": key(),
        },
        body: JSON.stringify({ takeOver }),
      }),
    );

  // The session that set the map up holds the lock first.
  await s.refused(await lockAs(first, false), 409, "map.draft_locked");
  assertEquals((await lockAs(first, true)).status, 200);
  assertEquals((await edit(map.revision, first)).status, 200);
  const locked = await s.refused(
    await edit(map.revision + 1, second),
    409,
    "map.draft_locked",
  );
  assert(typeof locked.params["until"] === "string");

  // Taking over turns the first session read-only.
  assertEquals(
    (await s.ok<{ heldBySelf: boolean }>(await lockAs(second, true)))
      .heldBySelf,
    true,
  );
  assertEquals((await edit(map.revision + 1, second)).status, 200);
  await s.refused(await edit(map.revision + 2, first), 409, "map.draft_locked");

  // The lock lapses when nobody renews it.
  s.t.clock.advance(Temporal.Duration.from({ minutes: 3 }));
  const fresh =
    (await s.t.auth.sessions.createSession(author, { platform: "ios" }))
      .accessToken;
  assertEquals((await edit(map.revision + 2, fresh)).status, 200);
});

Deno.test("the undo history keeps the last 500 edits", () => {
  const t = createTestAuth();
  const author = t.auth.accounts.createUser({
    displayName: "A",
    locale: "en",
    verified: true,
  });
  const maps = createMaps({ db: t.storage.main, clock: t.clock });
  const map = maps.library.create(author, {
    title: "T",
    visibility: "private",
  });
  const editor = { userId: author, sessionId: "ses_1" };
  for (let i = 0; i < MAX_UNDO_OPS + 20; i++) {
    maps.drafts.edit(map.id, editor, i, [
      { op: "add", path: "/region", value: `europe/r${i}` },
    ]);
  }
  const count = t.storage.main.prepare(
    "SELECT COUNT(*) AS n FROM map_draft_ops WHERE map_id = ?",
  ).get(map.id) as { n: number };
  assertEquals(count.n, MAX_UNDO_OPS);
});

// ---- Building, publishing, versions ----

Deno.test("publishing needs a succeeded build of the current draft and a changelog", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);

  // An incomplete draft cannot be built.
  const empty = await s.ok<{ id: string }>(
    await s.call(author, "POST", "/v1/maps", { title: "Empty" }),
  );
  const incomplete = await s.refused(
    await s.call(author, "POST", `/v1/maps/${empty.id}/builds`),
    422,
    "map.draft_incomplete",
  );
  assert(incomplete.errors!.length > 0);

  const built = await s.build(author, map.id);
  assertEquals(built["state"], "succeeded");
  assertEquals(built["matchesDraft"], true);
  assertEquals(built["result"].previousVersionId, null);
  assert(built["events"].length > 0);
  assertEquals(s.state.requests.length, 1);

  const publish = (body: Record<string, unknown>) =>
    s.call(author, "POST", `/v1/maps/${map.id}/publish`, body);

  // The changelog is required and at most 500 characters.
  assertEquals(
    (await publish({ buildId: built["id"], changelog: "  " })).status,
    422,
  );
  assertEquals(
    (await publish({ buildId: built["id"], changelog: "x".repeat(501) }))
      .status,
    422,
  );
  await s.refused(
    await publish({ buildId: "mbd_missing", changelog: "First" }),
    404,
    "map.build_not_found",
  );

  // Warnings of the report each need an acknowledgement.
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  assert(warnings.length > 0, "the golden map has warnings");
  const missing = await s.refused(
    await publish({
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: [],
    }),
    422,
    "map.warnings_unacknowledged",
  );
  assertEquals(missing.params["count"], warnings.length);

  const version = await s.ok<Record<string, any>>(
    await publish({
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );
  assertEquals(
    [
      version["number"],
      version["lifecycle"],
      version["changelog"],
      version["newerVersion"],
    ],
    [1, "current", "First", null],
  );
  assertEquals(version["id"], built["result"].versionId);
  assertEquals(version["validation"].warnings, warnings.length);
  assertEquals(version["report"].blocksPublishing, false);

  // The same content is not published twice.
  await s.refused(
    await publish({
      buildId: built["id"],
      changelog: "Again",
      acknowledgedWarnings: warnings,
    }),
    409,
    "map.build_stale",
  );
  const rebuilt = await s.build(author, map.id);
  await s.refused(
    await publish({
      buildId: rebuilt["id"],
      changelog: "Again",
      acknowledgedWarnings: warnings,
    }),
    409,
    "map.version_exists",
  );

  const stored = s.t.storage.main.prepare(
    "SELECT definition_json, lifecycle, status FROM player_map_versions WHERE id = ?",
  ).get(version["id"]) as {
    definition_json: string;
    lifecycle: string;
    status: string;
  };
  assertEquals([stored.lifecycle, stored.status], ["current", "ready"]);
  assertEquals(JSON.parse(stored.definition_json).region, "europe/monaco");
});

Deno.test("the author of a build hears its progress, and nobody else does", async () => {
  const heard: { userId: string; progress: BuildProgress }[] = [];
  const s = await setup({
    progress: (userId, progress) => heard.push({ userId, progress }),
  });
  const author = s.user("Author");
  const other = s.user("Other");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  assertEquals(built["state"], "succeeded");
  assert(heard.length >= 2, "the queued and the final event arrived");
  assert(heard.every((h) => h.userId === author));
  assert(heard.every((h) => h.userId !== other));
  for (const { progress } of heard) {
    assertEquals(progress.mapId, map.id);
    assertEquals(progress.buildId, built["id"]);
    // The outcome is read from the builds route, not from the relay.
    assertEquals("result" in progress.event, false);
  }
  const seqs = new Set(heard.map((h) => h.progress.seq));
  assert(seqs.has(1) && seqs.has(2));
  assertEquals(
    heard.find((h) => h.progress.seq === 2)!.progress.event,
    { type: "job.succeeded" },
  );
});

Deno.test("every pipeline event has a wire form without job ids", () => {
  const base = {
    seq: 4,
    at: "2026-12-22T18:11:00.000Z",
    buildId: "mb_1",
    inputHash: "a".repeat(64),
    attempt: 1,
  } as const;
  const events: BuildEvent[] = [
    { ...base, type: "job.queued" },
    { ...base, type: "step.started", step: "clip", index: 3, count: 8 },
    {
      ...base,
      type: "step.progress",
      step: "layers",
      code: "layers.reading",
      bytes: 10,
      count: 2,
    },
    {
      ...base,
      type: "step.finished",
      step: "clip",
      cached: true,
      duration: "PT2S",
    },
    {
      ...base,
      type: "job.failed",
      step: "bundle",
      code: "tool.failed",
      params: { tool: "tippecanoe" },
      logId: "log_1",
    },
  ];
  for (const event of events) {
    const wire = progressEventOf(event);
    assertEquals(zMapBuildEvent.parse(wire), wire);
    for (const key of ["seq", "buildId", "inputHash", "attempt", "logId"]) {
      assertEquals(key in wire, false, key);
    }
  }
});

Deno.test("errors in the validation report block publishing", async () => {
  const s = await setup();
  const author = s.user("Author");
  s.state.validation = [{
    code: "NO_STATIONS",
    severity: "error",
    params: {},
    featureRefs: [],
  }];
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  assertEquals(built["result"].report.blocksPublishing, true);
  const blocked = await s.refused(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "Try",
      acknowledgedWarnings: [0],
    }),
    422,
    "map.validation_blocked",
  );
  assertEquals(blocked.params["errors"], 1);
});

Deno.test("a second version supersedes the first, gets deltas, and lists a diff", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const first = await s.build(author, map.id);
  const warnings = first["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: first["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );

  // Edit after the build: the build no longer matches the draft.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{
        op: "replace",
        path: "/border",
        value: { bbox: [7.41, 43.7, 7.5, 43.8] },
      }],
    }),
  );
  await s.refused(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: first["id"],
      changelog: "Stale",
      acknowledgedWarnings: warnings,
    }),
    409,
    "map.build_stale",
  );

  const second = await s.build(author, map.id);
  // The pipeline is told the version it replaces, so the pack gets a delta.
  assertEquals(s.state.requests.at(-1)!.previousVersion, v1["id"]);
  assertEquals(second["result"].previousVersionId, v1["id"]);
  assertEquals(second["result"].diff.previousVersionId, v1["id"]);
  assertEquals(second["result"].diff.changedInputs, ["border"]);

  const v2 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: second["id"],
      changelog: "Wider border",
      acknowledgedWarnings: warnings,
    }),
  );
  assertEquals([v2["number"], v2["previousVersionId"]], [2, v1["id"]]);

  const list = await s.ok<{ items: Record<string, any>[] }>(
    await s.call(author, "GET", `/v1/maps/${map.id}/versions`),
  );
  assertEquals(
    list.items.map((v) => [v["number"], v["lifecycle"]]),
    [[2, "current"], [1, "superseded"]],
  );

  // The old version says what replaced it: the banner of a lobby.
  const old = await s.ok<Record<string, any>>(
    await s.call(author, "GET", `/v1/map-versions/${v1["id"]}`),
  );
  assertEquals(old["newerVersion"].number, 2);
  assertEquals(old["newerVersion"].changelog, "Wider border");

  const view = await s.ok<Record<string, any>>(
    await s.call(author, "GET", `/v1/maps/${map.id}`),
  );
  assertEquals(view["latestVersion"].number, 2);
});

Deno.test("deprecating a version, and what a room may pin", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );
  const library = s.maps.library;

  const pin = library.checkPin(author, v1["id"]);
  assertEquals([pin.number, pin.superseded, pin.deprecated], [1, false, false]);
  assertEquals(library.defaultVersion(author, map.id), v1["id"]);

  // A preview is for sandbox rooms only.
  const other = s.user("Other");
  await s.refused(
    await s.call(
      other,
      "POST",
      `/v1/maps/${map.id}/versions/${v1["id"]}/deprecate`,
    ),
    404,
    "map.not_found",
  );
  const deprecated = await s.ok<Record<string, any>>(
    await s.call(
      author,
      "POST",
      `/v1/maps/${map.id}/versions/${v1["id"]}/deprecate`,
    ),
  );
  assertEquals(deprecated["lifecycle"], "deprecated");

  // A deprecated version needs a confirmation.
  let refused = "";
  try {
    library.checkPin(author, v1["id"]);
  } catch (error) {
    refused = (error as { code: string }).code;
  }
  assertEquals(refused, "map.version_deprecated");
  assert(
    library.checkPin(author, v1["id"], { confirmDeprecated: true }).deprecated,
  );

  // A private map's version is not for others.
  let hidden = "";
  try {
    library.checkPin(other, v1["id"]);
  } catch (error) {
    hidden = (error as { code: string }).code;
  }
  assertEquals(hidden, "map.version_not_found");
  assertEquals(library.defaultVersion(other, map.id), null);
});

// ---- Sharing, forking and the gallery ----

Deno.test("a shared version can be forked into a new draft with its decisions", async () => {
  const s = await setup();
  const author = s.user("Author");
  const fan = s.user("Fan");
  const map = await s.readyMap(author, "Monaco");
  // A decision of the author: a renamed station.
  const decided = await s.ok<{ revision: number }>(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{
        op: "add",
        path: "/transit/overrides/stations/-",
        value: { ref: "osm:n1", rename: "Monte Carlo" },
      }],
    }),
  );
  assertEquals(decided.revision, map.revision + 1);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );

  // Private: the fan cannot fork it.
  await s.refused(
    await s.call(fan, "POST", `/v1/map-versions/${v1["id"]}/fork`, {}),
    404,
    "map.version_not_found",
  );
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "unlisted",
    }),
  );

  // Reading the version needs no unlock, forking does.
  const lockedFan = s.user("Locked", { base: false });
  await s.ok(await s.call(lockedFan, "GET", `/v1/map-versions/${v1["id"]}`));
  await s.refused(
    await s.call(lockedFan, "POST", `/v1/map-versions/${v1["id"]}/fork`, {}),
    403,
    "auth.entitlement_required",
  );

  const fork = await s.ok<Record<string, any>>(
    await s.call(fan, "POST", `/v1/map-versions/${v1["id"]}/fork`, {
      title: "My Monaco",
    }),
  );
  assertEquals(
    [
      fork["title"],
      fork["mine"],
      fork["visibility"],
      fork["forkedFrom"],
      fork["latestVersion"],
    ],
    ["My Monaco", true, "private", { versionId: v1["id"] }, null],
  );
  const draft = await s.ok<{ document: Record<string, any>; revision: number }>(
    await s.call(fan, "GET", `/v1/maps/${fork["id"]}/draft`),
  );
  assertEquals(draft.document["transit"].overrides.stations, [
    { ref: "osm:n1", rename: "Monte Carlo" },
  ]);
  assertEquals(draft.document["region"], "europe/monaco");

  // Publishing the fork unchanged would repeat the source's content.
  const forkBuild = await s.build(fan, fork["id"]);
  await s.refused(
    await s.call(fan, "POST", `/v1/maps/${fork["id"]}/publish`, {
      buildId: forkBuild["id"],
      changelog: "Mine",
      acknowledgedWarnings: warnings,
    }),
    409,
    "map.version_exists",
  );
  // The original's draft is its own.
  assertEquals(
    (await s.ok<{ revision: number }>(
      await s.call(author, "GET", `/v1/maps/${map.id}/draft`),
    ))
      .revision,
    map.revision + 1,
  );
});

Deno.test("the gallery lists public maps that have a version", async () => {
  const s = await setup();
  const author = s.user("Author");
  const viewer = s.user("Viewer", { base: false });
  const publish = async (title: string, visibility: string) => {
    const map = await s.readyMap(author, title);
    await s.ok(
      await s.call(author, "PATCH", `/v1/maps/${map.id}`, { visibility }),
    );
    // The title is part of the map, not of the build, so vary the inputs.
    await s.ok(
      await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
        baseRevision: map.revision,
        patch: [{
          op: "replace",
          path: "/region",
          value: `europe/${title.toLowerCase()}`,
        }],
      }),
    );
    const built = await s.build(author, map.id);
    const warnings = built["result"].report.entries
      .map((
        e: { severity: string },
        i: number,
      ) => (e.severity === "warning" ? i : -1))
      .filter((i: number) => i >= 0);
    await s.ok(
      await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
        buildId: built["id"],
        changelog: "x",
        acknowledgedWarnings: warnings,
      }),
    );
    return map.id;
  };
  const alps = await publish("Alps", "public");
  await publish("Hidden", "unlisted");
  const draftOnly = await s.readyMap(author, "Alpine draft");
  await s.call(author, "PATCH", `/v1/maps/${draftOnly.id}`, {
    visibility: "public",
  });

  const all = await s.ok<{ items: { id: string }[] }>(
    await s.call(viewer, "GET", "/v1/gallery/maps"),
  );
  assertEquals(all.items.map((m) => m.id), [alps]);
  const found = await s.ok<{ items: unknown[] }>(
    await s.call(viewer, "GET", "/v1/gallery/maps?q=alp"),
  );
  assertEquals(found.items.length, 1);
  const none = await s.ok<{ items: unknown[] }>(
    await s.call(viewer, "GET", "/v1/gallery/maps?q=100%25"),
  );
  assertEquals(none.items.length, 0);
});

Deno.test("deleting a map hides it but keeps versions that rooms use", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );
  await s.ok(await s.call(author, "DELETE", `/v1/maps/${map.id}`));
  await s.refused(
    await s.call(author, "GET", `/v1/maps/${map.id}`),
    404,
    "map.not_found",
  );
  assertEquals(
    (await s.ok<{ items: unknown[] }>(await s.call(author, "GET", "/v1/maps")))
      .items,
    [],
  );
  // The row stays for the rooms that pin it. New rooms cannot use it.
  assert(s.maps.library.version(v1["id"]) !== null);
  assertEquals(s.maps.library.viewableVersion(author, v1["id"]), null);
  assertEquals(
    s.maps.library.viewableVersion(author, v1["id"], { asRoomMember: true })
      ?.id,
    v1["id"],
  );
});

/** A published map and a room that pins its first version. */
async function publishedWithRoom(s: Awaited<ReturnType<typeof setup>>) {
  const author = s.user("Author");
  const guest = s.user("Guest");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((e: { severity: string }, i: number) =>
      e.severity === "warning" ? i : -1
    )
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "public",
    }),
  );
  const room = await s.ok<Record<string, any>>(
    await s.call(author, "POST", "/v1/rooms", {
      name: "Game",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: v1["id"],
    }),
  );
  const invite = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/rooms/${room["id"]}/invites`, {}),
  );
  await s.ok(
    await s.call(guest, "POST", `/v1/invites/${invite["token"]}/accept`),
  );
  return { author, guest, map, v1, room };
}

const WEEK_AND_A_DAY = Temporal.Duration.from({ hours: 8 * 24 });

Deno.test("the owner deletes an unpublished map: draft, builds, preview and files go", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const sandbox = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: built["id"],
    }),
  );
  const versionId: string = sandbox["versionId"];
  const manifest = s.maps.library.version(versionId)!.manifestPath!;
  const prefix = manifest.slice(0, manifest.lastIndexOf("/") + 1);
  assert((await s.store.list(prefix)).length > 0);

  assertEquals(
    await s.ok(await s.call(author, "DELETE", `/v1/maps/${map.id}`)),
    { mapId: map.id, outcome: "deleted" },
  );
  await s.refused(
    await s.call(author, "GET", `/v1/maps/${map.id}`),
    404,
    "map.not_found",
  );
  await s.refused(
    await s.call(author, "GET", `/v1/maps/${map.id}/draft`),
    404,
    "map.not_found",
  );
  assertEquals(
    (await s.ok<{ items: unknown[] }>(await s.call(author, "GET", "/v1/maps")))
      .items,
    [],
  );
  const count = (table: string, column = "map_id") =>
    s.t.storage.main.prepare(
      `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`,
    ).get(map.id);
  assertEquals(count("map_builds"), { n: 0 });
  assertEquals(count("map_drafts"), { n: 0 });
  assertEquals(count("map_sandboxes"), { n: 0 });
  assertEquals(s.maps.library.version(versionId), null);
  assertEquals(
    s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM rooms WHERE id = ?")
      .get(sandbox["roomId"]),
    { n: 0 },
  );

  // The files wait out the grace period, then go.
  assertEquals(await s.maps.collectBlobs!(), 0);
  assert((await s.store.list(prefix)).length > 0);
  s.t.clock.advance(WEEK_AND_A_DAY);
  assertEquals(await s.maps.collectBlobs!(), 1);
  assertEquals(await s.store.list(prefix), []);
  assertEquals(
    s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM map_blob_gc").get(),
    { n: 0 },
  );
});

Deno.test("files of a deleted map stay while another map's build uses the same version", async () => {
  const s = await setup();
  const author = s.user("Author");
  // The same draft gives the same inputs, so the same version id and files.
  const a = await s.readyMap(author, "Same");
  const b = await s.readyMap(author, "Same");
  const builtA = await s.build(author, a.id);
  await s.build(author, b.id);
  const row = s.t.storage.main.prepare(
    "SELECT summary_json FROM map_builds WHERE id = ?",
  ).get(builtA["id"]) as { summary_json: string };
  const path: string = JSON.parse(row.summary_json).manifestPath;
  const prefix = path.slice(0, path.lastIndexOf("/") + 1);

  await s.ok(await s.call(author, "DELETE", `/v1/maps/${a.id}`));
  s.t.clock.advance(WEEK_AND_A_DAY);
  assertEquals(await s.maps.collectBlobs!(), 1);
  assert((await s.store.list(prefix)).length > 0);

  // Map B goes too: now nothing needs them.
  await s.ok(await s.call(author, "DELETE", `/v1/maps/${b.id}`));
  s.t.clock.advance(WEEK_AND_A_DAY);
  assertEquals(await s.maps.collectBlobs!(), 1);
  assertEquals(await s.store.list(prefix), []);
});

Deno.test("only the owner deletes a map", async () => {
  const s = await setup();
  const author = s.user("Author");
  const other = s.user("Other");
  const map = await s.readyMap(author);

  // Private: the map is not even visible to someone else.
  await s.refused(
    await s.call(other, "DELETE", `/v1/maps/${map.id}`),
    404,
    "map.not_found",
  );
  // Shared: visible, so refused rather than hidden.
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "unlisted",
    }),
  );
  await s.refused(
    await s.call(other, "DELETE", `/v1/maps/${map.id}`),
    403,
    "auth.forbidden",
  );
  await s.refused(
    await s.call(null, "DELETE", `/v1/maps/${map.id}`),
    401,
    "auth.unauthenticated",
  );
  assertEquals(
    (await s.ok<Record<string, any>>(
      await s.call(author, "GET", `/v1/maps/${map.id}`),
    ))["id"],
    map.id,
  );
  assertEquals(
    s.t.storage.main.prepare(
      "SELECT COUNT(*) AS n FROM map_drafts WHERE map_id = ?",
    ).get(map.id),
    { n: 1 },
  );
});

Deno.test("a published map with a game is archived: hidden, and the game keeps its version", async () => {
  const s = await setup();
  const { author, guest, map, v1, room } = await publishedWithRoom(s);
  const manifest = s.maps.library.version(v1["id"])!.manifestPath!;

  assertEquals(
    await s.ok(await s.call(author, "DELETE", `/v1/maps/${map.id}`)),
    { mapId: map.id, outcome: "archived" },
  );
  // Hidden from the list, the gallery and direct reads.
  await s.refused(
    await s.call(guest, "GET", `/v1/maps/${map.id}`),
    404,
    "map.not_found",
  );
  assertEquals(
    (await s.ok<{ items: unknown[] }>(
      await s.call(guest, "GET", "/v1/gallery/maps"),
    )).items,
    [],
  );
  // New rooms cannot pick it, by map or by version.
  const another = (body: Record<string, unknown>) =>
    s.call(guest, "POST", "/v1/rooms", {
      name: "Again",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      ...body,
    });
  await s.refused(
    await another({ mapVersionId: v1["id"] }),
    422,
    "room.map_unavailable",
  );
  await s.refused(
    await another({ mapId: map.id }),
    422,
    "room.map_unavailable",
  );

  // The room and its members keep the version, its files and its row.
  const read = await s.ok<Record<string, any>>(
    await s.call(guest, "GET", `/v1/rooms/${room["id"]}`),
  );
  assertEquals(read["map"].mapVersionId, v1["id"]);
  await s.ok(
    await s.call(
      guest,
      "GET",
      `/v1/map-versions/${v1["id"]}/access?roomId=${room["id"]}`,
    ),
  );
  assertEquals(s.maps.library.version(v1["id"])?.lifecycle, "current");
  s.t.clock.advance(WEEK_AND_A_DAY);
  await s.maps.collectBlobs!();
  assert(await s.store.head(manifest) !== null);
  // Not even after the retention sweeps.
  s.t.clock.advance(Temporal.Duration.from({ hours: 400 * 24 }));
  s.maps.sweep();
  await s.maps.collectBlobs!();
  assert(s.maps.library.version(v1["id"]) !== null);
  assert(await s.store.head(manifest) !== null);
});

Deno.test("a map cannot be deleted while a build runs, and can when it ended", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  s.state.hold = true;
  const started = await s.ok<{ id: string; state: string }>(
    await s.call(author, "POST", `/v1/maps/${map.id}/builds`),
  );
  assertEquals(started.state, "running");

  await s.refused(
    await s.call(author, "DELETE", `/v1/maps/${map.id}`),
    409,
    "map.build_running",
  );
  // Nothing changed: the map, its draft and the build are still there.
  await s.ok(await s.call(author, "GET", `/v1/maps/${map.id}`));
  await s.ok(await s.call(author, "GET", `/v1/maps/${map.id}/draft`));

  // The build ends without anyone reading it: the delete records the end.
  s.state.hold = false;
  await new Promise((r) => setTimeout(r, 50));
  assertEquals(
    await s.ok(await s.call(author, "DELETE", `/v1/maps/${map.id}`)),
    { mapId: map.id, outcome: "deleted" },
  );
});

// ---- Sandbox rooms and retention ----

Deno.test("a sandbox room pins the preview, refreshes in place and is deleted after seven days", async () => {
  const s = await setup();
  const author = s.user("Author");
  const tester = s.user("Tester", { base: false });
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);

  const sandbox = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: built["id"],
    }),
  );
  assertEquals(sandbox["versionId"], built["result"].versionId);
  const room = s.t.storage.main.prepare(
    "SELECT owner_user_id, map_version_id, status, name FROM rooms WHERE id = ?",
  ).get(sandbox["roomId"]) as Record<string, string>;
  assertEquals(room["owner_user_id"], author);
  assertEquals(room["map_version_id"], built["result"].versionId);
  assertEquals([room["status"], room["name"]], ["lobby", "Sandbox: Monaco"]);
  assert(s.maps.authoring!.isSandbox(sandbox["roomId"]));

  // The preview is a version that only sandbox rooms may pin.
  const preview = s.maps.library.version(built["result"].versionId)!;
  assertEquals([preview.lifecycle, preview.number], ["preview", 0]);
  assert(preview.expiresAt !== null);
  let refused = "";
  try {
    s.maps.library.checkPin(author, preview.id);
  } catch (error) {
    refused = (error as { code: string }).code;
  }
  assertEquals(refused, "map.version_unusable");
  assertEquals(
    s.maps.library.checkPin(author, preview.id, { sandbox: true }).sandbox,
    true,
  );
  // Previews are not listed as versions, not in the gallery, and not shared.
  assertEquals(
    (await s.ok<{ items: unknown[] }>(
      await s.call(author, "GET", `/v1/maps/${map.id}/versions`),
    )).items,
    [],
  );
  assertEquals(s.maps.library.viewableVersion(tester, preview.id), null);

  // Unlisted maps cannot expose their preview to others either.
  await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
    visibility: "unlisted",
  });
  assertEquals(s.maps.library.viewableVersion(tester, preview.id), null);

  // Change the draft, rebuild: the same room moves to the new preview.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{ op: "replace", path: "/region", value: "europe/malta" }],
    }),
  );
  const rebuilt = await s.build(author, map.id);
  await s.refused(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: built["id"],
    }),
    409,
    "map.build_stale",
  );
  const refreshed = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: rebuilt["id"],
      roomId: sandbox["roomId"],
    }),
  );
  assertEquals(refreshed["roomId"], sandbox["roomId"]);
  assertEquals(refreshed["versionId"], rebuilt["result"].versionId);
  // The old preview is gone, no room uses it.
  assertEquals(s.maps.library.version(built["result"].versionId), null);

  const listed = await s.ok<{ items: unknown[] }>(
    await s.call(author, "GET", `/v1/maps/${map.id}/sandbox`),
  );
  assertEquals(listed.items.length, 1);
  // Somebody else's room is not found.
  await s.refused(
    await s.call(author, "DELETE", `/v1/maps/${map.id}/sandbox/gam_nothing`),
    404,
    "map.not_found",
  );

  // Seven days later the room and the preview are deleted.
  s.t.clock.advance(Temporal.Duration.from({ hours: 7 * 24 + 1 }));
  const swept = s.maps.sweep();
  assertEquals(swept.sandboxes, 1);
  assertEquals(
    s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM rooms").get(),
    { n: 0 },
  );
  assertEquals(
    s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM room_members").get(),
    { n: 0 },
  );
  assertEquals(s.maps.library.version(rebuilt["result"].versionId), null);
});

Deno.test("publishing the previewed inputs makes the preview the version", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const sandbox = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: built["id"],
    }),
  );
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const version = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "From the preview",
      acknowledgedWarnings: warnings,
    }),
  );
  // Same id, now a numbered version that does not expire. The sandbox room
  // keeps pointing at it.
  assertEquals(version["id"], sandbox["versionId"]);
  assertEquals([version["number"], version["expiresAt"]], [1, null]);
  assertEquals(s.maps.library.pinnedBy(sandbox["roomId"]), version["id"]);
  // A sandbox over a published version needs no preview row.
  const again = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: (await s.build(author, map.id))["id"],
    }),
  );
  assertEquals(again["versionId"], version["id"]);
});

Deno.test("a sandbox room that started a game is archived, not deleted", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const sandbox = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: built["id"],
    }),
  );
  s.t.storage.main.prepare(
    `INSERT INTO games (id, rules_version, geo_engine_version, content_version,
       seed_commitment, started_at) VALUES (?, 'r', 'g', 'c', 's', ?)`,
  ).run(sandbox["roomId"], "2026-12-23T10:00:00.000Z");
  await s.ok(
    await s.call(
      author,
      "DELETE",
      `/v1/maps/${map.id}/sandbox/${sandbox["roomId"]}`,
    ),
  );
  assertEquals(
    s.t.storage.main.prepare("SELECT status FROM rooms WHERE id = ?").get(
      sandbox["roomId"],
    ),
    { status: "archived" },
  );
  assertEquals(
    (await s.ok<{ items: unknown[] }>(
      await s.call(author, "GET", `/v1/maps/${map.id}/sandbox`),
    )).items,
    [],
  );
});

Deno.test("old superseded versions are collected after 180 days unless a room pins them", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const ids: string[] = [];
  const warningsOf = (b: Record<string, any>) =>
    b["result"].report.entries
      .map((
        e: { severity: string },
        i: number,
      ) => (e.severity === "warning" ? i : -1))
      .filter((i: number) => i >= 0);
  let revision = map.revision;
  for (const region of ["europe/a", "europe/b", "europe/c"]) {
    await s.ok(
      await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
        baseRevision: revision,
        patch: [{ op: "replace", path: "/region", value: region }],
      }),
    );
    revision++;
    const built = await s.build(author, map.id);
    const v = await s.ok<Record<string, any>>(
      await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
        buildId: built["id"],
        changelog: region,
        acknowledgedWarnings: warningsOf(built),
      }),
    );
    ids.push(v["id"]);
  }
  // A room pins version 1.
  s.t.storage.main.prepare(
    `INSERT INTO rooms (id, owner_user_id, map_version_id, time_zone,
       settings_json, status, created_at)
     VALUES ('gam_pin', ?, ?, 'Europe/Monaco', '{}', 'lobby', ?)`,
  ).run(author, ids[0]!, "2026-12-23T10:00:00.000Z");

  s.t.clock.advance(Temporal.Duration.from({ hours: 179 * 24 }));
  assertEquals(s.maps.library.collect(), []);
  s.t.clock.advance(Temporal.Duration.from({ hours: 2 * 24 }));
  // Version 2 is superseded and old and unreferenced. Version 1 is pinned.
  // Version 3 is current.
  const queued = () =>
    s.t.storage.main.prepare(
      "SELECT version_id FROM map_blob_gc ORDER BY version_id",
    ).all();
  assertEquals(queued(), []);
  assertEquals(s.maps.library.collect(), [ids[1]]);
  assert(s.maps.library.version(ids[0]!) !== null);
  assert(s.maps.library.version(ids[2]!) !== null);
  // The collected version's files are queued for the bucket sweep.
  assertEquals(queued(), [{ version_id: ids[1] }]);
});

Deno.test("room creation pins versions through the map library", async () => {
  const s = await setup();
  const author = s.user("Author");
  const host = s.user("Host");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((
      e: { severity: string },
      i: number,
    ) => (e.severity === "warning" ? i : -1))
    .filter((i: number) => i >= 0);
  const publish = async (b: Record<string, any>) =>
    await s.ok<Record<string, any>>(
      await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
        buildId: b["id"],
        changelog: "x",
        acknowledgedWarnings: warnings,
      }),
    );
  const v1 = await publish(built);
  const room = (over: Record<string, unknown>) =>
    s.call(host, "POST", "/v1/rooms", {
      name: "Game",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      ...over,
    });

  // A private map is not for other hosts. Shared, it is.
  await s.refused(
    await room({ mapVersionId: v1["id"] }),
    422,
    "room.map_unavailable",
  );
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "public",
    }),
  );

  // No version given: the map's latest one.
  const created = await s.ok<Record<string, any>>(
    await room({ mapId: map.id }),
  );
  assertEquals(created["map"].mapVersionId, v1["id"]);
  await s.refused(await room({}), 422, "request.invalid");

  // A newer version shows up as the upgrade of the lobby banner.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{ op: "replace", path: "/region", value: "europe/malta" }],
    }),
  );
  const v2 = await publish(await s.build(author, map.id));
  const pinned = await s.ok<Record<string, any>>(
    await s.call(
      host,
      "GET",
      `/v1/map-versions/${v1["id"]}?roomId=${created["id"]}`,
    ),
  );
  assertEquals(pinned["newerVersion"].id, v2["id"]);
  const upgraded = await s.ok<Record<string, any>>(
    await s.call(host, "PATCH", `/v1/rooms/${created["id"]}`, {
      mapVersionId: v2["id"],
    }),
  );
  assertEquals(upgraded["map"].mapVersionId, v2["id"]);
  assertEquals(s.maps.library.defaultVersion(host, map.id), v2["id"]);

  // A deprecated version needs a confirmation.
  await s.ok(
    await s.call(
      author,
      "POST",
      `/v1/maps/${map.id}/versions/${v1["id"]}/deprecate`,
    ),
  );
  await s.refused(
    await s.call(host, "PATCH", `/v1/rooms/${created["id"]}`, {
      mapVersionId: v1["id"],
    }),
    409,
    "map.version_deprecated",
  );
  await s.ok(
    await s.call(host, "PATCH", `/v1/rooms/${created["id"]}`, {
      mapVersionId: v1["id"],
      confirmDeprecated: true,
    }),
  );

  // A preview is for sandbox rooms only.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision + 1,
      patch: [{ op: "replace", path: "/region", value: "europe/andorra" }],
    }),
  );
  const preview = await s.build(author, map.id);
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/sandbox`, {
      buildId: preview["id"],
    }),
  );
  await s.refused(
    await s.call(author, "POST", "/v1/rooms", {
      name: "Game",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: preview["result"].versionId,
    }),
    409,
    "map.version_unusable",
  );
});

Deno.test("a build's region comes from the border, not from what the draft says", async () => {
  // A Geofabrik with Monaco round the border, inside a large Europe.
  const ring = (w: number, s: number, e: number, n: number) => [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
  const index = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          id: "europe",
          name: "Europe",
          urls: { pbf: "https://download.geofabrik.de/europe-latest.osm.pbf" },
        },
        geometry: { type: "Polygon", coordinates: [ring(-25, 34, 45, 72)] },
      },
      {
        type: "Feature",
        properties: {
          id: "monaco",
          name: "Monaco",
          parent: "europe",
          urls: {
            pbf: "https://download.geofabrik.de/europe/monaco-latest.osm.pbf",
          },
        },
        geometry: {
          type: "Polygon",
          coordinates: [ring(7.3, 43.6, 7.6, 43.9)],
        },
      },
    ],
  };
  const regions = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn: ((input: URL | RequestInfo) => {
      const url = new URL(String(input));
      return Promise.resolve(
        url.pathname === "/index-v1.json"
          ? Response.json(index)
          : new Response(null, { headers: { "content-length": "2000000" } }),
      );
    }) as typeof fetch,
  });
  const s = await setup({ regions });
  const owner = s.user("Ada");
  const map = await s.readyMap(owner);
  // An old draft names a region by hand; the border decides.
  await s.ok(
    await s.call(owner, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{ op: "add", path: "/region", value: "europe/italy" }],
    }),
  );
  const shown = await s.ok<{ region: Record<string, unknown> }>(
    await s.call(owner, "GET", `/v1/maps/${map.id}/draft/region`),
  );
  assertEquals(shown.region, {
    path: "europe/monaco",
    name: "Monaco",
    parentName: "Europe",
    bytes: 2_000_000,
    capBytes: 1_000_000,
    overCap: true,
  });
  const built = await s.build(owner, map.id);
  // Built from this draft: the stored region does not make it stale.
  assertEquals(built.matchesDraft, true);
  assertEquals(s.state.requests.at(-1)?.inputs.region, "europe/monaco");
});

Deno.test("an index that cannot be read is logged with a safe message, and answers 503", async () => {
  const regions = new RegionFinder({
    url: "https://geofabrik.test",
    fetchFn: (() =>
      Promise.reject(
        new TypeError(
          "error sending request for url (https://user:pw@geofabrik.test/index-v1.json?token=abc123&lat=45.07): connection reset",
        ),
      )) as typeof fetch,
  });
  const s = await setup({ regions });
  const owner = s.user("Ada");
  const map = await s.readyMap(owner);
  const shown = await s.call(owner, "GET", `/v1/maps/${map.id}/draft/region`);
  assertEquals(shown.status, 503);
  await shown.body?.cancel();
  const line = s.t.logs.map((l) => JSON.parse(l) as Record<string, unknown>)
    .find((l) => l.event === "map.region.index_failed");
  assertEquals(line?.errorName, "TypeError");
  assertEquals(
    line?.errorMessage,
    "error sending request for url (https://geofabrik.test/index-v1.json): connection reset",
  );
  assertEquals(line?.droppedFields, undefined);
});

Deno.test("a build is picked up again after the api restarted", async () => {
  const s = await setup();
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const started = await s.ok<{ id: string; state: string }>(
    await s.call(author, "POST", `/v1/maps/${map.id}/builds`),
  );
  assertEquals(started.state, "running");

  // A new process: nothing in memory, the same database and pipeline.
  const restarted = createMaps({
    db: s.t.storage.main,
    clock: s.t.clock,
    builds: new MapBuilds({
      client: s.client,
      logger: s.t.logger,
      retryDelay: Temporal.Duration.from({ milliseconds: 1 }),
    }),
    store: s.store,
    rooms: s.rooms,
  });
  await restarted.authoring!.getBuild(author, map.id, started.id, 0);
  await new Promise((r) => setTimeout(r, 20));
  const view = await restarted.authoring!.getBuild(
    author,
    map.id,
    started.id,
    0,
  );
  assertEquals(view.state, "succeeded");
  assert(view.result !== null);
  assertEquals(
    s.t.storage.main.prepare("SELECT COUNT(*) AS n FROM map_builds").get(),
    { n: 1 },
  );
});

Deno.test("builds and publishing answer 503 without a pipeline", async () => {
  const t = createTestAuth();
  const maps = createMaps({ db: t.storage.main, clock: t.clock });
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, trustedProxyHops: 1, maps },
  });
  const id = t.auth.accounts.createUser({
    displayName: "A",
    locale: "en",
    verified: true,
  });
  t.auth.entitlements.grant(id, "base", "admin", "test");
  const session = await t.auth.sessions.createSession(id, { platform: "ios" });
  const headers = {
    authorization: `Bearer ${session.accessToken}`,
    "content-type": "application/json",
  };
  const created = await app.handler(
    new Request("http://localhost/v1/maps", {
      method: "POST",
      headers: { ...headers, "idempotency-key": key() },
      body: JSON.stringify({ title: "T" }),
    }),
  );
  assertEquals(created.status, 200);
  const map = await created.json() as { id: string };
  const build = await app.handler(
    new Request(`http://localhost/v1/maps/${map.id}/builds`, {
      method: "POST",
      headers: { ...headers, "idempotency-key": key() },
    }),
  );
  assertEquals(build.status, 503);
});

// ---- Access to a version's files ----

Deno.test("a version's file URLs go to its owner, to the members of a room that pins it and to anyone once it is shared", async () => {
  const s = await setup();
  const author = s.user("Author");
  const host = s.user("Host");
  const guest = s.user("Guest");
  const stranger = s.user("Stranger");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((e: { severity: string }, i: number) =>
      e.severity === "warning" ? i : -1
    )
    .filter((i: number) => i >= 0);
  const v1 = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: warnings,
    }),
  );
  const access = (who: string | null, query = "") =>
    s.call(who, "GET", `/v1/map-versions/${v1["id"]}/access${query}`);

  // The owner reads it. A private map is closed to others and to anonymous callers.
  const own = await s.ok<Record<string, any>>(await access(author));
  assertEquals(own["mapVersionId"], v1["id"]);
  assertEquals(own["files"].map((f: any) => f.id), ["bundle"]);
  assertEquals(own["files"][0].role, "bundle");
  const url = new URL(own["files"][0].url);
  assertEquals(url.host, "maps.storage.test");
  assertEquals(url.pathname.startsWith(`/maps/maps/pm/${v1["id"]}/`), true);
  assertEquals(url.searchParams.get("X-Amz-Expires"), String(48 * 3600));
  await s.refused(await access(host), 404, "map.version_not_found");
  await s.refused(await access(stranger), 404, "map.version_not_found");
  assertEquals((await access(null)).status, 401);

  // A room that pins the version lets its members in, whatever the sharing.
  const room = await s.ok<Record<string, any>>(
    await s.call(author, "POST", "/v1/rooms", {
      name: "Game",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: v1["id"],
    }),
  );
  const invite = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/rooms/${room["id"]}/invites`, {}),
  );
  await s.ok(
    await s.call(guest, "POST", `/v1/invites/${invite["token"]}/accept`),
  );
  // Without the room the private map is still closed to the guest.
  await s.refused(await access(guest), 404, "map.version_not_found");
  const member = await s.ok<Record<string, any>>(
    await access(guest, `?roomId=${room["id"]}`),
  );
  // Members get the same URLs as the owner, so their caches are shared.
  assertEquals(member, own);
  // Not a member, or another room: closed.
  await s.refused(
    await access(stranger, `?roomId=${room["id"]}`),
    404,
    "map.version_not_found",
  );
  await s.refused(
    await access(guest, "?roomId=gam_other"),
    404,
    "map.version_not_found",
  );

  // Shared: any signed-in user.
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "unlisted",
    }),
  );
  await s.ok(await access(stranger));
  await s.ok(await access(host));

  // The answer may be kept briefly by the client, and one part can be asked for.
  const res = await access(stranger, "?part=basemap");
  assertEquals(res.headers.get("cache-control"), "private, max-age=300");
  assertEquals((await res.json()).files, []);
  assertEquals((await access(stranger, "?part=other")).status, 422);
});

Deno.test("the editor reads the files of its map's builds, and nobody else does", async () => {
  const s = await setup();
  const author = s.user("Author");
  const stranger = s.user("Stranger");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const access = (who: string | null, id = built["id"], query = "") =>
    s.call(who, "GET", `/v1/maps/${map.id}/builds/${id}/access${query}`);

  const own = await s.ok<Record<string, any>>(await access(author));
  assertEquals(own["mapVersionId"], built["result"].versionId);
  assertEquals(own["files"].map((f: any) => f.id), ["bundle"]);
  assertEquals(
    new URL(own["files"][0].url).pathname.startsWith(
      `/maps/maps/pm/${built["result"].versionId}/`,
    ),
    true,
  );
  // Before anything is published, and whether or not the map is shared.
  await s.ok(
    await s.call(author, "PATCH", `/v1/maps/${map.id}`, {
      visibility: "unlisted",
    }),
  );
  await s.refused(await access(stranger), 403, "auth.forbidden");
  assertEquals((await access(null)).status, 401);
  await s.refused(
    await access(author, "mbd_missing"),
    404,
    "map.build_not_found",
  );
  const basemap = await s.ok<Record<string, any>>(
    await access(author, built["id"], "?part=basemap"),
  );
  assertEquals(basemap["files"], []);
});

Deno.test("a room reads the version it pinned and no other, and a missing version is a 404", async () => {
  const s = await setup();
  const author = s.user("Author");
  const guest = s.user("Guest");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const warnings = built["result"].report.entries
    .map((e: { severity: string }, i: number) =>
      e.severity === "warning" ? i : -1
    )
    .filter((i: number) => i >= 0);
  const publish = async (b: Record<string, any>) =>
    await s.ok<Record<string, any>>(
      await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
        buildId: b["id"],
        changelog: "x",
        acknowledgedWarnings: warnings,
      }),
    );
  const v1 = await publish(built);
  const room = await s.ok<Record<string, any>>(
    await s.call(author, "POST", "/v1/rooms", {
      name: "Game",
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: v1["id"],
    }),
  );
  const invite = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/rooms/${room["id"]}/invites`, {}),
  );
  await s.ok(
    await s.call(guest, "POST", `/v1/invites/${invite["token"]}/accept`),
  );

  // A newer version is not the one the room pinned.
  await s.ok(
    await s.call(author, "POST", `/v1/maps/${map.id}/draft/edits`, {
      baseRevision: map.revision,
      patch: [{ op: "replace", path: "/region", value: "europe/malta" }],
    }),
  );
  const v2 = await publish(await s.build(author, map.id));
  await s.ok(
    await s.call(
      guest,
      "GET",
      `/v1/map-versions/${v1["id"]}/access?roomId=${room["id"]}`,
    ),
  );
  await s.refused(
    await s.call(
      guest,
      "GET",
      `/v1/map-versions/${v2["id"]}/access?roomId=${room["id"]}`,
    ),
    404,
    "map.version_not_found",
  );

  // A version that does not exist, and an id that is not one.
  await s.refused(
    await s.call(
      author,
      "GET",
      `/v1/map-versions/mv_${"0".repeat(64)}/access`,
    ),
    404,
    "map.version_not_found",
  );
  assertEquals(
    (await s.call(author, "GET", "/v1/map-versions/nope/access")).status,
    422,
  );
});

Deno.test("file URLs need a maps bucket that can sign", async () => {
  const s = await setup({ unsigned: true });
  const author = s.user("Author");
  const map = await s.readyMap(author);
  const built = await s.build(author, map.id);
  const version = await s.ok<Record<string, any>>(
    await s.call(author, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: built["id"],
      changelog: "First",
      acknowledgedWarnings: built["result"].report.entries
        .map((e: { severity: string }, i: number) =>
          e.severity === "warning" ? i : -1
        )
        .filter((i: number) => i >= 0),
    }),
  );
  await s.refused(
    await s.call(author, "GET", `/v1/map-versions/${version["id"]}/access`),
    503,
    "server.unavailable",
  );
});
