import type { ThemeContext } from "../context/theme.ts";

/** Whether motion is reduced, by the theme setting or the system's. */
export function prefersReducedMotion(
  theme: Pick<ThemeContext, "motion"> | undefined,
): boolean {
  const motion = theme?.motion ?? "system";
  if (motion === "reduced") return true;
  if (motion === "full") return false;
  return typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
}
