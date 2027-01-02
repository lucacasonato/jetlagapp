import { expect, test } from "vitest";
import {
  codeCells,
  editCode,
  isComplete,
  nearestCell,
  normaliseCode,
  tapSelection,
} from "./code.ts";

const at = (value: string, start: number, end = start) => ({
  value,
  start,
  end,
});

test("an edit in the middle keeps the caret where it is", () => {
  // "12|34" and a 9 typed: the caret is after the 9.
  expect(editCode("12934", 3, at("1234", 2), "digits", 6)).toEqual({
    value: "12934",
    caret: 3,
  });
  // A dash typed in the middle is dropped, and the caret stays.
  expect(editCode("12-34", 3, at("1234", 2), "digits", 6)).toEqual({
    value: "1234",
    caret: 2,
  });
});

test("a pasted code with a dash is cleaned and the caret goes after it", () => {
  expect(editCode("8QN-H4G", 7, at("", 0), "alnum", 6)).toEqual({
    value: "8QNH4G",
    caret: 6,
  });
});

test("typing into a full code overwrites the character after the caret", () => {
  expect(editCode("1293456", 3, at("123456", 2), "digits", 6)).toEqual({
    value: "129456",
    caret: 3,
  });
  // A character of another charset changes nothing.
  expect(editCode("12a3456", 3, at("123456", 2), "digits", 6)).toEqual({
    value: "123456",
    caret: 2,
  });
});

test("typing over a selection replaces it", () => {
  expect(editCode("1x456", 2, at("123456", 1, 3), "alnum", 6)).toEqual({
    value: "1X456",
    caret: 2,
  });
});

test("a tap selects a filled cell, or puts the caret after the last character", () => {
  expect(tapSelection(2, 4)).toEqual({ start: 2, end: 3 });
  expect(tapSelection(5, 4)).toEqual({ start: 4, end: 4 });
});

test("the cell nearest to a point, also in a gap", () => {
  const cells = [{ left: 0, right: 40 }, { left: 48, right: 88 }, {
    left: 96,
    right: 136,
  }];
  expect(nearestCell(60, cells)).toBe(1);
  expect(nearestCell(45, cells)).toBe(1);
  expect(nearestCell(300, cells)).toBe(2);
  expect(nearestCell(-5, cells)).toBe(0);
});

test("digits keep only digits and are cut to the length", () => {
  expect(normaliseCode("123 456", "digits", 6)).toBe("123456");
  expect(normaliseCode("12-34-56-78", "digits", 6)).toBe("123456");
  expect(normaliseCode("ab12", "digits", 6)).toBe("12");
});

test("alphanumeric codes are upper case and drop separators", () => {
  expect(normaliseCode("k7q-9xd", "alnum", 6)).toBe("K7Q9XD");
  expect(normaliseCode("k7q 9xd2", "alnum", 6)).toBe("K7Q9XD");
});

test("a zero length keeps nothing", () => {
  expect(normaliseCode("123", "digits", 0)).toBe("");
});

test("a code is complete at its length only", () => {
  expect(isComplete("12345", 6)).toBe(false);
  expect(isComplete("123456", 6)).toBe(true);
  expect(isComplete("", 0)).toBe(false);
});

test("cells are padded with empty strings", () => {
  expect(codeCells("12", 4)).toEqual(["1", "2", "", ""]);
  expect(codeCells("", 2)).toEqual(["", ""]);
});
