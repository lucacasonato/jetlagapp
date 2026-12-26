import { questionsForSize } from "@jetlag/rules";
import { expect, test } from "vitest";
import { crowFlightM, metresOf } from "./ask-location.ts";
import {
  catalogOf,
  historyItemOf,
  reasonRef,
  refOf,
  usesOf,
} from "./questions-model.ts";

const small = questionsForSize("S");
const entry = (id: string) => ({
  def: small.find((q) => q.id === id)!,
  repetition: 1,
  disabled: null,
});

test("a small game has no tentacle tile", () => {
  const list = small.map((def) => ({ def, repetition: 1, disabled: null }));
  const { categories } = catalogOf(list);
  expect(categories.map((c) => c.category)).not.toContain("tentacle");
  expect(categories.map((c) => c.category)).toContain("radar");
  const radar = categories.find((c) => c.category === "radar")!;
  expect(radar.cost).toEqual({ draw: 2, keep: 1 });
  expect(radar.remaining).toBe(radar.total);
});

test("an asked question counts once more and a refused one says why", () => {
  const radar = small.filter((q) => q.category === "radar");
  const list = radar.map((def, i) => ({
    def,
    repetition: i === 0 ? 2 : 1,
    disabled: i === 1 ? { code: "error.question_banned" } : null,
  }));
  const { rows, categories } = catalogOf(list);
  expect(rows[0]!.repetition).toBe(2);
  expect(rows[1]!.reason).toEqual(reasonRef({
    code: "error.question_banned",
  }));
  expect(rows[2]!.reason).toBeUndefined();
  expect(categories[0]!.remaining).toBe(radar.length - 1);
});

test("the game's gate is said once and closes no tile", () => {
  const list = small.map((def) => ({
    def,
    repetition: 1,
    disabled: { code: "error.question_pending" },
  }));
  const pending = { code: "error.question_pending" };
  const { gate, categories } = catalogOf(list, pending);
  expect(gate).toEqual(reasonRef(pending));
  // A pending question closes no tile: the cards say so.
  expect(categories.every((c) => c.state === "available")).toBe(true);
  expect(catalogOf(list).gate).toBeUndefined();
});

test("a category a curse disables is a disabled tile with its reason", () => {
  const photo = small.filter((q) => q.category === "photo");
  const list = [
    ...photo.map((def) => ({
      def,
      repetition: 1,
      disabled: { code: "error.category_disabled" },
    })),
    entry(small.find((q) => q.category === "radar")!.id),
  ];
  const { categories } = catalogOf(list);
  const tile = categories.find((c) => c.category === "photo")!;
  expect(tile.state).toBe("disabled");
  expect(tile.disabledReason).toEqual(reasonRef({
    code: "error.category_disabled",
  }));
});

test("unknown refusals get the plain message", () => {
  expect(reasonRef({ code: "error.nothing_like_it" })).toEqual(
    reasonRef({ code: "error.other" }),
  );
});

test("a custom radar distance is the question's distance", () => {
  const def = small.find((q) => q.id === "radar.choose")!;
  expect(refOf(def).distance).toBeUndefined();
  expect(refOf(def, { unit: "km", value: 7 }).distance).toEqual({
    unit: "km",
    value: 7,
  });
});

test("the nearest feature and the candidates are what a question uses", () => {
  const nearest = usesOf(
    {
      kind: "matching_nearest",
      layer: "museum",
      seeker: { id: "m1", name: "Musée", distanceCm: 120_000, at: null },
    },
    () => 12,
  );
  expect(nearest?.total).toBe(12);
  expect(nearest?.features[0]?.distanceMetres).toBe(1200);
  expect(
    usesOf({ kind: "matching_nearest", layer: "zoo", seeker: null }, () => 0),
  )
    .toEqual({ features: [], total: 0 });
  const tentacle = usesOf(
    {
      kind: "tentacle",
      candidates: [{ id: "a", name: null, distanceCm: 100 }],
    },
    () => undefined,
  );
  expect(tentacle?.total).toBe(1);
  // Nothing of the map is used by a radar.
  expect(usesOf({ kind: "radar", radiusCm: 100 }, () => 1)).toBeUndefined();
});

test("distances are straight lines", () => {
  const a = { lat: 43.7396, lon: 7.4276 };
  expect(crowFlightM(a, a)).toBe(0);
  const east = crowFlightM(a, { lat: a.lat, lon: a.lon + 0.0165 });
  expect(east).toBeGreaterThan(1250);
  expect(east).toBeLessThan(1400);
  expect(metresOf({ unit: "mi", value: 1 })).toBeCloseTo(1609.344);
  expect(metresOf({ unit: "km", value: 5 })).toBe(5000);
});

test("a row does not repeat the game's reason, and a question in flight is not left", () => {
  const pending = { code: "error.question_pending" };
  const rows = small.filter((q) => q.category === "thermometer").map((def) => ({
    def,
    repetition: 1,
    disabled: pending,
  }));
  const model = catalogOf(rows, pending, new Set([rows[0]!.def.id]));
  expect(model.rows.every((r) => r.blocked && r.reason === undefined)).toBe(
    true,
  );
  expect(model.categories[0]!.remaining).toBe(rows.length - 1);
});

test("a question is never asked after now", () => {
  const now = Temporal.Instant.from("2026-12-26T12:00:00Z");
  const later = now.add({ minutes: 28 });
  const item = (askedAt: Temporal.Instant) =>
    historyItemOf({
      viewer: "seeker",
      id: "q1",
      question: refOf(small.find((q) => q.category === "radar")!),
      state: "answered",
      repetition: 1,
      cost: { draw: 2, keep: 1 },
      askedAt,
      tricksterWindow: false,
    }, now);
  expect(item(later).askedAt?.equals(now)).toBe(true);
  const before = now.subtract({ minutes: 3 });
  expect(item(before).askedAt?.equals(before)).toBe(true);
});
