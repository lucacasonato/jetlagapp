import { expect, test } from "vitest";
import {
  type ActionSpec,
  buttonVariant,
  leastDestructiveIndex,
} from "./actions.ts";

const label = { key: "x" };
const action = (
  variant: NonNullable<ActionSpec["variant"]>,
  cancel = false,
): ActionSpec & { cancel?: boolean } => ({ label, variant, cancel });

test("a cancel action gets focus first", () => {
  expect(
    leastDestructiveIndex([action("destructive"), action("text", true)]),
  ).toBe(1);
});

test("without a cancel, the first action that is not destructive", () => {
  expect(
    leastDestructiveIndex([action("destructive"), action("primary")]),
  ).toBe(1);
});

test("with only destructive actions, the first", () => {
  expect(
    leastDestructiveIndex([action("destructive"), action("destructive")]),
  ).toBe(0);
  expect(leastDestructiveIndex([])).toBe(0);
});

test("a container variant maps to a Button variant", () => {
  expect(buttonVariant("text", "secondary")).toBe("tertiary");
  expect(buttonVariant("destructive", "secondary")).toBe("destructive");
  expect(buttonVariant(undefined, "primary")).toBe("primary");
});
