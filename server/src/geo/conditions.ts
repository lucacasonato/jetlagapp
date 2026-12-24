// The rules package's `CurseConditionPort` on the geo engine (RULES-09,
// RULES-11b, RULES-11c; 02 §5.5).
//
// `evaluate` checks the casting conditions of a card on the hider's and the
// seekers' fixes as the location store has them at the cast. `constraint`
// judges one next-question constraint against the fix the seekers ask from
// (Rewind, Grass-Toucher, Blind Wanderer, Freewheeler, Plagued Word).
// `seekerCentroid` is where Blind Wanderer measures from.
//
// The conditions go to the replay log through the engine. The constraints do
// not: the log's `kind` column only holds answers and conditions, and a
// refused ask is not something the hider's score depends on.
import {
  classifyTransit,
  type ConditionResult,
  type CurseContext,
  type Fix,
  geodesicDistanceCm,
  hasStreetLayer,
  latestUsableSample,
  lengthToCmExact,
  nearestNamedStreet,
  type SeekerTrack,
} from "@jetlag/geo";
import {
  type AskConstraintOutcome,
  type AskConstraintRequest,
  type CardDef,
  type CurseConditionPort,
  type CurseConditionRequest,
  type CurseConditionResult,
  type GeoPoint,
  lengthIn,
  type PairedLength,
  type PairedLengthBySize,
  type Size,
  type UnitSystem,
} from "@jetlag/rules";
import type { Logger } from "../log.ts";
import type { GeoMap } from "./maps.ts";

const cmp = Temporal.Instant.compare;

/**
 * Rewind: the ask must come from where the last question was, give or take
 * the larger of this and the fix accuracy (01 §10 E-10). A pin placed by hand
 * has no accuracy, so it gets this alone.
 */
export const REWIND_TOLERANCE_M = 25;

const REWIND = "rewind_ask_from_last_place";
const GRASS_TOUCHER = "grass_toucher_far_from_named_street";
const BLIND_WANDERER = "ask_far_from_cast_location";
const FREEWHEELER = "ask_on_moving_transit";
const AREA_BAN = "question_area_ban";

/** What the port reads from the game around it. */
export interface ConditionSource {
  readonly map: GeoMap;
  readonly gameId: string;
  readonly logger: Logger | undefined;
  /** The seekers' tracks now. */
  seekers(): readonly SeekerTrack[];
  /** The hider anchor's latest fix, or `null`. */
  hider(): Fix | null;
  /** The engine's logged evaluation of a card's conditions. */
  evaluate(card: CardDef, ctx: CurseContext): ConditionResult[];
}

const point = (p: { lat: number; lon: number }) => ({
  lat: p.lat,
  lon: p.lon,
});

/** The exact length in cm of a catalog distance, by size if it has one. */
function thresholdCm(
  value: PairedLengthBySize | PairedLength,
  size: Size,
  units: UnitSystem,
): number {
  const paired: PairedLength = "S" in value ? value[size] : value;
  return lengthToCmExact(lengthIn(paired, units));
}

const asserted = (reason: string): AskConstraintOutcome => ({
  check: "asserted",
  reason,
});

/** The seekers' fixes that are usable at `now`, in track order. */
function usableFixes(
  tracks: readonly SeekerTrack[],
  now: Temporal.Instant,
): { lat: number; lon: number }[] {
  const out: { lat: number; lon: number }[] = [];
  for (const track of tracks) {
    const s = latestUsableSample(track, now);
    if (s !== null) out.push({ lat: s.lat, lon: s.lon });
  }
  return out;
}

/** The mean position on the sphere, so the antimeridian is no special case. */
export function centroidOf(
  points: readonly { lat: number; lon: number }[],
): GeoPoint | null {
  if (points.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    const lat = p.lat * Math.PI / 180;
    const lon = p.lon * Math.PI / 180;
    x += Math.cos(lat) * Math.cos(lon);
    y += Math.cos(lat) * Math.sin(lon);
    z += Math.sin(lat);
  }
  const norm = Math.hypot(x, y, z);
  // Points that cancel out have no centroid.
  if (norm < 1e-9) return null;
  return {
    lat: Math.asin(z / norm) * 180 / Math.PI,
    lon: Math.atan2(y, x) * 180 / Math.PI,
  };
}

export class EngineCurseConditions implements CurseConditionPort {
  readonly #src: ConditionSource;

  constructor(source: ConditionSource) {
    this.#src = source;
  }

