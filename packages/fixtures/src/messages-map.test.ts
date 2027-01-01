import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-map.json" with { type: "json" };
import {
  askedFrom,
  askPreview,
  frameRate,
  mapMessages,
  mapScale,
  tapped,
} from "./messages-map.ts";

const refs = [
  ...Object.values(mapMessages).flatMap((group) => Object.values(group)),
  frameRate(1, 1, 1),
  mapScale({ stations: 1, pois: 1, lines: 1, players: 1 }),
  tapped("a", "b"),
  askPreview(1),
  askedFrom(Temporal.Instant.from("2026-01-01T00:00:00Z")),
];

test("every map reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of refs) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the map catalog has a reference", () => {
  const used = new Set(refs.map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
