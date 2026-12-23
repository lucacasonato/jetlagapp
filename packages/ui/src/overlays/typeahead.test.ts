import { expect, test } from "vitest";
import { typeaheadIndex } from "./typeahead.ts";

const labels = ["Rename", "Share", "Send", undefined, "Delete"];

test("a letter moves to the next entry that starts with it", () => {
  expect(typeaheadIndex(labels, 0, "s", "en")).toBe(1);
  expect(typeaheadIndex(labels, 1, "s", "en")).toBe(2);
  expect(typeaheadIndex(labels, 2, "s", "en")).toBe(1);
});

test("several letters narrow the match from the current entry", () => {
  expect(typeaheadIndex(labels, 0, "se", "en")).toBe(2);
  expect(typeaheadIndex(labels, 0, "sh", "en")).toBe(1);
});

test("matching ignores case and skips disabled entries", () => {
  expect(typeaheadIndex(labels, 0, "D", "en")).toBe(4);
  expect(typeaheadIndex(["a", undefined], 0, "z", "en")).toBe(-1);
  expect(typeaheadIndex(labels, 0, "", "en")).toBe(-1);
});
