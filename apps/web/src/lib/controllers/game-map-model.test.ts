import { areaShare, containsPoint, type MultiPoly } from "@jetlag/map";
import { zTimeZone } from "@jetlag/time";
import type { QuestionRecord, RunRecord } from "@jetlag/rules";
import { expect, test } from "vitest";
import {
  availabilityOf,
  eliminationInputOf,
  exclusionOf,
  playersOf,
  questionOverlaysOf,
  shadingOf,
  zonesOf,
} from "./game-map-model.ts";
import type { RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "S",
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
  teams: [
    { id: "tem_1", name: "Reds", color: "red" },
    { id: "tem_2", name: "Blues", color: "blue" },
  ],
  members: [
    {
      membershipId: "mbr_a",
      displayName: "Ada",
      teamId: "tem_1",
      isHost: true,
    },
    {
      membershipId: "mbr_c",
      displayName: "Cy",
      teamId: "tem_1",
      isHost: false,
    },
    {
      membershipId: "mbr_b",
      displayName: "Bo",
      teamId: "tem_2",
      isHost: false,
    },
  ],
  hidingOrder: ["tem_2", "tem_1"],
};

const T = (s: string) => Temporal.Instant.from(`2026-12-25T${s}Z`);
const fix = (lat: number, lon: number, at: string) => ({
  lat,
  lon,
  accuracyM: 5,
  fixAt: T(at),
});

