import { expect, test } from "vitest";
import { describedBy, fieldIds } from "./field.ts";

test("ids are derived from one base", () => {
  expect(fieldIds("a")).toEqual({
    control: "a-control",
    supporting: "a-supporting",
    error: "a-error",
  });
});

test("describedby lists the error first, then the supporting text", () => {
  const ids = fieldIds("a");
  expect(describedBy(ids, { supporting: true, error: true })).toBe(
    "a-error a-supporting",
  );
  expect(describedBy(ids, { supporting: true, error: false })).toBe(
    "a-supporting",
  );
  expect(describedBy(ids, { supporting: false, error: false })).toBe(
    undefined,
  );
  expect(
    describedBy(ids, { supporting: false, error: false, extra: "x" }),
  ).toBe("x");
});
