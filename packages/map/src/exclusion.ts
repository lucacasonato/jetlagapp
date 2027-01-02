// What the answers rule out, as the one shape the map hatches (02 §4.5). A
// map draws nothing over the area where the hider can still be: the possible
// area is whatever is not hatched. Every answered question adds the part of
// the game area its answer leaves out; the parts are joined into one shape so
// that where two answers rule out the same place it is not drawn twice, and
// so not darker. Plain functions of public geometry: no hider position.

import {
  type DiagramOutcome,
  type MultiPoly,
  type QuestionGeometry,
  subtract,
  union,
} from "./diagram.ts";
import type { DiagramLabel, OverlayMode } from "./overlays.ts";
import type { MapLayerId } from "./layers.ts";

/** A question as far as what it rules out goes. */
export interface Excluding {
  readonly mode: OverlayMode;
  readonly geometry: QuestionGeometry;
}

/**
 * What one question rules out: the game area outside the side its answer is
 * on. A question that waits for its answer (a preview), or that has no drawn
 * sides, rules out nothing yet.
 */
export function excludedBy(question: Excluding, border: MultiPoly): MultiPoly {
  if (question.mode !== "result") return [];
  const kept = question.geometry.regions.filter((r) => r.answered);
  if (kept.length === 0) return [];
  return subtract(border, union(kept.map((r) => r.polygons)));
}

/**
 * Everything ruled out, as one shape inside the border: each answered
 * question's part and `extra` (the elimination engine's mask, which is inside
 * the border already), joined.
 */
export function excludedArea(
  questions: readonly Excluding[],
  border: MultiPoly,
  extra: readonly MultiPoly[] = [],
): MultiPoly {
  const parts = [
    ...questions.map((q) => excludedBy(q, border)),
    ...extra,
  ].filter((p) => p.length > 0);
  return union(parts);
}

/** What the map may hatch: what the questions alone rule out, and with the engine. */
export interface Exclusion {
  /** What the answered questions rule out. */
  readonly questions: MultiPoly;
  /** The same joined with the elimination engine's mask. */
  readonly all: MultiPoly;
}

/**
 * The hatched shape for the layers that are on: the engine's mask only with
 * the `eliminated` layer, the questions' own parts with either layer.
 */
export function shownExclusion(
  exclusion: Exclusion,
  visible: ReadonlySet<MapLayerId>,
): MultiPoly {
  if (visible.has("eliminated")) return exclusion.all;
  if (visible.has("questions")) return exclusion.questions;
  return [];
}

/** One possible answer of a question before it is asked, and what it would rule out. */
export interface OutcomeExclusion {
  readonly label: DiagramLabel;
  readonly excluded: MultiPoly;
}

/** The side of the question an outcome is on, named for its caption. */
function sideOf(
  geometry: QuestionGeometry,
  outcome: DiagramOutcome,
): DiagramLabel {
  switch (outcome) {
    case "yes":
      return geometry.variant === "measuring" ? "ifCloser" : "ifYes";
    case "no":
      if (geometry.variant === "tentacle") return "ifOutOfReach";
      return geometry.variant === "measuring" ? "ifFurther" : "ifNo";
    case "hotter":
      return "ifHotter";
    case "colder":
      return "ifColder";
    case "tentacleHit":
    case "tentacleOther":
      return "ifInReach";
  }
}

/**
 * Each answer a question can get, with what it would rule out: the game area
 * outside its side. In the order the sides are drawn. Empty when the
 * question has fewer than two sides to tell apart.
 */
export function outcomeExclusions(
  geometry: QuestionGeometry,
  border: MultiPoly,
): OutcomeExclusion[] {
  const sides = new Map<DiagramLabel, MultiPoly[]>();
  for (const r of geometry.regions) {
    const label = sideOf(geometry, r.outcome);
    sides.set(label, [...sides.get(label) ?? [], r.polygons]);
  }
  if (sides.size < 2) return [];
  return [...sides].map(([label, parts]) => ({
    label,
    excluded: subtract(border, union(parts)),
  }));
}

/** What is still possible: the game area without what is ruled out. */
export function possibleArea(
  border: MultiPoly,
  excluded: MultiPoly,
): MultiPoly {
  return subtract(border, excluded);
}
