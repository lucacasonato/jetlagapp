// Exact lengths for the paired unit value sets (02 §8, 05 §2.5.2).
//
// The value tables live in `@jetlag/rules` (`PairedLength`, the constants).
// This module turns one printed length into metres or integer centimetres
// without ever converting between the two systems: a metric room uses the
// metric member, an imperial room the imperial member (V2-2).

import {
  type Length,
  lengthIn,
  type PairedLength,
  type UnitSystem,
} from "@jetlag/rules";

/**
 * Exact size of each unit in tenths of a millimetre. The international foot,
 * inch and mile are defined as exact metric lengths (0.3048 m, 0.0254 m,
 * 1609.344 m), so every factor is an integer here.
 */
const TENTH_MM: Record<Length["unit"], number> = {
  in: 254,
  ft: 3048,
  mi: 16_093_440,
  cm: 100,
  m: 10_000,
  km: 10_000_000,
};

/** Metres per integer unit step: 0.1 mm. */
const TENTH_MM_PER_M = 10_000;

/**
 * Length in tenths of a millimetre, rounded to an integer. Every catalog value
 * (¼ mi = 402.336 m, 10 ft = 3.048 m, 500 m) is exact at this resolution, so
 * the rounding only removes floating point noise from the multiplication.
 */
export function lengthToTenthMm(length: Length): number {
  return Math.round(length.value * TENTH_MM[length.unit]);
}

/** Exact metres. `mi(0.25)` is 402.336, `ft(10)` is 3.048. */
export function lengthToMetres(length: Length): number {
  return lengthToTenthMm(length) / TENTH_MM_PER_M;
}

/**
 * Integer centimetres, rounded half up on the exact value. Distances are
 * compared after rounding to this resolution (02 §4.2.1).
 */
export function lengthToCm(length: Length): number {
  return Math.round(lengthToTenthMm(length) / 100);
}

/**
 * Centimetres without rounding: ¼ mi is 40233.6 cm. A threshold is compared
 * against distances that were already rounded to whole centimetres, so the
 * threshold itself must stay exact (a distance of 40234 cm is outside).
 */
export function lengthToCmExact(length: Length): number {
  return lengthToTenthMm(length) / 100;
}

/** The member of a pair for the room's unit system, in metres. */
export function pairedToMetres(
  paired: PairedLength,
  units: UnitSystem,
): number {
  return lengthToMetres(lengthIn(paired, units));
}

/** The member of a pair for the room's unit system, in integer centimetres. */
export function pairedToCm(paired: PairedLength, units: UnitSystem): number {
  return lengthToCm(lengthIn(paired, units));
}
