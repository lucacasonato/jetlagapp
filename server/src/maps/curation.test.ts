// deno-lint-ignore-file no-explicit-any
// Curation through the whole HTTP stack (MAP-06b): review queues, decisions in
// bulk as one undoable edit, manual features, stations, category definitions
// and provenance. The pipeline is a fake that publishes the golden bundle and
// a candidates file, and applies accept and reject decisions the way the real
// one does (the real application is tested in the runner).
import { assert, assertEquals } from "@std/assert";
import {
  artifactKey,
  canonicalJson,
  type MapBundle,
  sha256Hex,
} from "@jetlag/geo/format";
import type {
  BuildEvent,
  BuildRequest,
  CandidateRecord,
  CandidatesFile,
  CurationDecision,
  SubmitResponse,
} from "@jetlag/maps-protocol";
import type { Problem } from "@jetlag/api";
import { MemoryBlobStore } from "../drivers/blob.ts";
import { RoomService } from "../rooms/mod.ts";
import { createApp } from "../server.ts";
import { createTestAuth } from "../auth/testing.ts";
import { buildGoldenMap, publishBundle } from "../geo/testing.ts";
import { MapBuilds } from "./builds.ts";
import { createMaps } from "./mod.ts";

let counter = 0;
const key = () =>
  `01924f4e-0000-7000-9000-${String(++counter).padStart(12, "0")}`;

const BORDER = [7.4, 43.7, 7.5, 43.8];

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new CompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const cand = (
  id: string,
  category: string,
  over: Partial<CandidateRecord> = {},
): CandidateRecord => ({
  id,
  category: category as CandidateRecord["category"],
  name: id,
  lonE6: 7_420_000,
  latE6: 43_730_000,
  confidence: "medium",
  signals: [],
  suggestReject: false,
  status: "queue",
  sources: [{ kind: "osm", ref: id }],
  ...over,
});

/** What the pipeline would write for these inputs. */
function candidatesFor(
  mapVersionId: string,
  decisions: readonly CurationDecision[],
  variant: "base" | "later" = "base",
): CandidatesFile {
  const museums = [
    cand("osm:n1", "museum", {
      status: "included",
      confidence: "high",
      selectedBy: { ruleId: "museum.confidence.high" },
    }),
    cand("osm:n2", "museum", {
      signals: ["name_missing"],
      impact: 7,
      name: undefined,
    }),
    cand("osm:n3", "museum", {
      signals: ["conflicting_tags", "kind_gallery"],
      impact: 3,
      name: "Galerie",
    }),
    cand("osm:n4", "museum", {
      confidence: "low",
      status: "suggestion",
      signals: ["wikidata_only"],
      sources: [{ kind: "wikidata", ref: "wikidata:Q4" }],
      impact: 1,
    }),
    cand("osm:n5", "museum", {
      signals: ["name_missing"],
      impact: 9,
      name: undefined,
    }),
  ];
  if (variant === "later") {
    museums.push(cand("osm:n6", "museum", { name: "Nouveau", impact: 2 }));
    museums[2] = { ...museums[2]!, osmTag: "tourism=gallery" };
    museums[3] = { ...museums[3]!, lonE6: museums[3]!.lonE6 + 2_000 };
    // The author renamed it, so the name is not new data.
    museums[1] = {
      ...museums[1]!,
      name: "Chez N2",
      decisions: [{
        id: "dec_rename",
        by: "user_1",
        at: "2026-12-23T10:00:00Z",
        action: "rename",
        category: "museum",
        target: "osm:n2",
        name: "Chez N2",
      }],
    };
  }
  // Accept and reject, as the pipeline applies them.
  const applied = museums.map((c) => {
    const mine = decisions.filter((d) =>
      d.category === "museum" && d.target === c.id &&
      (d.action === "accept" || d.action === "reject")
    );
    const last = mine.at(-1);
    if (last === undefined) return c;
    return {
      ...c,
      status: last.action === "accept"
        ? "included" as const
        : "rejected" as const,
      ...(last.action === "accept"
        ? { selectedBy: { decisionId: last.id } }
        : { selectedBy: undefined }),
      decisions: mine,
    };
  });
  const counts: Record<string, number> = {
    included: 0,
    queue: 0,
    suggestion: 0,
    rejected: 0,
    outside_border: 0,
  };
  for (const c of applied) counts[c.status]!++;
  const reviewed = <T extends object>(
    item: T,
    category: string,
    target: string,
  ): T => {
    const mine = decisions.filter((d) =>
      d.category === category && d.target === target &&
      (d.action === "accept" || d.action === "reject" || d.action === "restore")
    );
    return mine.length === 0 ? item : { ...item, decisions: [...mine] };
  };
  return {
    format: "jetlag.map-candidates",
    formatVersion: 2,
    mapVersionId,
    genericAdminDefaults: false,
    divisions: [],
    sourceSnapshot: {
      osmReplicationAt: "2026-12-22T21:21:12Z",
      wikidataDumpAt: "2026-12-01T00:00:00Z",
    },
    review: {
      transit: [
        {
          kind: "merge",
          refs: ["osm:n10", "osm:n11"],
          distanceM: 120,
          similarity: 0.5,
        },
        {
          kind: "name",
          refs: ["osm:n10", "gtfs:feed:s1"],
          names: ["Zürich HB", "Zürich Hauptbahnhof"],
          similarity: 0.7,
        },
      ],
      coastline: [
        reviewed(
          {
            id: "c1",
            included: true,
            lengthM: 300,
            widthRangeM: [900, 1700],
            geometry: {
              type: "LineString" as const,
              coordinates: [[7.41, 43.71], [7.42, 43.72]] as [number, number][],
            },
          },
          "coastline",
          "c1",
        ),
        reviewed(
          {
            id: "c2",
            included: false,
            lengthM: 800,
            widthRangeM: [900, 1700],
            geometry: {
              type: "LineString" as const,
              coordinates: [[7.43, 43.71], [7.44, 43.72]] as [number, number][],
            },
          },
          "coastline",
          "c2",
        ),
      ],
      bodyOfWater: [
        reviewed(
          {
            id: "w1",
            ref: "osm:w1",
            name: "Étang",
            areaM2: 900,
            lonE6: 7_430_000,
            latE6: 43_720_000,
            confidence: "medium" as const,
            signals: ["below_size_threshold"],
          },
          "body_of_water",
          "osm:w1",
        ),
        reviewed(
          {
            id: "w2",
            ref: "osm:w2",
            areaM2: 250_000,
            lonE6: 7_440_000,
            latE6: 43_730_000,
            confidence: "medium" as const,
            signals: ["name_missing"],
          },
          "body_of_water",
          "osm:w2",
        ),
      ],
    },
    stations: [
      {
        id: "st_a",
        name: "Zürich HB",
        lonE6: 7_410_000,
        latE6: 43_710_000,
        members: ["osm:n10"],
        anchor: "osm:n10",
        lines: ["osm:r1"],
        departuresPerDay: 4,
      },
      {
        id: "st_b",
        name: "Zürich Hauptbahnhof",
        lonE6: 7_411_000,
        latE6: 43_710_000,
        members: ["osm:n11", "gtfs:feed:s1"],
        anchor: "osm:n11",
        lines: ["gtfs:feed:route:2", "osm:r1"],
        departuresPerDay: 30,
      },
      {
        // 24 m from the west edge of the border, and no schedule.
        id: "st_c",
        name: "Bord",
        lonE6: 7_400_300,
        latE6: 43_750_000,
        members: ["osm:n12"],
        anchor: "osm:n12",
        lines: ["osm:r9"],
      },
    ],
    orphans: {
      features: [{
        decisionId: "old",
        action: "accept",
        category: "museum",
        target: "osm:n404",
      }],
      transit: [{ kind: "station", ref: "osm:n999" }],
    },
    categories: {
      museum: {
        enabled: true,
        options: { galleriesCount: false },
        counts,
        overCap: 0,
        candidates: applied,
      },
      park: {
        enabled: true,
        options: { minParkAreaHa: 0.5 },
        counts: { included: 1 },
        overCap: 0,
        candidates: [cand("osm:w4", "park", {
          status: "included",
          confidence: "high",
        })],
      },
    },
  };
}

