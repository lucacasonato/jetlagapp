// A small `GeoPort` for the question fixtures (RULES-06): every layer exists,
// every feature exists, and answers come from straight-line distances. It is
// not the geo engine. It only lets a scripted game ask and answer questions.
import {
  type ComputedAnswer,
  type GeoAnswerInput,
  type GeoAnswerResult,
  type GeoPoint,
  type GeoPort,
  getQuestion,
  isFixUsable,
  type Length,
} from "@jetlag/rules";

const EARTH_RADIUS_METERS = 6_371_000;

function metresBetween(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

const UNIT_METRES = {
  m: 1,
  km: 1000,
  cm: 0.01,
  ft: 0.3048,
  mi: 1609.344,
  in: 0.0254,
} as const;

const metresOf = (length: Length): number =>
  UNIT_METRES[length.unit] * length.value;

function answerOf(input: GeoAnswerInput): ComputedAnswer {
  const def = getQuestion(input.question);
  const hider = input.hider!;
  switch (def.computation?.kind) {
    case "radar": {
      const printed = def.param !== undefined && !("kind" in def.param)
        ? input.units === "metric" ? def.param.metric : def.param.imperial
        : undefined;
      const radius = input.customRadius ?? printed;
      const limit = radius === undefined ? 0 : metresOf(radius);
      return {
        kind: metresBetween(hider, input.anchor) <= limit ? "yes" : "no",
      };
    }
    case "thermometer": {
      const t = input.thermometer!;
      return {
        kind: metresBetween(t.end, hider) < metresBetween(t.start, hider)
          ? "hotter"
          : "colder",
      };
    }
    case "measuring_distance":
    case "measuring_elevation":
      return { kind: "closer" };
    case "tentacle":
      return { kind: "place", featureId: "fixture-feature" };
    default:
      return { kind: "yes" };
  }
}

/** A geo port over straight-line distances. */
export function fixtureGeoPort(): GeoPort {
  return {
    layerAvailable: () => true,
    hasFeature: () => true,
    pinsFarEnough: (start, end, distance) =>
      metresBetween(start, end) >= metresOf(distance),
    seekerSideFacts: () => ({}),
    seekersTransit: () => ({ onMovingTransit: false, routePattern: null }),
    computeAnswer(input): GeoAnswerResult {
      if (input.hider === null) {
        return { status: "location_unavailable", reason: "missing" };
      }
      if (!isFixUsable(input.hider, input.now)) {
        return { status: "location_unavailable", reason: "stale" };
      }
      return {
        status: "answer",
        answer: answerOf(input),
        borderline: false,
        // Hider-derived: it must never reach a seeker's view.
        trace: { distanceM: metresBetween(input.hider, input.anchor) },
        basis: {
          fixAt: input.hider.fixAt,
          accuracyM: input.hider.accuracyM,
        },
      };
    },
  };
}
