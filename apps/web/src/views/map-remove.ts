// What the views say when a map is deleted, or archived because it has a
// published version (02 §1.12). Plain keys, so the catalog check sees them.
import type { MsgRef } from "@jetlag/ui";

export interface RemoveText {
  readonly title: MsgRef;
  readonly label: MsgRef;
  readonly consequence: MsgRef;
}

export const DELETE_TEXT: RemoveText = {
  title: { key: "maps.remove.delete.title" },
  label: { key: "maps.remove.delete.label" },
  consequence: { key: "maps.remove.delete.consequence" },
};

export const ARCHIVE_TEXT: RemoveText = {
  title: { key: "maps.remove.archive.title" },
  label: { key: "maps.remove.archive.label" },
  consequence: { key: "maps.remove.archive.consequence" },
};

export const removeText = (published: boolean): RemoveText =>
  published ? ARCHIVE_TEXT : DELETE_TEXT;
