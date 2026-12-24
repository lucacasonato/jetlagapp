// Room settings: storage form, checks and the frozen game config (03 §4.2).
import {
  type FieldError,
  type RoomSettings,
  type RoomSettingsPatch,
  zRoomSettings,
} from "@jetlag/api";
import {
  type CardSet,
  type DeckConfig,
  type GameConfig,
  type MembershipId,
  type ScheduledGameDay,
  scheduleProblem,
  type TeamId,
  validateDeckConfig,
} from "@jetlag/rules";
import { z } from "zod";

/** The schedule as the rules read it: days numbered from 1. */
export function scheduledDays(
  schedule: RoomSettings["schedule"],
): ScheduledGameDay[] {
  return schedule.days.map((d, i) => ({
    index: i + 1,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
  }));
}

/** The card sets a room plays with. */
export function cardSets(settings: Pick<RoomSettings, "expansion">): CardSet[] {
  return settings.expansion ? ["base", "expansion1"] : ["base"];
}

/** Settings as JSON text for `rooms.settings_json`: wire strings, no Temporal. */
export function encodeSettings(settings: RoomSettings): string {
  return JSON.stringify(z.encode(zRoomSettings, settings));
}

export function decodeSettings(text: string): RoomSettings {
  return zRoomSettings.parse(JSON.parse(text));
}

/** Applies a patch. Fields that are left out stay. */
export function applyPatch(
  settings: RoomSettings,
  patch: RoomSettingsPatch,
): RoomSettings {
  const next = { ...settings };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) (next as Record<string, unknown>)[key] = value;
  }
  return next;
}

/** Before any real time: the shape of a schedule is checked, not its place in time. */
const LONG_AGO = Temporal.Instant.from("2000-01-01T00:00:00Z");

/**
 * What is wrong with settings that passed the schema: zones that differ from
 * the room zone, a schedule that is not in order, and deck entries the catalog
 * does not know. The schedule being in the past is a readiness check at start,
 * not an error here (03 §4.4).
 */
export function settingsIssues(settings: RoomSettings): FieldError[] {
  const issues: FieldError[] = [];
  const bad = (pointer: string, params: Record<string, string> = {}) => {
    issues.push({ pointer, code: "validation.invalid_value", params });
  };
  const { schedule, timeZone } = settings;
  schedule.days.forEach((day, i) => {
    if (day.startsAt.timeZoneId !== timeZone) {
      bad(`/schedule/days/${i}/startsAt`, { reason: "zone_mismatch" });
    }
    if (day.endsAt.timeZoneId !== timeZone) {
      bad(`/schedule/days/${i}/endsAt`, { reason: "zone_mismatch" });
    }
  });
  if (
    schedule.hardOutAt !== null && schedule.hardOutAt.timeZoneId !== timeZone
  ) {
    bad("/schedule/hardOutAt", { reason: "zone_mismatch" });
  }
  const order = scheduleProblem(scheduledDays(schedule), LONG_AGO);
  if (order !== null) {
    issues.push({
      pointer: "/schedule/days",
      code: "validation.invalid_value",
      params: { reason: order.replace(/^error\./, "") },
    });
  }
  if (settings.deck !== null) {
    const deck: DeckConfig = {
      entries: settings.deck.entries.map((e) => ({
        defId: e.defId as DeckConfig["entries"][number]["defId"],
        count: e.count,
      })),
    };
    for (const issue of validateDeckConfig(deck, cardSets(settings))) {
      const index = "defId" in issue
        ? deck.entries.findIndex((e) => e.defId === issue.defId)
        : -1;
      issues.push({
        pointer: index < 0 ? "/deck" : `/deck/entries/${index}`,
        code: "validation.invalid_value",
        params: { reason: issue.code },
      });
    }
  }
  return issues;
}

/** The facts the lifecycle machine needs, frozen when the game starts. */
export interface FrozenMember {
  membershipId: string;
  teamId: string | null;
  isHost: boolean;
}

/** `teamIds` are the teams that play, in room order. */
export function gameConfigFrom(
  settings: RoomSettings,
  teamIds: readonly string[],
  members: readonly FrozenMember[],
): GameConfig {
  return {
    roster: {
      teams: teamIds as TeamId[],
      members: members.map((m) => ({
        id: m.membershipId as MembershipId,
        teamId: m.teamId as TeamId | null,
        role: "player" as const,
        isHost: m.isHost,
      })),
    },
    timeZone: settings.timeZone,
    schedule: scheduledDays(settings.schedule),
    hardOutAt: settings.schedule.hardOutAt,
    hardOutRunPolicy: settings.schedule.hardOutRunPolicy,
  };
}
