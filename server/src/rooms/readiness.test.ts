import { assertEquals } from "@std/assert";
import type { ReadinessReport } from "@jetlag/api";
import { evaluateReadiness, type ReadinessInput } from "./readiness.ts";

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");
const MAP = "mpv_1";

const report = (over: Partial<ReadinessReport> = {}): ReadinessReport => ({
  client: "native",
  notifications: "granted",
  location: "precise",
  appVersionSupported: true,
  offlinePack: "ready",
  offlinePackMapVersionId: MAP,
  bundleMapVersionId: MAP,
  ...over,
});

function input(over: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    settings: {
      expansion: false,
      requireOfflinePack: false,
      mapVersionId: MAP,
      schedule: {
        days: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      },
    },
    teamIds: ["a", "b"],
    members: [
      {
        userId: "u1",
        teamId: "a",
        ready: true,
        report: report(),
        trackerOverride: false,
        products: ["base"],
      },
      {
        userId: "u2",
        teamId: "b",
        ready: true,
        report: report(),
        trackerOverride: false,
        products: [],
      },
    ],
    map: { status: "ready" },
    now: NOW,
    ...over,
  };
}

/** `id:status[:reason]` of the rows, for compact assertions. */
function summary(i: ReadinessInput, only?: string): string[] {
  return evaluateReadiness(i).rows
    .filter((r) => only === undefined || r.id === only)
    .map((r) =>
      `${r.id}${r.userId === undefined ? "" : `@${r.userId}`}:${r.status}${
        r.reason === undefined ? "" : `:${r.reason}`
      }`
    );
}

Deno.test("a complete lobby can start and every row is ok", () => {
  const result = evaluateReadiness(input());
  assertEquals(result.canStart, true);
  assertEquals(result.rows.every((r) => r.status === "ok"), true);
  assertEquals(
    result.rows.filter((r) => r.level === "room").map((r) => r.id),
    ["teams", "base_unlock", "map", "schedule"],
  );
});

Deno.test("teams: two teams with players, nobody unassigned", () => {
  const members = input().members;
  assertEquals(
    summary(
      input({
        members: [{ ...members[0]!, teamId: "a" }, {
          ...members[1]!,
          teamId: "a",
        }],
      }),
      "teams",
    ),
    ["teams:blocked:not_enough_teams"],
  );
  assertEquals(
    summary(
      input({ members: [members[0]!, { ...members[1]!, teamId: null }] }),
      "teams",
    ),
    ["teams:blocked:unassigned"],
  );
  // A team of one is a solo player: two teams are enough.
  assertEquals(summary(input(), "teams"), ["teams:ok"]);
});

Deno.test("unlocks: one member with the base game, one with the expansion if it is on", () => {
  const base = input().members.map((m) => ({ ...m, products: [] as never[] }));
  assertEquals(summary(input({ members: base }), "base_unlock"), [
    "base_unlock:blocked:nobody_owns_it",
  ]);
  const withExpansion = input();
  withExpansion.settings = { ...withExpansion.settings, expansion: true };
  assertEquals(summary(withExpansion, "expansion_unlock"), [
    "expansion_unlock:blocked:nobody_owns_it",
  ]);
  withExpansion.members = withExpansion.members.map((m, i) =>
    i === 1 ? { ...m, products: ["exp1"] } : m
  );
  assertEquals(summary(withExpansion, "expansion_unlock"), [
    "expansion_unlock:ok",
  ]);
  // No expansion row when it is off.
  assertEquals(summary(input(), "expansion_unlock"), []);
});

Deno.test("map: published and present", () => {
  assertEquals(summary(input({ map: null }), "map"), ["map:blocked:missing"]);
  assertEquals(summary(input({ map: { status: "building" } }), "map"), [
    "map:blocked:not_published",
  ]);
});

