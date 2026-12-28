import { expect, test } from "vitest";
import { describeError, describeErrorsForNativeLog } from "./native-console.ts";

test("an error is written with its name, message, stack and cause", () => {
  class Fake extends Error {}
  describeErrorsForNativeLog(Fake.prototype);
  const error = new Fake("store failed", { cause: new TypeError("no outbox") });
  error.name = "Fake";
  const json = JSON.parse(JSON.stringify(error)) as Record<string, unknown>;
  expect(json).toMatchObject({
    name: "Fake",
    message: "store failed",
    cause: { name: "TypeError", message: "no outbox" },
  });
  expect(json["stack"]).toEqual(expect.stringContaining("store failed"));
  // Plain errors elsewhere are untouched.
  expect(JSON.stringify(new Error("x"))).toBe("{}");
});

test("a value that is not an error is kept as the cause", () => {
  expect(describeError(new Error("a", { cause: 42 }))).toMatchObject({
    message: "a",
    cause: 42,
  });
});
