// A note for the Maps tab that the map's page leaves behind, such as "Deleted
// Monaco." after the author removed the map from there. One at a time: a newer
// note replaces an older one, and the tab takes it when it opens. Kept in
// memory, because the screens hand over within one page load.
import type { MsgRef } from "@jetlag/ui";

let pending: MsgRef | undefined;

export function postMapNotice(notice: MsgRef): void {
  pending = notice;
}

/** The note, if there is one. Reading it takes it away. */
export function takeMapNotice(): MsgRef | undefined {
  const notice = pending;
  pending = undefined;
  return notice;
}
