// The lobby, as the host and guests do it over the api: create a room, share
// an invite, join, pick teams, say ready, start.
import { zTimeZone } from "@jetlag/time";
import type { Bot, RoomView } from "./bot.ts";

/** Four curses, two of which cost one discarded card and nothing else. */
export const DECK = [
  "curse_right_turn",
  "curse_overflowing_chalice",
  "curse_jammed_door",
  "curse_urban_explorer",
] as const;

/** Curses a bot can cast with a card as the only cost. */
export const CASTABLE = ["curse_right_turn", "curse_overflowing_chalice"];

export interface Lobby {
  gameId: string;
  /** Team of each bot, by index into the bot list. */
  teamOf: string[];
  hidingOrder: string[];
  room: RoomView | null;
}

/** Splits `count` players over two teams, the first one the larger. */
export function teamSizes(count: number): [number, number] {
  if (count < 2) throw new RangeError("a game needs at least two players");
  const first = Math.ceil(count / 2);
  return [first, count - first];
}

/** The room's game days and hard out, as zoned strings in the room's zone. */
export interface LobbySchedule {
  days: { startsAt: string; endsAt: string }[];
  hardOutAt: string | null;
  hardOutRunPolicy: "score_as_found" | "void_run";
}

export interface DeckEntry {
  defId: string;
  count: number;
}

export async function openLobby(
  bots: readonly Bot[],
  mapVersionId: string,
  /** The room's deck. The default is `DECK`, one of each. */
  deck: readonly DeckEntry[] = DECK.map((defId) => ({ defId, count: 1 })),
  /** The room plays with the expansion (the host owns it). */
  options: { expansion?: boolean; schedule?: LobbySchedule } = {},
): Promise<Lobby> {
  const host = bots[0]!;
  const room = await host.createRoom({
    name: "Monaco",
    mapVersionId,
    size: "S",
    units: "metric",
    ...(options.expansion === true ? { expansion: true } : {}),
    timeZone: zTimeZone.parse("Europe/Monaco"),
    deck: { entries: deck.map((entry) => ({ ...entry })) },
    schedule: options.schedule ?? {
      days: [],
      hardOutAt: null,
      hardOutRunPolicy: "score_as_found",
    },
  });
  const roomId = room.id;
  const invite = await host.call(
    "rooms.invites.create",
    () => host.api.rooms.invites.create({ roomId, reset: false }),
  );
  for (const guest of bots.slice(1)) {
    await guest.call(
      "invites.accept",
      () => guest.api.invites.accept({ token: invite.token }),
    );
  }
  return await finishLobby(bots, room.id, mapVersionId, room);
}

/**
 * Teams, readiness and the start, for a room that has all its members already
 * (they accepted an invite, or the load seed put them in).
 */
export async function finishLobby(
  bots: readonly Bot[],
  roomId: string,
  mapVersionId: string,
  room: RoomView | null = null,
): Promise<Lobby> {
  const host = bots[0]!;
  const teams = [
    await host.call("rooms.teams.create", () =>
      host.api.rooms.teams.create({
        roomId,
        name: "Reds",
        color: "#cc0000",
      })),
    await host.call(
      "rooms.teams.create",
      () =>
        host.api.rooms.teams.create({ roomId, name: "Blues", color: "blue" }),
    ),
  ];
  const [first] = teamSizes(bots.length);
  const teamOf = bots.map((_, i) => teams[i < first ? 0 : 1]!.id);
  for (const [i, bot] of bots.entries()) {
    await host.call(
      "rooms.members.update",
      () =>
        host.api.rooms.members.update({
          roomId,
          userId: bot.userId,
          teamId: teamOf[i]!,
        }),
    );
  }
  for (const bot of bots) {
    await bot.call("rooms.readiness", () =>
      bot.api.rooms.readiness({
        roomId,
        ready: true,
        report: {
          client: "native",
          notifications: "granted",
          location: "precise",
          appVersionSupported: true,
          offlinePack: "ready",
          offlinePackMapVersionId: mapVersionId,
          bundleMapVersionId: mapVersionId,
        },
      }));
  }
  const started = await host.call(
    "rooms.start",
    () => host.api.rooms.start({ roomId, confirmed: true, without: [] }),
  );
  return {
    gameId: roomId,
    teamOf,
    hidingOrder: started.hidingOrder,
    room,
  };
}
