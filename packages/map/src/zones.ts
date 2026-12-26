// Hiding zones as GL features (02 §3.1, 04 §5.7 `ZoneCircle`). The caller
// passes only the zones the viewer may see: `own` and `preview` exist on the
// hider's client only (D6), `revealed` after a Move or the end of the run.

import { circlePolygon, northOf } from "./geometry.ts";
import type { HiderPrivate } from "./private.ts";
import type {
  FeatureCollection,
  PointGeometry,
  PolygonGeometry,
  Position,
} from "./scene.ts";

export const ZONE_VARIANTS = ["own", "revealed", "preview"] as const;
export type ZoneVariant = (typeof ZONE_VARIANTS)[number];

interface ZoneShape {
  readonly id: string;
  readonly center: Position;
  readonly radiusM: number;
}

/** A zone everyone may see: the original station after a Move or at the end. */
export interface RevealedZone extends ZoneShape {
  readonly variant: "revealed";
}

/** The hider's own zone or a tentative one. Hider client only. */
export interface HiderZone extends ZoneShape {
  readonly variant: "own" | "preview";
}

/** What `zoneData` takes: private zones only through `hiderPrivate`. */
export type ZoneInput = RevealedZone | HiderPrivate<HiderZone>;

export interface ZoneProps {
  readonly id: string;
  readonly variant: ZoneVariant;
  readonly layerId: string;
  readonly label: string;
}

export interface ZoneData {
  readonly areas: FeatureCollection<PolygonGeometry, ZoneProps>;
  readonly labels: FeatureCollection<PointGeometry, ZoneProps>;
}

const LAYER_OF: Readonly<Record<ZoneVariant, string>> = {
  own: "hider:zone",
  revealed: "revealed",
  preview: "hider:candidates",
};

export function zoneLayerId(variant: ZoneVariant): string {
  return LAYER_OF[variant];
}

/**
 * `labelOf` writes the radius for the game's units (from the message
 * catalog); it is called once per zone.
 */
export function zoneData(
  zones: readonly ZoneInput[],
  labelOf: (zone: ZoneInput) => string,
): ZoneData {
  const labels = zones.map(labelOf);
  const areas = zones.map((z, i) => ({
    type: "Feature" as const,
    id: z.id,
    geometry: circlePolygon(z.center, z.radiusM),
    properties: {
      id: z.id,
      variant: z.variant,
      layerId: zoneLayerId(z.variant),
      label: labels[i]!,
    },
  }));
  const points = zones.map((z, i) => ({
    type: "Feature" as const,
    id: z.id,
    geometry: {
      type: "Point" as const,
      coordinates: northOf(z.center, z.radiusM),
    },
    properties: {
      id: z.id,
      variant: z.variant,
      layerId: zoneLayerId(z.variant),
      label: labels[i]!,
    },
  }));
  return {
    areas: { type: "FeatureCollection", features: areas },
    labels: { type: "FeatureCollection", features: points },
  };
}
