// Rooms, teams, invites, readiness and the start of a game (03 §4.2-4.4).
//
// Everything that changes a lobby is one synchronous SQLite transaction. The
// only awaits are the keyed hashes of invites, the seed seal and the call to
// the game actor, so no request can see half a change.
import type { DatabaseSync } from "node:sqlite";
import {
  type Entitlement,
  type FieldError,
  type Invite,
  type InviteCreated,
  type InvitePreview,
  type ProblemCode,
  type ProblemData,
  type ReadinessReport,
  type RoomMember,
  type RoomSettings,
  type RoomSettingsPatch,
  type RoomSummary,
  type RoomView,
  type Team,
  zReadinessReport,
} from "@jetlag/api";
import {
  commitSeed,
  type GameIntent,
  gameMachine,
  type Id,
  initialGameState,
  type MembershipId,
  newSeed,
  Rng,
  type Seed,
  seedToHex,
  step,
  type TeamId,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import { canEnableExpansion, checkRoomStart } from "../auth/entitlements.ts";
import { KeyedHasher } from "../auth/keyed.ts";
import { type Limit, RateWindows } from "../auth/rate.ts";
import { encodeJson } from "../game/codec.ts";
import { GEO_ENGINE_VERSION } from "../geo/replay.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import {
  CONTENT_VERSION,
  type GameStarter,
  HIDING_ORDER_PURPOSE,
  RULES_VERSION,
} from "./game.ts";
import {
  formatJoinCode,
  newInviteToken,
  newJoinCode,
  newRoomId,
  normalizeJoinCode,
} from "./ids.ts";
import { evaluateReadiness, type ReadinessMember } from "./readiness.ts";
import { openSeed, sealSeed } from "./seedbox.ts";
import {
  applyPatch,
  decodeSettings,
  encodeSettings,
  gameConfigFrom,
  settingsIssues,
} from "./settings.ts";
import {
  type InviteRow,
  type MapVersionRow,
  type MemberRow,
  type RoomRow,
  RoomStore,
} from "./store.ts";

/** A refusal. The API layer turns it into the problem with the same code. */
export class RoomError extends Error {
  readonly code: ProblemCode;
  readonly data: ProblemData;
  constructor(code: ProblemCode, data: ProblemData = {}) {
    super(code);
    this.name = "RoomError";
    this.code = code;
    this.data = data;
  }
}

export interface JoinLimits {
  /** Invite lookups per signed-in user. */
  user: Limit;
  /** Invite lookups per client network. */
  network: Limit;
  /** Join-code lookups of everyone together: the code has only 30 bits. */
  codes: Limit;
}

export const DEFAULT_JOIN_LIMITS: JoinLimits = {
  user: { count: 20, window: Temporal.Duration.from({ minutes: 10 }) },
  network: { count: 100, window: Temporal.Duration.from({ hours: 1 }) },
  codes: { count: 1000, window: Temporal.Duration.from({ hours: 1 }) },
};

/** Invites stay valid this long, or until the game starts (03 §4.3). */
export const INVITE_TTL = Temporal.Duration.from({ hours: 24 * 30 });
const DEFAULT_INVITE_USES = 50;
const MAX_ACTIVE_INVITES = 10;
const DEFAULT_MAX_PLAYERS = 12;

/**
 * What the room service asks of the map library (MAP-06a): whether a user may
 * pin a version, and which version a map starts with. `checkPin` throws a
 * `MapError`.
 */
export interface MapPins {
  checkPin(
    userId: string,
    versionId: string,
    options?: { sandbox?: boolean; confirmDeprecated?: boolean },
  ): unknown;
  defaultVersion(userId: string, mapId: string): string | null;
  isSandbox(roomId: string): boolean;
}

/** Extra facts of a create or update that are not room settings. */
export interface PinOptions {
  /** The host accepted a version its author marked as wrong. */
  confirmDeprecated?: boolean | undefined;
  /** A sandbox room (02 §1.12): it may pin a preview. */
  sandbox?: boolean | undefined;
}

export interface RoomServiceOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger | undefined;
  /** Key of the invite hashes and the seed seal (`AUTH_SECRET`). */
  secret: string;
  /** Origin of the web app: invite links are `<origin>/join/<token>`. */
  linkOrigin: string;
  /** The products of a user right now. */
  entitlements: { products(userId: string): readonly Entitlement[] };
  games: GameStarter;
  /** Players per room (03 §4.3). Default 12. */
  maxPlayers?: number;
  joinLimits?: JoinLimits;
}

export interface StartResult {
  roomId: string;
  startedAt: Temporal.Instant;
  hidingOrder: string[];
  seedCommitment: string;
}

const PAGE_CURSOR = /^(\d{4}-[^|]+)\|(.+)$/;

