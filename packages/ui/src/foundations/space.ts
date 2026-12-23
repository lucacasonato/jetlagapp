// Spacing steps (04 §2.4). Each one is the suffix of a `--wp-space-*` token,
// so layout props take a step name and never a number.

export const SPACES = [
  "0",
  "050",
  "100",
  "200",
  "300",
  "400",
  "500",
  "600",
  "800",
  "1000",
  "1200",
  "1600",
] as const;

export type Space = (typeof SPACES)[number];

/** The CSS value for a spacing step, or `undefined` when none is given. */
export function spaceVar(space: Space | undefined): string | undefined {
  return space === undefined ? undefined : `var(--wp-space-${space})`;
}
