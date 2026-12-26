import { expect, test } from "vitest";
import {
  badgeOf,
  homeViewOf,
  loadHome,
  type RoomSummary,
  whenOf,
} from "./games-home.ts";

const CTX = {
  locale: "en",
  now: Temporal.Instant.from("2026-12-26T12:00:00Z"),
  zone: "Europe/Zurich",
};

function room(
  id: string,
  status: RoomSummary["status"],
  over: Partial<RoomSummary> = {},
): RoomSummary {
  return {
    id: id as never,
    name: `Room ${id}`,
    status,
    role: "member",
    size: "M",
    memberCount: 3,
    mapTitle: "Zurich",
    startsAt: null,
    endedAt: null,
    players: [{ displayName: "Ada", avatarMediaId: null }],
    createdAt: "2026-12-20T10:00:00Z",
    ...over,
  } as RoomSummary;
}

test("rooms are sorted into live, upcoming and past", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [
      room("a", "started"),
      room("b", "lobby"),
      room("c", "archived", { endedAt: "2026-12-21T18:00:00Z" }),
    ],
  }, CTX);
  expect(view.live.map((card) => card.id)).toEqual(["a"]);
  expect(view.upcoming.map((row) => row.id)).toEqual(["b"]);
  expect(view.past.map((row) => row.id)).toEqual(["c"]);
  expect(view.canCreate).toBe(true);
});

test("a live game opens the game, a lobby opens the room", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [room("rom_a", "started"), room("rom_b", "lobby")],
  }, CTX);
  expect(view.live[0]?.href).toBe("/games/rom_a");
  expect(view.upcoming[0]?.href).toBe("/rooms/rom_b");
});

test("upcoming rooms come soonest first, and rooms without a start last", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [
      room("none", "lobby", { createdAt: "2026-12-22T10:00:00Z" }),
      room("late", "lobby", {
        startsAt: "2027-02-01T09:00:00+01:00[Europe/Zurich]",
      }),
      room("soon", "lobby", {
        startsAt: "2027-01-10T09:00:00+01:00[Europe/Zurich]",
      }),
    ],
  }, CTX);
  expect(view.upcoming.map((row) => row.id)).toEqual([
    "soon",
    "late",
    "none",
  ]);
});

test("a row says when, how big and how many, with the start in the game's zone", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [
      room("a", "lobby", {
        startsAt: "2027-01-16T09:00:00+01:00[Europe/Zurich]",
        size: "S",
        memberCount: 5,
      }),
      room("b", "lobby"),
    ],
  }, CTX);
  const [first, second] = view.upcoming;
  expect(first?.subtitle.key).toBe("games.home.row.start");
  // Within twelve months: no year, in the game's own zone.
  expect(first?.subtitle.params?.["when"]).toBe("Sat, Jan 16, 9:00 AM");
  expect(first?.subtitle.params).toMatchObject({
    size: { key: "game.size.short.small" },
    count: 5,
  });
  expect(second?.subtitle.key).toBe("games.home.row.noStart");
  expect(whenOf(
    Temporal.ZonedDateTime.from("2028-03-04T09:00:00+01:00[Europe/Zurich]"),
    CTX.now,
    "en",
    { time: true },
  )).toBe("Sat, Mar 4, 2028, 9:00 AM");
});

test("past games come most recent first and say when they ended", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [
      room("old", "archived", { endedAt: "2026-11-01T12:00:00Z" }),
      room("new", "archived", { endedAt: "2026-12-01T12:00:00Z" }),
    ],
  }, CTX);
  expect(view.past.map((row) => row.id)).toEqual(["new", "old"]);
  expect(view.past[0]?.subtitle.key).toBe("games.home.row.ended");
});

test("a row shows three avatars and counts the rest", () => {
  const players = ["A", "B", "C", "D"].map((displayName) => ({
    displayName,
    avatarMediaId: null,
  }));
  const [row] = homeViewOf({
    canCreate: true,
    rooms: [room("x", "lobby", { players, memberCount: 6 })],
  }, CTX).upcoming;
  expect(row?.players).toHaveLength(3);
  expect(row?.more).toBe(3);
});

test("the badge is the map's initials", () => {
  expect(badgeOf(room("a", "lobby", { mapTitle: "Zurich" }))).toBe("ZU");
  expect(badgeOf(room("a", "lobby", { mapTitle: "Los Angeles" }))).toBe("LA");
  expect(badgeOf(room("a", "lobby", { mapTitle: null, name: "monaco" })))
    .toBe("MO");
});

test("a name that looks like markup stays user text", () => {
  const view = homeViewOf({
    canCreate: true,
    rooms: [room("x", "lobby", { name: "{#b}Boom{/b}" })],
  }, CTX);
  expect(view.upcoming[0]?.title).toEqual({ userText: "{#b}Boom{/b}" });
});

test("loadHome follows the cursor and reads the base game", async () => {
  const pages = [
    { items: [room("a", "lobby")], nextCursor: "next" },
    { items: [room("b", "lobby")], nextCursor: null },
  ];
  const asked: unknown[] = [];
  const home = await loadHome({
    rooms: {
      list: (input: unknown) => {
        asked.push(input);
        return Promise.resolve(pages.shift());
      },
    },
    me: {
      entitlements: {
        list: () =>
          Promise.resolve({
            items: [{ product: "base", source: "admin", grantedAt: "x" }],
          }),
      },
    },
  } as never);
  expect(home.rooms.map((r) => r.id)).toEqual(["a", "b"]);
  expect(home.canCreate).toBe(true);
  expect(asked[1]).toEqual({ limit: 100, cursor: "next" });
});

test("without the base game creating is locked", async () => {
  const home = await loadHome({
    rooms: { list: () => Promise.resolve({ items: [], nextCursor: null }) },
    me: { entitlements: { list: () => Promise.resolve({ items: [] }) } },
  } as never);
  expect(home.canCreate).toBe(false);
});

test("rooms still show when the entitlements cannot be read", async () => {
  const home = await loadHome({
    rooms: {
      list: () =>
        Promise.resolve({ items: [room("a", "lobby")], nextCursor: null }),
    },
    me: { entitlements: { list: () => Promise.reject(new Error("down")) } },
  } as never);
  expect(home.rooms).toHaveLength(1);
  expect(home.canCreate).toBe(true);
});
