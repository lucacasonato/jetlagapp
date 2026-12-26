// Maps the api's room (SRV-06) to what the lobby views take (V2-17). Pure:
// no clients, no DOM. The copy is catalog keys; names are user text.
import type { Api } from "@jetlag/client";
import type {
  BoardTeam,
  PlayerView,
  RoomSettingsView,
  SizeName,
  TeamSlot,
} from "@jetlag/ui";
import type {
  BeforeLine,
  HidingRunView,
  LobbyData,
  PackView,
  ReadinessItem,
} from "../../views/lobby.ts";
import { ref } from "../screens.ts";
import { TEAM_SLOTS, userText } from "./user-text.ts";

export type RoomView = Awaited<ReturnType<Api["rooms"]["get"]>>;
export type RoomMember = RoomView["members"][number];
export type ReadinessReport = Parameters<
  Api["rooms"]["readiness"]
>[0]["report"];

const SIZE_NAMES: Readonly<Record<RoomView["settings"]["size"], SizeName>> = {
  S: "small",
  M: "medium",
  L: "large",
};

/** The slot of the nth team. Slots repeat after six; a room has at most eight. */
export function teamSlot(index: number): TeamSlot {
  return TEAM_SLOTS[index % TEAM_SLOTS.length]!;
}

/** The colour name a new team is made with. It follows the slot. */
export function teamColor(index: number): string {
  return `team-${(index % TEAM_SLOTS.length) + 1}`;
}

export function playerOf(member: RoomMember): PlayerView {
  return { id: member.userId, name: userText(member.displayName) };
}

export function isHost(room: RoomView): boolean {
  return room.viewer.role === "owner";
}

/** Teams with their players, in the order the room lists them. */
export function boardOf(
  room: RoomView,
): { teams: BoardTeam[]; unassigned: PlayerView[] } {
  const teams = [...room.teams].sort((a, b) => a.orderHint - b.orderHint)
    .map((team, index): BoardTeam => ({
      team: {
        id: team.id,
        name: userText(team.name),
        slot: teamSlot(index),
      },
      players: room.members.filter((m) => m.teamId === team.id).map(playerOf),
    }));
  return {
    teams,
    unassigned: room.members.filter((m) => m.teamId === null).map(playerOf),
  };
}

export function settingsViewOf(room: RoomView): RoomSettingsView {
  const { settings, map } = room;
  const { schedule } = settings;
  return {
    size: SIZE_NAMES[settings.size],
    units: settings.units,
    timeZone: settings.timeZone,
    map: {
      // A pinned version that is gone still has an id to show.
      name: userText(map?.title ?? settings.mapVersionId),
      version: map?.version ?? 0,
      ...(map?.latestVersion == null
        ? {}
        : { latestVersion: map.latestVersion }),
    },
    // The api always sends these. Their types allow a missing value because
    // a request may leave them out.
    rotations: settings.rotations ?? 1,
    expansion: settings.expansion ?? false,
    schedule: (schedule?.days ?? []).map((day, index) => ({
      index: index + 1,
      startsAt: Temporal.ZonedDateTime.from(day.startsAt),
      endsAt: Temporal.ZonedDateTime.from(day.endsAt),
    })),
    hardOutAt: schedule?.hardOutAt == null
      ? null
      : Temporal.ZonedDateTime.from(schedule.hardOutAt),
  };
}

// -- Readiness ----------------------------------------------------------------

const ROOM_CHECKS = [
  "teams",
  "base_unlock",
  "expansion_unlock",
  "map",
  "schedule",
] as const;
const PLAYER_CHECKS = [
  "ready",
  "notifications",
  "location",
  "app_version",
  "offline_pack",
  "map_bundle",
] as const;

type Row = NonNullable<RoomView["readiness"]>["rows"][number];

function reasonOf(row: Row) {
  const params = Object.fromEntries(
    Object.entries(row.params).filter(([, value]) =>
      typeof value !== "boolean"
    ),
  ) as Record<string, string | number>;
  return row.reason === undefined
    ? undefined
    : ref(`lobby.readiness.${row.id}.${row.reason}`, params);
}

/**
 * The checks as rows. A room check is one row. A player check is one row when
 * everybody passes. Players who do not pass share a row when the reason is the
 * same, so four web players do not make four rows. `locale` writes the list of
 * their names.
 */
export function readinessItems(
  room: RoomView,
  viewerId: string,
  locale = "en",
): ReadinessItem[] {
  const rows = room.readiness?.rows ?? [];
  const names = new Map(room.members.map((m) => [m.userId, m.displayName]));
  const items: ReadinessItem[] = [];

  for (const id of ROOM_CHECKS) {
    for (const row of rows.filter((r) => r.level === "room" && r.id === id)) {
      items.push({
        id,
        status: row.status,
        title: ref(`lobby.readiness.${id}.title`),
        detail: reasonOf(row),
      });
    }
  }
  for (const id of PLAYER_CHECKS) {
    const group = rows.filter((r) => r.level === "player" && r.id === id);
    if (group.length === 0) continue;
    const open = group.filter((r) => r.status !== "ok");
    if (open.length === 0) {
      items.push({
        id,
        status: "ok",
        title: ref(`lobby.readiness.${id}.title`),
        detail: ref("lobby.readiness.everyone"),
      });
      continue;
    }
    const byReason = new Map<string, Row[]>();
    for (const row of open) {
      const key = `${row.status}:${row.reason ?? ""}`;
      byReason.set(key, [...(byReason.get(key) ?? []), row]);
    }
    for (const [key, same] of byReason) {
      const first = same[0]!;
      const alone = same.length === 1 && first.userId === viewerId;
      const who = same.map((row) => names.get(row.userId ?? "") ?? "");
      items.push({
        id: `${id}:${key}`,
        status: first.status,
        title: ref(`lobby.readiness.${id}.title`),
        detail: reasonOf(first),
        player: alone
          ? ref("lobby.readiness.you", { player: who[0]! })
          : userText(
            new Intl.ListFormat(locale, { type: "conjunction" }).format(who),
          ),
      });
    }
  }
  return items;
}

