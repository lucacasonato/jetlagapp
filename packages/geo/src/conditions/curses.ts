// Curse casting conditions computed from the map (02 §5.5).
//
// `evaluateCurseConditions` walks a card's casting costs in the catalog and
// evaluates every `condition` cost by its id, using the layer and distances
// in the catalog params, the room's size and unit system, the hider's fix and
// the seekers' trails. The result per condition is C (computed), P (partly
// computed), a classifier hint, or A (asserted), as in the 02 §5.5 table.
//
// Distances are geodesic, rounded to whole centimetres, and compared with the
// exact catalog value (¼ mi is 40233.6 cm). "Within" and "at least" are both
// inclusive. A seeker condition covers every seeker with a usable fix; if
// some have none, the result is P and names them.

import {
  type CardDef,
  type CastingCost,
  type ConditionParams,
  lengthIn,
  type PairedLength,
  type PairedLengthBySize,
} from "@jetlag/rules";
import { fixUsability, isFixUsable } from "../fix.ts";
import {
  compareStableIds,
  geodesicDistanceCm,
  type LonLat,
} from "../geodesic.ts";
import { lengthToCmExact } from "../units.ts";
import { POINT_CATEGORY_KEYS } from "../format/index.ts";
import type { PointCategoryKey } from "../format/index.ts";
import { nextStopOnPattern, suggestPatterns } from "./patterns.ts";
import { prepareConditions } from "./prepared.ts";
import { accurateSamples, classifyAt } from "./transit.ts";
import { classifyInZone } from "./zone.ts";
import type {
  ConditionMap,
  ConditionOutcome,
  ConditionResult,
  CurseContext,
  SeekerFact,
  SeekerTrack,
  TrailSample,
  TransitClassification,
  TransitState,
} from "./types.ts";
import { nearestOfLayer } from "./layers.ts";

export type ConditionCost = Extract<CastingCost, { type: "condition" }>;

/**
 * Condition ids with `check: "computed"` that depend on game state, which the
 * rules package owns, not on the map.
 */
export const GAME_STATE_CONDITIONS: ReadonlySet<string> = new Set([
  "last_question_asked_in_end_game",
]);

/** Condition ids with `check: "classifier"`: the off-transit hint. */
export const OFF_TRANSIT_CONDITIONS: ReadonlySet<string> = new Set([
  "seekers_off_transit",
  "seekers_not_on_transit",
]);

/** "Seekers within `maxDistance` of the layer in the params", by id. */
const NEAR_LAYER_CONDITIONS: ReadonlySet<string> = new Set([
  "seekers_near_water",
  "seekers_near_natural_water",
  "seekers_near_airport",
  "seekers_near_post_office",
  "seekers_near_museum",
]);

/** Every computed or classifier condition id the engine can evaluate. */
export const EVALUATED_CONDITIONS: ReadonlySet<string> = new Set([
  ...NEAR_LAYER_CONDITIONS,
  ...OFF_TRANSIT_CONDITIONS,
  "seekers_far_from_hider",
  "seekers_near_hider",
  "seekers_far_from_station",
  "hider_far_from_named_street",
  "destination_farther_than_seekers",
  "seekers_heading_wrong_way",
]);

const POINT_KEYS: ReadonlySet<string> = new Set(POINT_CATEGORY_KEYS);

type Facts = Record<string, number | string | boolean | null>;

/** The exact threshold in cm for a catalog distance. */
function thresholdCm(
  value: PairedLengthBySize | PairedLength,
  ctx: CurseContext,
): number {
  const paired: PairedLength = "S" in value ? value[ctx.size] : value;
  return lengthToCmExact(lengthIn(paired, ctx.units));
}

const point = (p: { lon: number; lat: number }): LonLat => ({
  lon: p.lon,
  lat: p.lat,
});

/** The latest sample that is a usable fix at `now`, or null. */
export function latestUsableSample(
  track: SeekerTrack,
  now: Temporal.Instant,
): TrailSample | null {
  const acc = accurateSamples(track.samples);
  for (let i = acc.length - 1; i >= 0; i--) {
    const s = acc[i]!;
    if (Temporal.Instant.compare(s.fixAt, now) > 0) continue;
    return isFixUsable(s, now) ? s : null;
  }
  return null;
}

