// The words for a failed call: a problem code from the api becomes a catalog
// key (05 §4.3: the server sends codes, the client writes the text).
import { ApiProblemError, NetworkError } from "@jetlag/client";
import type { MsgRef } from "@jetlag/i18n";
import { ref } from "../screens.ts";

/** Codes of the room, invite and sign-in routes that have a message. */
export const ROOM_PROBLEMS = [
  "invite.invalid",
  "invite.limit",
  "auth.proof_invalid",
  "auth.proof_required",
  "auth.sends_paused",
  "rate_limit.exceeded",
  "room.already_started",
  "room.deleted",
  "room.expansion_locked",
  "room.full",
  "room.map_unavailable",
  "room.member_not_found",
  "room.shuffle_needs_teams",
  "room.start_blocked",
  "room.start_rejected",
  "room.team_limit",
  "room.team_not_found",
] as const;

const KNOWN = new Set<string>(ROOM_PROBLEMS);

/** What to tell the player about an error from a room or invite call. */
export function problemText(error: unknown): MsgRef {
  if (error instanceof ApiProblemError) {
    return KNOWN.has(error.code)
      ? ref(`error.${error.code}`)
      : ref("lobby.error.generic");
  }
  if (error instanceof NetworkError) {
    return ref("error.offline.needs_connection");
  }
  return ref("lobby.error.generic");
}

/** The problem code, when the error is one. */
export function problemCode(error: unknown): string | undefined {
  return error instanceof ApiProblemError ? error.code : undefined;
}
