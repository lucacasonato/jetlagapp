// SQL for rooms, teams, members, invites and the game row (05 §3.3). Plain
// reads and writes: the rules about who may do what live in `service.ts`.
import type { DatabaseSync } from "node:sqlite";
import { instantToDb } from "../db/time.ts";

export interface RoomRow {
  id: string;
  owner_user_id: string;
  map_version_id: string;
  time_zone: string;
  settings_json: string;
  name: string;
  status: "lobby" | "started" | "archived";
  created_at: string;
}

export interface TeamRow {
  id: string;
  room_id: string;
  name: string;
  color: string;
  order_hint: number;
}

export interface MemberRow {
  room_id: string;
  user_id: string;
  team_id: string | null;
  role: "owner" | "member";
  joined_at: string;
  left_at: string | null;
  membership_id: string;
  ready_at: string | null;
  report_json: string | null;
  tracker_override: number;
  display_name: string;
  avatar_media_id: string | null;
}

export interface InviteRow {
  id: string;
  room_id: string;
  token_hash: string;
  code_hash: string | null;
  created_by: string;
  created_at: string;
  expires_at: string;
  max_uses: number;
  uses: number;
  revoked_at: string | null;
}

export interface MapVersionRow {
  id: string;
  map_id: string;
  version: number;
  status: "draft" | "building" | "ready" | "failed";
  title: string;
  owner_user_id: string;
  visibility: "private" | "unlisted";
}

export interface GameRow {
  id: string;
  seed_commitment: string;
  started_at: string;
  config_json: string | null;
  hiding_order_json: string | null;
}

export interface RoomListRow {
  id: string;
  name: string;
  status: RoomRow["status"];
  role: "owner" | "member";
  settings_json: string;
  created_at: string;
  member_count: number;
  map_title: string | null;
  /** When the game ended, or `null`. */
  ended_at: string | null;
}

const MEMBER_COLUMNS = `m.room_id, m.user_id, m.team_id, m.role, m.joined_at,
  m.left_at, m.membership_id, m.ready_at, m.report_json, m.tracker_override,
  u.display_name, u.avatar_media_id`;

