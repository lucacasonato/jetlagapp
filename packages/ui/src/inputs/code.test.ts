import { expect, test } from "vitest";
import { codeCells, isComplete, normaliseCode } from "./code.ts";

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