function fakePipeline(
  store: MemoryBlobStore,
  bundle: MapBundle,
  state: {
    requests: BuildRequest[];
    withCandidates: boolean;
    variant: "base" | "later";
  },
) {
  const jobs = new Map<string, BuildEvent[]>();
  return {
    async submit(request: BuildRequest): Promise<SubmitResponse> {
      state.requests.push(request);
      if (!jobs.has(request.inputHash)) {
        const mapVersionId = `mv_${request.inputHash}` as MapBundle[
          "mapVersionId"
        ];
        const built = { ...bundle, mapVersionId, validation: [] };
        const manifestKey = await publishBundle(store, built);
        const sha = manifestKey.split("/").at(-1)!.split(".")[0]!;
        let candidates;
        if (state.withCandidates) {
          const bytes = await gzip(
            // The JSON round trip drops the members that are undefined.
            new TextEncoder().encode(canonicalJson(JSON.parse(JSON.stringify(
              candidatesFor(
                mapVersionId,
                request.inputs.curation?.decisions ?? [],
                state.variant,
              ),
            )))),
          );
          const candidatesSha = await sha256Hex(bytes);
          const path = artifactKey(
            mapVersionId,
            candidatesSha,
            "candidates.json.gz",
          );
          await store.put(path, bytes);
          candidates = { path, sha256: candidatesSha };
        }
        const base = {
          at: "2026-12-23T10:00:00Z",
          buildId: request.buildId,
          inputHash: request.inputHash,
          attempt: 1,
        };
        jobs.set(request.inputHash, [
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
              ...(candidates === undefined ? {} : { candidates }),
            },
          },
        ]);
      }
      return {
        status: {
          inputHash: request.inputHash,
          buildId: request.buildId,
          state: "running",
          attempt: 1,
          lastSeq: 0,
        },
        created: true,
      };
    },
    async *events(inputHash: string, after: number) {
      for (const event of jobs.get(inputHash) ?? []) {
        if (event.seq > after) yield event;
      }
    },
  };
}

