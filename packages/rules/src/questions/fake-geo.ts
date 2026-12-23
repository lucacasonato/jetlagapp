// A fake `GeoPort` for scenario tests. Planar maths on a small area, answers
// that can be forced per question, and a log of the computation inputs.
import { getQuestion } from "../catalog/questions.ts";
import type { MapLayerId } from "../catalog/map-layers.ts";
import type { Length } from "../units.ts";
import type { GeoPoint } from "../run/state.ts";
import type { GeoAnswerInput, GeoAnswerResult, GeoPort } from "./ports.ts";
import { isFixUsable } from "./rules.ts";
import type { ComputedAnswer, GeoFix, TransitState } from "./state.ts";

const M_PER_LAT = 111_000;
const M_PER_LON = 76_000;

export const distanceMeters = (a: GeoPoint, b: GeoPoint): number =>
  Math.hypot((a.lat - b.lat) * M_PER_LAT, (a.lon - b.lon) * M_PER_LON);

const UNIT_METERS = {
  m: 1,
  km: 1000,
  cm: 0.01,
  ft: 0.3048,
  mi: 1609.344,
  in: 0.0254,
} as const;

export const lengthMeters = (l: Length): number =>
  UNIT_METERS[l.unit] * l.value;

export class FakeGeo implements GeoPort {
  /** Layers that the map does not have. */
  readonly missingLayers = new Set<MapLayerId>();
  readonly features = new Map<string, Set<string>>();
  transit: TransitState = { onMovingTransit: false, routePattern: null };
  /** Answers by question id, instead of the default maths. */
  readonly forced = new Map<string, ComputedAnswer>();
  readonly calls: GeoAnswerInput[] = [];

  layerAvailable(layer: MapLayerId): boolean {
    return !this.missingLayers.has(layer);
  }

  hasFeature(layer: MapLayerId, featureId: string): boolean {
    return this.features.get(layer)?.has(featureId) ?? false;
  }

  pinsFarEnough(start: GeoPoint, end: GeoPoint, distance: Length): boolean {
    return distanceMeters(start, end) >= lengthMeters(distance);
  }

  seekerSideFacts(
    input: { question: string; anchor: GeoFix },
  ): Readonly<Record<string, unknown>> {
    return { nearest: `near-${input.question}` };
  }

  seekersTransit(): TransitState {
    return this.transit;
  }

  computeAnswer(input: GeoAnswerInput): GeoAnswerResult {
    this.calls.push(input);
    if (input.hider === null) {
      return { status: "location_unavailable", reason: "missing" };
    }
    if (!isFixUsable(input.hider, input.now)) {
      return { status: "location_unavailable", reason: "stale" };
    }
    const answer = this.forced.get(input.question) ?? this.answer(input);
    return {
      status: "answer",
      answer,
      borderline: false,
      // Hider-derived on purpose, so tests can check it never reaches seekers.
      trace: {
        hiderLat: input.hider.lat,
        distanceM: distanceMeters(input.hider, input.anchor),
      },
      basis: { fixAt: input.hider.fixAt, accuracyM: input.hider.accuracyM },
    };
  }

  private answer(input: GeoAnswerInput): ComputedAnswer {
    const def = getQuestion(input.question);
    const hider = input.hider!;
    switch (def.computation?.kind) {
      case "radar": {
        const radius = input.customRadius !== undefined
          ? lengthMeters(input.customRadius)
          : lengthMeters(
            input.units === "metric"
              ? (def.param as { metric: Length }).metric
              : (def.param as { imperial: Length }).imperial,
          );
        return {
          kind: distanceMeters(hider, input.anchor) <= radius ? "yes" : "no",
        };
      }
      case "thermometer": {
        const t = input.thermometer!;
        return {
          kind: distanceMeters(t.end, hider) < distanceMeters(t.start, hider)
            ? "hotter"
            : "colder",
        };
      }
      case "measuring_distance":
      case "measuring_elevation":
        return { kind: "closer" };
      case "tentacle":
        return { kind: "place", featureId: "feature-1" };
      default:
        return { kind: "yes" };
    }
  }
}
