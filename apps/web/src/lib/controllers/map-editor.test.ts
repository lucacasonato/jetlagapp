// The fake api answers like the client: every route is async.
// deno-lint-ignore-file require-await
import { ApiProblemError, NetworkError } from "@jetlag/client";
import { expect, test, vi } from "vitest";
import { applyPatch, buildViewOf } from "./map-draft.ts";
import {
  editorDataOf,
  type MapEditorApi,
  MapEditorController,
  type MapEditorReady,
} from "./map-editor.ts";

const AT = "2026-12-24T12:00:00Z";
const LOCK = { heldBySelf: true, expiresAt: "2026-12-24T12:10:00Z" };

interface Call {
  route: string;
  input: Record<string, unknown>;
}

/** An api that keeps the draft and its history the way the server does. */
function fakeApi(options: { locked?: boolean } = {}) {
  const calls: Call[] = [];
  let doc: Record<string, unknown> = {};
  let revision = 0;
  const past: { before: Record<string, unknown> }[] = [];
  const gates: { release: () => void }[] = [];
  let hold = false;
  let failNext: Error | undefined;
  const result = () => ({
    revision,
    updatedAt: AT,
    canUndo: past.length > 0,
    canRedo: false,
    lock: LOCK,
  });
  const api = {
    maps: {
      get: async () => ({
        id: "map_1",
        mine: true,
        title: "Monaco",
        description: null,
        latestVersion: null,
      }),
      update: async (input: Record<string, unknown>) => {
        calls.push({ route: "update", input });
        return {};
      },
      draft: {
        get: async () => ({
          mapId: "map_1",
          revision,
          updatedAt: AT,
          document: doc,
          canUndo: past.length > 0,
          canRedo: false,
          lock: null,
        }),
        region: async () => ({
          region: {
            path: "europe/monaco",
            name: "Monaco",
            parentName: "Europe",
            bytes: 662_000,
            capBytes: 2_147_483_648,
            overCap: false,
          },
        }),
        lock: async (input: Record<string, unknown>) => {
          calls.push({ route: "lock", input });
          if (options.locked === true && input["takeOver"] !== true) {
            return { heldBySelf: false, expiresAt: LOCK.expiresAt };
          }
          return LOCK;
        },
        edit: async (input: { baseRevision: number; patch: never[] }) => {
          calls.push({ route: "edit", input: input as never });
          if (hold) {
            await new Promise<void>((release) => gates.push({ release }));
          }
          if (failNext !== undefined) {
            const error = failNext;
            failNext = undefined;
            throw error;
          }
          if (input.baseRevision !== revision) {
            throw new ApiProblemError(
              { code: "map.draft_conflict", status: 409 } as never,
            );
          }
          past.push({ before: doc });
          doc = applyPatch(doc, input.patch);
          revision++;
          return { ...result(), applied: input.patch };
        },
        undo: async (input: Record<string, unknown>) => {
          calls.push({ route: "undo", input });
          const last = past.pop()!;
          const applied = Object.keys({ ...doc, ...last.before }).map((key) =>
            key in last.before
              ? {
                op: "add" as const,
                path: `/${key}`,
                value: last.before[key] as never,
              }
              : { op: "remove" as const, path: `/${key}` }
          );
          doc = last.before;
          revision++;
          return { ...result(), applied };
        },
        redo: async () => {
          throw new ApiProblemError(
            { code: "map.nothing_to_redo", status: 409 } as never,
          );
        },
      },
      builds: {
        start: async () => {
          calls.push({ route: "build", input: {} });
          return {
            id: "mbd_1",
            state: "succeeded",
            matchesDraft: true,
            events: [{ type: "step.started", step: "bundle" }],
            failure: null,
            result: null,
          };
        },
        get: async () => {
          throw new Error("not used");
        },
      },
      curation: {
        decide: async (input: Record<string, unknown>) => {
          calls.push({ route: "decide", input });
          revision++;
          doc = {
            ...doc,
            transit: {
              overrides: {
                stations: [{ ref: "st_a", rename: "Monaco-Ville" }],
              },
            },
          };
          return { revision, canUndo: true, canRedo: false };
        },
      },
      publish: async (input: Record<string, unknown>) => {
        calls.push({ route: "publish", input });
        return { number: 1 };
      },
      placeZone: async () => ({ zone: "Europe/Monaco" }),
      places: async (input: Record<string, unknown>) => {
        calls.push({ route: "places", input });
        if (input["q"] === "nowhere") {
          throw new ApiProblemError(
            { code: "server.unavailable", status: 503 } as never,
          );
        }
        return {
          items: [{
            id: "r1124039",
            name: "Monaco",
            kind: "country",
            region: "europe/monaco",
            bbox: [7.40, 43.72, 7.44, 43.75],
            geometry: [[[[7.40, 43.72], [7.44, 43.72], [7.44, 43.75], [
              7.40,
              43.75,
            ], [7.40, 43.72]]]],
          }],
        };
      },
    },
    mapVersions: { access: async () => ({}) },
  };
  return {
    api: api as unknown as MapEditorApi,
    calls,
    doc: () => doc,
    hold: (on: boolean) => {
      hold = on;
      if (!on) { for (const gate of gates.splice(0)) gate.release(); }
    },
    failNext: (error: Error) => (failNext = error),
  };
}

