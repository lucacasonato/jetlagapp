// Reference distances for checking the hand-written golden expectations.
//
// This is NOT the answer engine. `@jetlag/geo` uses GeographicLib (02 §4.2.1).
// This file uses Vincenty's inverse formula, which is independent of it, and
// is only used by the golden self-checks to confirm that the distances quoted
// in the expectations are right. It must never be imported by library code.
import type { PointE7 } from "./types.ts";

const A = 6378137;
const F = 1 / 298.257223563;
const B = (1 - F) * A;

/** Centimetres per 1e-7 degree of longitude along the equator (a * pi / 180 * 1e-7). */
export const EQUATOR_CM_PER_E7 = (A * Math.PI) / 180 * 1e-7 * 100;

/**
 * Exact distance between two points on the equator, in whole centimetres.
 * The equator is a geodesic, so the distance is `a * dLon`, no iteration.
 */
export function equatorDistanceCm(lonE7a: number, lonE7b: number): number {
  return Math.round(Math.abs(lonE7a - lonE7b) * EQUATOR_CM_PER_E7);
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Geodesic distance in metres (Vincenty inverse, error < 0.1 mm here). */
export function vincentyM(a: PointE7, b: PointE7): number {
  const lat1 = rad(a[1] / 1e7);
  const lat2 = rad(b[1] / 1e7);
  const L = rad((b[0] - a[0]) / 1e7);
  if (L === 0 && lat1 === lat2) return 0;
  const U1 = Math.atan((1 - F) * Math.tan(lat1));
  const U2 = Math.atan((1 - F) * Math.tan(lat2));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;
  for (let i = 0; i < 200; i++) {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    sinSigma = Math.hypot(
      cosU2 * sinLambda,
      cosU1 * sinU2 - sinU1 * cosU2 * cosLambda,
    );
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha === 0
      ? 0
      : cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha;
    const C = (F / 16) * cosSqAlpha * (4 + F * (4 - 3 * cosSqAlpha));
    const next = L +
      (1 - C) * F * sinAlpha *
        (sigma +
          C * sinSigma *
            (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    const done = Math.abs(next - lambda) < 1e-14;
    lambda = next;
    if (done) break;
  }
  const uSq = (cosSqAlpha * (A * A - B * B)) / (B * B);
  const kA = 1 +
    (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const kB = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma = kB * sinSigma *
    (cos2SigmaM +
      (kB / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (kB / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) *
            (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  return B * kA * (sigma - deltaSigma);
}
