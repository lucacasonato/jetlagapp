// The readiness checks of a lobby (03 §4.4). Pure: the service gathers the
// facts, this decides which rows are ok, a warning or a blocker. Rows carry
// codes and params only; the client renders them from its catalog.
import type {
  Entitlement,
  Readiness,
  ReadinessReport,
  ReadinessRow,
  RoomSettings,
} from "@jetlag/api";
import { scheduleProblem, shortRests } from "@jetlag/rules";
import { checkRoomStart } from "../auth/entitlements.ts";
import { scheduledDays } from "./settings.ts";

export interface ReadinessMember {
  userId: string;
  teamId: string | null;
  ready: boolean;
  report: ReadinessReport | null;
  trackerOverride: boolean;
  /** Products the user has right now. */
  products: readonly Entitlement[];
}

export interface ReadinessInput {
  settings: Pick<
    RoomSettings,
    "expansion" | "requireOfflinePack" | "mapVersionId" | "schedule"
  >;
  /** Every team of the room, with or without players. */
  teamIds: readonly string[];
  members: readonly ReadinessMember[];
  /** `null` when the pinned version is gone. */
  map: { status: "draft" | "building" | "ready" | "failed" } | null;
  now: Temporal.Instant;
}

type Params = Record<string, string | number | boolean>;

function row(
  id: ReadinessRow["id"],
  level: ReadinessRow["level"],
  status: ReadinessRow["status"],
  reason?: string,
  params: Params = {},
  userId?: string,
): ReadinessRow {
  return {
    id,
    level,
    status,
    ...(reason === undefined ? {} : { reason }),
    ...(userId === undefined ? {} : { userId }),
    params,
  };
}

function roomRows(input: ReadinessInput): ReadinessRow[] {
  const { settings, members, now } = input;
  const rows: ReadinessRow[] = [];

  // At least two teams with a player, and nobody left without a team.
  const unassigned = members.filter((m) => m.teamId === null).length;
  const teamsWithPlayers = new Set(
    members.flatMap((m) => m.teamId === null ? [] : [m.teamId]),
  ).size;
  if (unassigned > 0) {
    rows.push(
      row("teams", "room", "blocked", "unassigned", {
        unassigned,
        teams: teamsWithPlayers,
      }),
    );
  } else if (teamsWithPlayers < 2) {
    rows.push(
      row("teams", "room", "blocked", "not_enough_teams", {
        teams: teamsWithPlayers,
      }),
    );
  } else {
    rows.push(
      row("teams", "room", "ok", undefined, { teams: teamsWithPlayers }),
    );
  }

  // Entitlements are read again at start, so a revoked product shows here.
  const owned = members.map((m) => m.products);
  const start = checkRoomStart(owned, { expansion: settings.expansion });
  rows.push(
    start.missing.includes("base")
      ? row("base_unlock", "room", "blocked", "nobody_owns_it")
      : row("base_unlock", "room", "ok"),
  );
  if (settings.expansion) {
    rows.push(
      start.missing.includes("exp1")
        ? row("expansion_unlock", "room", "blocked", "nobody_owns_it")
        : row("expansion_unlock", "room", "ok"),
    );
  }

  rows.push(
    input.map === null
      ? row("map", "room", "blocked", "missing")
      : input.map.status === "ready"
      ? row("map", "room", "ok")
      : row("map", "room", "blocked", "not_published"),
  );

  rows.push(scheduleRow(settings.schedule, now));
  return rows;
}

function scheduleRow(
  schedule: RoomSettings["schedule"],
  now: Temporal.Instant,
): ReadinessRow {
  const days = scheduledDays(schedule);
  const problem = scheduleProblem(days, now);
  if (problem !== null) {
    return row("schedule", "room", "blocked", problem.replace(/^error\./, ""));
  }
  const { hardOutAt } = schedule;
  if (hardOutAt !== null) {
    const at = hardOutAt.toInstant();
    if (Temporal.Instant.compare(at, now) <= 0) {
      return row("schedule", "room", "blocked", "hard_out_not_in_future");
    }
    const first = days[0];
    if (
      first !== undefined &&
      Temporal.Instant.compare(at, first.startsAt.toInstant()) <= 0
    ) {
      return row("schedule", "room", "blocked", "hard_out_before_start");
    }
  }
  const short = shortRests(days);
  if (short.length > 0) {
    return row("schedule", "room", "warn", "short_rest", {
      days: short.join(","),
    });
  }
  return row("schedule", "room", "ok");
}

function playerRows(
  input: ReadinessInput,
  member: ReadinessMember,
): ReadinessRow[] {
  const { userId, report } = member;
  const rows: ReadinessRow[] = [
    member.ready
      ? row("ready", "player", "ok", undefined, {}, userId)
      : row("ready", "player", "blocked", "not_ready", {}, userId),
  ];
  // Nothing else is known until the client has reported.
  if (report === null) return rows;

  rows.push(
    report.notifications === "granted"
      ? row("notifications", "player", "ok", undefined, {}, userId)
      : row(
        "notifications",
        "player",
        "warn",
        report.notifications,
        {},
        userId,
      ),
  );

  // Denied location blocks, unless the host accepted an external tracker.
  // Approximate and web-only location only warn.
  if (report.location === "precise") {
    rows.push(row("location", "player", "ok", undefined, {}, userId));
  } else if (report.location === "denied") {
    rows.push(
      member.trackerOverride
        ? row("location", "player", "warn", "tracker_override", {}, userId)
        : row("location", "player", "blocked", "denied", {}, userId),
    );
  } else {
    rows.push(
      row("location", "player", "warn", report.location, {}, userId),
    );
  }

  rows.push(
    report.appVersionSupported
      ? row("app_version", "player", "ok", undefined, {}, userId)
      : row("app_version", "player", "blocked", "outdated", {}, userId),
  );

  const pinned = input.settings.mapVersionId;
  const packReady = report.offlinePack === "ready" &&
    report.offlinePackMapVersionId === pinned;
  if (packReady) {
    rows.push(row("offline_pack", "player", "ok", undefined, {}, userId));
  } else if (report.client === "native" && input.settings.requireOfflinePack) {
    rows.push(
      row("offline_pack", "player", "blocked", "required", {}, userId),
    );
  } else {
    rows.push(
      row(
        "offline_pack",
        "player",
        "warn",
        report.client === "web" ? "web_limited" : "not_ready",
        {},
        userId,
      ),
    );
  }

  rows.push(
    report.bundleMapVersionId === pinned
      ? row("map_bundle", "player", "ok", undefined, {}, userId)
      : row("map_bundle", "player", "blocked", "not_cached", {}, userId),
  );
  return rows;
}

/** Every row of the lobby, and whether the host may start. */
export function evaluateReadiness(input: ReadinessInput): Readiness {
  const rows = [
    ...roomRows(input),
    ...input.members.flatMap((m) => playerRows(input, m)),
  ];
  return { rows, canStart: rows.every((r) => r.status !== "blocked") };
}