async function setup(options: { withCandidates?: boolean } = {}) {
  const t = createTestAuth();
  const store = new MemoryBlobStore();
  const golden = await buildGoldenMap();
  const state = {
    requests: [] as BuildRequest[],
    withCandidates: options.withCandidates ?? true,
    variant: "base" as "base" | "later",
  };
  const builds = new MapBuilds({
    client: fakePipeline(store, golden.bundle, state),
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
  });
  rooms.attachMaps(maps.library);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, trustedProxyHops: 1, maps, rooms },
  });
  const tokens = new Map<string, string>();

  async function call(
    who: string,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    let token = tokens.get(who);
    if (token === undefined) {
      token = (await t.auth.sessions.createSession(who, { platform: "ios" }))
        .accessToken;
      tokens.set(who, token);
    }
    const headers = new Headers({ authorization: `Bearer ${token}` });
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
  async function ok<T = Record<string, any>>(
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
  const user = (name: string): string => {
    const id = t.auth.accounts.createUser({
      displayName: name,
      locale: "en",
      verified: true,
    });
    t.auth.entitlements.grant(id, "base", "admin", "test");
    return id;
  };

  async function readyMap(owner: string) {
    const map = await ok<{ id: string }>(
      await call(owner, "POST", "/v1/maps", { title: "Monaco" }),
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
  async function build(owner: string, mapId: string) {
    const started = await ok<{ id: string }>(
      await call(owner, "POST", `/v1/maps/${mapId}/builds`),
    );
    await new Promise((r) => setTimeout(r, 20));
    return await ok<Record<string, any>>(
      await call(owner, "GET", `/v1/maps/${mapId}/builds/${started.id}`),
    );
  }
  const draft = async (owner: string, mapId: string) =>
    await ok<Record<string, any>>(
      await call(owner, "GET", `/v1/maps/${mapId}/draft`),
    );
  async function decide(
    owner: string,
    mapId: string,
    baseRevision: number,
    actions: unknown[],
    extra: Record<string, unknown> = {},
  ) {
    return await call(owner, "POST", `/v1/maps/${mapId}/curation/decisions`, {
      baseRevision,
      actions,
      ...extra,
    });
  }

  return { t, state, call, ok, refused, user, readyMap, build, draft, decide };
}

const features = (mapId: string, query: string) =>
  `/v1/maps/${mapId}/curation/features?${query}`;

Deno.test("the queue lists a category by tab, sorted by impact, with paging and filters", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.refused(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation`),
    409,
    "map.build_not_ready",
  );
  const built = await s.build(owner, map.id);
  assertEquals(built.state, "succeeded");

  const summary = await s.ok(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation`),
  );
  assertEquals(summary.matchesDraft, true);
  assertEquals(
    summary.categories.find((c: any) => c.key === "museum").counts,
    { included: 1, queue: 3, suggestion: 1, rejected: 0, outside_border: 0 },
  );
  assertEquals(summary.stations, { merge: 1, name: 1 });
  assertEquals([summary.coastline, summary.bodyOfWater], [2, 2]);
  assertEquals(summary.orphans, { features: 1, transit: 1 });

  const queue = await s.ok(
    await s.call(owner, "GET", features(map.id, "category=museum")),
  );
  assertEquals(queue.items.map((i: any) => i.id), [
    "osm:n5",
    "osm:n2",
    "osm:n3",
  ]);
  assertEquals(queue.items[0].lon, 7.42);
  assertEquals(queue.nextCursor, null);

  const paged = await s.ok(
    await s.call(owner, "GET", features(map.id, "category=museum&limit=2")),
  );
  assertEquals(paged.items.length, 2);
  const rest = await s.ok(
    await s.call(
      owner,
      "GET",
      features(map.id, `category=museum&limit=2&cursor=${paged.nextCursor}`),
    ),
  );
  assertEquals(rest.items.map((i: any) => i.id), ["osm:n3"]);

  const signal = await s.ok(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=museum&signal=kind_gallery"),
    ),
  );
  assertEquals(signal.items.map((i: any) => i.id), ["osm:n3"]);
  const named = await s.ok(
    await s.call(owner, "GET", features(map.id, "category=museum&q=galer")),
  );
  assertEquals(named.items.map((i: any) => i.id), ["osm:n3"]);
  const suggestions = await s.ok(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=museum&status=suggestion&source=wikidata"),
    ),
  );
  assertEquals(suggestions.items.map((i: any) => i.id), ["osm:n4"]);

  // Stations, coast and water are read-only lists.
  const stations = await s.ok(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation/stations`),
  );
  assertEquals(stations.items.map((i: any) => [i.kind, i.answered]), [
    ["merge", false],
    ["name", false],
  ]);
  assertEquals(stations.items[0].stations.map((x: any) => x.id), [
    "st_a",
    "st_b",
  ]);
  const water = await s.ok(
    await s.call(
      owner,
      "GET",
      `/v1/maps/${map.id}/curation/areas?kind=body_of_water`,
    ),
  );
  assertEquals(water.items[0].name, "Étang");
  const orphans = await s.ok(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation/orphans`),
  );
  assertEquals(orphans.features[0].target, "osm:n404");

  // Only the owner reads the queues.
  const other = s.user("Other");
  await s.refused(
    await s.call(other, "GET", `/v1/maps/${map.id}/curation`),
    404,
    "map.not_found",
  );
});