type Usable = { readonly id: string; readonly sample: TrailSample };

function splitSeekers(
  ctx: CurseContext,
): { usable: Usable[]; missing: string[] } {
  const usable: Usable[] = [];
  const missing: string[] = [];
  for (const track of ctx.seekers) {
    const sample = latestUsableSample(track, ctx.now);
    if (sample === null) missing.push(track.id);
    else usable.push({ id: track.id, sample });
  }
  usable.sort((a, b) => compareStableIds(a.id, b.id));
  missing.sort(compareStableIds);
  return { usable, missing };
}

/** The hider's point, or the outcome to return when the fix is unusable. */
function hiderPoint(ctx: CurseContext): LonLat | ConditionOutcome {
  if (ctx.hider === null || !fixUsability(ctx.hider, ctx.now).usable) {
    return { check: "asserted", reason: "hider_fix_unusable" };
  }
  return point(ctx.hider);
}

const isOutcome = (v: LonLat | ConditionOutcome): v is ConditionOutcome =>
  "check" in v;

/** C when every seeker has a usable fix, P when some do not, A when none do. */
function seekerOutcome(
  ctx: CurseContext,
  facts: Facts,
  evaluate: (u: Usable) => SeekerFact,
): ConditionOutcome {
  const { usable, missing } = splitSeekers(ctx);
  if (usable.length === 0) {
    return { check: "asserted", reason: "no_seeker_fix" };
  }
  const seekers = usable.map(evaluate);
  const pass = seekers.every((s) => s.ok);
  return missing.length === 0
    ? { check: "computed", pass, seekers, facts }
    : { check: "partial", pass, seekers, missing, facts };
}

function paramsOf(cost: ConditionCost): ConditionParams {
  return cost.params ?? {};
}

// ---- Evaluators -------------------------------------------------------------

function farFromHider(
  cost: ConditionCost,
  ctx: CurseContext,
): ConditionOutcome {
  const min = paramsOf(cost).minDistance;
  if (min === undefined) return { check: "asserted", reason: "missing_input" };
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  const limit = thresholdCm(min, ctx);
  return seekerOutcome(ctx, { thresholdCm: limit }, (u) => {
    const d = geodesicDistanceCm(point(u.sample), h);
    return { id: u.id, distanceCm: d, featureId: null, ok: d >= limit };
  });
}

function nearHider(cost: ConditionCost, ctx: CurseContext): ConditionOutcome {
  const max = paramsOf(cost).maxDistance;
  if (max === undefined) return { check: "asserted", reason: "missing_input" };
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  const limit = thresholdCm(max, ctx);
  return seekerOutcome(ctx, { thresholdCm: limit }, (u) => {
    const d = geodesicDistanceCm(point(u.sample), h);
    return { id: u.id, distanceCm: d, featureId: null, ok: d <= limit };
  });
}

/** Seekers within (`near`) or at least (`far`) a distance of a map layer. */
function layerDistance(
  cost: ConditionCost,
  ctx: CurseContext,
  map: ConditionMap,
  mode: "near" | "far",
): ConditionOutcome {
  const params = paramsOf(cost);
  const bound = mode === "near" ? params.maxDistance : params.minDistance;
  if (bound === undefined || params.layer === undefined) {
    return { check: "asserted", reason: "missing_input" };
  }
  if (!layerAvailable(map, params.layer)) {
    return { check: "asserted", reason: "layer_unavailable" };
  }
  const limit = thresholdCm(bound, ctx);
  const layer = params.layer;
  return seekerOutcome(ctx, { thresholdCm: limit, layer }, (u) => {
    const hit = nearestOfLayer(map, layer, point(u.sample));
    const d = hit === null ? null : hit.distanceCm;
    // No feature at all: nothing is near, everything is far.
    const ok = mode === "near"
      ? d !== null && d <= limit
      : d === null || d >= limit;
    return { id: u.id, distanceCm: d, featureId: hit?.id ?? null, ok };
  });
}

