import { expect, test } from "vitest";
import { herePosition, stationSearchOf } from "./station-search.ts";

const STATIONS = [
  { id: "hb", name: "Zürich HB", lat: 47.3779, lon: 8.5403 },
  { id: "stadelhofen", name: "Zürich Stadelhofen", lat: 47.3667, lon: 8.5483 },
  { id: "oerlikon", name: "Zürich Oerlikon", lat: 47.4116, lon: 8.5444 },
  { id: "enge", name: "Bahnhof Enge", lat: 47.3641, lon: 8.5313 },
  { id: "bern", name: "Bern", lat: 46.949, lon: 7.4392 },
];

const AT_STADELHOFEN = { lat: 47.3668, lon: 8.5482 };

test("nothing typed: the nearest stations, with their distance", () => {
  const view = stationSearchOf({
    stations: STATIONS,
    query: "",
    here: AT_STADELHOFEN,
    nearestCount: 3,
  });
  expect(view.nearest.map((s) => s.id)).toEqual(["stadelhofen", "enge", "hb"]);
  expect(view.nearest[0]?.distanceM).toBeLessThan(50);
  expect(view.results).toEqual([]);
  expect(view.total).toBe(0);
});

test("nothing typed and no position: no suggestions", () => {
  const view = stationSearchOf({ stations: STATIONS, query: "" });
  expect(view.nearest).toEqual([]);
});

test("typing: every word, accents ignored, names that start with it first", () => {
  const view = stationSearchOf({
    stations: STATIONS,
    query: "zurich",
    here: AT_STADELHOFEN,
  });
  expect(view.results.map((s) => s.id)).toEqual([
    "stadelhofen",
    "hb",
    "oerlikon",
  ]);
  const enge = stationSearchOf({ stations: STATIONS, query: "enge" });
  expect(enge.results.map((s) => s.id)).toEqual(["enge"]);
  const both = stationSearchOf({ stations: STATIONS, query: "hof sta" });
  expect(both.results.map((s) => s.id)).toEqual(["stadelhofen"]);
});

test("typing without a position: by name", () => {
  const view = stationSearchOf({ stations: STATIONS, query: "z" });
  expect(view.results.map((s) => s.name)).toEqual([
    "Zürich HB",
    "Zürich Oerlikon",
    "Zürich Stadelhofen",
  ]);
  expect(view.results[0]?.distanceM).toBeUndefined();
});

test("at most the limit, with the total", () => {
  const view = stationSearchOf({ stations: STATIONS, query: "e", limit: 2 });
  expect(view.results).toHaveLength(2);
  expect(view.total).toBe(4);
});

test("the device's own position is the self player's", () => {
  expect(herePosition([
    { group: "team", position: [1, 2] },
    { group: "self", position: [8.5, 47.3] },
  ])).toEqual({ lon: 8.5, lat: 47.3 });
  expect(herePosition([])).toBeUndefined();
});