function encodeCursor(createdAt: string, id: string): string {
  return btoa(`${createdAt}|${id}`).replaceAll("+", "-").replaceAll("/", "_")
    .replaceAll("=", "");
}

function decodeCursor(
  cursor: string | undefined,
): { createdAt: string; id: string } | null {
  if (cursor === undefined) return null;
  try {
    const text = atob(cursor.replaceAll("-", "+").replaceAll("_", "/"));
    const match = PAGE_CURSOR.exec(text);
    return match === null ? null : { createdAt: match[1]!, id: match[2]! };
  } catch {
    return null;
  }
}

export class RoomService {
  readonly #o: RoomServiceOptions;
  readonly #store: RoomStore;
  readonly #hasher: KeyedHasher;
  readonly #windows: RateWindows;
  readonly #maxPlayers: number;
  readonly #limits: JoinLimits;
  #maps: MapPins | undefined;

  constructor(options: RoomServiceOptions) {
    this.#o = options;
    this.#store = new RoomStore(options.db);
    this.#hasher = new KeyedHasher(options.secret);
    this.#windows = new RateWindows(options.db, options.clock);
    this.#maxPlayers = options.maxPlayers ?? DEFAULT_MAX_PLAYERS;
    this.#limits = options.joinLimits ?? DEFAULT_JOIN_LIMITS;
  }

  /** Wires the map library in. Without it a version is usable by its owner or when unlisted. */
  attachMaps(maps: MapPins): void {
    this.#maps = maps;
  }

  /** The version a new room on this map starts with, if the user may use the map. */
  defaultVersion(userId: string, mapId: string): string | null {
    return this.#maps?.defaultVersion(userId, mapId) ?? null;
  }

  get maxPlayers(): number {
    return this.#maxPlayers;
  }

  // -- reads -----------------------------------------------------------------

  /** `owner`, `member`, or `null` for anyone who is not in the room (05 §4.5). */
  roleOf(userId: string, roomId: string): "owner" | "member" | null {
    const member = this.#store.member(roomId, userId);
    if (member === undefined || member.left_at !== null) return null;
    return member.role;
  }

  /** The account behind a pseudonym of a game, while the member has not left. */
  userOf(roomId: string, membershipId: string): string | undefined {
    return this.#store.userOfMembership(roomId, membershipId);
  }