/** Whether the map carries the layer (a disabled point category does not). */
function layerAvailable(map: ConditionMap, layer: string): boolean {
  if (POINT_KEYS.has(layer)) {
    const set = prepareConditions(map).answer.index.categories.get(
      layer as PointCategoryKey,
    );
    return set !== undefined && set.enabled;
  }
  return layer === "body_of_water";
}

function farFromNamedStreet(
  cost: ConditionCost,
  ctx: CurseContext,
  map: ConditionMap,
): ConditionOutcome {
  const min = paramsOf(cost).minDistance;
  if (min === undefined) return { check: "asserted", reason: "missing_input" };
  const prep = prepareConditions(map);
  if (prep.streets === null) {
    return { check: "asserted", reason: "layer_unavailable" };
  }
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  const limit = thresholdCm(min, ctx);
  const hit = prep.streets.nearest(h);
  // No named street in the map: the hider is far from all of them.
  const d = hit === null ? null : hit.distanceCm;
  return {
    check: "computed",
    pass: d === null || d >= limit,
    seekers: [],
    facts: {
      thresholdCm: limit,
      hiderDistanceCm: d,
      streetId: hit?.id ?? null,
    },
  };
}

function mediocreTravelAgent(
  card: CardDef | undefined,
  ctx: CurseContext,
): ConditionOutcome {
  if (ctx.destination === undefined) {
    return { check: "asserted", reason: "missing_input" };
  }
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  const dest = point(ctx.destination);
  const ring = card?.params?.["radius"] as PairedLengthBySize | undefined;
  const ringCm = ring === undefined ? null : thresholdCm(ring, ctx);
  const destToHider = geodesicDistanceCm(dest, h);
  return seekerOutcome(ctx, {
    destinationToHiderCm: destToHider,
    ringCm,
  }, (u) => {
    const seekerToHider = geodesicDistanceCm(point(u.sample), h);
    const destToSeeker = geodesicDistanceCm(dest, point(u.sample));
    const farther = destToHider > seekerToHider;
    const withinRing = ringCm === null || destToSeeker <= ringCm;
    return {
      id: u.id,
      distanceCm: destToSeeker,
      featureId: null,
      ok: farther && withinRing,
      detail: { seekerToHiderCm: seekerToHider, farther, withinRing },
    };
  });
}

function uTurn(ctx: CurseContext, map: ConditionMap): ConditionOutcome {
  const prep = prepareConditions(map);
  const pattern = ctx.pattern;
  if (
    pattern === undefined || !(pattern >= 0 && pattern < prep.patternCount())
  ) {
    // Not confirmed yet: suggest the patterns the seekers' trails fit.
    const best = new Map<number, number>();
    for (const track of ctx.seekers) {
      for (const fit of suggestPatterns(map, track.samples)) {
        best.set(
          fit.pattern,
          Math.max(best.get(fit.pattern) ?? 0, fit.progressM),
        );
      }
    }
    const suggestedPatterns = [...best.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([p]) => p);
    return { check: "asserted", reason: "missing_input", suggestedPatterns };
  }
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  return seekerOutcome(ctx, { pattern }, (u) => {
    const seekerToHider = geodesicDistanceCm(point(u.sample), h);
    const next = nextStopOnPattern(map, pattern, u.sample);
    if (next === null) {
      // End of the line: there is no next station to be further away.
      return {
        id: u.id,
        distanceCm: null,
        featureId: null,
        ok: false,
        detail: { seekerToHiderCm: seekerToHider },
      };
    }
    const st = prep.answer.index.stations;
    const d = geodesicDistanceCm(
      { lon: st.lon[next.station]!, lat: st.lat[next.station]! },
      h,
    );
    return {
      id: u.id,
      distanceCm: d,
      featureId: next.stationId,
      ok: d > seekerToHider,
      detail: { seekerToHiderCm: seekerToHider },
    };
  });
}

