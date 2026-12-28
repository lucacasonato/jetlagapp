import { expect, test } from "vitest";
import { memoryReminder, RedactDraft } from "./redact.ts";

const file = new Blob(["picture"], { type: "image/png" });
const url = () => "blob:picture";

test("the reminder shows the first time in each run", () => {
  const reminder = memoryReminder();
  expect(RedactDraft.open(file, reminder, "g1:run1", url).reminder).toBe(true);
  expect(RedactDraft.open(file, reminder, "g1:run1", url).reminder).toBe(false);
  expect(RedactDraft.open(file, reminder, "g1:run2", url).reminder).toBe(true);
  // Outside a run there is nothing to remember it by: no reminder.
  expect(RedactDraft.open(file, reminder, undefined, url).reminder).toBe(false);
});

test("marks are added, undone and reset; the view carries them", () => {
  const draft = RedactDraft.open(file, memoryReminder(), "g1:run1", url);
  draft.add({ kind: "box", x: 0, y: 0, width: 0.5, height: 0.5 });
  draft.add({ kind: "pixelate", radius: 0.02, points: [{ x: 0.5, y: 0.5 }] });
  expect(draft.view().marks).toHaveLength(2);
  draft.undo();
  expect(draft.view().marks.map((m) => m.kind)).toEqual(["box"]);
  draft.reset();
  expect(draft.view()).toEqual({
    src: "blob:picture",
    marks: [],
    tool: "pixelate",
    reminder: true,
    busy: false,
  });
  expect(draft.view(true).busy).toBe(true);
});

test("release gives the address back", () => {
  const draft = RedactDraft.open(file, memoryReminder(), undefined, url);
  const revoked: string[] = [];
  draft.release((address) => revoked.push(address));
  expect(revoked).toEqual(["blob:picture"]);
});