Deno.test("a bulk decision is one undoable edit that every later build applies again", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);
  const select = {
    category: "museum",
    status: "queue",
    signals: ["name_missing"],
  };

  // The preview counts per signal and writes nothing.
  const preview = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [
      { type: "accept", select },
    ], { dryRun: true }),
  );
  assertEquals(preview.dryRun, true);
  assertEquals(preview.decisions, 2);
  assertEquals(preview.byCategory, { museum: 2 });
  assertEquals(preview.bySignal, { name_missing: 2 });
  assertEquals((await s.draft(owner, map.id)).revision, map.revision);

  const done = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [
      { type: "accept", select },
      {
        type: "reject",
        targets: [{ category: "museum", ref: "osm:n3" }],
        reason: "not_public",
        note: "private collection",
      },
    ]),
  );
  assertEquals(done.decisions, 3);
  assertEquals(done.revision, map.revision + 1);
  assertEquals(done.canUndo, true);

  const doc = (await s.draft(owner, map.id)).document;
  const decisions = doc.curation.decisions;
  assertEquals(
    decisions.map((d: any) => [d.action, d.target, d.by !== undefined]),
    [
      ["accept", "osm:n5", true],
      ["accept", "osm:n2", true],
      ["reject", "osm:n3", true],
    ],
  );
  assertEquals(decisions[2].reason, "not_public");
  assertEquals(decisions[2].note, "private collection");
  assert(Temporal.Instant.from(decisions[0].at));

  // Before the next build the lists already show the decisions, as pending.
  const included = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=museum&status=included"),
    ),
  );
  assertEquals(included.items.map((i: any) => [i.id, i.pending]).sort(), [
    ["osm:n1", false],
    ["osm:n2", true],
    ["osm:n5", true],
  ]);
  const excluded = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=museum&status=rejected"),
    ),
  );
  assertEquals(excluded.items[0].decision.action, "reject");
  assertEquals(
    (await s.ok<any>(
      await s.call(owner, "GET", `/v1/maps/${map.id}/curation`),
    )).matchesDraft,
    false,
  );

  // The rebuild gets the decisions as inputs, so the pipeline applies them again.
  const rebuilt = await s.build(owner, map.id);
  assertEquals(rebuilt.state, "succeeded");
  const sent = s.state.requests.at(-1)!.inputs.curation!.decisions;
  assertEquals(sent.map((d) => d.id), decisions.map((d: any) => d.id));
  const after = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=museum&status=included"),
    ),
  );
  assertEquals(after.items.map((i: any) => [i.id, i.pending]).sort(), [
    ["osm:n1", false],
    ["osm:n2", false],
    ["osm:n5", false],
  ]);
  assertEquals(
    (await s.ok<any>(
      await s.call(owner, "GET", `/v1/maps/${map.id}/curation`),
    )).matchesDraft,
    true,
  );

  // One undo takes the whole bulk action back.
  const undone = await s.ok<any>(
    await s.call(owner, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: done.revision,
    }),
  );
  assertEquals(
    (await s.draft(owner, map.id)).document.curation?.decisions ?? [],
    [],
  );
  assertEquals(undone.revision, done.revision + 1);
});

Deno.test("deciding refuses unknown targets, stale revisions and too many targets", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);

  const missing = await s.refused(
    await s.decide(owner, map.id, map.revision, [{
      type: "accept",
      targets: [{ category: "museum", ref: "osm:n404" }],
    }]),
    404,
    "map.feature_not_found",
  );
  assertEquals(missing.params["ref"], "osm:n404");
  await s.refused(
    await s.decide(owner, map.id, map.revision + 7, [{
      type: "accept",
      targets: [{ category: "museum", ref: "osm:n2" }],
    }]),
    409,
    "map.draft_conflict",
  );
  // Naming both ways to pick targets is invalid.
  const both = await s.call(
    owner,
    "POST",
    `/v1/maps/${map.id}/curation/decisions`,
    {
      baseRevision: map.revision,
      actions: [{
        type: "accept",
        targets: [{ category: "museum", ref: "osm:n2" }],
        select: { category: "museum" },
      }],
    },
  );
  assertEquals(both.status, 422);
  // A line has no icon to move.
  await s.refused(
    await s.decide(owner, map.id, map.revision, [{
      type: "station.move",
      ref: "osm:unknown",
      lon: 7.4,
      lat: 43.7,
    }]),
    404,
    "map.feature_not_found",
  );
  assertEquals((await s.draft(owner, map.id)).revision, map.revision);
});

Deno.test("add, rename, move, merge, split and recategorize become decisions keyed by source refs", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);

  // Adding needs no build.
  const added = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [{
      type: "add",
      category: "zoo",
      name: "Petit Zoo",
      lon: 7.46,
      lat: 43.76,
      note: "behind the station",
    }]),
  );
  const ref = added.added[0].ref as string;
  assert(/^manual:[A-Za-z0-9_-]{1,40}$/.test(ref), ref);
  await s.build(owner, map.id);

  // It shows at once in the included tab, as pending.
  const zoos = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=zoo&status=included"),
    ),
  );
  assertEquals(zoos.items.map((i: any) => [i.id, i.name, i.pending]), [
    [ref, "Petit Zoo", true],
  ]);

  const rev = added.revision;
  const edit = await s.ok<any>(
    await s.decide(owner, map.id, rev, [
      { type: "rename", category: "museum", ref: "osm:n3", name: "Galerie 3" },
      {
        type: "move",
        category: "museum",
        ref: "osm:n3",
        lon: 7.45,
        lat: 43.75,
      },
      {
        type: "recategorize",
        category: "museum",
        ref: "osm:n5",
        to: "library",
      },
      {
        type: "merge",
        category: "museum",
        ref: "osm:n2",
        members: ["osm:n3"],
        name: "Musée 2",
      },
      { type: "split", category: "museum", ref: "osm:n4" },
      { type: "rename", category: "zoo", ref, name: "Zoo" },
    ]),
  );
  assertEquals(edit.decisions, 6);
  const decisions = (await s.draft(owner, map.id)).document.curation
    .decisions;
  assertEquals(
    decisions.map((d: any) => [d.action, d.category, d.target]),
    [
      ["add", "zoo", ref],
      ["rename", "museum", "osm:n3"],
      ["move", "museum", "osm:n3"],
      ["recategorize", "museum", "osm:n5"],
      ["merge", "museum", "osm:n2"],
      ["split", "museum", "osm:n4"],
      ["rename", "zoo", ref],
    ],
  );
  assertEquals(decisions[4].members, ["osm:n3"]);
  assertEquals(decisions[3].to, "library");
  assertEquals(decisions[1].by, owner);

  // The overlay shows the new name and icon.
  const museums = await s.ok<any>(
    await s.call(owner, "GET", features(map.id, "category=museum")),
  );
  const n3 = museums.items.find((i: any) => i.id === "osm:n3");
  assertEquals([n3.name, n3.lon, n3.lat, n3.pending], [
    "Galerie 3",
    7.45,
    43.75,
    true,
  ]);
});