function editor(fake: ReturnType<typeof fakeApi>) {
  const controller = new MapEditorController({
    api: fake.api,
    mapId: "map_1",
    apiBase: "https://api.test",
    now: () => Temporal.Instant.from(AT),
  });
  const ready = () => controller.model as MapEditorReady;
  return { controller, ready };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

test("a build is queued, runs, and its failure keeps the server's reason", async () => {
  const fake = fakeApi();
  const answers = [
    { state: "running", events: [{ type: "job.queued" }], failure: null },
    {
      state: "running",
      events: [{ type: "step.started", step: "extract" }],
      failure: null,
    },
    {
      state: "failed",
      events: [{ type: "job.failed" }],
      failure: { step: "extract", code: "source.unavailable", params: {} },
    },
  ];
  const builds = (fake.api as unknown as {
    maps: { builds: Record<string, unknown> };
  }).maps.builds;
  // What the server says now; the test moves it on.
  let stage = 0;
  const reply = () => ({
    id: "mbd_turin",
    matchesDraft: true,
    result: null,
    ...answers[stage],
  });
  builds["start"] = async () => reply();
  builds["get"] = async () => reply();
  const controller = new MapEditorController({
    api: fake.api,
    mapId: "map_1",
    apiBase: "https://api.test",
    now: () => Temporal.Instant.from(AT),
    pollEvery: Temporal.Duration.from({ milliseconds: 1 }),
  });
  const ready = () => controller.model as MapEditorReady;
  await controller.start();
  await controller.build();
  expect(buildViewOf(ready().build)).toEqual({ state: "queued" });
  expect(ready().building).toBe(true);
  stage = 1;
  await vi.waitFor(() =>
    expect(buildViewOf(ready().build)).toEqual({
      state: "running",
      step: "extract",
    })
  );
  stage = 2;
  // The poll goes on until the server says how it ended: failed, with why.
  await vi.waitFor(() =>
    expect(buildViewOf(ready().build)).toEqual({
      state: "failed",
      failure: "source.unavailable",
    })
  );
  expect(ready().building).toBe(false);
  controller.dispose();
});

test("a place found by the search becomes the border, and Build draft can go", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  expect(ready().places.state).toBe("idle");

  const searching = controller.searchPlaces("Monaco");
  expect(ready().places).toMatchObject({ query: "Monaco", state: "searching" });
  await searching;
  expect(ready().places.state).toBe("done");
  expect(ready().places.results.map((p) => p.id)).toEqual(["r1124039"]);
  expect(fake.calls.find((c) => c.route === "places")?.input).toEqual({
    q: "Monaco",
  });

  controller.addPlace("r1124039", "add");
  // The results are done with; the border has the place.
  expect(ready().places.state).toBe("idle");
  expect(
    ready().doc.border?.shapes?.map((s) => [s.mode, s.name, s.ring.length]),
  )
    .toEqual([["add", "Monaco", 4]]);
  expect(ready().doc.border?.bbox).toEqual([7.40, 43.72, 7.44, 43.75]);
  await settle();
  expect(fake.doc()["border"]).toBeDefined();
  // The server names the region the border builds from, for Review.
  await vi.waitFor(() => expect(ready().region?.path).toBe("europe/monaco"));
  // No time zone yet: the border's place gives one.
  await vi.waitFor(() =>
    expect(ready().doc.primaryTimeZone).toBe("Europe/Monaco")
  );

  // A failed search says so; one letter is no search.
  await controller.searchPlaces("nowhere");
  expect(ready().places.state).toBe("error");
  await controller.searchPlaces("M");
  expect(ready().places.state).toBe("idle");
  expect(fake.calls.filter((c) => c.route === "places")).toHaveLength(2);
});

test("an edit shows at once and is saved; edits made meanwhile go out as one patch", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  expect(ready().kind).toBe("ready");
  expect(fake.calls.filter((c) => c.route === "lock")).toHaveLength(1);

  fake.hold(true);
  controller.setRegion("europe/monaco");
  expect(ready().doc.region).toBe("europe/monaco");
  expect(ready().saveState).toBe("saving");
  controller.setTimeZone("Europe/Monaco");
  controller.setExclusions([{ id: "z1", ring: [[0, 0], [1, 0], [1, 1]] }]);
  fake.hold(false);
  await settle();

  const edits = fake.calls.filter((c) => c.route === "edit");
  expect(edits).toHaveLength(2);
  // The first carries the basemap pin with the region; the next carries the rest.
  expect((edits[1]!.input["patch"] as unknown[]).length).toBe(2);
  expect(edits[1]!.input["baseRevision"]).toBe(1);
  expect(ready().saveState).toBe("saved");
  expect(fake.doc()).toMatchObject({
    region: "europe/monaco",
    primaryTimeZone: "Europe/Monaco",
  });
  controller.dispose();
});

