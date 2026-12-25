// Which viewer streams of a game a user's data export may hold (05 §5.6).
//
// Only the streams the user could read now: the class of their side in the
// run that last started, and their own. A class they were on in an earlier run
// is left out, because the stream of the side they are on now may hold what
// the other side must not read (the export reads the stored rows, so it has to
// be as strict as the catch-up pages).
import type { DatabaseSync } from "node:sqlite";

interface MemberRow {
  membership_id: string;
  team_id: string | null;
  left_at: string | null;
}

export function exportViewerStreams(
  main: DatabaseSync,
): (userId: string, gameId: string) => string[] {
  return (userId, gameId) => {
    const member = main.prepare(
      `SELECT membership_id, team_id, left_at FROM room_members
       WHERE room_id = ? AND user_id = ?`,
    ).get(gameId, userId) as MemberRow | undefined;
    if (member === undefined) return [];
    const streams = [`user_private:${member.membership_id}`];
    // Someone who left has no side any more.
    if (member.left_at !== null) return streams;
    if (member.team_id === null) return ["spectator", ...streams];
    const last = main.prepare(
      `SELECT payload_json FROM game_events
       WHERE game_id = ? AND type IN ('RunPlanningStarted', 'HiderTeamAssigned')
       ORDER BY seq DESC LIMIT 1`,
    ).get(gameId) as { payload_json: string } | undefined;
    const payload = last === undefined
      ? undefined
      : (JSON.parse(last.payload_json) as {
        payload?: { hiderTeamId?: string; teamId?: string };
      }).payload;
    const hider = payload?.hiderTeamId ?? payload?.teamId;
    return [
      member.team_id === hider ? "hider_team" : "seeker_side",
      ...streams,
    ];
  };
}
