import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  PRIMER_KINDS,
  PRIMER_PLATFORMS,
  primerCopy,
  primerStateNote,
} from "./primer.ts";

const catalog: Record<string, string> = JSON.parse(
  readFileSync(
    new URL("../../../../messages/en/primer.json", import.meta.url),
    "utf8",
  ),
);

test("every message a primer names is in the catalog", () => {
  for (const kind of PRIMER_KINDS) {
    for (const platform of PRIMER_PLATFORMS) {
      const copy = primerCopy(kind, platform);
      for (const key of [copy.head, copy.why, ...copy.points]) {
        expect(catalog[key], `${kind} ${platform} ${key}`).toBeTypeOf(
          "string",
        );
      }
    }
  }
});

test("the location primer carries the points the plan requires", () => {
  for (const platform of PRIMER_PLATFORMS) {
    const text = primerCopy("locationWhileUsing", platform).points
      .map((key) => catalog[key])
      .join(" ");
    expect(text).toMatch(/While Using|While using|while visiting/);
    expect(text).toMatch(/screen off only during your runs/);
    if (platform !== "web") expect(text).toMatch(/Precise/);
  }
  const run = (platform: "ios" | "android" | "web") =>
    primerCopy("locationRun", platform).points.map((key) => catalog[key])
      .join(" ");
  expect(run("ios")).toMatch(/blue indicator and a Live Activity/);
  expect(run("android")).toMatch(/Sharing location notification/);
  for (const platform of PRIMER_PLATFORMS) {
    expect(run(platform)).toMatch(/pauses, rest periods and the end/);
    expect(run(platform)).toMatch(/app switcher/);
  }
});

test("the sharing explainer has no system prompt", () => {
  expect(primerCopy("locationRun", "ios").prompts).toBe(false);
  expect(primerCopy("locationWhileUsing", "ios").prompts).toBe(true);
  expect(primerCopy("pwaInstall", "ios").prompts).toBe(false);
});

test("denied and limited explain, granted and not asked do not", () => {
  expect(primerStateNote("denied", "web")).toBe("primer.denied.web");
  expect(primerStateNote("denied", "ios")).toBe("primer.denied.native");
  expect(primerStateNote("limited", "android")).toBe("primer.limited");
  expect(primerStateNote("granted", "ios")).toBeUndefined();
  expect(primerStateNote("notAsked", "ios")).toBeUndefined();
});
