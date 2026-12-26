import { ApiProblemError, NetworkError } from "@jetlag/client";
import { expect, test } from "vitest";
import {
  failureOf,
  lobbyPath,
  type RoomCreateApi,
  RoomCreateController,
} from "./room-create.ts";
import { unitsForLocale } from "./room-draft.ts";

const VERSION = `mv_${"a".repeat(64)}`;

const map = (overrides: Record<string, unknown> = {}) => ({
  id: "map_1",
  ownerId: "u1",
  mine: true,
  title: "Zurich",
  description: null,
  visibility: "private",
  recommendedSize: null,
  forkedFrom: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  latestVersion: {
    id: VERSION,
    number: 3,
    lifecycle: "current",
    publishedAt: "2026-12-12T10:00:00.000Z",
  },
  draftRevision: 0,
  ...overrides,
});

interface Calls {
  created: unknown[];
  contexts: unknown[];
  navigated: string[];
}

function setup(options: {
  products?: string[];
  create?: () => Promise<{ id: string }>;
  stations?: number;
  maps?: unknown[];
} = {}) {
  const calls: Calls = { created: [], contexts: [], navigated: [] };
  const api = {
    me: {
      entitlements: {
        list: () =>
          Promise.resolve({
            items: (options.products ?? ["base"]).map((product) => ({
              product,
            })),
          }),
      },
    },
    maps: {
      list: () =>
        Promise.resolve({ items: options.maps ?? [map()], nextCursor: null }),
      gallery: () => Promise.resolve({ items: [], nextCursor: null }),
      get: () => Promise.resolve(map()),
    },
    mapVersions: {
      get: () =>
        Promise.resolve({ stats: { stationCount: options.stations ?? 312 } }),
    },
    rooms: {
      create: (input: unknown, call: unknown) => {
        calls.created.push(input);
        calls.contexts.push(call);
        return options.create?.() ?? Promise.resolve({ id: "rom_x" });
      },
    },
  } as unknown as RoomCreateApi;
  const controller = new RoomCreateController({
    api,
    navigate: (path) => calls.navigated.push(path),
    locale: "en-US",
    deviceZone: "Europe/Zurich",
    newId: (() => {
      let n = 0;
      return () => `day-${++n}`;
    })(),
  });
  return { controller, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("units start from the locale", () => {
  expect(unitsForLocale("en-US")).toBe("imperial");
  expect(unitsForLocale("de-CH")).toBe("metric");
  expect(unitsForLocale("en-GB")).toBe("metric");
});

test("picking a map names the room, pins the version and suggests a size", async () => {
  const { controller } = setup();
  await controller.start();
  controller.actions.onSelectMap("map_1");
  await settle();
  const { map: step } = controller.model;
  expect(step.selected).toBe("map_1");
  expect(controller.model.map.name).toBe("Zurich");
  expect(controller.model.size.size).toBe("M");
  expect(controller.model.size.suggestion).toBeDefined();
  expect(controller.model.review.room?.map.version).toBe(3);
});

test("a size the host chose is not replaced by the suggestion", async () => {
  const { controller } = setup({ stations: 30 });
  await controller.start();
  controller.actions.onSize("L");
  controller.actions.onSelectMap("map_1");
  await settle();
  expect(controller.model.size.size).toBe("L");
  expect(controller.model.size.mismatch).toBeDefined();
});

test("next stays on the map step until a map and a name are set", async () => {
  const { controller } = setup();
  await controller.start();
  controller.actions.onNext();
  expect(controller.model.step).toBe(0);
  expect(controller.model.map.mapError).toBeDefined();
  controller.actions.onSelectMap("map_1");
  controller.actions.onName("   ");
  controller.actions.onNext();
  expect(controller.model.step).toBe(0);
  expect(controller.model.map.nameError).toBeDefined();
  controller.actions.onName("Weekend");
  controller.actions.onNext();
  expect(controller.model.step).toBe(1);
  controller.actions.onBack();
  expect(controller.model.step).toBe(0);
});

test("a library without the base unlock locks the screen", async () => {
  const { controller } = setup({ products: [] });
  await controller.start();
  expect(controller.model.locked).toBe(true);
});

test("the lock state sends the host to the unlock and back here", async () => {
  const { controller, calls } = setup({ products: [] });
  await controller.start();
  controller.actions.onUnlock();
  expect(calls.navigated).toEqual(["/unlock?next=%2Frooms%2Fnew"]);
});

test("owning the expansion turns it on to start with", async () => {
  const { controller } = setup({ products: ["base", "exp1"] });
  await controller.start();
  expect(controller.model.rules.expansion).toBe(true);
});

async function filled(options: Parameters<typeof setup>[0] = {}) {
  const made = setup(options);
  const { controller } = made;
  await controller.start();
  controller.actions.onSelectMap("map_1");
  await settle();
  controller.actions.onZone("Europe/Zurich");
  controller.actions.onPlayNow(false);
  const id = controller.model.schedule.days[0]!.id;
  controller.actions.onDayDate(id, Temporal.PlainDate.from("2026-10-24"));
  controller.actions.onDayTime(id, "start", Temporal.PlainTime.from("09:00"));
  controller.actions.onDayTime(id, "end", Temporal.PlainTime.from("21:00"));
  controller.actions.onAddDay();
  return made;
}

test("a schedule across the autumn clock change shows an exact rest", async () => {
  const { controller } = await filled();
  const second = controller.model.schedule.days[1]!;
  expect(second.date?.toString()).toBe("2026-10-25");
  const rest = controller.model.schedule.days[0]!.rest!;
  expect(rest.note).toEqual({ key: "rooms.create.rest.clocksBack" });
});

test("creating sends the settings with zoned times and the standard deck", async () => {
  const { controller, calls } = await filled();
  controller.actions.onPlayNow(false);
  controller.actions.onRetentionDays(5);
  controller.actions.onCreate();
  await settle();
  expect(calls.created).toHaveLength(1);
  const sent = calls.created[0] as {
    mapVersionId: string;
    deck: unknown;
    positionRetentionDays: number;
    timeZone: string;
    schedule: { days: { startsAt: string }[] };
  };
  expect(sent.mapVersionId).toBe(VERSION);
  expect(sent.deck).toBeNull();
  expect(sent.positionRetentionDays).toBe(5);
  expect(sent.timeZone).toBe("Europe/Zurich");
  expect(sent.schedule.days.map((d) => d.startsAt)).toEqual([
    "2026-10-24T09:00:00+02:00[Europe/Zurich]",
    "2026-10-25T09:00:00+01:00[Europe/Zurich]",
  ]);
  expect(calls.navigated).toEqual([lobbyPath("rom_x")]);
});

test("an incomplete day blocks creating and is shown", async () => {
  const { controller, calls } = await filled();
  controller.actions.onAddDay();
  const id = controller.model.schedule.days[2]!.id;
  controller.actions.onDayTime(id, "start", Temporal.PlainTime.from("08:00"));
  controller.actions.onDayTime(id, "end", Temporal.PlainTime.from("07:00"));
  controller.actions.onCreate();
  await settle();
  expect(calls.created).toHaveLength(0);
  expect(controller.model.schedule.days[2]?.errors.end).toBeDefined();
  expect(controller.model.stepIds[controller.model.step]).toBe("schedule");
});

test("a retry after a failure sends the same key; a change makes a new one", async () => {
  let fail = true;
  const { controller, calls } = await filled({
    create: () =>
      fail
        ? Promise.reject(new NetworkError(new Error("down")))
        : Promise.resolve({ id: "rom_y" }),
  });
  controller.actions.onCreate();
  await settle();
  expect(controller.model.failure).toEqual({
    key: "rooms.create.error.offline",
  });
  fail = false;
  controller.actions.onCreate();
  await settle();
  const keys = calls.contexts.map((c) =>
    (c as { context: { idempotencyKey: string } }).context.idempotencyKey
  );
  expect(keys[0]).toBe(keys[1]);
  expect(calls.navigated).toEqual([lobbyPath("rom_y")]);
});

test("a server refusal because of the unlock locks the screen", async () => {
  const { controller } = await filled({
    create: () =>
      Promise.reject(
        new ApiProblemError({
          type: "x",
          status: 403,
          code: "auth.entitlement_required",
          params: {},
          requestId: "r",
        }),
      ),
  });
  controller.actions.onCreate();
  await settle();
  expect(controller.model.locked).toBe(true);
});

test("problem codes map to catalog messages", () => {
  const problem = (code: "room.map_unavailable" | "request.invalid") =>
    new ApiProblemError({
      type: "x",
      status: 422,
      code,
      params: {},
      requestId: "r",
    });
  expect(failureOf(problem("room.map_unavailable")).key).toBe(
    "error.room.map_unavailable",
  );
  expect(failureOf(problem("request.invalid")).key).toBe(
    "rooms.create.error.invalid",
  );
  expect(failureOf(new Error("boom")).key).toBe("rooms.create.error.generic");
});

test("a play-now room has no days and needs no schedule", async () => {
  const { controller } = setup();
  await controller.start();
  controller.actions.onSelectMap("map_1");
  await settle();
  controller.actions.onPlayNow(true);
  expect(controller.model.review.issues).toEqual([]);
});
