// The scale bar of a map (04 §5.7): which round length the bar stands for at
// the current zoom and latitude. The label is written by the shared distance
// formatter, so it follows the game's (or the viewer's) units.

import type { UnitSystem } from "@jetlag/rules";

/** The widest the bar may be, in CSS pixels. */
export const SCALE_BAR_MAX_PX = 96;

/** MapLibre's world is 512 px wide at zoom 0. */
const WORLD_PX = 512;
const EQUATOR_M = 40_075_016.686;
const METRES_PER_FOOT = 0.3048;
const METRES_PER_MILE = 1609.344;

/** A length to draw: a number of a unit. The distance formatter takes it. */
export interface ScaleLength {
  readonly unit: "m" | "km" | "ft" | "mi";
  readonly value: number;
}

export interface ScaleBar {
  readonly length: ScaleLength;
  /** Width of the bar in CSS pixels, at most `SCALE_BAR_MAX_PX`. */
  readonly width: number;
}

const of = (
  unit: ScaleLength["unit"],
  values: readonly number[],
): ScaleLength[] => values.map((value) => ({ unit, value }));

/** The round steps (1, 2, 5, 10 …) in ascending order of length. */
const METRIC: readonly ScaleLength[] = [
  ...of("m", [1, 2, 5, 10, 20, 50, 100, 200, 500]),
  ...of("km", [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]),
];
const IMPERIAL: readonly ScaleLength[] = [
  ...of("ft", [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]),
  ...of("mi", [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 3000]),
];

export function scaleMetres(length: ScaleLength): number {
  switch (length.unit) {
    case "m":
      return length.value;
    case "km":
      return length.value * 1000;
    case "ft":
      return length.value * METRES_PER_FOOT;
    case "mi":
      return length.value * METRES_PER_MILE;
  }
}

/** Metres on the ground that one CSS pixel covers, at a latitude and zoom. */
export function metresPerPixel(latitude: number, zoom: number): number {
  const lat = Math.max(-85, Math.min(85, latitude));
  return (EQUATOR_M * Math.cos((lat * Math.PI) / 180)) / (WORLD_PX * 2 ** zoom);
}

/** The longest round step that fits `maxPx` pixels at that scale. */
export function scaleBar(
  metresPerPx: number,
  units: UnitSystem,
  maxPx: number = SCALE_BAR_MAX_PX,
): ScaleBar {
  const steps = units === "metric" ? METRIC : IMPERIAL;
  let best = steps[0] as ScaleLength;
  for (const step of steps) {
    if (scaleMetres(step) / metresPerPx > maxPx) break;
    best = step;
  }
  return {
    length: best,
    width: Math.max(1, Math.round(scaleMetres(best) / metresPerPx)),
  };
}
