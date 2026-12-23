// Test helpers for the push service: users and devices in main.db, a small
// roster, and a way to turn domain events into the stream entries an actor
// commit would carry.
import type { DatabaseSync } from "node:sqlite";
import {
  type EventActor,
  type GameConfig,
  type GameEvent,
  type GameState,
  gameVisibility,
  type Id,
  initialGameState,
  type MembershipId,
  NO_REVEALS,
  type RevealState,
  type TeamId,
  type Viewer,
} from "@jetlag/rules";
import { instantToDb } from "../db/time.ts";
import { base64urlEncode } from "../drivers/push-crypto.ts";
import { type PushRegistration, registerPush } from "./registry.ts";
import type { CommittedStreams } from "./service.ts";

export const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
export const ZONE = "Europe/Zurich";

export const TEAM_A = "team_a" as TeamId;
export const TEAM_B = "team_b" as TeamId;
export const member = (id: string) => id as MembershipId;

/** Team A hides: `ada` (host) and `bo`. Team B seeks: `cy` and `di`. A spectator `eve`. */
export const ROSTER = {
  hiders: ["ada", "bo"],
  seekers: ["cy", "di"],
  spectator: "eve",
} as const;

export function testGameConfig(): GameConfig {
  return {
    roster: {
      teams: [TEAM_A, TEAM_B],
      members: [
        { id: member("ada"), teamId: TEAM_A, role: "player", isHost: true },
        { id: member("bo"), teamId: TEAM_A, role: "player", isHost: false },
        { id: member("cy"), teamId: TEAM_B, role: "player", isHost: false },
        { id: member("di"), teamId: TEAM_B, role: "player", isHost: false },
        { id: member("eve"), teamId: null, role: "spectator", isHost: false },
      ],
    },
    timeZone: ZONE,
    schedule: [],
    hardOutAt: null,
    hardOutRunPolicy: "score_as_found",
  };
}

/** A game in progress where team A is hiding. */
export function testGame(over: Partial<GameState> = {}): GameState {
  return {
    ...initialGameState(testGameConfig()),
    status: "in_progress",
    hiderTeamId: TEAM_A,
    ...over,
  };
}

/** Membership `ada` is user `usr_ada`, and so on. */
export const userOf = (_gameId: string, membership: string) =>
  `usr_${membership}`;

export function seedUser(
  db: DatabaseSync,
  id: string,
  locale = "en",
): void {
  db.prepare(
    `INSERT INTO users (id, display_name, locale, default_units, created_at)
     VALUES (?, ?, ?, 'metric', ?)`,
  ).run(id, id, locale, instantToDb(T0));
}

export function seedDevice(
  db: DatabaseSync,
  input: {
    id: string;
    userId: string;
    platform: "ios" | "android" | "web";
    locale?: string;
    registration?: PushRegistration;
  },
): void {
  db.prepare(
    `INSERT INTO devices (id, user_id, platform, locale) VALUES (?, ?, ?, ?)`,
  ).run(input.id, input.userId, input.platform, input.locale ?? null);
  const registration = input.registration ?? defaultRegistration(input);
  registerPush(db, {
    userId: input.userId,
    deviceId: input.id,
    registration,
    now: T0,
  });
}

/** Subscription keys of the right size. They only have to parse. */
export const WEB_KEYS = {
  p256dh: base64urlEncode(Uint8Array.from({ length: 65 }, (_, i) => i)),
  auth: base64urlEncode(Uint8Array.from({ length: 16 }, (_, i) => i)),
};

function defaultRegistration(
  input: { id: string; platform: "ios" | "android" | "web" },
): PushRegistration {
  switch (input.platform) {
    case "ios":
      return {
        provider: "apns",
        token: `apns-token-${input.id}`,
        environment: "sandbox",
        bundleId: "app.jetlag",
        timeSensitiveEnabled: true,
      };
    case "android":
      return {
        provider: "fcm",
        token: `fcm-token-${input.id}`,
        bundleId: "app.jetlag",
      };
    case "web":
      return {
        provider: "webpush",
        endpoint: `https://push.example/send/${input.id}`,
        keys: WEB_KEYS,
      };
  }
}

/** A domain event, as the machine would emit it. */
export function domainEvent<E extends GameEvent>(
  type: E["type"],
  payload: E["payload"],
  extra: { seq?: number; actor?: EventActor; runId?: string } = {},
): E {
  return {
    seq: extra.seq ?? 1,
    gameId: "gam_1" as Id<"Game">,
    ...(extra.runId === undefined ? {} : { runId: extra.runId as Id<"Run"> }),
    type,
    at: T0,
    actor: extra.actor ?? "system",
    payload,
    visibility: "public",
  } as unknown as E;
}

/** The stream entries an actor commit holds for `events`: one per viewer class that sees one. */
export function streamsOf(
  events: readonly GameEvent[],
  reveal: RevealState = NO_REVEALS,
): CommittedStreams {
  const viewers: Viewer[] = [
    { class: "hider_team" },
    { class: "seeker_side" },
    { class: "spectator" },
  ];
  const streams: CommittedStreams["streams"][number][] = [];
  for (const event of events) {
    for (const viewer of viewers) {
      const projected = gameVisibility.project(event, viewer, reveal);
      if (projected !== null) {
        streams.push({ stream: viewer.class, event: projected });
      }
    }
  }
  return { streams };
}