function question(over: Record<string, unknown>): QuestionRecord {
  return {
    id: "q1",
    catalogId: "radar.r1",
    category: "radar",
    answerSource: "computed",
    askedBy: "mbr_a",
    askedAt: T("10:40:00"),
    askLocation: fix(43.74, 7.42, "10:40:00"),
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

function run(over: Record<string, unknown>): RunRecord {
  return {
    id: "run_1",
    index: 0,
    hiderTeamId: "tem_2",
    phase: "seeking",
    station: null,
    zones: [],
    move: null,
    questions: [],
    ...over,
  } as unknown as RunRecord;
}

const stationAt = (id: string) =>
  id === "stn_1" ? [7.42, 43.73] as const : undefined;

test("seekers have no hider layers; the hider has the seekers' view", () => {
  const seeking = run({});
  const seeker = availabilityOf("seeker", seeking, {
    revealedZone: false,
    questions: true,
  });
  expect(seeker.players).toEqual(["self", "team"]);
  expect(seeker.zones).toEqual([]);
  expect(seeker.overlays).toEqual(["questions", "eliminated", "candidates"]);
  const hider = availabilityOf("hider", seeking, {
    revealedZone: false,
    questions: false,
  });
  expect(hider.players).toContain("seekers");
  expect(hider.zones).toContain("own");
  const hiding = availabilityOf("seeker", run({ phase: "hiding_period" }), {
    revealedZone: false,
    questions: false,
  });
  expect(hiding.overlays).toEqual([]);
});

test("the zone: the hider's own, a pick in the hiding period, a Move's station for all", () => {
  const zone = {
    validFrom: T("10:30:00"),
    stationId: "stn_1",
    center: { lat: 43.73, lon: 7.42 },
    baseRadius: { metric: { unit: "m", value: 500 } },
    radiusFactor: 0.5,
    cause: "hiding_period_end",
  };
  const seeking = run({ zones: [zone] });
  const own = zonesOf("hider", seeking, facts, stationAt, false);
  expect(own.map((z) => [z.variant, z.radiusM])).toEqual([["own", 250]]);
  expect(zonesOf("seeker", seeking, facts, stationAt, false)).toEqual([]);
  const pick = zonesOf(
    "hider",
    run({ phase: "hiding_period", station: "stn_1" }),
    facts,
    stationAt,
    false,
  );
  expect(pick.map((z) => z.variant)).toEqual(["preview"]);
  const moved = zonesOf(
    "seeker",
    run({ move: { originalStation: "stn_1" } }),
    facts,
    stationAt,
    false,
  );
  expect(moved.map((z) => [z.variant, z.radiusM])).toEqual([[
    "revealed",
    500,
  ]]);
});

test("players: names from the roster, groups from the viewer's team", () => {
  const players = playersOf(
    [
      { subject: "mbr_c", at: "2026-12-25T10:40:00Z", lat: 1, lng: 2, acc: 5 },
      { subject: "mbr_x", at: "2026-12-25T10:40:00Z", lat: 1, lng: 2, acc: 5 },
    ],
    facts,
    "tem_2",
    fix(3, 4, "10:41:00"),
  );
  expect(players.map((p) => [p.id, p.name, p.group, p.role])).toEqual([
    ["mbr_c", "Cy", "team", "seeker"],
    ["mbr_a", "Ada", "self", "seeker"],
  ]);
});

test("the elimination input has the answered questions only, with public fields", () => {
  const input = eliminationInputOf(
    run({
      questions: [
        question({}),
        question({ id: "q2", outcome: "vetoed", answer: null }),
        question({
          id: "q3",
          catalogId: "radar.choose",
          customRadius: { unit: "km", value: 2 },
          tricksterWindow: "trk_1",
          askedAt: T("11:00:00"),
        }),
      ],
    }),
    facts,
    [
      { validFrom: T("10:30:00"), radiusFactor: 1, cause: "hiding_period_end" },
      { validFrom: T("10:50:00"), radiusFactor: 0.5, cause: "move" },
    ],
    () => "stn_1",
  );
  expect(input.generation).toBe(1);
  expect(input.zoneRadius).toEqual({ unit: "m", value: 250 });
  expect(input.constraints.map((c) => [c.id, c.generation, c.possiblyFalse]))
    .toEqual([["q1", 0, false], ["q3", 1, true]]);
  expect(input.constraints[1]!.spec).toEqual({
    kind: "question",
    asked: {
      question: "radar.choose",
      anchor: { lat: 43.74, lon: 7.42, accuracyM: 5 },
      distance: { unit: "km", value: 2 },
    },
    answer: "no",
  });
  // Nothing hider-made goes in: no fix, no computation, no station.
  expect(JSON.stringify(input)).not.toContain("computation");
});

// A radar answered "yes" rules out the area outside the circle, "no" the
// circle. What is ruled out is hatched; the hider's side has nothing over it.
const BOX: MultiPoly = [[
  [[7.37, 43.69], [7.47, 43.69], [7.47, 43.79], [7.37, 43.79], [7.37, 43.69]],
]];
// The seekers asked at (7.42, 43.74): the circle is around it.
const CENTRE = [7.42, 43.74] as [number, number];
const FAR = [7.45, 43.77] as [number, number];

for (const answer of ["yes", "no"] as const) {
  test(`the radar answered ${answer} hatches the side the hider is not on`, () => {
    const asked = question({
      answer: { ...question({}).answer, answer: { kind: answer } },
    });
    const overlays = questionOverlaysOf(
      run({ questions: [asked] }),
      facts,
      BOX,
    );
    expect(overlays).toHaveLength(1);
    expect(overlays[0]!.mode).toBe("result");
    const { questions, all } = exclusionOf(overlays, BOX, undefined);
    expect(containsPoint(questions, CENTRE)).toBe(answer === "no");
    expect(containsPoint(questions, FAR)).toBe(answer === "yes");
    expect(all).toBe(questions);
    expect(shadingOf(overlays, BOX)).toEqual(["hatched"]);
    // The engine is told the same answer.
    const input = eliminationInputOf(
      run({ questions: [asked] }),
      facts,
      [],
      () => undefined,
    );
    expect(input.constraints[0]!.spec).toMatchObject({ answer });
  });
}

test("a question that waits for its answer hatches nothing, only its star and line", () => {
  const waiting = question({ status: "pending", answer: null });
  const overlays = questionOverlaysOf(
    run({ questions: [waiting] }),
    facts,
    BOX,
  );
  expect(overlays[0]!.mode).toBe("preview");
  expect(overlays[0]!.geometry.points.map((p) => p.kind)).toEqual(["ask"]);
  expect(exclusionOf(overlays, BOX, undefined).questions).toEqual([]);
  expect(shadingOf(overlays, BOX)).toEqual(["pending"]);
});

test("the answers and the engine's mask are one hatched shape", () => {
  const asked = question({
    answer: { ...question({}).answer, answer: { kind: "no" } },
  });
  const overlays = questionOverlaysOf(
    run({ questions: [asked] }),
    facts,
    BOX,
  );
  // The engine ruled out the north-east corner, which overlaps nothing of
  // the circle, and a strip through the circle, which overlaps it.
  const mask: MultiPoly = [
    [[[7.44, 43.76], [7.47, 43.76], [7.47, 43.79], [7.44, 43.79], [
      7.44,
      43.76,
    ]]],
  ];
  const { questions, all } = exclusionOf(overlays, BOX, mask);
  expect(containsPoint(all, CENTRE)).toBe(true);
  expect(containsPoint(all, FAR)).toBe(true);
  expect(containsPoint(questions, FAR)).toBe(false);
  expect(areaShare(all, BOX)).toBeCloseTo(
    areaShare(questions, BOX) + areaShare(mask, BOX),
    4,
  );
  const strip: MultiPoly = [
    [[[7.41, 43.70], [7.43, 43.70], [7.43, 43.78], [7.41, 43.78], [
      7.41,
      43.70,
    ]]],
  ];
  const joined = exclusionOf(overlays, BOX, strip).all;
  // Drawn once: less than the two parts added up, as they overlap.
  expect(areaShare(joined, BOX)).toBeLessThan(
    areaShare(questions, BOX) + areaShare(strip, BOX) - 0.001,
  );
});

test("only a seeker's map offers the annotations layer (02 §3.2)", () => {
  const seeking = run({});
  const options = { revealedZone: false, questions: true };
  expect(availabilityOf("seeker", seeking, options).annotations).toBe(true);
  expect(availabilityOf("hider", seeking, options).annotations).toBeUndefined();
  expect(availabilityOf("spectator", seeking, options).annotations)
    .toBeUndefined();
  // Not before there is a run to draw on.
  expect(availabilityOf("seeker", undefined, options).annotations).toBe(false);
});

test("the seekers' manual constraints join the elimination input, in the zone epoch in play", () => {
  const input = eliminationInputOf(
    run({ questions: [question({})] }),
    facts,
    [{ validFrom: T("10:50:00"), radiusFactor: 1, cause: "move" }],
    () => "stn_1",
    [
      {
        id: "manual:ann_a",
        annotationId: "ann_a",
        kind: "station",
        enabled: true,
        spec: { kind: "stations", ids: ["stn_2"], relation: "except" },
      },
      {
        id: "manual:ann_b",
        annotationId: "ann_b",
        kind: "area",
        enabled: false,
        spec: { kind: "eliminate_area", polygons: [] },
      },
    ],
  );
  expect(input.constraints.map((c) => [c.id, c.generation, c.enabled])).toEqual(
    [["q1", 0, true], ["manual:ann_a", 1, true], ["manual:ann_b", 1, false]],
  );
});