Deno.test("station answers go to the transit overrides with a stamp", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);

  const done = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [
      { type: "station.merge", refs: ["osm:n10", "osm:n11"] },
      { type: "station.rename", ref: "st_a", name: "Zürich HB" },
      { type: "station.remove", ref: "osm:n11", reason: "closed_permanently" },
      {
        type: "station.add",
        name: "Neue Haltestelle",
        lon: 7.43,
        lat: 43.72,
        modes: ["bus"],
      },
    ]),
  );
  assertEquals(done.decisions, 4);
  const overrides = (await s.draft(owner, map.id)).document.transit.overrides;
  assertEquals(overrides.merges[0].refs, ["osm:n10", "osm:n11"]);
  assertEquals(overrides.merges[0].decision.by, owner);
  assertEquals(overrides.stations.map((x: any) => x.ref), ["st_a", "osm:n11"]);
  assertEquals(overrides.stations[1].remove, { reason: "closed_permanently" });
  assertEquals(overrides.added[0].name, "Neue Haltestelle");
  assertEquals(done.added[0].category, "station");

  // The merge question counts as answered.
  const stations = await s.ok<any>(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation/stations`),
  );
  assertEquals(stations.items.map((i: any) => i.answered), [true, true]);

  // Provenance of a station lists the decisions on its stops.
  const rebuilt = await s.build(owner, map.id);
  assertEquals(rebuilt.state, "succeeded");
  const prov = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      `/v1/maps/${map.id}/curation/stations/provenance?id=st_b`,
    ),
  );
  assertEquals(
    prov.decisions.map((d: any) => d.action).sort(),
    ["station.merge", "station.remove"],
  );
  assertEquals(prov.members.map((m: any) => m.ref), [
    "osm:n11",
    "gtfs:feed:s1",
  ]);

  // Restore takes the rename and the removal back, by station id or by stop.
  await s.ok(
    await s.decide(owner, map.id, done.revision, [
      { type: "station.restore", ref: "st_a" },
      { type: "station.restore", ref: "osm:n11" },
    ]),
  );
  const after = (await s.draft(owner, map.id)).document.transit.overrides;
  assertEquals(after.stations, []);

  await s.refused(
    await s.decide(owner, map.id, done.revision + 1, [
      { type: "station.rename", ref: "nowhere", name: "X" },
    ]),
    404,
    "map.feature_not_found",
  );
});

Deno.test("category definitions are edited in the draft and reach the build inputs", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);

  // Before any build, the definitions can be edited.
  const first = await s.ok<any>(
    await s.call(
      owner,
      "PATCH",
      `/v1/maps/${map.id}/curation/categories/museum`,
      {
        baseRevision: map.revision,
        authorDefinition: "  Includes the Kunsthaus annex. ",
        reviewPolicy: "inclusive",
      },
    ),
  );
  assertEquals(
    first.category.authorDefinition,
    "Includes the Kunsthaus annex.",
  );
  assertEquals(first.category.reviewPolicy, "inclusive");
  assertEquals(first.category.definitionKey, "map.category.museum.definition");

  await s.build(owner, map.id);
  const bad = await s.call(
    owner,
    "PATCH",
    `/v1/maps/${map.id}/curation/categories/museum`,
    { baseRevision: first.revision, options: { nonsense: true } },
  );
  assertEquals(bad.status, 422);
  const wrongType = await s.call(
    owner,
    "PATCH",
    `/v1/maps/${map.id}/curation/categories/museum`,
    { baseRevision: first.revision, options: { galleriesCount: 3 } },
  );
  assertEquals(wrongType.status, 422);
  const set = await s.ok<any>(
    await s.call(
      owner,
      "PATCH",
      `/v1/maps/${map.id}/curation/categories/museum`,
      {
        baseRevision: first.revision,
        options: { galleriesCount: true },
        enabled: true,
      },
    ),
  );
  assertEquals(set.category.options, { galleriesCount: true });

  const list = await s.ok<any>(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation/categories`),
  );
  const museum = list.items.find((c: any) => c.key === "museum");
  assertEquals(museum.counts.queue, 3);
  assertEquals(museum.authorDefinition, "Includes the Kunsthaus annex.");

  // The next build carries them.
  await s.build(owner, map.id);
  assertEquals(s.state.requests.at(-1)!.inputs.categories?.["museum"], {
    authorDefinition: "Includes the Kunsthaus annex.",
    reviewPolicy: "inclusive",
    options: { galleriesCount: true },
    enabled: true,
  });

  // `null` takes the author's text away.
  const cleared = await s.ok<any>(
    await s.call(
      owner,
      "PATCH",
      `/v1/maps/${map.id}/curation/categories/museum`,
      { baseRevision: set.revision, authorDefinition: null },
    ),
  );
  assertEquals(cleared.category.authorDefinition, null);
  await s.refused(
    await s.call(
      owner,
      "PATCH",
      `/v1/maps/${map.id}/curation/categories/not_a_category`,
      { baseRevision: cleared.revision, enabled: false },
    ),
    404,
    "map.feature_not_found",
  );
});

