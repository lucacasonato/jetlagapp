import { expect, test } from "vitest";
import {
  nameLength,
  publishBlocker,
  sortedEntries,
  type ValidationEntry,
  validationKey,
} from "./map-editor.ts";

test("a name's length counts graphemes, spaces and hyphens", () => {
  expect(nameLength("Monte-Carlo")).toBe(11);
  expect(nameLength("Zürich HB")).toBe(9);
  // Decomposed accents are one grapheme with their letter.
  expect(nameLength("e\u0301te\u0301")).toBe(3);
  expect(nameLength("東京駅")).toBe(3);
  expect(nameLength("🇲🇨 Gare")).toBe(6);
});

test("validation codes read camel-case message keys", () => {
  expect(validationKey("BORDER_INVALID", "title")).toBe(
    "maps.validation.borderInvalid.title",
  );
  expect(validationKey("NO_STATIONS", "body")).toBe(
    "maps.validation.noStations.body",
  );
});

const entry = (
  code: string,
  severity: ValidationEntry["severity"],
): ValidationEntry => ({ code, severity, params: {}, featureRefs: [] });

test("entries sort by severity and keep their report index", () => {
  const entries = [
    entry("NO_BRIDGES", "info"),
    entry("STALE_SOURCE", "warning"),
    entry("BORDER_INVALID", "error"),
    entry("SIZE_MISMATCH", "warning"),
  ];
  expect(sortedEntries(entries).map((e) => e.index)).toEqual([2, 1, 3, 0]);
});

test("publish waits for a current build, no errors, every warning and a note", () => {
  const warnings = [
    entry("STALE_SOURCE", "warning"),
    entry("NO_BRIDGES", "info"),
  ];
  const ok = {
    build: { state: "succeeded" } as const,
    entries: warnings,
    acknowledged: new Set([0]),
    changelog: "New ferry quay",
  };
  expect(publishBlocker(ok)).toBeUndefined();
  expect(publishBlocker({ ...ok, build: { state: "stale" } })?.key).toBe(
    "maps.editor.publish.blocked.build",
  );
  // A failed build says so, not "build first".
  expect(
    publishBlocker({
      ...ok,
      build: { state: "failed", failure: "tool.failed" },
    })
      ?.key,
  ).toBe("maps.editor.publish.blocked.failed");
  expect(publishBlocker({ ...ok, build: { state: "queued" } })?.key).toBe(
    "maps.editor.publish.blocked.build",
  );
  expect(
    publishBlocker({
      ...ok,
      entries: [...warnings, entry("NO_STATIONS", "error")],
    }),
  ).toEqual({
    key: "maps.editor.publish.blocked.errors",
    params: { count: 1 },
  });
  expect(publishBlocker({ ...ok, acknowledged: new Set() })).toEqual({
    key: "maps.editor.publish.blocked.warnings",
    params: { count: 1 },
  });
  expect(publishBlocker({ ...ok, changelog: "  " })?.key).toBe(
    "maps.editor.publish.blocked.changelog",
  );
});
