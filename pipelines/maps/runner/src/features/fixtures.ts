// Builders for OSM objects in tests. Made-up places around 7.42E 43.73N.
import type { Geometry, Position } from "./geometry.ts";
import type { OsmFeature, OsmType } from "./types.ts";

const PREFIX: Record<OsmType, string> = { node: "n", way: "w", relation: "r" };

function osm(
  type: OsmType,
  id: number,
  tags: Record<string, string>,
  geometry: Geometry,
): OsmFeature {
  return { ref: `osm:${PREFIX[type]}${id}`, type, id, tags, geometry };
}

export const node = (
  id: number,
  tags: Record<string, string>,
  lon: number,
  lat: number,
) => osm("node", id, tags, { type: "Point", coordinates: [lon, lat] });

/** A square area of `size` degrees with its south-west corner at `lon`, `lat`. */
export const square = (
  id: number,
  tags: Record<string, string>,
  lon: number,
  lat: number,
  size = 0.002,
  type: OsmType = "way",
) =>
  osm(type, id, tags, {
    type: "Polygon",
    coordinates: [[
      [lon, lat],
      [lon + size, lat],
      [lon + size, lat + size],
      [lon, lat + size],
      [lon, lat],
    ]],
  });

export const line = (
  id: number,
  tags: Record<string, string>,
  points: Position[],
) => osm("way", id, tags, { type: "LineString", coordinates: points });

/** A GeoJSON text sequence of OSM objects, as `osmium export` writes it (with record separators). */
export function osmSeq(features: readonly OsmFeature[]): string {
  return features.map((f) =>
    "\x1e" + JSON.stringify({
      type: "Feature",
      geometry: f.geometry,
      properties: { "@type": f.type, "@id": f.id, ...f.tags },
    })
  ).join("\n") + "\n";
}

/** A boundary relation square, for the admin export. */
export function boundary(
  id: number,
  level: number,
  name: string,
  lon: number,
  lat: number,
  size: number,
  extra: Record<string, string> = {},
): OsmFeature {
  return square(
    id,
    {
      boundary: "administrative",
      admin_level: String(level),
      name,
      ...extra,
    },
    lon,
    lat,
    size,
    "relation",
  );
}