  evaluate(request: CurseConditionRequest): readonly CurseConditionResult[] {
    const ctx: CurseContext = {
      units: request.units,
      size: request.size,
      now: request.now,
      hider: this.#src.hider(),
      seekers: this.#src.seekers(),
      ...(request.zone === undefined ? {} : { zone: request.zone }),
      ...(request.destination === undefined
        ? {}
        : { destination: point(request.destination) }),
      ...(request.pattern === undefined ? {} : { pattern: request.pattern }),
    };
    return this.#src.evaluate(request.card, ctx);
  }

  seekerCentroid(now: Temporal.Instant): GeoPoint | null {
    return centroidOf(usableFixes(this.#src.seekers(), now));
  }

  constraint(request: AskConstraintRequest): AskConstraintOutcome {
    const out = this.#judge(request);
    this.#src.logger?.debug("geo.computed", {
      gameId: this.#src.gameId,
      kind: "constraint",
      subject: request.constraint,
      mapVersionId: this.#src.map.mapVersionId,
      status: out.check === "computed" ? out.pass ? "pass" : "fail" : out.check,
    });
    return out;
  }

  #judge(request: AskConstraintRequest): AskConstraintOutcome {
    const { card, size, units } = request;
    const ask = point(request.askFix);
    switch (request.constraint) {
      case REWIND: {
        if (request.reference === null) return asserted("missing_input");
        const d = geodesicDistanceCm(ask, request.reference);
        // The fix is as good as its accuracy; a pin placed by hand has none.
        const slack = Math.max(
          REWIND_TOLERANCE_M,
          request.manual ? 0 : request.askFix.accuracyM,
        ) * 100;
        return {
          check: "computed",
          pass: d <= slack,
          facts: { distanceCm: d, thresholdCm: slack },
        };
      }

      case GRASS_TOUCHER: {
        const cost = card.costs.find((c) =>
          c.type === "condition" && c.id === "hider_far_from_named_street"
        );
        const min = cost?.type === "condition"
          ? cost.params?.minDistance
          : undefined;
        if (min === undefined) return asserted("missing_input");
        const map = this.#src.map.map;
        if (!hasStreetLayer(map)) return asserted("layer_unavailable");
        const limit = thresholdCm(min, size, units);
        const hit = nearestNamedStreet(map, ask);
        // No named street at all: the ask is far from all of them.
        const d = hit === null ? null : hit.distanceCm;
        return {
          check: "computed",
          pass: d === null || d >= limit,
          facts: {
            thresholdCm: limit,
            distanceCm: d,
            streetId: hit?.id ?? null,
          },
        };
      }

      case BLIND_WANDERER: {
        const min = card.params?.["askDistance"] as
          | PairedLengthBySize
          | undefined;
        if (min === undefined || request.reference === null) {
          return asserted("missing_input");
        }
        const limit = thresholdCm(min, size, units);
        const d = geodesicDistanceCm(ask, request.reference);
        return {
          check: "computed",
          pass: d >= limit,
          facts: { thresholdCm: limit, distanceCm: d },
        };
      }

      case FREEWHEELER:
        return {
          check: "classifier",
          hint: this.#movingHint(request.now),
        };

      case AREA_BAN: {
        const ban = card.effects.find((e) => e.type === "question_area_ban");
        if (ban?.type !== "question_area_ban" || request.reference === null) {
          return asserted("missing_input");
        }
        const radius = thresholdCm(ban.radius, size, units);
        const d = geodesicDistanceCm(ask, request.reference);
        // Inside the circle is banned; its edge counts as inside.
        return {
          check: "computed",
          pass: d > radius,
          facts: { thresholdCm: radius, distanceCm: d },
        };
      }

      default:
        return asserted("unsupported");
    }
  }

  /**
   * On moving transit when every seeker the classifier can judge is on
   * transit; off it when none is; otherwise the seekers must say.
   */
  #movingHint(now: Temporal.Instant): "off_transit" | "on_transit" | "unknown" {
    const map = this.#src.map.map;
    let known = 0;
    let moving = 0;
    for (const track of this.#src.seekers()) {
      if (latestUsableSample(track, now) === null) continue;
      const samples = track.samples.filter((s) => cmp(s.fixAt, now) <= 0);
      const c = classifyTransit(map, samples);
      if (c.state === "unknown") continue;
      known++;
      if (c.state === "on_transit") moving++;
    }
    if (known === 0) return "unknown";
    if (moving === known) return "on_transit";
    return moving === 0 ? "off_transit" : "unknown";
  }
}
