// The in-zone classifier (02 §5.3, §5.4).

import { lengthIn, type UnitSystem } from "@jetlag/rules";
import { geodesicDistanceCm } from "../geodesic.ts";
import { lengthToCmExact } from "../units.ts";
import type { ZoneClassification, ZoneSpec } from "./types.ts";

/** The yellow "near edge" banner uses at least this margin (02 §5.3). */
export const ZONE_EDGE_MIN_MARGIN_M = 25;

/**
 * The zone radius in centimetres, exact: the room's unit member of the base
 * radius times the factor. ¼ mi is 40233.6 cm, so the value can be fractional.
 */
export function zoneRadiusCm(zone: ZoneSpec, units: UnitSystem): number {
  return lengthToCmExact(lengthIn(zone.baseRadius, units)) * zone.radiusFactor;
}

/**
 * Whether a point is inside the zone: `dist(point, center) <= r`, compared
 * after rounding the distance to whole centimetres (02 §4.2.1, §5.4). The
 * edge is inside. `near_edge` (yellow banner) is `dist > r - max(accuracy,
 * 25 m)` while still inside; beyond `r` the state is `outside` (red banner).
 */
export function classifyInZone(
  zone: ZoneSpec,
  units: UnitSystem,
  point: { lat: number; lon: number },
  accuracyM = 0,
): ZoneClassification {
  const radiusCm = zoneRadiusCm(zone, units);
  const distanceCm = geodesicDistanceCm(point, zone.center);
  const inside = distanceCm <= radiusCm;
  const marginCm = Math.max(accuracyM, ZONE_EDGE_MIN_MARGIN_M) * 100;
  const state = !inside
    ? "outside"
    : distanceCm > radiusCm - marginCm
    ? "near_edge"
    : "inside";
  return { state, distanceCm, radiusCm, inside };
}
