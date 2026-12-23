import type { HiderFix, PointE7, SeekerFix } from "../types.ts";

/** The Send instant for every case. */
export const NOW = "2026-12-22T18:11:03Z";

/** (x, y) in mdeg (1/1000 degree, see map.ts) to `[lonE7, latE7]`. 1 mdeg = 10000 units. */
export const mdeg = (x: number, y: number): PointE7 => [
  Math.round(x * 10_000),
  Math.round(y * 10_000),
];

/** A point on the equator, `lonE7` units east of the prime meridian. */
export const eq = (lonE7: number): PointE7 => [lonE7, 0];

/** A fresh, accurate hider fix unless told otherwise. */
export function hider(
  at: PointE7,
  o: { accuracyM?: number; age?: string } = {},
): HiderFix {
  return { at, accuracyM: o.accuracyM ?? 5, age: o.age ?? "PT5S" };
}

export function seeker(at: PointE7, accuracyM = 5): SeekerFix {
  return { at, accuracyM };
}

/** The common input fields. */
export function common(
  units: "metric" | "imperial",
  h: HiderFix | null,
) {
  return { units, now: NOW, hider: h };
}
