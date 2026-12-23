// Sizes, unit systems and paired values (01 §0.1).

export type Size = "S" | "M" | "L";
export const SIZES: readonly Size[] = ["S", "M", "L"];

export type UnitSystem = "imperial" | "metric";

/** A value that differs per game size. */
export type BySize<T> = { readonly S: T; readonly M: T; readonly L: T };

export type ImperialLength = {
  readonly unit: "ft" | "mi" | "in";
  readonly value: number;
};
export type MetricLength = {
  readonly unit: "m" | "km" | "cm";
  readonly value: number;
};

/** A length in the unit system it was printed in. Never converted. */
export type Length = ImperialLength | MetricLength;

/**
 * The rules print imperial and metric values that are NOT exact conversions
 * (radar 1/4 mi vs 500 m). The room's unit system selects which member is
 * used, for display and for every computation (V2-2).
 */
export type PairedLength = {
  readonly imperial: ImperialLength;
  readonly metric: MetricLength;
};
export type PairedLengthBySize = BySize<PairedLength>;

export type ImperialSpeed = { readonly unit: "mph"; readonly value: number };
export type MetricSpeed = { readonly unit: "km/h"; readonly value: number };

/**
 * A speed printed in both unit systems (high-speed rail, 155 mph and 250
 * km/h). Like `PairedLength`, the members are not conversions of each other.
 */
export type PairedSpeed = {
  readonly imperial: ImperialSpeed;
  readonly metric: MetricSpeed;
};

/** Catalog durations are exact-time Temporal durations (01 §0.5). */
export type DurationBySize = BySize<Temporal.Duration>;

export const ft = (value: number): ImperialLength => ({ unit: "ft", value });
export const mi = (value: number): ImperialLength => ({ unit: "mi", value });
export const inch = (value: number): ImperialLength => ({ unit: "in", value });
export const m = (value: number): MetricLength => ({ unit: "m", value });
export const km = (value: number): MetricLength => ({ unit: "km", value });
export const cm = (value: number): MetricLength => ({ unit: "cm", value });

/** The member of a pair for a unit system. There is no conversion. */
export function lengthIn(
  paired: PairedLength,
  units: UnitSystem,
): ImperialLength | MetricLength {
  return units === "imperial" ? paired.imperial : paired.metric;
}

export const mph = (value: number): ImperialSpeed => ({ unit: "mph", value });
export const kmh = (value: number): MetricSpeed => ({ unit: "km/h", value });

/** The member of a speed pair for a unit system. There is no conversion. */
export function speedIn(
  paired: PairedSpeed,
  units: UnitSystem,
): ImperialSpeed | MetricSpeed {
  return units === "imperial" ? paired.imperial : paired.metric;
}

/** The value for a size. */
export function forSize<T>(table: BySize<T>, size: Size): T {
  return table[size];
}
