import { assert, assertEquals } from "@std/assert";
import { deriveTransit } from "./layer.ts";
import type { Pattern } from "./patterns.ts";
import { stationServices, tripsPerServiceDay } from "./services.ts";
import { fixtureGtfs, fixtureOsm, inputsWith } from "./testing.ts";

const pattern = (over: Partial<Pattern>): Pattern => ({
  line: 0,
  headsign: null,
  stations: [0, 1],
  stops: "11",
  shape: [[0, 0], [1, 1]],
  source: "gtfs",
  tripCount: 70,
  // Monday to Friday.
  weekdayMask: 0b0011111,
  serviceStart: "2026-12-07",
  serviceEnd: "2026-12-20",
  ...over,
});

Deno.test("trips per day spread the trip count over the days the pattern can run", () => {
  // 2 weeks, Monday to Friday: 10 days.
  assertEquals(tripsPerServiceDay(pattern({ tripCount: 70 })), 7);
  // Every day: 14 days.
  assertEquals(
    tripsPerServiceDay(pattern({ tripCount: 70, weekdayMask: 0b1111111 })),
    5,
  );
  // OSM lines and feeds without dates have no schedule.
  assertEquals(tripsPerServiceDay(pattern({ tripCount: null })), null);
  assertEquals(tripsPerServiceDay(pattern({ serviceStart: null })), null);
  assertEquals(tripsPerServiceDay(pattern({ weekdayMask: null })), null);
  assertEquals(
    tripsPerServiceDay(pattern({ serviceEnd: "2026-12-01" })),
    null,
  );
});

Deno.test("a station knows its routes and its departures on the busiest weekday", () => {
  const lines = [
    {
      id: "ln_a",
      refs: ["gtfs:f:route:1", "osm:r1"],
      name: "1",
      color: 0,
      mode: "bus" as const,
    },
    {
      id: "ln_b",
      refs: ["gtfs:f:route:2"],
      name: "2",
      color: 0,
      mode: "bus" as const,
    },
  ];
  const network = {
    lines,
    orphans: [],
    patterns: [
      // Weekdays only: 7 a day at stations 0 and 1.
      pattern({ line: 0, stations: [0, 1], stops: "11" }),
      // Every day, 5 a day, passes station 1 without stopping.
      pattern({
        line: 1,
        stations: [0, 1, 2],
        stops: "101",
        weekdayMask: 0b1111111,
      }),
      // No schedule: counts for the route, not for the departures.
      pattern({ line: 1, stations: [2, 3], stops: "11", tripCount: null }),
    ],
  };
  const services = stationServices(network, 5);
  assertEquals(services[0], {
    lines: ["gtfs:f:route:1", "gtfs:f:route:2", "osm:r1"],
    departuresPerDay: 12,
  });
  // Passing through is not serving.
  assertEquals(services[1], {
    lines: ["gtfs:f:route:1", "osm:r1"],
    departuresPerDay: 7,
  });
  assertEquals(services[2], {
    lines: ["gtfs:f:route:2"],
    departuresPerDay: 5,
  });
  // Only a schedule-less pattern, and none at all.
  assertEquals(services[3], { lines: ["gtfs:f:route:2"] });
  assertEquals(services[4], { lines: [] });
});

Deno.test("the fixture feed gives its stations routes and departures, OSM-only stations no schedule", async () => {
  const layer = deriveTransit(inputsWith({}), [
    await fixtureGtfs(),
    await fixtureOsm(),
  ]);
  const services = stationServices(layer.network, layer.stations.length);
  assertEquals(services.length, layer.stations.length);
  // The first station is only on an OSM line: a route, no schedule.
  assertEquals(services[0], { lines: ["osm:r31"] });
  // The others have feed trips, so they have a (small) number of departures.
  for (const s of services.slice(1)) {
    assert(s.lines.length > 0);
    assert(s.departuresPerDay! >= 0);
  }
  assert(services.some((s) => (s.departuresPerDay ?? 0) > 0));
});