Deno.test("provenance lists sources with their versions and every decision", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);
  const done = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [
      { type: "reject", targets: [{ category: "museum", ref: "osm:n1" }] },
      { type: "restore", targets: [{ category: "museum", ref: "osm:n1" }] },
    ]),
  );
  assertEquals(done.decisions, 2);
  const url = (ref: string) =>
    `/v1/maps/${map.id}/curation/provenance?category=museum&ref=${
      encodeURIComponent(ref)
    }`;

  // Before the build has seen them, the decisions are listed after the build's own.
  const pending = await s.ok<any>(await s.call(owner, "GET", url("osm:n1")));
  assertEquals(pending.decisions.map((d: any) => d.action), [
    "reject",
    "restore",
  ]);
  assertEquals(pending.decisions[0].by, owner);
  assertEquals(pending.selectedBy, { ruleId: "museum.confidence.high" });
  assertEquals(pending.sources, [
    { kind: "osm", ref: "osm:n1", sourceVersion: "2026-12-22T21:21:12Z" },
  ]);

  const wiki = await s.ok<any>(await s.call(owner, "GET", url("osm:n4")));
  assertEquals(wiki.sources[0].sourceVersion, "2026-12-01T00:00:00Z");
  assertEquals(wiki.selectedBy, null);
  assertEquals(wiki.manual, false);

  // A decision the build applied: the pipeline's list and the author's agree.
  const accepted = await s.ok<any>(
    await s.decide(owner, map.id, done.revision, [
      { type: "accept", targets: [{ category: "museum", ref: "osm:n2" }] },
    ]),
  );
  await s.build(owner, map.id);
  const n2 = await s.ok<any>(await s.call(owner, "GET", url("osm:n2")));
  assertEquals(n2.status, "included");
  assertEquals(n2.decisions.length, 1);
  assertEquals(n2.selectedBy.decisionId, n2.decisions[0].id);
  assert(accepted.revision > done.revision);

  await s.refused(
    await s.call(owner, "GET", url("osm:n404")),
    404,
    "map.feature_not_found",
  );
});

Deno.test("builds without a candidates file are not ready for curation", async () => {
  const s = await setup({ withCandidates: false });
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  const built = await s.build(owner, map.id);
  assertEquals(built.state, "succeeded");
  await s.refused(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation`),
    409,
    "map.build_not_ready",
  );
  // An unknown build is a different answer.
  await s.refused(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation?buildId=nope`),
    404,
    "map.build_not_found",
  );
  // Categories can still be listed and edited.
  const list = await s.ok<any>(
    await s.call(owner, "GET", `/v1/maps/${map.id}/curation/categories`),
  );
  assert(list.items.some((c: any) => c.key === "museum"));
  assertEquals(list.items[0].counts, null);
});

// ---- MAP-06c: follow-ups ----

const areas = (mapId: string, query: string) =>
  `/v1/maps/${mapId}/curation/areas?${query}`;

Deno.test("coastline and water items take accept, reject and restore like features", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);

  const coast = await s.ok<any>(
    await s.call(owner, "GET", areas(map.id, "kind=coastline")),
  );
  assertEquals(
    coast.items.map((i: any) => [i.id, i.included, i.status, i.pending]),
    [["c1", true, "queue", false], ["c2", false, "queue", false]],
  );
  const water = await s.ok<any>(
    await s.call(owner, "GET", areas(map.id, "kind=body_of_water")),
  );
  assertEquals(
    water.items.map((i: any) => [i.id, i.ref, i.status]),
    [["w1", "osm:w1", "queue"], ["w2", "osm:w2", "queue"]],
  );

  // The preview counts what would be decided and writes nothing.
  const actions = [
    {
      type: "reject",
      targets: [{ category: "coastline", ref: "c1" }],
      reason: "harbour",
    },
    { type: "accept", targets: [{ category: "coastline", ref: "c2" }] },
    {
      type: "accept",
      select: { category: "body_of_water", status: "queue", q: "tang" },
    },
  ];
  const preview = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, actions, { dryRun: true }),
  );
  assertEquals(preview.decisions, 3);
  assertEquals(preview.byCategory, { coastline: 2, body_of_water: 1 });
  assertEquals((await s.draft(owner, map.id)).revision, map.revision);

  const done = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, actions),
  );
  assertEquals(done.decisions, 3);
  const decisions = (await s.draft(owner, map.id)).document.curation.decisions;
  assertEquals(
    decisions.map((d: any) => [d.action, d.category, d.target]),
    [
      ["reject", "coastline", "c1"],
      ["accept", "coastline", "c2"],
      ["accept", "body_of_water", "osm:w1"],
    ],
  );
  assertEquals(decisions[0].reason, "harbour");

  // Before the next build they show as pending, in the tab they would be in.
  const pending = await s.ok<any>(
    await s.call(owner, "GET", areas(map.id, "kind=coastline")),
  );
  assertEquals(
    pending.items.map((
      i: any,
    ) => [i.id, i.status, i.pending, i.decision.action]),
    [["c1", "rejected", true, "reject"], ["c2", "included", true, "accept"]],
  );
  const open = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      areas(map.id, "kind=body_of_water&status=queue"),
    ),
  );
  assertEquals(open.items.map((i: any) => i.id), ["w2"]);
  assertEquals(
    (await s.ok<any>(await s.call(owner, "GET", `/v1/maps/${map.id}/curation`)))
      .bodyOfWater,
    1,
  );
  // The queue endpoint of the category lists them too.
  const tab = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      features(map.id, "category=coastline&status=rejected"),
    ),
  );
  assertEquals(tab.items.map((i: any) => i.id), ["c1"]);

  // The build gets the decisions; once it has applied them nothing is pending.
  const rebuilt = await s.build(owner, map.id);
  assertEquals(rebuilt.state, "succeeded");
  assertEquals(
    s.state.requests.at(-1)!.inputs.curation!.decisions.map((d) => d.id),
    decisions.map((d: any) => d.id),
  );
  const applied = await s.ok<any>(
    await s.call(owner, "GET", areas(map.id, "kind=coastline")),
  );
  assertEquals(
    applied.items.map((i: any) => [i.id, i.status, i.pending]),
    [["c1", "rejected", false], ["c2", "included", false]],
  );

  // Provenance names the decision that put the water on the map.
  const provenance = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      `/v1/maps/${map.id}/curation/provenance?category=body_of_water&ref=osm:w1`,
    ),
  );
  assertEquals(provenance.status, "included");
  assertEquals(provenance.selectedBy.decisionId, decisions[2].id);
  assertEquals(provenance.decisions.map((d: any) => d.action), ["accept"]);

  // A restore goes back to the rules: the item waits for a decision again.
  const restored = await s.ok<any>(
    await s.decide(owner, map.id, done.revision, [{
      type: "restore",
      targets: [{ category: "coastline", ref: "c1" }],
    }]),
  );
  assert(restored.revision > done.revision);
  const again = await s.ok<any>(
    await s.call(owner, "GET", areas(map.id, "kind=coastline&status=queue")),
  );
  assertEquals(again.items.map((i: any) => i.id), ["c1"]);

  // Nothing else can be decided on them.
  const rename = await s.refused(
    await s.decide(owner, map.id, restored.revision, [{
      type: "rename",
      category: "coastline",
      ref: "c1",
      name: "Quai",
    }]),
    422,
    "map.category_unknown",
  );
  assertEquals(rename.params["category"], "coastline");
  assertEquals(rename.errors?.[0]?.pointer, "/actions/0/category");
  await s.refused(
    await s.decide(owner, map.id, restored.revision, [{
      type: "accept",
      targets: [{ category: "body_of_water", ref: "osm:w404" }],
    }]),
    404,
    "map.feature_not_found",
  );
});

