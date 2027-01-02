import { containsPoint, type MultiPoly } from "@jetlag/map";
import type { QuestionRecord, RunRecord } from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { questionOverlaysOf } from "./game-map-model.ts";
import {
  answeredExclusion,
  outcomesOf,
  questionShapeOf,
} from "./question-preview.ts";
import type { RoomFacts } from "./room-facts.ts";

const facts = {
  settings: {
    size: "M",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_a",
  teams: [],
  members: [],
  hidingOrder: [],
} as unknown as RoomFacts;

const border: MultiPoly = [[[
  [7.38, 43.70],
  [7.46, 43.70],
  [7.46, 43.78],
  [7.38, 43.78],
  [7.38, 43.70],
]]];
const context = { border, index: undefined, units: "metric" as const };
const T = (s: string) => Temporal.Instant.from(`2026-12-25T${s}Z`);
const ASK = { lat: 43.74, lon: 7.42, accuracyM: 5, fixAt: T("10:40:00") };

function question(over: Record<string, unknown>): QuestionRecord {
  return {
    id: "q1",
    catalogId: "radar.r1",
    category: "radar",
    answerSource: "computed",
    askedBy: "mbr_a",
    askedAt: T("10:40:00"),
    askLocation: ASK,
    askLocationManual: false,
    customRadius: null,
    thermometer: null,
    routePattern: null,
    seekerSideFacts: {},
    repetition: 1,
    replacedQuestionId: null,
    tricksterWindow: null,
    status: "closed",
    outcome: "answered",
    computation: null,
    computations: 0,
    answer: {
      answer: { kind: "no" },
      publicProvenance: "computed",
      provenance: null,
      sentBy: "mbr_b",
      receivedAt: T("10:41:00"),
      late: false,
    },
    assertedChecked: false,
    closedAt: T("10:41:00"),
    ...over,
  } as unknown as QuestionRecord;
}

test("before asking, a radar shows both outcomes around the seekers", () => {
  const shape = questionShapeOf({
    id: "draft",
    catalogId: "radar.choose",
    anchor: ASK,
    customRadius: { unit: "km", value: 2 },
  }, context)!;
  expect(shape.overlay.mode).toBe("preview");
  expect(shape.overlay.geometry.variant).toBe("radar");
  expect(shape.overlay.geometry.regions.map((r) => r.outcome)).toEqual([
    "yes",
    "no",
  ]);
  expect(shape.overlay.geometry.points[0]?.at).toEqual([7.42, 43.74]);
  expect(shape.description).toEqual({
    key: "game.questions.preview.radar",
    params: { radius: { unit: "km", value: 2 } },
  });
});

test("a yes to a radar keeps the inside of the circle", () => {
  const shape = questionShapeOf({
    id: "q",
    catalogId: "radar.choose",
    anchor: ASK,
    customRadius: { unit: "km", value: 1 },
    answer: { kind: "yes" },
  }, context)!;
  expect(shape.overlay.mode).toBe("result");
  const kept = shape.overlay.geometry.regions.filter((r) => r.answered);
  expect(kept.map((r) => r.outcome)).toEqual(["yes"]);
  const [w, s, e, n] = kept.flatMap((r) => r.polygons.flat(2)).reduce(
    ([w, s, e, n], [x, y]) => [
      Math.min(w, x),
      Math.min(s, y),
      Math.max(e, x),
      Math.max(n, y),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  // The kept area is the 1 km disc: about 0.009° of latitude each way.
  expect(n - s).toBeLessThan(0.02);
  expect(e - w).toBeLessThan(0.03);
});

test("before asking, each answer hatches what it would rule out", () => {
  const shape = questionShapeOf({
    id: "draft",
    catalogId: "radar.choose",
    anchor: ASK,
    customRadius: { unit: "km", value: 1 },
  }, context)!;
  const outcomes = outcomesOf(shape, border);
  expect(outcomes.map((o) => o.label)).toEqual([
    { key: "maps.diagram.label.ifYes" },
    { key: "maps.diagram.label.ifNo" },
  ]);
  const far: [number, number] = [7.45, 43.77];
  const at: [number, number] = [ASK.lon, ASK.lat];
  expect(containsPoint(outcomes[0]!.excluded, far)).toBe(true);
  expect(containsPoint(outcomes[0]!.excluded, at)).toBe(false);
  expect(containsPoint(outcomes[1]!.excluded, at)).toBe(true);
  expect(containsPoint(outcomes[1]!.excluded, far)).toBe(false);
  // Nothing is ruled out until the question is answered.
  expect(answeredExclusion(shape, border)).toEqual([]);
});

test("an answered radar hatches the side the hider is not on", () => {
  const shape = (kind: "yes" | "no") =>
    questionShapeOf({
      id: "q",
      catalogId: "radar.choose",
      anchor: ASK,
      customRadius: { unit: "km", value: 1 },
      answer: { kind },
    }, context)!;
  const far: [number, number] = [7.45, 43.77];
  const at: [number, number] = [ASK.lon, ASK.lat];
  const yes = answeredExclusion(shape("yes"), border);
  expect(containsPoint(yes, far)).toBe(true);
  expect(containsPoint(yes, at)).toBe(false);
  const no = answeredExclusion(shape("no"), border);
  expect(containsPoint(no, at)).toBe(true);
  expect(containsPoint(no, far)).toBe(false);
});

test("a thermometer being started has its pin and its distance, no sides", () => {
  const shape = questionShapeOf({
    id: "draft",
    catalogId: "thermometer.t1",
    anchor: ASK,
  }, context)!;
  expect(shape.overlay.geometry.variant).toBe("thermometer");
  expect(shape.overlay.geometry.regions).toEqual([]);
  expect(shape.overlay.geometry.lines.map((l) => l.kind)).toEqual(["radius"]);
  expect(shape.description).toMatchObject({
    key: "game.questions.preview.thermometerStart",
  });
});

test("a question about places without the map's places shows where it is asked", () => {
  const shape = questionShapeOf({
    id: "draft",
    catalogId: "matching.museum",
    anchor: ASK,
  }, context)!;
  expect(shape.overlay.geometry.regions).toEqual([]);
  expect(shape.overlay.geometry.points.map((p) => p.kind)).toEqual(["ask"]);
});

test("the map draws every question at the point it was asked, with the time", () => {
  const run = {
    id: "run_1",
    phase: "seeking",
    questions: [
      question({ id: "q1" }),
      question({
        id: "q2",
        askedAt: T("10:50:00"),
        status: "pending",
        outcome: null,
        answer: null,
        closedAt: null,
      }),
      question({
        id: "q3",
        catalogId: "matching.museum",
        category: "matching",
        askedAt: T("10:55:00"),
      }),
    ],
  } as unknown as RunRecord;
  const overlays = questionOverlaysOf(run, facts, border);
  expect(overlays.map((o) => [o.geometry.id, o.mode])).toEqual([
    ["q1", "result"],
    // Waiting for its answer: both outcomes.
    ["q2", "preview"],
    // Left to the elimination mask: only where it was asked.
    ["q3", "result"],
  ]);
  expect(overlays.map((o) => o.askedAt?.toString())).toEqual([
    "2026-12-25T10:40:00Z",
    "2026-12-25T10:50:00Z",
    "2026-12-25T10:55:00Z",
  ]);
  for (const o of overlays) {
    expect(o.viewer).toBe("seeker");
    expect(o.geometry.points.find((p) => p.kind === "ask")?.at).toEqual([
      7.42,
      43.74,
    ]);
  }
  expect(overlays[2]!.geometry.regions).toEqual([]);
});
