// Helpers for the simulator's coverage report.

/** The names that were accepted at least once. */
export function intentsOf(
  accepted: Readonly<Record<string, number>>,
): string[] {
  return Object.entries(accepted).filter(([, n]) => n > 0).map(([k]) => k);
}