Deno.test("a decision on a category without features is refused, not ignored", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);

  const refuse = async (action: unknown, category: string, pointer: string) => {
    const problem = await s.refused(
      await s.decide(owner, map.id, map.revision, [action]),
      422,
      "map.category_unknown",
    );
    assertEquals(problem.params["category"], category);
    assertEquals(problem.errors?.[0]?.pointer, pointer);
  };
  // No such category, and categories whose layers have nothing to decide.
  await refuse(
    { type: "accept", select: { category: "nope" } },
    "nope",
    "/actions/0/select/category",
  );
  await refuse(
    { type: "reject", select: { category: "international_border" } },
    "international_border",
    "/actions/0/select/category",
  );
  await refuse(
    {
      type: "reject",
      targets: [
        { category: "museum", ref: "osm:n1" },
        { category: "landmass", ref: "x" },
      ],
    },
    "landmass",
    "/actions/0/targets/1/category",
  );
  await refuse(
    { type: "add", category: "coastline", name: "X", lon: 7.41, lat: 43.71 },
    "coastline",
    "/actions/0/category",
  );
  await refuse(
    { type: "recategorize", category: "museum", ref: "osm:n1", to: "landmass" },
    "landmass",
    "/actions/0/to",
  );
  await refuse(
    {
      type: "recategorize",
      category: "museum",
      ref: "osm:n1",
      to: "high_speed_line",
    },
    "high_speed_line",
    "/actions/0/to",
  );
  await refuse(
    { type: "split", category: "body_of_water", ref: "osm:w1" },
    "body_of_water",
    "/actions/0/category",
  );
  // The queues say so, too.
  await s.refused(
    await s.call(owner, "GET", features(map.id, "category=nope")),
    422,
    "map.category_unknown",
  );
  await s.refused(
    await s.call(
      owner,
      "GET",
      `/v1/maps/${map.id}/curation/provenance?category=nope&ref=x`,
    ),
    422,
    "map.category_unknown",
  );
  // Nothing was written.
  assertEquals((await s.draft(owner, map.id)).revision, map.revision);

  // A draft that is edited by hand cannot hold such a decision either.
  const direct = await s.call(owner, "POST", `/v1/maps/${map.id}/draft/edits`, {
    baseRevision: map.revision,
    patch: [{
      op: "add",
      path: "/curation",
      value: {
        decisions: [{
          id: "dec_x",
          by: owner,
          at: "2026-12-25T10:00:00Z",
          action: "accept",
          category: "landmass",
          target: "x",
        }],
      },
    }],
  });
  assertEquals(direct.status, 422);
});

