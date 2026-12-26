import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { codeFrom, landingAfterFailedJoin, landingOf } from "./join.ts";
import { reportOf, sameReport } from "./readiness-report.ts";
import {
  beforeLines,
  boardOf,
  lobbyOf,
  packOf,
  readinessItems,
  type RoomView,
  sequenceOf,
  soloWarning,
} from "./rooms.ts";

const PINNED = "mpv_1";

function member(
  id: string,
  teamId: string | null,
  extra: Partial<RoomView["members"][number]> = {},
): RoomView["members"][number] {
  return {
    userId: id,
    membershipId: `mbr_${id}` as never,
    displayName: id.toUpperCase(),
    avatarMediaId: null,
    role: id === "ada" ? "owner" : "member",
    teamId: teamId as never,
    joinedAt: "2026-12-24T10:00:00Z",
    ready: false,
    trackerOverride: false,
    report: null,
    ...extra,
  };
}

function room(over: Partial<RoomView> = {}): RoomView {
  return {
    id: "rom_1" as never,
    status: "lobby",
    ownerUserId: "ada",
    createdAt: "2026-12-24T10:00:00Z",
    settings: {
      name: "Monaco",
      mapVersionId: PINNED,
      size: "M",
      units: "metric",
      timeZone: "Europe/Monaco",
      schedule: {
        days: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      },
    },
    map: {
      mapVersionId: PINNED,
      mapId: "map_1",
      title: "Monaco",
      version: 3,
      status: "ready",
      latestVersion: null,
    },
    teams: [
      { id: "tem_a" as never, name: "Reds", color: "team-1", orderHint: 0 },
      { id: "tem_b" as never, name: "Blues", color: "team-2", orderHint: 1 },
    ],
    members: [
      member("ada", "tem_a"),
      member("bo", "tem_b"),
      member("cy", null),
    ],
    maxPlayers: 12,
    viewer: { userId: "ada", membershipId: "mbr_ada" as never, role: "owner" },
    readiness: null,
    game: null,
    ...over,
  } as RoomView;
}

test("the board lists teams in order with their players and the rest unassigned", () => {
  const { teams, unassigned } = boardOf(room());
  expect(teams.map((t) => [t.team.id, t.team.slot, t.players.map((p) => p.id)]))
    .toEqual([
      ["tem_a", "team.1", ["ada"]],
      ["tem_b", "team.2", ["bo"]],
    ]);
  expect(unassigned.map((p) => p.id)).toEqual(["cy"]);
});

test("more than four players, mostly alone, is a warning", () => {
  const solo = room({
    members: ["ada", "bo", "cy", "di", "eve"].map((id) => member(id, null)),
  });
  expect(soloWarning(solo)).toBe(true);
  expect(soloWarning(room())).toBe(false);
  const pairs = room({
    members: [
      member("ada", "tem_a"),
      member("bo", "tem_a"),
      member("cy", "tem_b"),
      member("di", "tem_b"),
      member("eve", null),
    ],
  });
  expect(soloWarning(pairs)).toBe(false);
});

test("a check that everyone passes is one row, a failing one names the player", () => {
  const rows = [
    {
      id: "teams",
      level: "room",
      status: "blocked",
      reason: "unassigned",
      params: { unassigned: 1 },
    },
    { id: "base_unlock", level: "room", status: "ok", params: {} },
    { id: "ready", level: "player", userId: "ada", status: "ok", params: {} },
    {
      id: "ready",
      level: "player",
      userId: "bo",
      status: "blocked",
      reason: "not_ready",
      params: {},
    },
    {
      id: "notifications",
      level: "player",
      userId: "ada",
      status: "ok",
      params: {},
    },
    {
      id: "notifications",
      level: "player",
      userId: "bo",
      status: "ok",
      params: {},
    },
  ] as const;
  const items = readinessItems(
    room({ readiness: { rows: [...rows], canStart: false } as never }),
    "ada",
  );
  expect(items.map((i) => [i.id, i.status])).toEqual([
    ["teams", "blocked"],
    ["base_unlock", "ok"],
    ["ready:blocked:not_ready", "blocked"],
    ["notifications", "ok"],
  ]);
  expect(items[0]?.detail).toEqual({
    key: "lobby.readiness.teams.unassigned",
    params: { unassigned: 1 },
  });
  expect(items[2]?.player).toMatchObject({ userText: "BO" });
});

