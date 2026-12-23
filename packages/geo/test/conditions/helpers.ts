// Builders for the condition fixtures.
import type { Size, UnitSystem } from "@jetlag/rules";
import type { Fix } from "../../src/fix.ts";
import { GEODESIC_MASK, WGS84 } from "../../src/geodesic.ts";
import type {
  ConditionOutcome,
  CurseContext,
  SeekerTrack,
  TrailSample,
} from "../../src/conditions/index.ts";

/** The check instant of every case. */
export const NOW = Temporal.Instant.from("2026-12-22T18:11:03Z");

export type P = { lon: number; lat: number };

/** A point on the equator, `lonE7` units of 1e-7 degree east of Greenwich. */
export const eq = (lonE7: number): P => ({ lon: lonE7 / 1e7, lat: 0 });

/**
 * The point `metres` from `from` along the geodesic that leaves it at
 * `azimuth` degrees (0 north, 90 east). Azimuth 90 from a point of a meridian
 * is perpendicular to it, so the result is exactly `metres` from the meridian.
 */
export function direct(from: P, azimuth: number, metres: number): P {
  const r = WGS84.Direct(
    from.lat,
    from.lon,
    azimuth,
    metres,
    GEODESIC_MASK.position,
  );
  return { lon: r.lon2!, lat: r.lat2! };
}

export function fixAt(
  p: P,
  o: { accuracyM?: number; ageS?: number } = {},
): Fix {
  return {
    lon: p.lon,
    lat: p.lat,
    accuracyM: o.accuracyM ?? 5,
    fixAt: NOW.subtract({ seconds: o.ageS ?? 5 }),
  };
}

export function sampleAt(
  p: P,
  ageS: number,
  o: Partial<TrailSample> = {},
): TrailSample {
  return {
    lon: p.lon,
    lat: p.lat,
    accuracyM: 5,
    fixAt: NOW.subtract({ seconds: ageS }),
    ...o,
  };
}

/** A seeker with one fix. */
export function one(
  id: string,
  p: P,
  o: { accuracyM?: number; ageS?: number } = {},
): SeekerTrack {
  const f = fixAt(p, o);
  return { id, samples: [f] };
}

/**
 * Samples every `stepS` seconds from `fromAgeS` down to `toAgeS` (ages before
 * `NOW`), moving from `start` along `azimuth` at `speedMps`.
 */
export function walk(
  start: P,
  azimuth: number,
  speedMps: number,
  fromAgeS: number,
  toAgeS: number,
  stepS: number,
  extra: Partial<TrailSample> = {},
): TrailSample[] {
  const out: TrailSample[] = [];
  for (let age = fromAgeS; age >= toAgeS; age -= stepS) {
    out.push(
      sampleAt(direct(start, azimuth, speedMps * (fromAgeS - age)), age, extra),
    );
  }
  return out;
}

export function ctx(o: {
  units: UnitSystem;
  size?: Size;
  hider?: Fix | null;
  seekers?: readonly SeekerTrack[];
  zone?: CurseContext["zone"];
  destination?: CurseContext["destination"];
  pattern?: number;
}): CurseContext {
  return {
    units: o.units,
    size: o.size ?? "M",
    now: NOW,
    hider: o.hider ?? null,
    seekers: o.seekers ?? [],
    ...(o.zone === undefined ? {} : { zone: o.zone }),
    ...(o.destination === undefined ? {} : { destination: o.destination }),
    ...(o.pattern === undefined ? {} : { pattern: o.pattern }),
  };
}

/** A short, comparable form of an outcome. */
export function summary(o: ConditionOutcome): Record<string, unknown> {
  switch (o.check) {
    case "computed":
      return {
        check: o.check,
        pass: o.pass,
        cm: o.seekers.map((s) => s.distanceCm),
      };
    case "partial":
      return {
        check: o.check,
        pass: o.pass,
        cm: o.seekers.map((s) => s.distanceCm),
        missing: o.missing,
      };
    case "classifier":
      return { check: o.check, hint: o.hint, missing: o.missing };
    case "asserted":
      return {
        check: o.check,
        reason: o.reason,
        ...(o.suggestedPatterns === undefined
          ? {}
          : { suggested: o.suggestedPatterns }),
      };
  }
}
