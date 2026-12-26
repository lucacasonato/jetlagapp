// Small display geometry. Game distances (answers, conditions, elimination)
// go through `@jetlag/geo`'s geodesic code; this only draws circles.

import type {
  FeatureCollection,
  MultiPolygonGeometry,
  PolygonGeometry,
  Position,
} from "./scene.ts";

const EARTH_RADIUS_M = 6_371_008.8;

/**
 * A circle of `radiusM` metres around a point, as a closed ring of `steps`
 * segments (spherical, good to well under a pixel for radii up to a few
 * kilometres at the zoom levels where a circle that size is on screen).
 */
export function circlePolygon(
  center: Position,
  radiusM: number,
  steps = 64,
): PolygonGeometry {
  const [lon, lat] = center;
  const latR = lat * Math.PI / 180;
  const lonR = lon * Math.PI / 180;
  const d = radiusM / EARTH_RADIUS_M;
  const ring: Position[] = [];
  for (let i = 0; i < steps; i++) {
    const bearing = 2 * Math.PI * i / steps;
    const lat2 = Math.asin(
      Math.sin(latR) * Math.cos(d) +
        Math.cos(latR) * Math.sin(d) * Math.cos(bearing),
    );
    const lon2 = lonR + Math.atan2(
      Math.sin(bearing) * Math.sin(d) * Math.cos(latR),
      Math.cos(d) - Math.sin(latR) * Math.sin(lat2),
    );
    ring.push([lon2 * 180 / Math.PI, lat2 * 180 / Math.PI]);
  }
  ring.push(ring[0]!);
  return { type: "Polygon", coordinates: [ring] };
}

/** The point on the circle straight north of the centre, for a radius label. */
export function northOf(center: Position, radiusM: number): Position {
  const [lon, lat] = center;
  return [lon, lat + (radiusM / EARTH_RADIUS_M) * 180 / Math.PI];
}

/** `[west, south, east, north]` around a point, `radiusM` out. */
export function boundsAround(
  center: Position,
  radiusM: number,
): readonly [number, number, number, number] {
  const [lon, lat] = center;
  const dLat = (radiusM / EARTH_RADIUS_M) * 180 / Math.PI;
  const dLon = dLat / Math.max(0.01, Math.cos(lat * Math.PI / 180));
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

/**
 * The ground outside the game border, as one polygon with the border's outer
 * rings as holes. It is what the surface dims (04 §2.2.7).
 */
export function outsideMask(
  border: FeatureCollection<MultiPolygonGeometry, unknown>,
): FeatureCollection<PolygonGeometry, Record<string, never>> {
  const world: Position[] = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  const holes: Position[][] = [];
  for (const feature of border.features) {
    for (const polygon of feature.geometry.coordinates) {
      const outer = polygon[0];
      if (outer !== undefined) holes.push([...outer]);
    }
  }
  return {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [world, ...holes] },
      properties: {},
    }],
  };
}