  /**
   * The member left a game that has started (`LeaveGame`). They stop reading
   * its streams and sharing positions. The roster keeps the pseudonym.
   */
  leaveGame(roomId: string, userId: string): void {
    const member = this.#store.member(roomId, userId);
    if (member === undefined || member.left_at !== null) return;
    this.#store.leave(roomId, userId, this.#o.clock.now());
    this.#store.revokeInvites(roomId, this.#o.clock.now(), userId);
    this.#o.logger?.info("room.left", {
      roomId,
      userId,
      reason: "left_game",
    });
  }

  /** The pseudonym of a user in a game. `undefined` when they are not in it. */
  membershipOf(roomId: string, userId: string): string | undefined {
    const member = this.#store.member(roomId, userId);
    return member === undefined || member.left_at !== null
      ? undefined
      : member.membership_id;
  }

  /** `view`, with the RNG seed of a game that has ended (01 §8.4). */
  async viewRevealing(roomId: string, viewerUserId: string): Promise<RoomView> {
    // Members still read a lobby the host deleted: they learn it is gone.
    if (this.#isDeleted(this.#room(roomId))) {
      throw new RoomError("room.deleted");
    }
    const view = this.view(roomId, viewerUserId);
    if (view.game === null || view.game.endedAt === null) return view;
    const seed = await this.revealSeed(roomId);
    return seed === null
      ? view
      : { ...view, game: { ...view.game, seed: seedToHex(seed) } };
  }

  list(
    userId: string,
    page: { cursor?: string | undefined; limit: number },
  ): { items: RoomSummary[]; nextCursor: string | null } {
    const rows = this.#store.roomsOf(
      userId,
      decodeCursor(page.cursor),
      page.limit + 1,
    );
    const more = rows.length > page.limit;
    const shown = more ? rows.slice(0, page.limit) : rows;
    const items = shown.map((row): RoomSummary => {
      const settings = safeSettings(row.settings_json);
      return {
        id: row.id,
        name: row.name,
        status: row.status,
        role: row.role,
        size: settings?.size ?? "M",
        memberCount: row.member_count,
        mapTitle: row.map_title,
        startsAt: settings?.schedule.days[0]?.startsAt ?? null,
        endedAt: row.ended_at === null ? null : instantFromDb(row.ended_at),
        // A few members for the avatar stack. Members of a room see each
        // other anyway.
        players: this.#store.firstMembers(row.id, SUMMARY_PLAYERS).map((m) => ({
          displayName: m.display_name,
          avatarMediaId: m.avatar_media_id,
        })),
        createdAt: instantFromDb(row.created_at),
      };
    });
    const last = shown.at(-1);
    return {
      items,
      nextCursor: more && last !== undefined
        ? encodeCursor(last.created_at, last.id)
        : null,
    };
  }

  view(roomId: string, viewerUserId: string): RoomView {
    const room = this.#room(roomId);
    return this.#view(room, viewerUserId);
  }

  // -- rooms -----------------------------------------------------------------

  create(
    userId: string,
    settings: RoomSettings,
    options: PinOptions = {},
  ): RoomView {
    this.#checkSettings(userId, settings, undefined, options);
    if (settings.expansion && !canEnableExpansion([this.#products(userId)])) {
      throw new RoomError("room.expansion_locked");
    }
    const now = this.#o.clock.now();
    const id = newRoomId("rom");
    transaction(this.#o.db, () => {
      this.#store.insertRoom({
        id,
        owner_user_id: userId,
        map_version_id: settings.mapVersionId,
        time_zone: settings.timeZone,
        settings_json: encodeSettings(settings),
        name: settings.name,
        created_at: instantToDb(now),
      });
      this.#store.insertMember({
        roomId: id,
        userId,
        role: "owner",
        membershipId: newRoomId("mbr"),
        joinedAt: now,
      });
    });
    this.#o.logger?.info("room.created", { roomId: id, userId });
    return this.view(id, userId);
  }

  update(
    userId: string,
    roomId: string,
    patch: RoomSettingsPatch,
    options: PinOptions = {},
  ): RoomView {
    const room = this.#lobby(roomId);
    const before = decodeSettings(room.settings_json);
    const after = applyPatch(before, patch);
    this.#checkSettings(userId, after, before.mapVersionId, {
      ...options,
      sandbox: options.sandbox ?? this.#maps?.isSandbox(roomId) ?? false,
    });
    if (after.expansion && !before.expansion) {
      const owned = this.#store.activeMembers(roomId).map((m) =>
        this.#products(m.user_id)
      );
      if (!canEnableExpansion(owned)) {
        throw new RoomError("room.expansion_locked");
      }
    }
    // A different map, size or units changes what everyone agreed to.
    const resets = after.mapVersionId !== before.mapVersionId ||
      after.size !== before.size || after.units !== before.units;
    transaction(this.#o.db, () => {
      this.#store.updateSettings(roomId, {
        settingsJson: encodeSettings(after),
        name: after.name,
        mapVersionId: after.mapVersionId,
        timeZone: after.timeZone,
      });
      if (resets) this.#store.clearReady(roomId);
    });
    return this.view(roomId, userId);
  }

  /**
   * The host deletes a lobby. The row stays as a tombstone: `archived` with
   * no game, which the lists skip and reads answer with `room.deleted`. Its
   * invites are left alone, so a link or code that still works says the room
   * was deleted instead of "invalid". A room that has started is refused
   * (`room.already_started`). The log line is the audit entry.
   */
  delete(userId: string, roomId: string): void {
    const room = this.#lobby(roomId);
    if (room.owner_user_id !== userId) throw new RoomError("auth.forbidden");
    this.#store.setStatus(roomId, "archived");
    this.#o.logger?.info("room.deleted", {
      roomId,
      userId,
      members: this.#store.activeCount(roomId),
    });
  }

  // -- teams -----------------------------------------------------------------

  createTeam(
    roomId: string,
    input: { name: string; color: string },
  ): Team {
    this.#lobby(roomId);
    if (this.#store.teams(roomId).length >= MAX_TEAMS) {
      throw new RoomError("room.team_limit");
    }
    const team = {
      id: newRoomId("tem"),
      room_id: roomId,
      name: input.name,
      color: input.color,
      order_hint: this.#store.nextOrderHint(roomId),
    };
    this.#store.insertTeam(team);
    return teamOf(team);
  }

  /** The host may change any team, a member only their own. */
  updateTeam(
    userId: string,
    roomId: string,
    teamId: string,
    input: { name?: string | undefined; color?: string | undefined },
  ): Team {
    this.#lobby(roomId);
    const team = this.#store.team(roomId, teamId);
    if (team === undefined) throw new RoomError("room.team_not_found");
    const member = this.#store.member(roomId, userId);
    const isOwner = member?.role === "owner";
    if (!isOwner && member?.team_id !== teamId) {
      throw new RoomError("auth.forbidden");
    }
    const name = input.name ?? team.name;
    const color = input.color ?? team.color;
    this.#store.updateTeam(teamId, name, color);
    return teamOf({ ...team, name, color });
  }

  deleteTeam(roomId: string, teamId: string): void {
    this.#lobby(roomId);
    if (this.#store.team(roomId, teamId) === undefined) {
      throw new RoomError("room.team_not_found");
    }
    this.#store.deleteTeam(roomId, teamId);
  }

  /** Spreads every member evenly over the existing teams, at random. */
  shuffleTeams(userId: string, roomId: string): RoomView {
    this.#lobby(roomId);
    const teams = this.#store.teams(roomId);
    if (teams.length < 2) throw new RoomError("room.shuffle_needs_teams");
    const members = this.#store.activeMembers(roomId);
    const rng = new Rng(
      newSeed((n) => crypto.getRandomValues(new Uint8Array(n))),
    )
      .stream("shuffle_teams", 0);
    const order = rng.shuffle(members.map((m) => m.user_id));
    // The team that gets the extra player is random too.
    const slots = rng.shuffle(teams.map((t) => t.id));
    transaction(this.#o.db, () => {
      order.forEach((id, i) => {
        this.#store.setMemberTeam(roomId, id, slots[i % slots.length]!);
      });
    });
    return this.view(roomId, userId);
  }

  // -- members ---------------------------------------------------------------

  /**
   * Moves a member between teams (a member moves themselves, the host anyone),
   * hands the room over, or accepts an external tracker (host only).
   */
  updateMember(
    actorId: string,
    roomId: string,
    targetId: string,
    change: {
      teamId?: string | null | undefined;
      owner?: true | undefined;
      trackerOverride?: boolean | undefined;
    },
  ): RoomView {
    const room = this.#lobby(roomId);
    const actor = this.#store.member(roomId, actorId);
    const target = this.#store.member(roomId, targetId);
    if (actor === undefined || actor.left_at !== null) {
      throw new RoomError("auth.forbidden");
    }
    if (target === undefined || target.left_at !== null) {
      throw new RoomError("room.member_not_found");
    }
    const isOwner = actor.role === "owner";
    const hostOnly = change.owner !== undefined ||
      change.trackerOverride !== undefined;
    if (hostOnly && !isOwner) throw new RoomError("auth.forbidden");
    if (change.teamId !== undefined && !isOwner && actorId !== targetId) {
      throw new RoomError("auth.forbidden");
    }
    if (change.teamId !== undefined && change.teamId !== null) {
      if (this.#store.team(roomId, change.teamId) === undefined) {
        throw new RoomError("room.team_not_found");
      }
    }
    transaction(this.#o.db, () => {
      if (change.teamId !== undefined) {
        this.#store.setMemberTeam(roomId, targetId, change.teamId);
      }
      if (change.trackerOverride !== undefined) {
        this.#store.setTrackerOverride(
          roomId,
          targetId,
          change.trackerOverride,
        );
      }
      if (change.owner === true && targetId !== room.owner_user_id) {
        this.#store.setMemberRole(roomId, room.owner_user_id, "member");
        this.#store.setMemberRole(roomId, targetId, "owner");
        this.#store.setOwner(roomId, targetId);
      }
    });
    return this.view(roomId, actorId);
  }

  /**
   * A member leaves, or the host removes one. The leaver's invites stop
   * working. A host who leaves hands the room to the member who joined first.
   */
  removeMember(actorId: string, roomId: string, targetId: string): void {
    const room = this.#lobby(roomId);
    const target = this.#store.member(roomId, targetId);
    if (target === undefined || target.left_at !== null) {
      throw new RoomError("room.member_not_found");
    }
    if (actorId !== targetId && room.owner_user_id !== actorId) {
      throw new RoomError("auth.forbidden");
    }
    this.#leave(room, targetId, actorId === targetId ? "left" : "removed");
  }

  /**
   * An account was deleted: it leaves every lobby it is in. Rooms that
   * started keep the roster (the member is a pseudonym there).
   */
  leaveLobbies(userId: string): number {
    const ids = this.#store.lobbyRoomIdsOf(userId);
    for (const id of ids) this.#leave(this.#room(id), userId, "deleted");
    return ids.length;
  }

  #leave(room: RoomRow, userId: string, reason: string): void {
    const now = this.#o.clock.now();
    transaction(this.#o.db, () => {
      this.#store.leave(room.id, userId, now);
      this.#store.revokeInvites(room.id, now, userId);
      if (room.owner_user_id !== userId) return;
      const next = this.#store.activeMembers(room.id)[0];
      if (next === undefined) {
        this.#store.setStatus(room.id, "archived");
        this.#store.revokeInvites(room.id, now);
        return;
      }
      this.#store.setMemberRole(room.id, userId, "member");
      this.#store.setMemberRole(room.id, next.user_id, "owner");
      this.#store.setOwner(room.id, next.user_id);
    });
    this.#o.logger?.info("room.left", { roomId: room.id, userId, reason });
  }

  setReadiness(
    userId: string,
    roomId: string,
    ready: boolean,
    report: ReadinessReport,
  ): RoomView {
    this.#lobby(roomId);
    this.#store.setReadiness(
      roomId,
      userId,
      ready ? this.#o.clock.now() : null,
      JSON.stringify(report),
    );
    return this.view(roomId, userId);
  }

  // -- invites ---------------------------------------------------------------

  /**
   * A new invite: link token and join code. Both are returned once. The
   * database keeps keyed hashes only.
   */
  async createInvite(
    userId: string,
    roomId: string,
    options: { reset: boolean; maxUses?: number | undefined },
  ): Promise<InviteCreated> {
    const token = newInviteToken();
    const tokenHash = await this.#hasher.hex("invite.token", token);
    let attempt = 0;
    for (;;) {
      const code = newJoinCode();
      const codeHash = await this.#hasher.hex("invite.code", code);
      try {
        return this.#insertInvite(
          userId,
          roomId,
          options,
          token,
          tokenHash,
          code,
          codeHash,
        );
      } catch (error) {
        // Only a taken code is worth another try.
        if (
          !(error instanceof Error && /UNIQUE.*code_hash|code_hash.*UNIQUE/i
            .test(error.message)) || ++attempt >= 5
        ) throw error;
      }
    }
  }

  #insertInvite(
    userId: string,
    roomId: string,
    options: { reset: boolean; maxUses?: number | undefined },
    token: string,
    tokenHash: string,
    code: string,
    codeHash: string,
  ): InviteCreated {
    const room = this.#lobby(roomId);
    const now = this.#o.clock.now();
    const isOwner = room.owner_user_id === userId;
    const id = newRoomId("inv");
    return transaction(this.#o.db, () => {
      if (options.reset && isOwner) this.#store.revokeInvites(roomId, now);
      if (this.#store.activeInvites(roomId, now).length >= MAX_ACTIVE_INVITES) {
        throw new RoomError("invite.limit");
      }
      const row: InviteRow = {
        id,
        room_id: roomId,
        token_hash: tokenHash,
        code_hash: codeHash,
        created_by: userId,
        created_at: instantToDb(now),
        expires_at: instantToDb(now.add(INVITE_TTL)),
        max_uses: options.maxUses ?? DEFAULT_INVITE_USES,
        uses: 0,
        revoked_at: null,
      };
      this.#store.insertInvite(row);
      this.#o.logger?.info("invite.created", { roomId, userId });
      const link = `${this.#o.linkOrigin.replace(/\/+$/, "")}/join/${token}`;
      return {
        ...inviteOf(row),
        token,
        link,
        code: formatJoinCode(code),
        qrPayload: link,
      };
    });
  }

  /** Active invites: the host sees all, a member only their own. */
  listInvites(userId: string, roomId: string): Invite[] {
    const room = this.#room(roomId);
    const own = room.owner_user_id === userId ? undefined : userId;
    return this.#store.activeInvites(roomId, this.#o.clock.now(), own)
      .map(inviteOf);
  }

  revokeInvite(userId: string, roomId: string, inviteId: string): void {
    const room = this.#room(roomId);
    const invite = this.#store.invite(roomId, inviteId);
    if (
      invite === undefined ||
      (invite.created_by !== userId && room.owner_user_id !== userId)
    ) throw new RoomError("invite.invalid");
    if (this.#store.revokeInvite(inviteId, this.#o.clock.now())) {
      this.#o.logger?.info("invite.revoked", { roomId, count: 1 });
    }
  }

  /** What a link or a code opens. Every unusable invite answers the same. */
  async preview(
    userId: string,
    token: string,
    network: string | null,
  ): Promise<InvitePreview> {
    const invite = await this.#lookup(userId, token, network);
    const room = this.#room(invite.room_id);
    const settings = decodeSettings(room.settings_json);
    const owner = this.#store.member(room.id, room.owner_user_id);
    const me = this.#store.member(room.id, userId);
    const alreadyMember = me !== undefined && me.left_at === null;
    const count = this.#store.activeCount(room.id);
    return {
      roomName: room.name,
      memberCount: count,
      maxPlayers: this.#maxPlayers,
      size: settings.size,
      mapTitle: this.#store.mapVersion(room.map_version_id)?.title ?? null,
      hostDisplayName: owner?.display_name ?? "",
      startsAt: settings.schedule.days[0]?.startsAt ?? null,
      alreadyMember,
      joinable: room.status === "lobby" && count < this.#maxPlayers,
      roomId: alreadyMember ? room.id : null,
    };
  }

  async accept(
    userId: string,
    token: string,
    network: string | null,
  ): Promise<RoomView> {
    const invite = await this.#lookup(userId, token, network);
    const room = this.#room(invite.room_id);
    const existing = this.#store.member(room.id, userId);
    if (existing !== undefined && existing.left_at === null) {
      return this.#view(room, userId);
    }
    if (room.status !== "lobby") throw new RoomError("room.already_started");
    const now = this.#o.clock.now();
    transaction(this.#o.db, () => {
      if (this.#store.activeCount(room.id) >= this.#maxPlayers) {
        throw new RoomError("room.full");
      }
      if (existing === undefined) {
        this.#store.insertMember({
          roomId: room.id,
          userId,
          role: "member",
          membershipId: newRoomId("mbr"),
          joinedAt: now,
        });
      } else {
        this.#store.rejoin(room.id, userId, now);
      }
      this.#store.useInvite(invite.id);
    });
    this.#o.logger?.info("room.joined", { roomId: room.id, userId });
    return this.#view(room, userId);
  }

  /** Counts the attempt, then finds the invite. Not usable means `invite.invalid`. */
  async #lookup(
    userId: string,
    token: string,
    network: string | null,
  ): Promise<InviteRow> {
    const code = normalizeJoinCode(token);
    const buckets: [string, Limit][] = [[
      `invite:user:${await this.#hasher.hex("subject", userId)}`,
      this.#limits.user,
    ]];
    if (network !== null) {
      buckets.push([
        `invite:net:${await this.#hasher.hex("addr", network)}`,
        this.#limits.network,
      ]);
    }
    if (code !== null) buckets.push(["invite:codes", this.#limits.codes]);
    const taken = this.#windows.take(buckets);
    if (!taken.ok) {
      this.#o.logger?.warn("invite.rejected", { reason: "rate_limited" });
      throw new RoomError("rate_limit.exceeded", {
        params: { retryAfter: Math.ceil(taken.retryAfter.total("seconds")) },
      });
    }
    let row: InviteRow | undefined;
    if (code !== null) {
      row = this.#store.inviteByCodeHash(
        await this.#hasher.hex("invite.code", code),
      );
    } else if (/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
      row = this.#store.inviteByTokenHash(
        await this.#hasher.hex("invite.token", token),
      );
    }
    const now = this.#o.clock.now();
    const room = row === undefined ? undefined : this.#store.room(row.room_id);
    if (
      row === undefined || room === undefined || row.revoked_at !== null ||
      Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0 ||
      row.uses >= row.max_uses ||
      room.status === "archived" && !this.#isDeleted(room)
    ) {
      this.#o.logger?.warn("invite.rejected", { reason: "invalid" });
      throw new RoomError("invite.invalid");
    }
    // Only a link that still works says why: the host deleted the room.
    if (this.#isDeleted(room)) {
      this.#o.logger?.warn("invite.rejected", { reason: "deleted" });
      throw new RoomError("room.deleted");
    }
    return row;
  }

  // -- start -----------------------------------------------------------------

  /**
   * Checks entitlements and readiness, draws the seed and the hiding order,
   * freezes the room into the game row, and sends `StartGame` to the actor
   * with the host as the actor (01 §1.2, 03 §4.4).
   */
  async start(
    userId: string,
    roomId: string,
    options: { without: readonly string[] },
  ): Promise<StartResult> {
    const seed = newSeed((n) => crypto.getRandomValues(new Uint8Array(n)));
    const sealed = await sealSeed(this.#o.secret, roomId, seed);
    const now = this.#o.clock.now();

    // From here to the transaction nothing awaits: what was checked is what
    // is written.
    const room = this.#lobby(roomId);
    const settings = decodeSettings(room.settings_json);
    const all = this.#store.activeMembers(roomId);
    const owner = all.find((m) => m.user_id === userId);
    if (owner === undefined || owner.role !== "owner") {
      throw new RoomError("auth.forbidden");
    }
    const without = new Set(options.without);
    for (const id of without) {
      if (id === userId || !all.some((m) => m.user_id === id)) {
        throw new RoomError("room.member_not_found");
      }
    }
    const staying = all.filter((m) => !without.has(m.user_id));
    const teams = this.#store.teams(roomId);

    const owned = staying.map((m) => this.#products(m.user_id));
    const entitled = checkRoomStart(owned, { expansion: settings.expansion });
    if (!entitled.ok) {
      throw new RoomError("auth.entitlement_required", {
        params: { entitlement: entitled.missing[0]! },
      });
    }
    const readiness = this.#readiness(room, settings, staying, teams);
    if (!readiness.canStart) {
      const blocked = [
        ...new Set(
          readiness.rows.filter((r) => r.status === "blocked").map((r) => r.id),
        ),
      ];
      throw new RoomError("room.start_blocked", {
        params: { checks: blocked.join(",") },
      });
    }

    // Empty teams do not play. The hiding order is the shuffle of the others.
    const playing = teams.filter((t) => staying.some((m) => m.team_id === t.id))
      .map((t) => t.id);
    const config = gameConfigFrom(
      settings,
      playing,
      staying.map((m) => ({
        membershipId: m.membership_id,
        teamId: m.team_id,
        isHost: m.role === "owner",
      })),
    );
    const hidingOrder = new Rng(seed).stream(HIDING_ORDER_PURPOSE, 0)
      .shuffle(playing);
    const commitment = commitSeed(seed);
    const hostMembership = owner.membership_id as MembershipId;
    const intent: GameIntent = {
      type: "StartGame",
      payload: {
        hidingOrder: hidingOrder as TeamId[],
        rngSeedCommitment: commitment,
      },
      intentId: `start:${roomId}`,
    };
    // The machine decides the same way later, so a refusal here costs nothing.
    const dry = step(
      gameMachine,
      initialGameState(config),
      intent,
      { now, actor: hostMembership },
      { gameId: roomId as Id<"Game">, nextSeq: 1 },
    );
    if (!dry.ok) {
      throw new RoomError("room.start_rejected", {
        params: { reason: dry.error.code, ...(dry.error.params ?? {}) },
      });
    }

    transaction(this.#o.db, () => {
      for (const id of without) {
        this.#store.leave(roomId, id, now);
        this.#store.revokeInvites(roomId, now, id);
      }
      this.#store.insertGame({
        id: roomId,
        rulesVersion: RULES_VERSION,
        geoEngineVersion: GEO_ENGINE_VERSION,
        contentVersion: CONTENT_VERSION,
        seedCommitment: commitment,
        seed: sealed,
        startedAt: now,
        configJson: JSON.stringify(encodeJson(config)),
        hidingOrderJson: JSON.stringify(hidingOrder),
      });
      this.#store.setStatus(roomId, "started");
    });

    const result = await this.#o.games.submit(roomId, {
      intent,
      userId,
      actor: hostMembership,
      receivedAt: now,
    });
    if (!result.ok) {
      // The dry run said yes, so this is a bug. Recovery retries on boot.
      this.#o.logger?.error("room.start_failed", { gameId: roomId });
      throw new RoomError("server.internal");
    }
    this.#o.logger?.info("room.started", {
      gameId: roomId,
      teams: playing.length,
      members: staying.length,
    });
    return {
      roomId,
      startedAt: now,
      hidingOrder,
      seedCommitment: commitment,
    };
  }

  /**
   * Boot recovery: a start that wrote the game row but died before the actor
   * wrote `GameStarted`. The intent id makes a second send a no-op.
   */
  async resumeStarts(): Promise<number> {
    let resumed = 0;
    for (const game of this.#store.gamesWithoutEvents()) {
      if (game.hiding_order_json === null || game.config_json === null) {
        continue;
      }
      const room = this.#store.room(game.id);
      const host = this.#store.activeMembers(game.id).find((m) =>
        m.role === "owner"
      );
      if (room === undefined || host === undefined) continue;
      const result = await this.#o.games.submit(game.id, {
        intent: {
          type: "StartGame",
          payload: {
            hidingOrder: JSON.parse(game.hiding_order_json) as TeamId[],
            rngSeedCommitment: game.seed_commitment,
          },
          intentId: `start:${game.id}`,
        },
        userId: host.user_id,
        actor: host.membership_id as MembershipId,
        receivedAt: instantFromDb(game.started_at),
      });
      if (result.ok) {
        resumed++;
        this.#o.logger?.info("room.start_recovered", { gameId: game.id });
      }
    }
    return resumed;
  }

  /** The seed of a game, for the reveal at its end and for verification. */
  async revealSeed(gameId: string): Promise<Seed | null> {
    const sealed = this.#store.sealedSeed(gameId);
    return sealed === null
      ? null
      : await openSeed(this.#o.secret, gameId, sealed);
  }

  // -- helpers ---------------------------------------------------------------

  #room(roomId: string): RoomRow {
    const room = this.#store.room(roomId);
    if (room === undefined) throw new RoomError("auth.forbidden");
    return room;
  }

  /** The host deleted the room: it was archived before any game began. */
  #isDeleted(room: RoomRow): boolean {
    return room.status === "archived" && !this.#store.hasGame(room.id);
  }

  /** The room, if it is still a lobby. */
  #lobby(roomId: string): RoomRow {
    const room = this.#room(roomId);
    if (room.status !== "lobby") throw new RoomError("room.already_started");
    return room;
  }

  #products(userId: string): readonly Entitlement[] {
    return this.#o.entitlements.products(userId);
  }

  /** Checks a settings object. `current` is the map version the room has now. */
  #checkSettings(
    userId: string,
    settings: RoomSettings,
    current?: string,
    options: PinOptions = {},
  ): void {
    const issues: FieldError[] = settingsIssues(settings);
    if (issues.length > 0) {
      throw new RoomError("request.invalid", { errors: issues });
    }
    if (settings.mapVersionId === current) return;
    const map = this.#store.mapVersion(settings.mapVersionId);
    if (this.#maps === undefined) {
      if (!mapUsable(map, userId)) throw new RoomError("room.map_unavailable");
      return;
    }
    if (map === undefined || map.status !== "ready") {
      throw new RoomError("room.map_unavailable");
    }
    try {
      this.#maps.checkPin(userId, settings.mapVersionId, {
        sandbox: options.sandbox === true,
        confirmDeprecated: options.confirmDeprecated === true,
      });
    } catch (error) {
      // A `MapError`: its code is the problem the host sees.
      const code = (error as { code?: string }).code;
      if (
        code === "map.version_deprecated" || code === "map.version_unusable"
      ) {
        throw new RoomError(code);
      }
      if (code === "map.version_not_found") {
        throw new RoomError("room.map_unavailable");
      }
      throw error;
    }
  }

  #readiness(
    room: RoomRow,
    settings: RoomSettings,
    members: readonly MemberRow[],
    teams: readonly { id: string }[],
  ) {
    const map = this.#store.mapVersion(room.map_version_id);
    return evaluateReadiness({
      settings,
      teamIds: teams.map((t) => t.id),
      members: members.map((m): ReadinessMember => ({
        userId: m.user_id,
        teamId: m.team_id,
        ready: m.ready_at !== null,
        report: parseReport(m.report_json),
        trackerOverride: m.tracker_override === 1,
        products: this.#products(m.user_id),
      })),
      map: map === undefined ? null : { status: map.status },
      now: this.#o.clock.now(),
    });
  }

  #view(room: RoomRow, viewerUserId: string): RoomView {
    const settings = decodeSettings(room.settings_json);
    const members = this.#store.activeMembers(room.id);
    const teams = this.#store.teams(room.id);
    const me = members.find((m) => m.user_id === viewerUserId);
    if (me === undefined) throw new RoomError("auth.forbidden");
    const map = this.#store.mapVersion(room.map_version_id);
    const game = this.#store.game(room.id);
    const endedAt = game === undefined ? null : this.#store.endedAt(room.id);
    return {
      id: room.id as RoomView["id"],
      status: room.status,
      ownerUserId: room.owner_user_id,
      createdAt: instantFromDb(room.created_at),
      settings,
      map: map === undefined ? null : {
        mapVersionId: map.id,
        mapId: map.map_id,
        title: map.title,
        version: map.version,
        status: map.status,
        latestVersion: this.#store.newerVersion(map.map_id, map.version),
      },
      teams: teams.map(teamOf),
      members: members.map((m) =>
        memberOf(m, m.user_id === viewerUserId || me.role === "owner")
      ),
      maxPlayers: this.#maxPlayers,
      viewer: {
        userId: viewerUserId,
        membershipId: me.membership_id as RoomView["viewer"]["membershipId"],
        role: me.role,
      },
      readiness: room.status === "lobby"
        ? this.#readiness(room, settings, members, teams)
        : null,
      game: game === undefined || game.hiding_order_json === null ? null : {
        startedAt: instantFromDb(game.started_at),
        endedAt: endedAt === null ? null : instantFromDb(endedAt),
        seedCommitment: game.seed_commitment,
        // `viewRevealing` fills it in once the game has ended (01 §8.4).
        seed: null,
        hidingOrder: JSON.parse(game.hiding_order_json) as string[],
      },
    } as RoomView;
  }
}