export class RoomStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // -- rooms -----------------------------------------------------------------

  insertRoom(
    room: Omit<RoomRow, "status"> & { status?: RoomRow["status"] },
  ): void {
    this.#db.prepare(
      `INSERT INTO rooms (id, owner_user_id, map_version_id, time_zone,
         settings_json, name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      room.id,
      room.owner_user_id,
      room.map_version_id,
      room.time_zone,
      room.settings_json,
      room.name,
      room.status ?? "lobby",
      room.created_at,
    );
  }

  room(id: string): RoomRow | undefined {
    return this.#db.prepare("SELECT * FROM rooms WHERE id = ?").get(id) as
      | RoomRow
      | undefined;
  }

  updateSettings(
    id: string,
    fields: {
      settingsJson: string;
      name: string;
      mapVersionId: string;
      timeZone: string;
    },
  ): void {
    this.#db.prepare(
      `UPDATE rooms SET settings_json = ?, name = ?, map_version_id = ?,
         time_zone = ? WHERE id = ?`,
    ).run(
      fields.settingsJson,
      fields.name,
      fields.mapVersionId,
      fields.timeZone,
      id,
    );
  }

  setStatus(id: string, status: RoomRow["status"]): void {
    this.#db.prepare("UPDATE rooms SET status = ? WHERE id = ?").run(
      status,
      id,
    );
  }

  /** Whether a game was ever started in the room. */
  hasGame(id: string): boolean {
    return this.#db.prepare("SELECT 1 AS n FROM games WHERE id = ?").get(id) !==
      undefined;
  }

  setOwner(id: string, userId: string): void {
    this.#db.prepare("UPDATE rooms SET owner_user_id = ? WHERE id = ?").run(
      userId,
      id,
    );
  }

  /** Rooms of a user, newest first. The cursor is `<created_at>|<id>` of the last item. */
  roomsOf(
    userId: string,
    after: { createdAt: string; id: string } | null,
    limit: number,
  ): RoomListRow[] {
    return this.#db.prepare(
      `SELECT r.id, r.name, r.status, m.role, r.settings_json, r.created_at,
         (SELECT COUNT(*) FROM room_members c
           WHERE c.room_id = r.id AND c.left_at IS NULL) AS member_count,
         (SELECT p.title FROM player_map_versions v
            JOIN player_maps p ON p.id = v.map_id
           WHERE v.id = r.map_version_id) AS map_title,
         (SELECT g.ended_at FROM games g WHERE g.id = r.id) AS ended_at
       FROM room_members m JOIN rooms r ON r.id = m.room_id
       WHERE m.user_id = ? AND m.left_at IS NULL
         -- A room that is archived without a game was abandoned. One whose game
         -- ended stays in the list as a past game.
         AND (r.status != 'archived' OR EXISTS (SELECT 1 FROM games g WHERE g.id = r.id))
         AND (? IS NULL OR r.created_at < ? OR (r.created_at = ? AND r.id < ?))
       ORDER BY r.created_at DESC, r.id DESC LIMIT ?`,
    ).all(
      userId,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.createdAt ?? null,
      after?.id ?? null,
      limit,
    ) as unknown as RoomListRow[];
  }

  // -- teams -----------------------------------------------------------------

  teams(roomId: string): TeamRow[] {
    return this.#db.prepare(
      "SELECT * FROM teams WHERE room_id = ? ORDER BY order_hint, id",
    ).all(roomId) as unknown as TeamRow[];
  }

  team(roomId: string, teamId: string): TeamRow | undefined {
    return this.#db.prepare(
      "SELECT * FROM teams WHERE room_id = ? AND id = ?",
    ).get(roomId, teamId) as TeamRow | undefined;
  }

  insertTeam(team: TeamRow): void {
    this.#db.prepare(
      `INSERT INTO teams (id, room_id, name, color, order_hint)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(team.id, team.room_id, team.name, team.color, team.order_hint);
  }

  updateTeam(teamId: string, name: string, color: string): void {
    this.#db.prepare("UPDATE teams SET name = ?, color = ? WHERE id = ?").run(
      name,
      color,
      teamId,
    );
  }

  deleteTeam(roomId: string, teamId: string): void {
    this.#db.prepare(
      "UPDATE room_members SET team_id = NULL WHERE room_id = ? AND team_id = ?",
    ).run(roomId, teamId);
    this.#db.prepare("DELETE FROM teams WHERE room_id = ? AND id = ?").run(
      roomId,
      teamId,
    );
  }

  nextOrderHint(roomId: string): number {
    const row = this.#db.prepare(
      "SELECT COALESCE(MAX(order_hint), -1) + 1 AS next FROM teams WHERE room_id = ?",
    ).get(roomId) as { next: number };
    return row.next;
  }

  // -- members ---------------------------------------------------------------

  /** Members who have not left, in the order they joined. */
  activeMembers(roomId: string): MemberRow[] {
    return this.#db.prepare(
      `SELECT ${MEMBER_COLUMNS} FROM room_members m
         JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ? AND m.left_at IS NULL
       ORDER BY m.joined_at, m.user_id`,
    ).all(roomId) as unknown as MemberRow[];
  }

  /** The member row, also when they left (a rejoin reuses it). */
  member(roomId: string, userId: string): MemberRow | undefined {
    return this.#db.prepare(
      `SELECT ${MEMBER_COLUMNS} FROM room_members m
         JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ? AND m.user_id = ?`,
    ).get(roomId, userId) as MemberRow | undefined;
  }

  activeCount(roomId: string): number {
    const row = this.#db.prepare(
      "SELECT COUNT(*) AS n FROM room_members WHERE room_id = ? AND left_at IS NULL",
    ).get(roomId) as { n: number };
    return row.n;
  }

  insertMember(member: {
    roomId: string;
    userId: string;
    role: "owner" | "member";
    membershipId: string;
    joinedAt: Temporal.Instant;
  }): void {
    this.#db.prepare(
      `INSERT INTO room_members (room_id, user_id, role, joined_at, membership_id)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      member.roomId,
      member.userId,
      member.role,
      instantToDb(member.joinedAt),
      member.membershipId,
    );
  }

  /** Brings a member who left back: unassigned, not ready, a fresh join time. */
  rejoin(roomId: string, userId: string, at: Temporal.Instant): void {
    this.#db.prepare(
      `UPDATE room_members SET left_at = NULL, team_id = NULL, ready_at = NULL,
         report_json = NULL, tracker_override = 0, joined_at = ?, role = 'member'
       WHERE room_id = ? AND user_id = ?`,
    ).run(instantToDb(at), roomId, userId);
  }

  setMemberTeam(roomId: string, userId: string, teamId: string | null): void {
    this.#db.prepare(
      "UPDATE room_members SET team_id = ? WHERE room_id = ? AND user_id = ?",
    ).run(teamId, roomId, userId);
  }

  setMemberRole(
    roomId: string,
    userId: string,
    role: "owner" | "member",
  ): void {
    this.#db.prepare(
      "UPDATE room_members SET role = ? WHERE room_id = ? AND user_id = ?",
    ).run(role, roomId, userId);
  }

  setReadiness(
    roomId: string,
    userId: string,
    readyAt: Temporal.Instant | null,
    reportJson: string,
  ): void {
    this.#db.prepare(
      `UPDATE room_members SET ready_at = ?, report_json = ?
       WHERE room_id = ? AND user_id = ?`,
    ).run(
      readyAt === null ? null : instantToDb(readyAt),
      reportJson,
      roomId,
      userId,
    );
  }

  clearReady(roomId: string): void {
    this.#db.prepare(
      "UPDATE room_members SET ready_at = NULL WHERE room_id = ?",
    )
      .run(roomId);
  }

  setTrackerOverride(roomId: string, userId: string, on: boolean): void {
    this.#db.prepare(
      `UPDATE room_members SET tracker_override = ?
       WHERE room_id = ? AND user_id = ?`,
    ).run(on ? 1 : 0, roomId, userId);
  }

  leave(roomId: string, userId: string, at: Temporal.Instant): void {
    this.#db.prepare(
      `UPDATE room_members SET left_at = ?, team_id = NULL, ready_at = NULL
       WHERE room_id = ? AND user_id = ?`,
    ).run(instantToDb(at), roomId, userId);
  }

  /** Up to `limit` active members of a room, in the order they joined. */
  firstMembers(roomId: string, limit: number): MemberRow[] {
    return this.#db.prepare(
      `SELECT ${MEMBER_COLUMNS}
       FROM room_members m JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ? AND m.left_at IS NULL
       ORDER BY m.joined_at, m.user_id LIMIT ?`,
    ).all(roomId, limit) as unknown as MemberRow[];
  }

  /** The account behind a membership of a room, if it has not left. */
  userOfMembership(roomId: string, membershipId: string): string | undefined {
    const row = this.#db.prepare(
      `SELECT user_id FROM room_members
       WHERE room_id = ? AND membership_id = ? AND left_at IS NULL`,
    ).get(roomId, membershipId) as { user_id: string } | undefined;
    return row?.user_id;
  }

  /** The newest ready version number of a map, if it is newer than `than`. */
  newerVersion(mapId: string, than: number): number | null {
    const row = this.#db.prepare(
      `SELECT MAX(version) AS version FROM player_map_versions
       WHERE map_id = ? AND status = 'ready'
         AND lifecycle IN ('current', 'superseded') AND version > ?`,
    ).get(mapId, than) as { version: number | null };
    return row.version;
  }

  /** The time a game ended, or `null`. */
  endedAt(gameId: string): string | null {
    const row = this.#db.prepare(
      "SELECT ended_at FROM games WHERE id = ?",
    ).get(gameId) as { ended_at: string | null } | undefined;
    return row?.ended_at ?? null;
  }

  /** Lobby rooms a user is in. */
  lobbyRoomIdsOf(userId: string): string[] {
    return (this.#db.prepare(
      `SELECT r.id FROM room_members m JOIN rooms r ON r.id = m.room_id
       WHERE m.user_id = ? AND m.left_at IS NULL AND r.status = 'lobby'
       ORDER BY r.id`,
    ).all(userId) as { id: string }[]).map((r) => r.id);
  }

  // -- invites ---------------------------------------------------------------

  insertInvite(invite: InviteRow): void {
    this.#db.prepare(
      `INSERT INTO invites (id, room_id, token_hash, code_hash, created_by,
         created_at, expires_at, max_uses, uses)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    ).run(
      invite.id,
      invite.room_id,
      invite.token_hash,
      invite.code_hash,
      invite.created_by,
      invite.created_at,
      invite.expires_at,
      invite.max_uses,
    );
  }

  inviteByTokenHash(hash: string): InviteRow | undefined {
    return this.#db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(
      hash,
    ) as InviteRow | undefined;
  }

  inviteByCodeHash(hash: string): InviteRow | undefined {
    return this.#db.prepare("SELECT * FROM invites WHERE code_hash = ?").get(
      hash,
    ) as InviteRow | undefined;
  }

  invite(roomId: string, inviteId: string): InviteRow | undefined {
    return this.#db.prepare(
      "SELECT * FROM invites WHERE room_id = ? AND id = ?",
    ).get(roomId, inviteId) as InviteRow | undefined;
  }

  /** Invites that can still be used, newest first. */
  activeInvites(
    roomId: string,
    now: Temporal.Instant,
    createdBy?: string,
  ): InviteRow[] {
    return this.#db.prepare(
      `SELECT * FROM invites
       WHERE room_id = ? AND revoked_at IS NULL AND expires_at > ?
         AND uses < max_uses AND (? IS NULL OR created_by = ?)
       ORDER BY created_at DESC, id DESC`,
    ).all(
      roomId,
      instantToDb(now),
      createdBy ?? null,
      createdBy ?? null,
    ) as unknown as InviteRow[];
  }

  revokeInvite(inviteId: string, at: Temporal.Instant): boolean {
    return this.#db.prepare(
      "UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    ).run(instantToDb(at), inviteId).changes > 0;
  }

  /** Revokes the room's invites, or only the ones a member created. */
  revokeInvites(
    roomId: string,
    at: Temporal.Instant,
    createdBy?: string,
  ): number {
    return Number(
      this.#db.prepare(
        `UPDATE invites SET revoked_at = ?
         WHERE room_id = ? AND revoked_at IS NULL AND (? IS NULL OR created_by = ?)`,
      ).run(instantToDb(at), roomId, createdBy ?? null, createdBy ?? null)
        .changes,
    );
  }

  useInvite(inviteId: string): void {
    this.#db.prepare("UPDATE invites SET uses = uses + 1 WHERE id = ?").run(
      inviteId,
    );
  }

  // -- maps ------------------------------------------------------------------

  mapVersion(id: string): MapVersionRow | undefined {
    return this.#db.prepare(
      `SELECT v.id, v.map_id, v.version, v.status, p.title, p.owner_user_id,
         p.visibility
       FROM player_map_versions v JOIN player_maps p ON p.id = v.map_id
       WHERE v.id = ?`,
    ).get(id) as MapVersionRow | undefined;
  }

  // -- games -----------------------------------------------------------------

  game(id: string): GameRow | undefined {
    return this.#db.prepare(
      `SELECT id, seed_commitment, started_at, config_json, hiding_order_json
       FROM games WHERE id = ?`,
    ).get(id) as GameRow | undefined;
  }

  insertGame(game: {
    id: string;
    rulesVersion: string;
    geoEngineVersion: string;
    contentVersion: string;
    seedCommitment: string;
    seed: Uint8Array;
    startedAt: Temporal.Instant;
    configJson: string;
    hidingOrderJson: string;
  }): void {
    this.#db.prepare(
      `INSERT INTO games (id, rules_version, geo_engine_version, content_version,
         seed_commitment, seed, started_at, config_json, hiding_order_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      game.id,
      game.rulesVersion,
      game.geoEngineVersion,
      game.contentVersion,
      game.seedCommitment,
      game.seed,
      instantToDb(game.startedAt),
      game.configJson,
      game.hidingOrderJson,
    );
  }

  sealedSeed(id: string): Uint8Array | null {
    const row = this.#db.prepare("SELECT seed FROM games WHERE id = ?").get(
      id,
    ) as { seed: Uint8Array | null } | undefined;
    return row?.seed ?? null;
  }

  /** Games that were created by a start but have no event yet (a crash in between). */
  gamesWithoutEvents(): GameRow[] {
    return this.#db.prepare(
      `SELECT g.id, g.seed_commitment, g.started_at, g.config_json,
         g.hiding_order_json
       FROM games g
       WHERE g.config_json IS NOT NULL AND g.ended_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM game_events e WHERE e.game_id = g.id)
       ORDER BY g.id`,
    ).all() as unknown as GameRow[];
  }
}
