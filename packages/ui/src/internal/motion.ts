import type { MotionPreference } from "../context/theme.ts";

/**
 * Whether movement should be skipped. `system` follows the operating system's
 * reduced-motion setting (04 §4.4). For animations that are driven from script
 * and cannot use the duration tokens.
 */
export function reducedMotion(motion: MotionPreference): boolean {
  if (motion === "reduced") return true;
  if (motion === "full") return false;
  return typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
}
