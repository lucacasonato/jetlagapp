import { expect, test } from "vitest";
import { loadTemporal } from "@jetlag/time";
import { loadRealMapFromDisk } from "@jetlag/fixtures/node";
import { distanceOrigin, featureDetails } from "./details.ts";
import { buildScene } from "./scene.ts";

await loadTemporal();
const real = await loadRealMapFromDisk();
const scene = buildScene(real.index, real.extras.layers);

test("a station names the lines that stop there, and their modes", () => {
  const served = scene.stations.features.find((f) =>
    (scene.stationLines.get(f.properties.id) ?? []).length > 0
  )!;
  const details = featureDetails(scene, {
    kind: "station",
    id: served.properties.id,
  });
  expect(details?.kind).toBe("station");
  if (details?.kind !== "station") return;
  expect(details.name).toBe(served.properties.name);
  expect(details.lines.length).toBeGreaterThan(0);
  expect(details.modes).toEqual([
    ...new Set(details.lines.map((l) => l.mode)),
  ]);
  expect(details.distance).toBeUndefined();
});

test("a place has its category and a distance from the origin given", () => {
  const museum = scene.pois.features.find((f) =>
    f.properties.category === "museum"
  )!;
  const [lon, lat] = museum.geometry.coordinates;
  const details = featureDetails(
    scene,
    { kind: "poi", id: museum.properties.id },
    { from: "zone", position: [lon, lat + 0.01] },
  );
  expect(details?.kind).toBe("poi");
  if (details?.kind !== "poi") return;
  expect(details.category).toBe("museum");
  expect(details.distance?.from).toBe("zone");
  // A hundredth of a degree of latitude is about 1.1 km.
  expect(details.distance?.metres).toBeGreaterThan(1000);
  expect(details.distance?.metres).toBeLessThan(1200);
});

test("distances are from the player, else from the hiding zone's centre", () => {
  const zone = {
    id: "z",
    variant: "revealed" as const,
    center: [7.42, 43.73] as const,
    radiusM: 500,
  };
  expect(distanceOrigin([7.4, 43.7], [zone])).toEqual({
    from: "you",
    position: [7.4, 43.7],
  });
  expect(distanceOrigin(undefined, [zone])).toEqual({
    from: "zone",
    position: [7.42, 43.73],
  });
  expect(distanceOrigin(undefined, [])).toBeUndefined();
});

test("an id the map does not have has no details", () => {
  expect(featureDetails(scene, { kind: "poi", id: "nope" })).toBeUndefined();
});