const MAX_TEAMS = 8;
/** Members shown in the avatar stack of a room summary. */
const SUMMARY_PLAYERS = 4;

function mapUsable(map: MapVersionRow | undefined, userId: string): boolean {
  if (map === undefined || map.status !== "ready") return false;
  return map.owner_user_id === userId || map.visibility === "unlisted";
}

function safeSettings(text: string): RoomSettings | null {
  try {
    return decodeSettings(text);
  } catch {
    return null;
  }
}

function parseReport(text: string | null): ReadinessReport | null {
  if (text === null) return null;
  const parsed = zReadinessReport.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : null;
}

function teamOf(
  row: { id: string; name: string; color: string; order_hint: number },
): Team {
  return {
    id: row.id as Team["id"],
    name: row.name,
    color: row.color,
    orderHint: row.order_hint,
  };
}

function memberOf(row: MemberRow, withReport: boolean): RoomMember {
  return {
    userId: row.user_id,
    membershipId: row.membership_id as RoomMember["membershipId"],
    displayName: row.display_name,
    avatarMediaId: row.avatar_media_id,
    role: row.role,
    teamId: row.team_id as RoomMember["teamId"],
    joinedAt: instantFromDb(row.joined_at),
    ready: row.ready_at !== null,
    trackerOverride: row.tracker_override === 1,
    report: withReport ? parseReport(row.report_json) : null,
  };
}

function inviteOf(row: InviteRow): Invite {
  return {
    id: row.id as Invite["id"],
    roomId: row.room_id as Invite["roomId"],
    createdBy: row.created_by,
    createdAt: instantFromDb(row.created_at),
    expiresAt: instantFromDb(row.expires_at),
    maxUses: row.max_uses,
    uses: row.uses,
    revokedAt: row.revoked_at === null ? null : instantFromDb(row.revoked_at),
  };
}