function offTransit(ctx: CurseContext, map: ConditionMap): ConditionOutcome {
  const seekers: {
    id: string;
    classification: TransitClassification;
  }[] = [];
  const missing: string[] = [];
  for (const track of ctx.seekers) {
    if (latestUsableSample(track, ctx.now) === null) {
      missing.push(track.id);
      continue;
    }
    const acc = accurateSamples(track.samples).filter((s) =>
      Temporal.Instant.compare(s.fixAt, ctx.now) <= 0
    );
    seekers.push({
      id: track.id,
      classification: classifyAt(map, acc, acc.length - 1),
    });
  }
  if (seekers.length === 0) {
    return { check: "asserted", reason: "no_seeker_fix" };
  }
  seekers.sort((a, b) => compareStableIds(a.id, b.id));
  missing.sort(compareStableIds);
  const states = seekers.map((s) => s.classification.state);
  const hint: TransitState = states.includes("on_transit")
    ? "on_transit"
    : states.every((s) => s === "off_transit")
    ? "off_transit"
    : "unknown";
  return { check: "classifier", hint, seekers, missing };
}

/** Tiny Home: the hider is inside the new, smaller zone (`dist(H, σ) ≤ r/2`). */
function insideNewZone(
  cost: Extract<CastingCost, { type: "zone_radius" }>,
  ctx: CurseContext,
): ConditionOutcome {
  if (ctx.zone === undefined) {
    return { check: "asserted", reason: "missing_input" };
  }
  const h = hiderPoint(ctx);
  if (isOutcome(h)) return h;
  const next = {
    ...ctx.zone,
    radiusFactor: ctx.zone.radiusFactor * cost.factor,
  };
  const z = classifyInZone(next, ctx.units, h);
  return {
    check: "computed",
    pass: z.inside,
    seekers: [],
    facts: { hiderDistanceCm: z.distanceCm, newRadiusCm: z.radiusCm },
  };
}

// ---- Entry points -------------------------------------------------------------

/** Evaluate one `condition` cost. `card` supplies card-level params. */
export function evaluateCondition(
  map: ConditionMap,
  cost: ConditionCost,
  ctx: CurseContext,
  card?: CardDef,
): ConditionOutcome {
  if (cost.check === "asserted") {
    return { check: "asserted", reason: "asserted_only" };
  }
  if (GAME_STATE_CONDITIONS.has(cost.id)) {
    return { check: "asserted", reason: "game_state" };
  }
  switch (cost.id) {
    case "seekers_far_from_hider":
      return farFromHider(cost, ctx);
    case "seekers_near_hider":
      return nearHider(cost, ctx);
    case "seekers_far_from_station":
      return layerDistance(cost, ctx, map, "far");
    case "hider_far_from_named_street":
      return farFromNamedStreet(cost, ctx, map);
    case "destination_farther_than_seekers":
      return mediocreTravelAgent(card, ctx);
    case "seekers_heading_wrong_way":
      return uTurn(ctx, map);
    default:
      if (NEAR_LAYER_CONDITIONS.has(cost.id)) {
        return layerDistance(cost, ctx, map, "near");
      }
      if (OFF_TRANSIT_CONDITIONS.has(cost.id)) return offTransit(ctx, map);
      return { check: "asserted", reason: "unsupported" };
  }
}

/**
 * Evaluate every casting condition of a curse, in card order. The Tiny Home
 * zone cost is reported as the condition `zone_radius`. Costs that are not
 * conditions (discards, dice, physical) are not listed.
 */
export function evaluateCurseConditions(
  map: ConditionMap,
  card: CardDef,
  ctx: CurseContext,
): ConditionResult[] {
  const out: ConditionResult[] = [];
  for (const cost of card.costs) {
    if (cost.type === "condition") {
      out.push({
        id: cost.id,
        outcome: evaluateCondition(map, cost, ctx, card),
      });
    } else if (cost.type === "zone_radius" && cost.mustBeInsideNewZone) {
      out.push({ id: "zone_radius", outcome: insideNewZone(cost, ctx) });
    }
  }
  return out;
}