test("players with the same problem share a row and the list names them", () => {
  const warn = (userId: string) => ({
    id: "location",
    level: "player",
    userId,
    status: "warn",
    reason: "while_open",
    params: {},
  });
  const items = readinessItems(
    room({
      readiness: {
        rows: [warn("bo"), warn("cy"), warn("ada")],
        canStart: true,
      } as never,
    }),
    "ada",
  );
  expect(items).toHaveLength(1);
  expect(items[0]?.player).toMatchObject({ userText: "BO, CY, and ADA" });
});

test("the viewer's own problem says it is theirs", () => {
  const items = readinessItems(
    room({
      readiness: {
        rows: [{
          id: "location",
          level: "player",
          userId: "ada",
          status: "warn",
          reason: "undetermined",
          params: {},
        }],
        canStart: true,
      } as never,
    }),
    "ada",
  );
  expect(items[0]?.player).toEqual({
    key: "lobby.readiness.you",
    params: { player: "ADA" },
  });
});

test("the offline map follows what this device reported", () => {
  expect(packOf(room(), "ada").state).toBe("none");
  const ready = room({
    members: [
      member("ada", "tem_a", {
        report: {
          client: "native",
          notifications: "granted",
          location: "precise",
          appVersionSupported: true,
          offlinePack: "ready",
          offlinePackMapVersionId: PINNED,
          bundleMapVersionId: PINNED,
        },
      }),
    ],
  });
  expect(packOf(ready, "ada")).toMatchObject({
    state: "ready",
    webLimited: false,
  });
  // A pack of another version is not this room's pack.
  const stale = room({
    members: [
      member("ada", "tem_a", {
        report: {
          client: "web",
          notifications: "granted",
          location: "while_open",
          appVersionSupported: true,
          offlinePack: "ready",
          offlinePackMapVersionId: "mpv_old",
          bundleMapVersionId: PINNED,
        },
      }),
    ],
  });
  expect(packOf(stale, "ada")).toMatchObject({
    state: "none",
    webLimited: true,
  });
});

test("before you start links the map rules of the pinned version", () => {
  const lines = beforeLines(room());
  expect(lines.map((l) => l.id)).toEqual([
    "map",
    "streetView",
    "size",
    "order",
  ]);
  expect(lines[0]?.href).toBe("/maps/map_1/versions/3/rules");
  expect(lines[2]?.text).toEqual({
    key: "lobby.before.size",
    params: { size: "medium", units: "metric" },
  });
  // A room whose map is gone has no map rules to open.
  expect(beforeLines(room({ map: null })).map((l) => l.id)).not.toContain(
    "map",
  );
});

test("the lobby of a member reads the same room as the host's", () => {
  const data = lobbyOf(room({
    viewer: { userId: "bo", membershipId: "mbr_bo" as never, role: "member" },
  }));
  expect(data.isHost).toBe(false);
  expect(data.viewerTeamId).toBe("tem_b");
  expect(data.name).toMatchObject({ userText: "Monaco" });
  expect(data.settings.schedule).toEqual([]);
});

