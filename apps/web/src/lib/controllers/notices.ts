// A note for the Games tab that another screen leaves behind, such as "The
// host deleted Monaco." when a lobby closes under a player. One at a time: a
// newer note replaces an older one, and the tab takes it when it opens. Kept in
// memory, because the screens hand over within one page load.
import type { MsgRef } from "@jetlag/i18n";
import { userText } from "./user-text.ts";
import type { LobbyExit } from "./lobby.ts";

let pending: MsgRef | undefined;

export function postNotice(notice: MsgRef): void {
  pending = notice;
}

/** The note, if there is one. Reading it takes it away. */
export function takeNotice(): MsgRef | undefined {
  const notice = pending;
  pending = undefined;
  return notice;
}

const KEYS: Readonly<Record<LobbyExit, string>> = {
  hostDeleted: "games.home.notice.hostDeleted",
  deleted: "games.home.notice.deleted",
  left: "games.home.notice.left",
};

/** What the Games tab says after the player left a lobby, or lost it. */
export function lobbyExitNotice(exit: LobbyExit, roomName: string): MsgRef {
  return { key: KEYS[exit], params: { room: userText(roomName) } };
}