test("undo applies what the server undid", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  controller.setExclusions([{ id: "z1", ring: [[0, 0], [1, 0], [1, 1]] }]);
  await settle();
  expect(ready().canUndo).toBe(true);
  await controller.undo();
  expect(ready().doc.exclusions).toBeUndefined();
  expect(ready().canUndo).toBe(false);
  // Nothing to redo is not an error.
  await controller.redo();
  expect(ready().saveState).toBe("saved");
  controller.dispose();
});

test("offline edits wait and go when asked; a conflict asks for a reload", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  fake.failNext(new NetworkError("offline"));
  controller.setRegion("europe/monaco");
  await settle();
  expect(ready().saveState).toBe("offline");
  expect(ready().doc.region).toBe("europe/monaco");
  controller.retry();
  await settle();
  expect(ready().saveState).toBe("saved");
  expect(fake.doc()["region"]).toBe("europe/monaco");

  fake.failNext(
    new ApiProblemError({ code: "map.draft_conflict", status: 409 } as never),
  );
  controller.setTimeZone("Europe/Paris");
  await settle();
  expect(ready().saveState).toBe("conflict");
  // Edits are refused until the draft is read again.
  controller.setTimeZone("Europe/Rome");
  expect(ready().doc.primaryTimeZone).toBe("Europe/Paris");
  await controller.reload();
  expect(ready().saveState).toBe("saved");
  expect(ready().doc.primaryTimeZone).toBeUndefined();
  controller.dispose();
});

test("another session's lock makes the draft read-only until it is taken over", async () => {
  const fake = fakeApi({ locked: true });
  const { controller, ready } = editor(fake);
  await controller.start();
  expect(ready().saveState).toBe("readOnly");
  controller.setRegion("europe/monaco");
  expect(fake.calls.some((c) => c.route === "edit")).toBe(false);
  await controller.takeOver();
  expect(ready().saveState).toBe("saved");
  controller.dispose();
});

test("a station decision goes through curation, and the draft is read again", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  const done = await controller.decide({
    type: "rename",
    ref: "st_a",
    name: "Monaco-Ville",
  });
  expect(done).toBe(true);
  const decide = fake.calls.find((c) => c.route === "decide")!;
  expect(decide.input["actions"]).toEqual([{
    type: "station.rename",
    ref: "st_a",
    name: "Monaco-Ville",
  }]);
  expect(ready().doc.transit?.overrides?.stations?.[0]?.rename).toBe(
    "Monaco-Ville",
  );
  await controller.decide({
    type: "remove",
    ref: "st_b",
    reason: "notTransit",
  });
  expect(fake.calls.filter((c) => c.route === "decide")[1]!.input["actions"])
    .toEqual([
      { type: "station.remove", ref: "st_b", reason: "not_transit" },
    ]);
  controller.dispose();
});

test("a build is followed and publishing sends the acknowledged warnings", async () => {
  const fake = fakeApi();
  const { controller, ready } = editor(fake);
  await controller.start();
  await controller.build();
  expect(ready().build).toMatchObject({
    id: "mbd_1",
    state: "succeeded",
    step: "bundle",
  });
  await controller.publish("First", new Set([0, 2]));
  expect(fake.calls.find((c) => c.route === "publish")!.input).toEqual({
    mapId: "map_1",
    buildId: "mbd_1",
    changelog: "First",
    acknowledgedWarnings: [0, 2],
  });
  expect(ready().publish).toEqual({ state: "published", version: 1 });
  controller.dispose();
});

test("a bundle's stations and lines, with their modes and the stations each line serves", () => {
  const data = editorDataOf({
    strings: ["Monaco", "TER", "Casino", "1"],
    stations: {
      id: ["st_a", "st_b"],
      name: [0, 2],
      lonE6: [7_420_000, 7_000],
      latE6: [43_740_000, -1_000],
      modes: [1, 16],
    },
    lines: {
      id: ["ln_1", "ln_2"],
      name: [1, 3],
      color: [0x112233, 0xff0000],
      mode: [0, 4],
    },
    patterns: {
      line: [0, 1],
      station: [[0, 1], [1, 0]],
      source: ["gtfs", "osm"],
    },
  });
  expect(data.stations).toEqual([
    { id: "st_a", name: "Monaco", at: [7.42, 43.74], modes: ["rail"] },
    { id: "st_b", name: "Casino", at: [7.427, 43.739], modes: ["bus"] },
  ]);
  expect(data.lines).toEqual([
    {
      id: "ln_1",
      name: "TER",
      colour: "#112233",
      mode: "rail",
      source: "gtfs",
      stations: ["st_a", "st_b"],
    },
    {
      id: "ln_2",
      name: "1",
      colour: "#ff0000",
      mode: "bus",
      source: "osm",
      stations: ["st_b", "st_a"],
    },
  ]);
});
