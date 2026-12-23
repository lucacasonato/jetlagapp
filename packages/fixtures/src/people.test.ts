import { describe, expect, test } from "vitest";
import {
  avatarSvg,
  EDGE_CASE_NAMES,
  fixtureUsers,
  makeUsers,
  ROOM_VARIANTS,
} from "./index.ts";
import { FixtureRng } from "./seed.ts";

describe("FixtureRng", () => {
  test("same seed, same numbers; forks are independent", () => {
    const a = new FixtureRng("x");
    const b = new FixtureRng("x");
    const seq = (r: FixtureRng) => Array.from({ length: 8 }, () => r.next());
    expect(seq(a)).toEqual(seq(b));
    expect(seq(new FixtureRng("x").fork("a"))).not.toEqual(
      seq(new FixtureRng("x").fork("b")),
    );
  });

  test("int stays in range and shuffle keeps the items", () => {
    const r = new FixtureRng("range");
    for (let i = 0; i < 200; i++) {
      const n = r.int(3, 5);
      expect(n >= 3 && n <= 5).toBe(true);
    }
    expect(r.shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(r.hex(12)).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("users", () => {
  test("are deterministic", () => {
    expect(makeUsers("a", 6)).toEqual(makeUsers("a", 6));
    expect(makeUsers("a", 6)).not.toEqual(makeUsers("b", 6));
  });

  test("the shared set mixes scripts and has unique ids", () => {
    const users = fixtureUsers();
    expect(new Set(users.map((u) => u.id)).size).toBe(users.length);
    const scripts = new Set(users.map((u) => u.script));
    for (const s of ["latin", "arabic", "cjk", "cyrillic", "devanagari"]) {
      expect(scripts.has(s as never)).toBe(true);
    }
    expect(users).toHaveLength(20 + EDGE_CASE_NAMES.length);
    expect(fixtureUsers()).toBe(users);
  });

  test("include very long names", () => {
    const longest = Math.max(
      ...fixtureUsers().map((u) => u.displayName.length),
    );
    expect(longest).toBeGreaterThan(50);
  });

  test("unlocks are Temporal instants or null", () => {
    for (const u of fixtureUsers()) {
      expect(u.unlocks.base).toBeInstanceOf(Temporal.Instant);
      expect(u.unlocks.expansion1).toBeNull();
    }
  });

  test("avatars are abstract SVG", () => {
    for (const u of fixtureUsers().slice(0, 10)) {
      const svg = avatarSvg(u.avatar);
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg).not.toMatch(/<image|href=|http:\/\/(?!www\.w3\.org)/);
    }
  });
});

describe("rooms", () => {
  const variants = Object.entries(ROOM_VARIANTS).map(([name, make]) =>
    [name, make()] as const
  );

  test("are deterministic", () => {
    for (const [name, make] of Object.entries(ROOM_VARIANTS)) {
      expect(make(), name).toEqual(make());
    }
  });

  test("each has one host, valid teams and users for every member", () => {
    for (const [name, f] of variants) {
      expect(f.memberships.filter((m) => m.isHost), name).toHaveLength(1);
      expect(f.room.createdBy, name).toBe(f.users[0]!.id);
      const userIds = new Set(f.users.map((u) => u.id));
      const teamIds = new Set(f.teams.map((t) => t.id));
      for (const m of f.memberships) {
        expect(userIds.has(m.userId), name).toBe(true);
        expect(m.roomId).toBe(f.room.id);
        if (m.teamId !== null) expect(teamIds.has(m.teamId), name).toBe(true);
        if (m.role === "spectator") expect(m.teamId).toBeNull();
      }
      expect(new Set(f.memberships.map((m) => m.userId)).size).toBe(
        f.memberships.length,
      );
    }
  });

  test("every team has a player and one location anchor", () => {
    for (const [name, f] of variants) {
      for (const t of f.teams) {
        const members = f.memberships.filter((m) => m.teamId === t.id);
        expect(members.length, name).toBeGreaterThan(0);
        expect(members.filter((m) => m.isLocationAnchor), name).toHaveLength(
          1,
        );
      }
    }
  });

  test("lobby variants cover the lobby states", () => {
    expect(ROOM_VARIANTS.emptyLobby().memberships).toHaveLength(1);
    const forming = ROOM_VARIANTS.lobbyForming();
    expect(forming.room.settings).toMatchObject({
      size: "M",
      units: "imperial",
    });
    expect(forming.memberships.some((m) => m.role === "spectator")).toBe(true);
    expect(
      forming.memberships.some((m) => m.teamId === null && m.role === "player"),
    ).toBe(true);
    expect(ROOM_VARIANTS.lobbySoloTeams().teams).toHaveLength(6);
    const ready = ROOM_VARIANTS.lobbyReady();
    expect(ready.room.settings.expansion1Enabled).toBe(true);
    expect(ready.users.some((u) => u.unlocks.expansion1 !== null)).toBe(true);
    const blocked = ROOM_VARIANTS.lobbyBlocked();
    expect(blocked.users.every((u) => u.unlocks.base === null)).toBe(true);
  });

  test("multi-day schedule is ordered, with rests and a hard-out", () => {
    const { room } = ROOM_VARIANTS.multiDay();
    expect(room.schedule).toHaveLength(3);
    for (let i = 0; i < room.schedule.length; i++) {
      const day = room.schedule[i]!;
      expect(day.index).toBe(i + 1);
      expect(day.startsAt.timeZoneId).toBe("Europe/Zurich");
      expect(Temporal.ZonedDateTime.compare(day.startsAt, day.endsAt)).toBe(-1);
      const next = room.schedule[i + 1];
      if (next !== undefined) {
        const rest = day.endsAt.until(next.startsAt, { largestUnit: "hour" });
        expect(rest.total("hours")).toBeGreaterThanOrEqual(10);
      }
    }
    expect(room.hardOutAt).not.toBeNull();
    expect(
      Temporal.ZonedDateTime.compare(room.hardOutAt!, room.schedule[2]!.endsAt),
    ).toBe(1);
  });

  test("status and game id agree", () => {
    for (const [name, f] of variants) {
      expect(f.room.gameId === null, name).toBe(f.room.status === "lobby");
    }
  });

  test("decks are valid for the enabled sets", () => {
    expect(ROOM_VARIANTS.lobbyForming().room.deck.entries.length).toBe(
      ROOM_VARIANTS.lobbyBlocked().room.deck.entries.length,
    );
  });
});
