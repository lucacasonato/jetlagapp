// The Games tab (03 §2.2, H1): the rooms the signed-in player is in, sorted
// into Live, Upcoming and Past, and whether they may create rooms. Pure: no
// clients, no DOM, so the sorting can be tested. The copy is catalog keys;
// room names are user text.
import type { Api } from "@jetlag/client";
import type { PlayerView } from "@jetlag/ui";
import type { HomeRow, HomeView, LiveCard } from "../../views/games-home.ts";
import { gateOf, type UnlockState } from "./unlocks.ts";
import { userText } from "./user-text.ts";

export type RoomSummary = Awaited<ReturnType<Api["rooms"]["list"]>>["items"][
  number
];

/** A page of rooms is at most this long. The list follows the cursor. */
const PAGE = 100;
/** A player is in a handful of rooms. A runaway cursor stops here. */
const MAX_PAGES = 5;

/** The size as a word, in a row's second line. */
const SIZE_KEYS: Readonly<Record<RoomSummary["size"], string>> = {
  S: "game.size.short.small",
  M: "game.size.short.medium",
  L: "game.size.short.large",
};

/** The avatars a row draws. The rest are counted. */
const AVATARS = 3;

export interface Home {
  readonly rooms: readonly RoomSummary[];
}

/** Reads every room of the player. */
export async function loadHome(
  api: Pick<Api, "rooms">,
): Promise<Home> {
  const rooms: RoomSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await api.rooms.list(
      cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor },
    );
    rooms.push(...result.items);
    if (result.nextCursor === null) break;
    cursor = result.nextCursor;
  }
  return { rooms };
}

/** Whether creating a room is offered, from what the unlocks are known to be. */
export function createGateOf(state: UnlockState): HomeView["create"] {
  const gate = gateOf("base", state);
  return gate.kind === "open"
    ? "open"
    : gate.kind === "locked"
    ? "locked"
    : "hidden";
}

function playersOf(room: RoomSummary): PlayerView[] {
  return room.players.slice(0, AVATARS).map((player, index) => ({
    id: `${room.id}:${index}`,
    name: userText(player.displayName),
  }));
}

/** Two letters for the badge of a row: the map's city, else the room. */
export function badgeOf(room: RoomSummary): string {
  const words = (room.mapTitle ?? room.name).trim().split(/\s+/u);
  const letters = words.length > 1
    ? words.slice(0, 2).map((word) => [...word][0] ?? "").join("")
    : [...words[0]!].slice(0, 2).join("");
  return letters.toLocaleUpperCase();
}

const hrefOf = (room: RoomSummary): string =>
  room.status === "lobby"
    ? `/rooms/${encodeURIComponent(room.id)}`
    : `/games/${encodeURIComponent(room.id)}`;

/** What a row's start or end looks like: no year within twelve months. */
export function whenOf(
  at: Temporal.ZonedDateTime,
  now: Temporal.Instant,
  locale: string,
  options: { readonly time: boolean },
): string {
  const year = Temporal.Duration.from({ hours: 24 * 365 });
  const near = Temporal.Instant.compare(at.toInstant(), now.add(year)) < 0 &&
    Temporal.Instant.compare(at.toInstant(), now.subtract(year)) > 0;
  return new Intl.DateTimeFormat(locale, {
    timeZone: at.timeZoneId,
    ...(options.time ? { weekday: "short" as const } : {}),
    day: "numeric",
    month: "short",
    ...(near ? {} : { year: "numeric" as const }),
    ...(options.time
      ? { hour: "numeric" as const, minute: "2-digit" as const }
      : {}),
  }).format(at.epochMilliseconds);
}

export interface HomeContext {
  /** Whether creating a room is offered (`createGateOf`). */
  readonly create: HomeView["create"];
  readonly locale: string;
  /** Server time. */
  readonly now: Temporal.Instant;
  /** The device's zone, for a game that ended. */
  readonly zone: string;
}

function rowOf(room: RoomSummary, context: HomeContext): HomeRow {
  const size = { key: SIZE_KEYS[room.size] };
  const params = { size, count: room.memberCount };
  const { locale, now, zone } = context;
  const subtitle = room.status === "archived"
    ? {
      key: "games.home.row.ended",
      params: {
        ...params,
        when: whenOf(
          Temporal.Instant.from(room.endedAt ?? room.createdAt)
            .toZonedDateTimeISO(zone),
          now,
          locale,
          { time: false },
        ),
      },
    }
    : room.startsAt === null
    ? { key: "games.home.row.noStart", params }
    : {
      key: "games.home.row.start",
      params: {
        ...params,
        when: whenOf(Temporal.ZonedDateTime.from(room.startsAt), now, locale, {
          time: true,
        }),
      },
    };
  return {
    id: room.id,
    href: hrefOf(room),
    title: userText(room.name),
    badge: badgeOf(room),
    subtitle,
    players: playersOf(room),
    more: Math.max(0, room.memberCount - AVATARS),
  };
}

function liveOf(room: RoomSummary): LiveCard {
  return { id: room.id, href: hrefOf(room), name: userText(room.name) };
}

const byCreated = (a: RoomSummary, b: RoomSummary): number =>
  Temporal.Instant.compare(
    Temporal.Instant.from(b.createdAt),
    Temporal.Instant.from(a.createdAt),
  );

/** Rooms with a start come first, soonest first. The rest follow, newest first. */
function byStart(a: RoomSummary, b: RoomSummary): number {
  if (a.startsAt !== null && b.startsAt !== null) {
    return Temporal.Instant.compare(
      Temporal.ZonedDateTime.from(a.startsAt).toInstant(),
      Temporal.ZonedDateTime.from(b.startsAt).toInstant(),
    );
  }
  if (a.startsAt !== null) return -1;
  if (b.startsAt !== null) return 1;
  return byCreated(a, b);
}

function byEnd(a: RoomSummary, b: RoomSummary): number {
  return Temporal.Instant.compare(
    Temporal.Instant.from(b.endedAt ?? b.createdAt),
    Temporal.Instant.from(a.endedAt ?? a.createdAt),
  );
}

/** The three sections of the Games tab. */
export function homeViewOf(home: Home, context: HomeContext): HomeView {
  const pick = (status: RoomSummary["status"]) =>
    home.rooms.filter((room) => room.status === status);
  return {
    create: context.create,
    live: pick("started").sort(byCreated).map(liveOf),
    upcoming: pick("lobby").sort(byStart).map((room) => rowOf(room, context)),
    past: pick("archived").sort(byEnd).map((room) => rowOf(room, context)),
  };
}