Deno.test("schedule: in order, ahead of now, with a warning for short rests", () => {
  const day = (start: string, end: string) => ({
    startsAt: Temporal.ZonedDateTime.from(`${start}[Europe/Zurich]`),
    endsAt: Temporal.ZonedDateTime.from(`${end}[Europe/Zurich]`),
  });
  const withSchedule = (
    days: ReturnType<typeof day>[],
    hardOutAt: Temporal.ZonedDateTime | null = null,
  ): ReadinessInput => {
    const i = input();
    i.settings = {
      ...i.settings,
      schedule: { days, hardOutAt, hardOutRunPolicy: "score_as_found" },
    };
    return i;
  };
  const d1 = day("2026-12-24T09:00:00+01:00", "2026-12-24T21:00:00+01:00");
  assertEquals(summary(withSchedule([d1]), "schedule"), ["schedule:ok"]);
  assertEquals(
    summary(
      withSchedule([
        day("2026-12-22T09:00:00+01:00", "2026-12-22T21:00:00+01:00"),
      ]),
      "schedule",
    ),
    ["schedule:blocked:schedule_in_past"],
  );
  // Nine hours of rest between the days is under the recommended ten.
  const d2 = day("2026-12-25T06:00:00+01:00", "2026-12-25T18:00:00+01:00");
  assertEquals(summary(withSchedule([d1, d2]), "schedule"), [
    "schedule:warn:short_rest",
  ]);
  const hardOut = (at: string) =>
    Temporal.ZonedDateTime.from(`${at}[Europe/Zurich]`);
  assertEquals(
    summary(
      withSchedule([d1], hardOut("2026-12-23T10:00:00+01:00")),
      "schedule",
    ),
    ["schedule:blocked:hard_out_not_in_future"],
  );
  assertEquals(
    summary(
      withSchedule([d1], hardOut("2026-12-24T08:00:00+01:00")),
      "schedule",
    ),
    ["schedule:blocked:hard_out_before_start"],
  );
  assertEquals(
    summary(
      withSchedule([d1], hardOut("2026-12-24T22:00:00+01:00")),
      "schedule",
    ),
    ["schedule:ok"],
  );
});

Deno.test("players: nothing else is shown before a device has reported", () => {
  const members = input().members;
  const i = input({
    members: [members[0]!, { ...members[1]!, ready: false, report: null }],
  });
  assertEquals(summary(i).filter((r) => r.includes("@u2")), [
    "ready@u2:blocked:not_ready",
  ]);
  assertEquals(evaluateReadiness(i).canStart, false);
});

Deno.test("players: warnings do not block, the rest do", () => {
  const one = (over: Partial<ReadinessReport>, extra = {}) => {
    const members = input().members;
    return input({
      members: [
        { ...members[0]!, report: report(over), ...extra },
        members[1]!,
      ],
    });
  };
  const rows = (i: ReadinessInput) =>
    summary(i).filter((r) => r.includes("@u1"));

  // Notifications and approximate location only warn.
  const warned = one({ notifications: "denied", location: "approximate" });
  assertEquals(
    rows(warned).filter((r) => r.includes(":warn")),
    ["notifications@u1:warn:denied", "location@u1:warn:approximate"],
  );
  assertEquals(evaluateReadiness(warned).canStart, true);

  // The web client's location is explained, not blocked.
  assertEquals(
    rows(one({ client: "web", location: "while_open" })).filter((r) =>
      r.startsWith("location")
    ),
    ["location@u1:warn:while_open"],
  );

  // Denied location blocks, unless the host accepted another tracker.
  const denied = one({ location: "denied" });
  assertEquals(evaluateReadiness(denied).canStart, false);
  assertEquals(
    rows(one({ location: "denied" }, { trackerOverride: true })).filter((r) =>
      r.startsWith("location")
    ),
    ["location@u1:warn:tracker_override"],
  );

  // An old app blocks. A map bundle for another version blocks.
  assertEquals(
    rows(one({ appVersionSupported: false })).filter((r) =>
      r.startsWith("app_version")
    ),
    ["app_version@u1:blocked:outdated"],
  );
  assertEquals(
    rows(one({ bundleMapVersionId: "mpv_old" })).filter((r) =>
      r.startsWith("map_bundle")
    ),
    ["map_bundle@u1:blocked:not_cached"],
  );
  assertEquals(
    rows(one({ bundleMapVersionId: null })).filter((r) =>
      r.startsWith("map_bundle")
    ),
    ["map_bundle@u1:blocked:not_cached"],
  );
});

Deno.test("the offline pack warns, or blocks natives when the room requires it", () => {
  const make = (over: Partial<ReadinessReport>, required: boolean) => {
    const i = input();
    i.settings = { ...i.settings, requireOfflinePack: required };
    i.members = [
      { ...i.members[0]!, report: report(over) },
      i.members[1]!,
    ];
    return summary(i, "offline_pack").filter((r) => r.includes("@u1"));
  };
  assertEquals(make({}, true), ["offline_pack@u1:ok"]);
  assertEquals(make({ offlinePack: "none" }, false), [
    "offline_pack@u1:warn:not_ready",
  ]);
  assertEquals(make({ offlinePack: "downloading" }, true), [
    "offline_pack@u1:blocked:required",
  ]);
  // A pack for the wrong version is no pack.
  assertEquals(make({ offlinePackMapVersionId: "mpv_old" }, true), [
    "offline_pack@u1:blocked:required",
  ]);
  // Web players are never blocked by it: the web has limited offline support.
  assertEquals(make({ client: "web", offlinePack: "none" }, true), [
    "offline_pack@u1:warn:web_limited",
  ]);
});
