import { z } from "zod";
import type { LayerFileKey } from "./keys.ts";

// Layer files (02 §2.5): exact geometry per line/area layer as FlatGeobuf, one
// file per layer per map version, read by bbox. This module only defines what a
// file must contain. Reading and writing FlatGeobuf is not part of the format
// package.

/** Header facts every layer file must have. */
export const LAYER_FILE_REQUIREMENTS = {
  /** FlatGeobuf with a packed R-tree, so bbox reads work over HTTP Range. */
  container: "flatgeobuf",
  hasSpatialIndex: true,
  crs: "EPSG:4326",
  /** Coordinates quantised to 1e-6 degrees, geometry simplified to 1 m. */
  coordScale: 1_000_000,
  simplifyM: 1,
} as const;

const base = { id: z.string().min(1).max(80) };

const NamedProps = z.object({ ...base, name: z.string().min(1).optional() });
const DivisionProps = z.object({
  ...base,
  name: z.string().min(1),
  level: z.int().min(1).max(4),
});
const MetroProps = z.object({
  ...base,
  /** Id of the line in the bundle's line table. */
  lineId: z.string().min(1),
  name: z.string().min(1).optional(),
});

export type LayerGeometryType = "MultiLineString" | "MultiPolygon";

export const LAYER_FILE_SPECS: Record<
  LayerFileKey,
  {
    geometry: LayerGeometryType;
    properties: z.ZodType<Record<string, unknown>>;
  }
> = {
  coastline: { geometry: "MultiLineString", properties: NamedProps },
  international_border: { geometry: "MultiLineString", properties: NamedProps },
  admin_border_1: { geometry: "MultiLineString", properties: NamedProps },
  admin_border_2: { geometry: "MultiLineString", properties: NamedProps },
  admin_division_1: { geometry: "MultiPolygon", properties: DivisionProps },
  admin_division_2: { geometry: "MultiPolygon", properties: DivisionProps },
  admin_division_3: { geometry: "MultiPolygon", properties: DivisionProps },
  admin_division_4: { geometry: "MultiPolygon", properties: DivisionProps },
  landmass: { geometry: "MultiPolygon", properties: NamedProps },
  high_speed_line: { geometry: "MultiLineString", properties: NamedProps },
  body_of_water: { geometry: "MultiPolygon", properties: NamedProps },
  metro_line: { geometry: "MultiLineString", properties: MetroProps },
  world_countries: { geometry: "MultiPolygon", properties: NamedProps },
};

/** Street graph file (`streets.fgb`): named ways clipped to border + buffer. */
export const STREET_FILE_SPEC = {
  geometry: "MultiLineString",
  properties: z.object({
    ...base,
    /** Curated name. Unnamed ways have none. */
    name: z.string().min(1).optional(),
    highway: z.string().min(1),
  }),
} as const;

/** Check a decoded feature's properties against its layer's spec. */
export function validateLayerProperties(
  layer: LayerFileKey,
  properties: unknown,
) {
  return LAYER_FILE_SPECS[layer].properties.safeParse(properties);
}