// -- Offline map pack -----------------------------------------------------------

/**
 * What the offline map card shows, from what this device reported. The web
 * cannot download a pack yet.
 * TODO(CLI-05): report `downloading` and `ready` from the OPFS download.
 */
export function packOf(room: RoomView, viewerId: string): PackView {
  const me = room.members.find((m) => m.userId === viewerId);
  const report = me?.report ?? null;
  const pinned = room.settings.mapVersionId;
  const state = report === null || report.offlinePack === "none" ||
      report.offlinePackMapVersionId !== pinned
    ? "none"
    : report.offlinePack;
  return {
    state,
    mapName: userText(room.map?.title ?? pinned),
    version: room.map?.version ?? 0,
    webLimited: report === null ? true : report.client === "web",
  };
}

// -- Before you start -----------------------------------------------------------

// TODO(SCR-03): the slugs follow the article ids of `content/rules/articles.json`.
export function beforeLines(room: RoomView): BeforeLine[] {
  const { settings, map } = room;
  const lines: BeforeLine[] = [];
  if (map !== null) {
    lines.push({
      id: "map",
      text: ref("lobby.before.map", { name: map.title, version: map.version }),
      href: `/maps/${
        encodeURIComponent(map.mapId)
      }/versions/${map.version}/rules`,
    });
  }
  lines.push(
    {
      id: "streetView",
      text: ref("lobby.before.streetView"),
      href: "/rules/a_note_about_mapping_apps",
    },
    {
      id: "size",
      text: ref("lobby.before.size", {
        size: SIZE_NAMES[settings.size],
        units: settings.units,
      }),
      href: "/rules/choosing_a_game_size",
    },
    {
      id: "order",
      text: ref("lobby.before.order"),
      href: "/rules/rotating_rounds",
    },
  );
  return lines;
}

// -- The whole lobby --------------------------------------------------------------

/** More than four players, and at least half of them without a team mate. */
export function soloWarning(room: RoomView): boolean {
  if (room.members.length <= 4) return false;
  const size = new Map<string, number>();
  for (const member of room.members) {
    const key = member.teamId ?? `solo:${member.userId}`;
    size.set(key, (size.get(key) ?? 0) + 1);
  }
  const alone =
    room.members.filter((m) => m.teamId === null || size.get(m.teamId) === 1)
      .length;
  return alone * 2 > room.members.length;
}

export function lobbyOf(room: RoomView, locale = "en"): LobbyData {
  const { teams, unassigned } = boardOf(room);
  const viewerId = room.viewer.userId;
  const me = room.members.find((m) => m.userId === viewerId);
  return {
    name: userText(room.settings.name),
    settings: settingsViewOf(room),
    size: SIZE_NAMES[room.settings.size],
    units: room.settings.units,
    players: room.members.map(playerOf),
    maxPlayers: room.maxPlayers,
    teams,
    unassigned,
    hostId: room.ownerUserId,
    viewerId,
    viewerTeamId: me?.teamId ?? null,
    viewerReady: me?.ready ?? false,
    isHost: isHost(room),
    readiness: readinessItems(room, viewerId, locale),
    canStart: room.readiness?.canStart ?? false,
    soloWarning: soloWarning(room),
    pack: packOf(room, viewerId),
    before: beforeLines(room),
  };
}

// -- Start sequence ---------------------------------------------------------------

export interface SequenceFacts {
  readonly runs: readonly HidingRunView[];
  /** The viewer's team hides first. */
  readonly hiding: boolean;
  readonly firstTeam:
    | { readonly id: string; readonly name: string }
    | undefined;
}

/** The hiding order the game was started with, as runs that have not begun. */
export function sequenceOf(room: RoomView): SequenceFacts {
  const order = room.game?.hidingOrder ?? [];
  const index = new Map(room.teams.map((team, i) => [team.id, i]));
  const runs = order.flatMap((id, position): HidingRunView[] => {
    const team = room.teams.find((t) => t.id === id);
    if (team === undefined) return [];
    return [{
      team: {
        id: team.id,
        name: userText(team.name),
        slot: teamSlot(index.get(id) ?? 0),
      },
      // The first team hides from the start, the second is next.
      status: position === 0 ? "current" : position === 1 ? "next" : "upcoming",
    }];
  });
  const me = room.members.find((m) => m.userId === room.viewer.userId);
  const first = order[0];
  const firstTeam = room.teams.find((t) => t.id === first);
  return {
    runs,
    hiding: first !== undefined && me?.teamId === first,
    firstTeam: firstTeam === undefined
      ? undefined
      : { id: firstTeam.id, name: firstTeam.name },
  };
}