test("the start sequence knows who hides first", () => {
  const started = room({
    status: "started",
    game: {
      startedAt: "2026-12-24T10:00:00Z",
      endedAt: null,
      seedCommitment: "x",
      seed: null,
      hidingOrder: ["tem_b", "tem_a"] as never,
    },
  });
  const facts = sequenceOf(started);
  expect(facts.runs.map((r) => [r.team.id, r.status])).toEqual([
    ["tem_b", "current"],
    ["tem_a", "next"],
  ]);
  expect(facts.hiding).toBe(false);
  expect(facts.firstTeam).toEqual({ id: "tem_b", name: "Blues" });
  const asBlue = sequenceOf({
    ...started,
    viewer: { userId: "bo", membershipId: "mbr_bo" as never, role: "member" },
  });
  expect(asBlue.hiding).toBe(true);
});

test("the web reports what it can and does not claim an offline pack", () => {
  const report = reportOf(
    { notifications: "granted", geolocation: "prompt" },
    PINNED,
  );
  expect(report).toMatchObject({
    client: "web",
    notifications: "granted",
    location: "undetermined",
    offlinePack: "none",
    offlinePackMapVersionId: null,
  });
  expect(reportOf({ geolocation: "granted" }, PINNED).location).toBe(
    "while_open",
  );
  expect(reportOf({ geolocation: "denied" }, PINNED).location).toBe("denied");
  expect(reportOf({}, PINNED).notifications).toBe("undetermined");
  expect(sameReport(report, { ...report })).toBe(true);
  expect(sameReport(report, { ...report, location: "denied" })).toBe(false);
});

test("an invite preview becomes a landing, or says why it cannot", () => {
  const preview = {
    roomName: "Monaco",
    memberCount: 2,
    maxPlayers: 12,
    size: "S",
    mapTitle: "Monaco",
    hostDisplayName: "Ada",
    startsAt: "2026-12-24T09:00:00+01:00[Europe/Zurich]",
    alreadyMember: false,
    joinable: true,
    roomId: null,
  } as const;
  const landing = landingOf(preview);
  expect(landing).toMatchObject({ kind: "ready", count: 2, size: "small" });
  expect(landingOf({ ...preview, joinable: false })).toEqual({
    kind: "started",
  });
  expect(landingOf({ ...preview, joinable: false, memberCount: 12 })).toEqual({
    kind: "full",
  });
  if (landing.kind !== "ready") throw new Error("not ready");
  expect(landingAfterFailedJoin(landing, new Error("x"))).toMatchObject({
    kind: "ready",
    joining: false,
  });
});

test("a join code is six characters, whatever was typed around them", () => {
  expect(codeFrom("k7p-2qm")).toBe("K7P2QM");
  expect(codeFrom(null)).toBe("");
  expect(codeFrom("k7p2qmzzz")).toBe("K7P2QM");
});

test("every row the server can send has its words in the catalog", () => {
  const catalog = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL("../../../../../messages/en/lobby.json", import.meta.url),
      ),
      "utf8",
    ),
  ) as Record<string, string>;
  // The codes of `server/src/rooms/readiness.ts`.
  const reasons: Record<string, string[]> = {
    teams: ["unassigned", "not_enough_teams"],
    base_unlock: ["nobody_owns_it"],
    expansion_unlock: ["nobody_owns_it"],
    map: ["missing", "not_published"],
    schedule: [
      "schedule_index",
      "schedule_day_empty",
      "schedule_in_past",
      "schedule_overlap",
      "hard_out_not_in_future",
      "hard_out_before_start",
      "short_rest",
    ],
    ready: ["not_ready"],
    notifications: ["denied", "undetermined"],
    location: [
      "denied",
      "tracker_override",
      "approximate",
      "while_open",
      "undetermined",
    ],
    app_version: ["outdated"],
    offline_pack: ["required", "web_limited", "not_ready"],
    map_bundle: ["not_cached"],
  };
  for (const [id, codes] of Object.entries(reasons)) {
    expect(catalog, `${id} title`).toHaveProperty(
      `lobby.readiness.${id}.title`,
    );
    for (const code of codes) {
      expect(catalog, `${id} ${code}`).toHaveProperty(
        `lobby.readiness.${id}.${code}`,
      );
    }
  }
});