Deno.test("station bulk tools remove by route, border distance and departures, with a preview", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  await s.build(owner, map.id);
  const answers = async () =>
    (await s.draft(owner, map.id)).document.transit?.overrides?.stations ?? [];

  // By route: both stations of the line, one answer each, with a stamp.
  const route = [{
    type: "station.remove_by_route",
    route: "osm:r1",
    reason: "not_a_stop",
    note: "night line",
  }];
  const preview = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, route, { dryRun: true }),
  );
  assertEquals(preview.decisions, 2);
  assertEquals(preview.byCategory, { station: 2 });
  assertEquals(preview.stations.map((x: any) => x.id), ["st_a", "st_b"]);
  assertEquals(await answers(), []);
  const first = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, route),
  );
  assertEquals(first.decisions, 2);
  const written = await answers();
  assertEquals(written.map((x: any) => [x.ref, x.remove]), [
    ["st_a", { reason: "not_a_stop" }],
    ["st_b", { reason: "not_a_stop" }],
  ]);
  assertEquals(written[0].decision.reason, "not_a_stop");
  assertEquals(written[0].decision.note, "night line");
  assertEquals(written[0].decision.by, owner);
  assert(written[0].decision.id !== written[1].decision.id);
  // Pending removals are not answered twice.
  const second = await s.ok<any>(
    await s.decide(owner, map.id, first.revision, route, { dryRun: true }),
  );
  assertEquals([second.decisions, second.stations], [0, []]);
  // An unknown route is an unknown feature.
  const unknown = await s.refused(
    await s.decide(owner, map.id, first.revision, [{
      type: "station.remove_by_route",
      route: "osm:r404",
      reason: "x",
    }]),
    404,
    "map.feature_not_found",
  );
  assertEquals(unknown.params["ref"], "osm:r404");

  // One undo takes the whole bulk action back.
  await s.ok(
    await s.call(owner, "POST", `/v1/maps/${map.id}/draft/undo`, {
      baseRevision: first.revision,
    }),
  );
  assertEquals(await answers(), []);
  const rev = (await s.draft(owner, map.id)).revision;

  // By distance from the border: 24 m from the west edge, so within 100 m.
  const near = await s.ok<any>(
    await s.decide(owner, map.id, rev, [{
      type: "station.remove_near_border",
      maxDistanceM: 100,
      reason: "outside_play_area",
    }], { dryRun: true }),
  );
  assertEquals(near.stations, [{ id: "st_c", name: "Bord" }]);
  const wide = await s.ok<any>(
    await s.decide(owner, map.id, rev, [{
      type: "station.remove_near_border",
      maxDistanceM: 2_000,
      reason: "outside_play_area",
    }], { dryRun: true }),
  );
  assertEquals(wide.stations.map((x: any) => x.id), ["st_a", "st_b", "st_c"]);

  // By departures: keeps the stations with at least N a day. No schedule: kept, unless asked.
  const few = (extra: Record<string, unknown> = {}) =>
    s.decide(owner, map.id, rev, [{
      type: "station.remove_by_departures",
      minPerDay: 10,
      reason: "too_rare",
      ...extra,
    }], { dryRun: true });
  assertEquals(
    (await s.ok<any>(await few())).stations.map((x: any) => x.id),
    ["st_a"],
  );
  assertEquals(
    (await s.ok<any>(await few({ unscheduled: "remove" }))).stations.map((
      x: any,
    ) => x.id),
    ["st_a", "st_c"],
  );
  // Actions of one request do not remove a station twice.
  const both = await s.ok<any>(
    await s.decide(owner, map.id, rev, [
      { type: "station.remove_near_border", maxDistanceM: 2_000, reason: "a" },
      { type: "station.remove_by_route", route: "osm:r1", reason: "b" },
    ]),
  );
  assertEquals(both.decisions, 3);
  assertEquals((await answers()).map((x: any) => x.ref), [
    "st_a",
    "st_b",
    "st_c",
  ]);
});

Deno.test("the new-since queue lists candidates that are new or changed since a version", async () => {
  const s = await setup();
  const owner = s.user("Author");
  const map = await s.readyMap(owner);
  const first = await s.build(owner, map.id);
  await s.ok(
    await s.call(owner, "POST", `/v1/maps/${map.id}/publish`, {
      buildId: first["id"],
      changelog: "First",
    }),
  );
  const since = (query: string) => `/v1/maps/${map.id}/curation/new?${query}`;

  // The same data: nothing is new.
  const none = await s.ok<any>(
    await s.call(owner, "GET", since("since=1&category=museum")),
  );
  assertEquals(none.items, []);

  // A build with fresher data. A decision changes the inputs, so it is a new build.
  s.state.variant = "later";
  const decided = await s.ok<any>(
    await s.decide(owner, map.id, map.revision, [{
      type: "accept",
      targets: [{ category: "museum", ref: "osm:n5" }],
    }]),
  );
  assert(decided.revision > map.revision);
  assertEquals((await s.build(owner, map.id)).state, "succeeded");

  const page = await s.ok<any>(
    await s.call(owner, "GET", since("since=1&category=museum")),
  );
  assertEquals(
    page.items.map((i: any) => [i.id, i.change, i.changes, i.status]),
    [
      // Sorted by impact, then id. The author's rename of osm:n2 is no change.
      ["osm:n3", "changed", ["tags"], "queue"],
      ["osm:n6", "new", [], "queue"],
      ["osm:n4", "changed", ["location"], "suggestion"],
    ],
  );
  // Without a category: every category with candidates.
  const all = await s.ok<any>(await s.call(owner, "GET", since("since=1")));
  assertEquals(all.items.map((i: any) => i.id), [
    "osm:n3",
    "osm:n6",
    "osm:n4",
  ]);
  // One tab, and paging.
  const queue = await s.ok<any>(
    await s.call(owner, "GET", since("since=1&status=queue&limit=1")),
  );
  assertEquals(queue.items.map((i: any) => i.id), ["osm:n3"]);
  assert(queue.nextCursor !== null);
  const rest = await s.ok<any>(
    await s.call(
      owner,
      "GET",
      since(`since=1&status=queue&limit=1&cursor=${queue.nextCursor}`),
    ),
  );
  assertEquals(rest.items.map((i: any) => i.id), ["osm:n6"]);

  // A version that does not exist, and a category that has no candidates.
  await s.refused(
    await s.call(owner, "GET", since("since=7")),
    404,
    "map.version_not_found",
  );
  await s.refused(
    await s.call(owner, "GET", since("since=1&category=coastline")),
    422,
    "map.category_unknown",
  );
  // Only the owner reads it.
  const other = s.user("Other");
  await s.refused(
    await s.call(other, "GET", since("since=1")),
    404,
    "map.not_found",
  );
});
