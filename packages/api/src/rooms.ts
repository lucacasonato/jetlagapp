// Rooms, teams, invites and the lobby (03 §4.2-4.4, 05 §4.2). A room is a
// lobby until the host starts the game; `games.id` is the room id.
import { zInstant, zTimeZone, zZoned } from "@jetlag/time";
import { z } from "zod";
import { zMediaRef, zUnitSet } from "./account.ts";
import { problemErrors, route } from "./contract.ts";
import { zPage, zPageQuery } from "./pagination.ts";

export const ROOM_SIZES = ["S", "M", "L"] as const;
export const zRoomSize = z.enum(ROOM_SIZES);
export type RoomSize = z.infer<typeof zRoomSize>;

export const ROOM_NAME_MAX = 60;
export const TEAM_NAME_MAX = 40;
export const MAX_TEAMS = 8;
export const MAX_GAME_DAYS = 14;
export const MAX_ROTATIONS = 5;
/** The room chooses 0 to 7 days (05 §8.2). The default is 72 h. */
export const MAX_POSITION_RETENTION_DAYS = 7;
export const DEFAULT_POSITION_RETENTION_DAYS = 3;

/** Trimmed, 1 to 60 characters, no control characters. */
export const zRoomName = z.string().trim().min(1).max(ROOM_NAME_MAX)
  .refine((s) => !/\p{Cc}/u.test(s), "must not contain control characters");

export const zTeamName = z.string().trim().min(1).max(TEAM_NAME_MAX)
  .refine((s) => !/\p{Cc}/u.test(s), "must not contain control characters");

