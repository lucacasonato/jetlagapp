// Runs a golden case against `computeAnswer` from `@jetlag/geo`: converts the
// E7 points and fix ages of the fixtures into the engine's input, and the
// engine's result into the fixtures' result shape.
import {
  type AnswerInput as EngineInput,
  computeAnswer,
} from "../../src/index.ts";
import type { GoldenMap } from "./map.ts";
import type { AnswerInput, AnswerResult, PointE7, SeekerFix } from "./types.ts";

/** GEO-03 answers radar, thermometer, measuring and admin-division matching. */
export function isImplemented(question: string): boolean {
  return question.startsWith("radar.") ||
    question.startsWith("thermometer.") ||
    question.startsWith("measuring.") ||
    /^matching\.admin_[1-4]$/.test(question);
}

const deg = (p: PointE7) => ({ lon: p[0] / 1e7, lat: p[1] / 1e7 });
const seeker = (s: SeekerFix) => ({ ...deg(s.at), accuracyM: s.accuracyM });

export function toEngineInput(input: AnswerInput): EngineInput {
  const now = Temporal.Instant.from(input.now);
  const common = {
    units: input.units,
    now,
    hider: input.hider === null ? null : {
      ...deg(input.hider.at),
      accuracyM: input.hider.accuracyM,
      fixAt: now.subtract(Temporal.Duration.from(input.hider.age)),
    },
  };
  if ("start" in input) {
    return {
      ...common,
      question: input.question,
      start: seeker(input.start),
      end: seeker(input.end),
    };
  }
  if (input.question === "radar.choose") {
    return {
      ...common,
      question: input.question,
      anchor: seeker(input.anchor),
      distance: input.distance,
    };
  }
  if ("anchor" in input && isImplemented(input.question)) {
    return {
      ...common,
      question: input.question,
      anchor: seeker(input.anchor),
    } as EngineInput;
  }
  throw new RangeError(`not supported by GEO-03: ${input.question}`);
}

export function runGolden(map: GoldenMap, input: AnswerInput): AnswerResult {
  const got = computeAnswer(map, toEngineInput(input));
  if (got.status === "location_unavailable") return got;
  return { status: "answer", answer: got.answer, borderline: got.borderline };
}