/** A `#rrggbb` colour or a design token name such as `blue`. */
export const zTeamColor = z.string().regex(
  /^(#[0-9a-fA-F]{6}|[a-z][a-z0-9-]{0,23})$/,
);

export const zRoomId = z.string().regex(/^rom_[A-Za-z0-9_-]{22}$/);
export const zTeamId = z.string().regex(/^tem_[A-Za-z0-9_-]{22}$/);
export const zInviteId = z.string().regex(/^inv_[A-Za-z0-9_-]{22}$/);
export const zMembershipId = z.string().regex(/^mbr_[A-Za-z0-9_-]{22}$/);
/** `mv_` and a SHA-256 is 67 characters. */
export const zMapVersionRef = z.string().min(1).max(80);

/** One game day. Both times carry the room's zone (V2-4). */
export const zGameDay = z.object({
  startsAt: zZoned,
  endsAt: zZoned,
});
export type GameDay = z.infer<typeof zGameDay>;

export const HARD_OUT_RUN_POLICIES = ["score_as_found", "void_run"] as const;

export const zSchedule = z.object({
  /** Empty: "play now", one open-ended game day until the hard out. */
  days: z.array(zGameDay).max(MAX_GAME_DAYS),
  hardOutAt: zZoned.nullable(),
  /** What a run in progress at the hard out becomes (01 §3.8). */
  hardOutRunPolicy: z.enum(HARD_OUT_RUN_POLICIES),
});
export type Schedule = z.infer<typeof zSchedule>;

export const DEFAULT_SCHEDULE: Schedule = {
  days: [],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

/**
 * A custom deck: one entry per card of the enabled sets. `null` in the
 * settings means the standard deck. The server checks the entries against the
 * catalog (`validateDeckConfig`).
 */
export const zDeckSettings = z.object({
  entries: z.array(z.object({
    defId: z.string().min(1).max(64),
    count: z.int().min(0).max(99),
  })).max(400),
});
export type DeckSettings = z.infer<typeof zDeckSettings>;

const fields = {
  name: zRoomName,
  mapVersionId: zMapVersionRef,
  size: zRoomSize,
  /** Units are a room setting only (V2-2). */
  units: zUnitSet,
  /** IANA zone of the schedule. */
  timeZone: zTimeZone,
  /** Hiding runs per team (03 §4.2 step 3). */
  rotations: z.int().min(1).max(MAX_ROTATIONS),
  expansion: z.boolean(),
  deck: zDeckSettings.nullable(),
  announceEndGameToSeekers: z.boolean(),
  inAppDice: z.boolean(),
  requireOfflinePack: z.boolean(),
  /** Days the raw positions are kept after the game ends (05 §8.2). */
  positionRetentionDays: z.int().min(0).max(MAX_POSITION_RETENTION_DAYS),
  schedule: zSchedule,
};

/** The settings of a room as the host sets them (03 §4.2). */
export const zRoomSettings = z.object({
  name: fields.name,
  mapVersionId: fields.mapVersionId,
  size: fields.size,
  units: fields.units,
  timeZone: fields.timeZone,
  rotations: fields.rotations.default(1),
  expansion: fields.expansion.default(false),
  deck: fields.deck.default(null),
  announceEndGameToSeekers: fields.announceEndGameToSeekers.default(false),
  inAppDice: fields.inAppDice.default(true),
  requireOfflinePack: fields.requireOfflinePack.default(false),
  positionRetentionDays: fields.positionRetentionDays.default(
    DEFAULT_POSITION_RETENTION_DAYS,
  ),
  schedule: fields.schedule.default(DEFAULT_SCHEDULE),
});
export type RoomSettings = z.output<typeof zRoomSettings>;

/** Changes to the settings. What is left out stays. */
export const zRoomSettingsPatch = z.object({
  name: fields.name.optional(),
  mapVersionId: fields.mapVersionId.optional(),
  size: fields.size.optional(),
  units: fields.units.optional(),
  timeZone: fields.timeZone.optional(),
  rotations: fields.rotations.optional(),
  expansion: fields.expansion.optional(),
  deck: fields.deck.optional(),
  announceEndGameToSeekers: fields.announceEndGameToSeekers.optional(),
  inAppDice: fields.inAppDice.optional(),
  requireOfflinePack: fields.requireOfflinePack.optional(),
  positionRetentionDays: fields.positionRetentionDays.optional(),
  schedule: fields.schedule.optional(),
});
export type RoomSettingsPatch = z.output<typeof zRoomSettingsPatch>;

/**
 * A new room. The host names a version, or a map to take its latest usable
 * version from (02 §1.12). `confirmDeprecated` accepts a version its author
 * marked as wrong.
 */
export const zRoomCreate = zRoomSettings.extend({
  mapVersionId: fields.mapVersionId.optional(),
  mapId: z.string().min(1).max(80).optional(),
  confirmDeprecated: z.boolean().optional(),
});
export type RoomCreate = z.output<typeof zRoomCreate>;

export const ROOM_STATUSES = ["lobby", "started", "archived"] as const;
export const zRoomStatus = z.enum(ROOM_STATUSES);
export type RoomStatus = z.infer<typeof zRoomStatus>;

export const ROOM_ROLES = ["owner", "member"] as const;
export const zRoomRole = z.enum(ROOM_ROLES);
export type RoomRole = z.infer<typeof zRoomRole>;

export const zTeam = z.object({
  id: zTeamId,
  name: zTeamName,
  color: zTeamColor,
  orderHint: z.int(),
});
export type Team = z.infer<typeof zTeam>;

// -- Readiness (03 §4.4) ------------------------------------------------------

export const NOTIFICATION_STATES = [
  "granted",
  "denied",
  "undetermined",
] as const;
export const LOCATION_STATES = [
  "precise",
  "approximate",
  /** Web: the position is only shared while the page is open. */
  "while_open",
  "denied",
  "undetermined",
] as const;
export const OFFLINE_PACK_STATES = ["none", "downloading", "ready"] as const;

/** What a member's client says about itself. The lobby shows it as rows. */
export const zReadinessReport = z.object({
  client: z.enum(["native", "web"]),
  notifications: z.enum(NOTIFICATION_STATES),
  location: z.enum(LOCATION_STATES),
  /** The installed app is new enough for this server. */
  appVersionSupported: z.boolean(),
  offlinePack: z.enum(OFFLINE_PACK_STATES),
  /** The map version the downloaded pack is for. */
  offlinePackMapVersionId: zMapVersionRef.nullable(),
  /** The map version whose bundle the device has cached. */
  bundleMapVersionId: zMapVersionRef.nullable(),
});
export type ReadinessReport = z.infer<typeof zReadinessReport>;

export const READINESS_CHECKS = [
  "teams",
  "base_unlock",
  "expansion_unlock",
  "map",
  "schedule",
  "ready",
  "notifications",
  "location",
  "app_version",
  "offline_pack",
  "map_bundle",
] as const;
export type ReadinessCheckId = (typeof READINESS_CHECKS)[number];

export const zReadinessRow = z.object({
  id: z.enum(READINESS_CHECKS),
  level: z.enum(["room", "player"]),
  /** The player a `player` row is about. */
  userId: z.string().optional(),
  status: z.enum(["ok", "warn", "blocked"]),
  /** Why, as a code the client renders from its catalog. */
  reason: z.string().optional(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});
export type ReadinessRow = z.infer<typeof zReadinessRow>;

export const zReadiness = z.object({
  rows: z.array(zReadinessRow),
  /** No row is blocked. The host can start. */
  canStart: z.boolean(),
});
export type Readiness = z.infer<typeof zReadiness>;

// -- Views --------------------------------------------------------------------

export const zRoomMember = z.object({
  userId: z.string(),
  /** The pseudonym in the event log and the stream names. */
  membershipId: zMembershipId,
  displayName: z.string(),
  avatarMediaId: zMediaRef.nullable(),
  role: zRoomRole,
  teamId: zTeamId.nullable(),
  joinedAt: zInstant,
  ready: z.boolean(),
  /** The host accepted an external tracker for this member (03 §4.4). */
  trackerOverride: z.boolean(),
  /** What the member's client reported. Only the member and the host get it. */
  report: zReadinessReport.nullable(),
});
export type RoomMember = z.infer<typeof zRoomMember>;

export const zRoomMap = z.object({
  mapVersionId: zMapVersionRef,
  mapId: z.string(),
  title: z.string(),
  version: z.int(),
  /** `ready` is a published version. */
  status: z.enum(["draft", "building", "ready", "failed"]),
  /**
   * The number of a newer published version of the map, or `null` when this
   * is the newest. It never changes the pin.
   */
  latestVersion: z.int().nullable(),
});

/** Public once the game starts: the hiding order is revealed to everyone. */
export const zRoomGame = z.object({
  startedAt: zInstant,
  /** When the game ended, or `null` while it is on. */
  endedAt: zInstant.nullable(),
  /** `sha256(seed)`. The seed itself is revealed when the game ends. */
  seedCommitment: z.string(),
  /** The RNG seed as hex, once the game has ended. Anyone can check the draws against it. */
  seed: z.string().nullable(),
  hidingOrder: z.array(zTeamId),
});

export const zRoomView = z.object({
  id: zRoomId,
  status: zRoomStatus,
  ownerUserId: z.string(),
  createdAt: zInstant,
  settings: zRoomSettings,
  map: zRoomMap.nullable(),
  teams: z.array(zTeam),
  members: z.array(zRoomMember),
  maxPlayers: z.int(),
  viewer: z.object({
    userId: z.string(),
    membershipId: zMembershipId,
    role: zRoomRole,
  }),
  /** Only while the room is a lobby. */
  readiness: zReadiness.nullable(),
  game: zRoomGame.nullable(),
});
export type RoomView = z.infer<typeof zRoomView>;

export const zRoomSummary = z.object({
  id: zRoomId,
  name: z.string(),
  status: zRoomStatus,
  role: zRoomRole,
  size: zRoomSize,
  memberCount: z.int(),
  mapTitle: z.string().nullable(),
  /** The start of the first game day, if the room has a schedule. */
  startsAt: zZoned.nullable(),
  /** When the game ended, for a room in the past. */
  endedAt: zInstant.nullable(),
  /** A few members, for the avatar stack of a room card. */
  players: z.array(z.object({
    displayName: z.string(),
    avatarMediaId: z.string().nullable(),
  })),
  createdAt: zInstant,
});
export type RoomSummary = z.infer<typeof zRoomSummary>;

// -- Invites ------------------------------------------------------------------

export const zInvite = z.object({
  id: zInviteId,
  roomId: zRoomId,
  createdBy: z.string(),
  createdAt: zInstant,
  expiresAt: zInstant,
  maxUses: z.int(),
  uses: z.int(),
  revokedAt: zInstant.nullable(),
});
export type Invite = z.infer<typeof zInvite>;

/**
 * What creating an invite answers. The token and the code are shown once:
 * the server keeps only keyed hashes, so a lost link is replaced, not shown
 * again. `qrPayload` is the text the QR code encodes: the link.
 */
export const zInviteCreated = zInvite.extend({
  token: z.string(),
  /** `https://<app-domain>/join/<token>`. */
  link: z.string(),
  /** Six characters without ambiguous ones, shown as `K7P-2QM`. */
  code: z.string(),
  qrPayload: z.string(),
});
export type InviteCreated = z.infer<typeof zInviteCreated>;

export const zCreateInvite = z.object({
  roomId: zRoomId,
  /** The host only: revoke the room's other invites first ("Reset link"). */
  reset: z.boolean().default(false),
  maxUses: z.int().min(1).max(200).optional(),
});

/** What anyone who holds a valid invite and is signed in sees (03 §2.2 H3). */
export const zInvitePreview = z.object({
  roomName: z.string(),
  memberCount: z.int(),
  maxPlayers: z.int(),
  size: zRoomSize,
  mapTitle: z.string().nullable(),
  hostDisplayName: z.string(),
  startsAt: zZoned.nullable(),
  alreadyMember: z.boolean(),
  /** The room is full or started: joining will fail. */
  joinable: z.boolean(),
  roomId: zRoomId.nullable(),
});
export type InvitePreview = z.infer<typeof zInvitePreview>;

// -- Routes -------------------------------------------------------------------

const userPolicy = { kind: "user", verified: true } as const;
const memberPolicy = { kind: "room", param: "roomId", role: "member" } as const;
const ownerPolicy = { kind: "room", param: "roomId", role: "owner" } as const;
const tags = ["rooms"] as const;

const zRoomPath = z.object({ roomId: zRoomId });

export const roomRoutes = {
  list: route({
    method: "GET",
    path: "/v1/rooms",
    summary: "Rooms the signed-in user is in",
    tags,
    policy: userPolicy,
    input: zPageQuery,
    output: zPage(zRoomSummary),
  }),
  create: route({
    method: "POST",
    path: "/v1/rooms",
    summary: "Create a room. The creator is the host and the first member",
    tags,
    policy: { ...userPolicy, entitlement: "base", rateLimit: "user.default" },
    input: zRoomCreate,
    output: zRoomView,
    errors: problemErrors(
      "auth.entitlement_required",
      "request.invalid",
      "room.map_unavailable",
      "room.expansion_locked",
      "map.version_deprecated",
      "map.version_unusable",
    ),
  }),
  get: route({
    method: "GET",
    path: "/v1/rooms/{roomId}",
    summary: "A room with its teams, members and readiness",
    tags,
    policy: memberPolicy,
    input: zRoomPath,
    output: zRoomView,
    errors: problemErrors("room.deleted"),
  }),
  update: route({
    method: "PATCH",
    path: "/v1/rooms/{roomId}",
    summary: "Change the settings of a lobby (host)",
    tags,
    policy: ownerPolicy,
    input: zRoomSettingsPatch.extend({
      roomId: zRoomId,
      confirmDeprecated: z.boolean().optional(),
    }),
    output: zRoomView,
    errors: problemErrors(
      "request.invalid",
      "room.already_started",
      "room.map_unavailable",
      "room.expansion_locked",
      "map.version_deprecated",
      "map.version_unusable",
    ),
  }),
  delete: route({
    method: "DELETE",
    path: "/v1/rooms/{roomId}",
    summary:
      "Delete a lobby (host). Members then read it as gone, and so does a link or code that opens it",
    tags,
    policy: ownerPolicy,
    input: zRoomPath,
    output: z.object({ roomId: zRoomId }),
    errors: problemErrors("auth.forbidden", "room.already_started"),
  }),
  start: route({
    method: "POST",
    path: "/v1/rooms/{roomId}/start",
    summary:
      "Check readiness and entitlements, randomize the hiding order and start the game (host)",
    tags,
    policy: ownerPolicy,
    input: z.object({
      roomId: zRoomId,
      /** The host saw "The hiding order will be randomized". */
      confirmed: z.literal(true),
      /** "Start without Kai": these members are removed first. */
      without: z.array(z.string()).max(20).default([]),
    }),
    output: z.object({
      roomId: zRoomId,
      startedAt: zInstant,
      hidingOrder: z.array(zTeamId),
      seedCommitment: z.string(),
    }),
    errors: problemErrors(
      "room.already_started",
      "room.start_blocked",
      "room.start_rejected",
      "auth.entitlement_required",
    ),
  }),
  readiness: route({
    method: "PUT",
    path: "/v1/rooms/{roomId}/readiness",
    summary: "Report the state of this device and say whether you are ready",
    tags,
    policy: memberPolicy,
    input: z.object({
      roomId: zRoomId,
      ready: z.boolean(),
      report: zReadinessReport,
    }),
    output: zRoomView,
    errors: problemErrors("room.already_started"),
  }),
  invites: {
    list: route({
      method: "GET",
      path: "/v1/rooms/{roomId}/invites",
      summary: "Active invites. The host sees all, a member their own",
      tags,
      policy: memberPolicy,
      input: zRoomPath,
      output: z.object({ items: z.array(zInvite) }),
    }),
    create: route({
      method: "POST",
      path: "/v1/rooms/{roomId}/invites",
      summary: "Create an invite link with its join code",
      tags,
      policy: memberPolicy,
      secretOutput: true,
      input: zCreateInvite,
      output: zInviteCreated,
      errors: problemErrors("room.already_started", "invite.limit"),
    }),
    revoke: route({
      method: "DELETE",
      path: "/v1/rooms/{roomId}/invites/{inviteId}",
      summary: "Revoke an invite (its creator or the host)",
      tags,
      policy: memberPolicy,
      input: z.object({ roomId: zRoomId, inviteId: zInviteId }),
      output: z.object({ inviteId: zInviteId }),
      errors: problemErrors("invite.invalid"),
    }),
  },
  teams: {
    create: route({
      method: "POST",
      path: "/v1/rooms/{roomId}/teams",
      summary: "Add a team (host)",
      tags,
      policy: ownerPolicy,
      input: z.object({
        roomId: zRoomId,
        name: zTeamName,
        color: zTeamColor,
      }),
      output: zTeam,
      errors: problemErrors("room.already_started", "room.team_limit"),
    }),
    update: route({
      method: "PATCH",
      path: "/v1/rooms/{roomId}/teams/{teamId}",
      summary: "Rename or recolour a team (host, or a member of that team)",
      tags,
      policy: memberPolicy,
      input: z.object({
        roomId: zRoomId,
        teamId: zTeamId,
        name: zTeamName.optional(),
        color: zTeamColor.optional(),
      }),
      output: zTeam,
      errors: problemErrors("room.already_started", "room.team_not_found"),
    }),
    delete: route({
      method: "DELETE",
      path: "/v1/rooms/{roomId}/teams/{teamId}",
      summary: "Remove a team. Its members become unassigned (host)",
      tags,
      policy: ownerPolicy,
      input: z.object({ roomId: zRoomId, teamId: zTeamId }),
      output: z.object({ teamId: zTeamId }),
      errors: problemErrors("room.already_started", "room.team_not_found"),
    }),
    shuffle: route({
      method: "POST",
      path: "/v1/rooms/{roomId}/teams/shuffle",
      summary: "Spread all members evenly over the existing teams (host)",
      tags,
      policy: ownerPolicy,
      input: zRoomPath,
      output: zRoomView,
      errors: problemErrors("room.already_started", "room.shuffle_needs_teams"),
    }),
  },
  members: {
    update: route({
      method: "PUT",
      path: "/v1/rooms/{roomId}/members/{userId}",
      summary:
        "Move a member to a team, hand over the room, or accept an external tracker",
      tags,
      policy: memberPolicy,
      input: z.object({
        roomId: zRoomId,
        userId: z.string().min(1),
        /** `null` moves the member to the unassigned tray. */
        teamId: zTeamId.nullable().optional(),
        /** The host hands the room to this member. */
        owner: z.literal(true).optional(),
        /** The host accepts an external tracker (03 §4.4). */
        trackerOverride: z.boolean().optional(),
      }),
      output: zRoomView,
      errors: problemErrors(
        "auth.forbidden",
        "room.already_started",
        "room.member_not_found",
        "room.team_not_found",
      ),
    }),
    remove: route({
      method: "DELETE",
      path: "/v1/rooms/{roomId}/members/{userId}",
      summary: "Leave the room, or remove a member (host)",
      tags,
      policy: memberPolicy,
      input: z.object({ roomId: zRoomId, userId: z.string().min(1) }),
      output: z.object({ roomId: zRoomId, userId: z.string() }),
      errors: problemErrors(
        "auth.forbidden",
        "room.already_started",
        "room.member_not_found",
      ),
    }),
  },
};

export const inviteRoutes = {
  preview: route({
    method: "GET",
    path: "/v1/invites/{token}",
    summary: "What an invite link or join code opens",
    tags: ["invites"],
    policy: userPolicy,
    input: z.object({ token: z.string().min(1).max(64) }),
    output: zInvitePreview,
    errors: problemErrors(
      "invite.invalid",
      "room.deleted",
      "rate_limit.exceeded",
    ),
  }),
  accept: route({
    method: "POST",
    path: "/v1/invites/{token}/accept",
    summary: "Join the room an invite link or join code opens",
    tags: ["invites"],
    policy: { ...userPolicy, rateLimit: "user.default" },
    input: z.object({ token: z.string().min(1).max(64) }),
    output: zRoomView,
    errors: problemErrors(
      "invite.invalid",
      "room.deleted",
      "rate_limit.exceeded",
      "room.full",
      "room.already_started",
    ),
  }),
};
