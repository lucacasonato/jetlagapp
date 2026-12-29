import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { m } from "@jetlag/rules";
import { computeAnswer } from "../answer/index.ts";
import type { AnswerInput, AnswerValue } from "../answer/index.ts";
import { geodesicDistanceM, type LonLat } from "../geodesic.ts";
import { lcg } from "../test-support/synthetic.ts";
import { EliminationEngine } from "./engine.ts";
import { assertNoHiderData } from "./guard.ts";
import {
  at,
  CASES,
  constraint,
  type FixtureMaps,
  fixtureMaps,
  goldenAnswerMap,
  input,
  pin,
  STATION_IDS,
  STRICT_CASES,
} from "./fixtures.ts";
import { areaM2, circleRing, pointAt } from "./geom.ts";
import type { AskedQuestion, Constraint } from "./types.ts";

let maps: FixtureMaps;
let answerMap: Awaited<ReturnType<typeof goldenAnswerMap>>;
const engines = new Map<keyof FixtureMaps, EliminationEngine>();
const engineOf = (key: keyof FixtureMaps) => {
  let e = engines.get(key);
  if (e === undefined) {
    e = new EliminationEngine(maps[key]);
    engines.set(key, e);
  }
  return e;
};

beforeAll(async () => {
  maps = await fixtureMaps();
  answerMap = await goldenAnswerMap();
});

describe("station-level elimination on the golden map", () => {
  for (const c of CASES) {
    test(`${c.id}: ${c.why}`, () => {
      const result = engineOf(c.map).eliminate(c.input);
      expect(result.remaining).toEqual(c.remaining);
      expect(result.remaining.length + result.eliminated.length).toBe(
        result.total,
      );
    });
  }
});

describe("strict mode", () => {
  for (const c of STRICT_CASES) {
    test(`${c.id}: ${c.why}`, () => {
      const result = engineOf("golden").eliminate(c.input);
      expect(result.remaining).toEqual(c.remaining);
    });
  }

  test("the joint test is only reported when it ran", () => {
    const engine = engineOf("golden");
    expect(engine.eliminate(STRICT_CASES[0]!.input).strictApplied).toBe(false);
    expect(engine.eliminate(STRICT_CASES[1]!.input).strictApplied).toBe(true);
    const joint = engine.eliminate(STRICT_CASES[1]!.input).eliminated.find((
      e,
    ) => e.station === "st-c")!;
    expect(joint.reason.code).toBe("elimination.strict.end_game");
    expect(joint.reason.constraintId).toBe("q1+q2");
  });

  test("end-game constraints that do not overlap are not joined without strict", () => {
    const strictOff = { ...STRICT_CASES[1]!.input, strict: false };
    expect(engineOf("golden").eliminate(strictOff).remaining).toEqual([
      "st-c",
    ]);
  });
});

describe("reasons and bookkeeping", () => {
  const radarYes = (id: string): Constraint =>
    constraint(id, {
      kind: "question",
      asked: { question: "radar.r4", anchor: pin(0, 300) },
      answer: "yes",
    });

  test("each eliminated station names the first constraint that did it", () => {
    const result = engineOf("golden").eliminate(input([
      radarYes("first"),
      constraint("second", {
        kind: "stations",
        ids: ["st-b"],
        relation: "except",
      }),
    ]));
    const reasons = new Map(
      result.eliminated.map((e) => [e.station, e.reason]),
    );
    expect(reasons.get("st-a")).toEqual({
      constraintId: "first",
      code: "elimination.radar.yes",
      params: { question: "radar.r4" },
    });
    expect(reasons.get("st-b")!.constraintId).toBe("second");
    expect(reasons.get("st-b")!.code).toBe(
      "elimination.manual.stations_except",
    );
    expect(result.applied).toEqual(["first", "second"]);
  });

  test("answers that do not constrain are reported, not applied", () => {
    const result = engineOf("golden").eliminate(input([
      constraint("empty", {
        kind: "question",
        asked: {
          question: "matching.commercial_airport",
          anchor: pin(0, 300),
        },
        answer: "null",
      }),
      constraint("wrong", {
        kind: "question",
        // The anchor is in West Prefecture: "null" is impossible.
        asked: { question: "matching.admin_1", anchor: pin(-500, 300) },
        answer: "null",
      }),
      constraint("unknown-station", {
        kind: "question",
        asked: {
          question: "matching.station_name_length",
          seekerStation: "nowhere",
        },
        answer: "yes",
      }),
    ]));
    expect(result.skipped).toEqual([
      { constraintId: "empty", reason: "no_constraint" },
      { constraintId: "wrong", reason: "inconsistent" },
      { constraintId: "unknown-station", reason: "inconsistent" },
    ]);
    expect(result.remaining.length).toBe(STATION_IDS.length);
  });

  test("a sea-level constraint without a DEM is skipped as needs_dem", () => {
    const c = CASES.find((x) => x.id === "sea-level-no-dem")!;
    expect(engineOf("noDem").eliminate(c.input).skipped).toEqual([
      { constraintId: "q1", reason: "needs_dem" },
    ]);
  });

  test("possiblyFalse constraints still apply", () => {
    const flagged = { ...radarYes("q1"), possiblyFalse: true };
    expect(engineOf("golden").eliminate(input([flagged])).remaining).toEqual([
      "st-b",
      "st-c",
      "st-d",
    ]);
  });

  test("the result does not depend on constraint order", () => {
    const a = radarYes("a");
    const b = constraint("b", {
      kind: "question",
      asked: {
        question: "thermometer.t1",
        start: pin(-100, 300),
        end: pin(-60, 300),
      },
      answer: "hotter",
    });
    const engine = engineOf("golden");
    expect(engine.eliminate(input([a, b])).remaining).toEqual(
      engine.eliminate(input([b, a])).remaining,
    );
  });

  test("a fresh engine and a warm one agree, and toggling restores", () => {
    const warm = new EliminationEngine(maps.golden);
    const on = input([radarYes("q1")]);
    const off = input([{ ...radarYes("q1"), enabled: false }]);
    const first = warm.eliminate(on);
    warm.eliminate(off);
    expect(warm.eliminate(on)).toEqual(first);
    expect(new EliminationEngine(maps.golden).eliminate(on)).toEqual(first);
  });

  test("a smaller zone (Tiny Home) eliminates more", () => {
    const wide = engineOf("golden").eliminate(
      input([
        constraint("q1", {
          kind: "question",
          asked: {
            question: "radar.choose",
            anchor: pin(0, 300),
            distance: m(4800),
          },
          answer: "no",
        }),
      ], { zoneRadius: m(500) }),
    );
    // b: 4452.7 m away. A 500 m zone reaches 4952.7 m (outside 4800 m, kept);
    // a 250 m zone reaches 4702.7 m (inside, eliminated).
    expect(wide.remaining).toContain("st-b");
    const tiny = engineOf("golden").eliminate(
      input([
        constraint("q1", {
          kind: "question",
          asked: {
            question: "radar.choose",
            anchor: pin(0, 300),
            distance: m(4800),
          },
          answer: "no",
        }),
      ], { zoneRadius: m(250) }),
    );
    expect(tiny.remaining).not.toContain("st-b");
  });
});

describe("hider blindness", () => {
  test("no input type has a place for hider data", () => {
    const asked: AskedQuestion = {
      question: "radar.r4",
      anchor: pin(0, 300),
      // @ts-expect-error a hider fix cannot be passed with the question
      hider: { lon: 0, lat: 0.3, accuracyM: 5 },
    };
    expect(asked.question).toBe("radar.r4");
    const station: AskedQuestion = {
      question: "matching.station_name_length",
      seekerStation: "st-d",
      // @ts-expect-error the hider's station cannot be passed either
      hiderStation: "st-a",
    };
    expect(station.question).toBe("matching.station_name_length");
  });

  test("the module does not import answer computation or fixes", () => {
    const dir = new URL("./", import.meta.url);
    const files = readdirSync(dir, { recursive: true })
      .map(String)
      .filter((f) =>
        f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "fixtures.ts"
      );
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = readFileSync(new URL(f, dir), "utf8");
      const imports = [...text.matchAll(/from\s+"([^"]+)"/g)].map((x) => x[1]!);
      for (const i of imports) {
        expect(i, `${f} imports ${i}`).not.toMatch(
          /answer\/compute|\/fix\.ts$|^\.\.\/fix/,
        );
      }
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(
        /\/\/.*$/gm,
        "",
      );
      expect(code, f).not.toMatch(/computeAnswer|\bFix\b/);
      // Only the runtime guard names the hider (to reject it).
      if (f !== "guard.ts") expect(code, f).not.toMatch(/\bhider/i);
    }
  });
});

// ---- Soundness against the answer engine ------------------------------------

/**
 * The engine must never eliminate a station that could be the hider's: for
 * random questions, every sampled point of an eliminated zone must give a
 * different answer when the answer engine is run for it as the hider.
 */
describe("soundness against computeAnswer", () => {
  const NOW = Temporal.Instant.from("2026-12-22T18:11:03Z");

  function answerAt(
    question: AskedQuestion,
    p: LonLat,
  ): AnswerValue | "unavailable" {
    const result = computeAnswer(answerMap, {
      units: "metric",
      now: NOW,
      hider: {
        lon: p.lon,
        lat: p.lat,
        accuracyM: 5,
        fixAt: NOW.subtract({ seconds: 5 }),
      },
      ...question,
    } as AnswerInput);
    return result.status === "answer" ? result.answer : "unavailable";
  }

  /**
   * The first point in a zone that satisfies `pred`: the centre, then rings
   * every `step` m out to the 500 m zone radius with 24 angles each.
   */
  function firstSample(
    c: LonLat,
    step: number,
    pred: (p: LonLat) => boolean,
  ): LonLat | undefined {
    if (pred(c)) return c;
    for (let d = step; d <= 500; d += step) {
      for (let k = 0; k < 24; k++) {
        const p = pointAt(c, k * 15, d);
        if (pred(p)) return p;
      }
    }
    return undefined;
  }

  const rand = lcg(7);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const anchor = () => pin(between(-300, 400), between(220, 380));

  function randomQuestion(): AskedQuestion {
    switch (Math.floor(rand() * 6)) {
      case 0:
        return {
          question: "radar.choose",
          anchor: anchor(),
          distance: m(Math.round(between(500, 9000))),
        };
      case 1:
        return {
          question: pick(["thermometer.t1", "thermometer.t2"] as const),
          start: anchor(),
          end: anchor(),
        };
      case 2:
        return {
          question: pick(
            [
              "matching.admin_1",
              "matching.admin_2",
              "matching.admin_3",
            ] as const,
          ),
          anchor: anchor(),
        };
      case 3:
        return {
          question: pick(
            [
              "measuring.coastline",
              "measuring.park",
              "measuring.sea_level",
            ] as const,
          ),
          anchor: anchor(),
        };
      case 4:
        return { question: "matching.park", anchor: anchor() };
      default:
        return { question: "matching.landmass", anchor: anchor() };
    }
  }

  /**
   * Runs `count` random questions. For each station, an eliminated zone must
   * have no sampled point that agrees with the answer, and the search stops
   * at the first one that does. A kept zone only needs one witness.
   */
  function checkSoundness(count: number, step: number) {
    const engine = engineOf("golden");
    const stations = engine.prepared.index.stations;
    let eliminatedChecked = 0;
    let keptWithWitness = 0;
    let keptTotal = 0;
    for (let n = 0; n < count; n++) {
      const asked = randomQuestion();
      // The answer to ask about: the one a random hider point gives.
      const hider = { lon: between(-0.3, 0.4), lat: between(0.22, 0.38) };
      const answer = answerAt(asked, hider);
      if (answer === "unavailable") continue;
      const want = JSON.stringify(answer);
      const agrees = (p: LonLat) => JSON.stringify(answerAt(asked, p)) === want;
      const result = engine.eliminate(input([
        constraint("q1", { kind: "question", asked, answer }),
      ]));
      const kept = new Set(result.remaining);
      for (let s = 0; s < stations.count; s++) {
        const c = { lon: stations.lon[s]!, lat: stations.lat[s]! };
        if (kept.has(stations.ids[s]!)) {
          keptTotal++;
          if (firstSample(c, step, agrees)) keptWithWitness++;
        } else {
          eliminatedChecked++;
          const bad = firstSample(c, step, agrees);
          expect(
            bad,
            `${JSON.stringify(asked)} -> ${want} eliminated ${
              stations.ids[s]
            } but ${JSON.stringify(bad)} agrees`,
          ).toBeUndefined();
        }
      }
    }
    return { eliminatedChecked, keptWithWitness, keptTotal };
  }

  // About 0.3 s locally; the timeout only covers slow shared runners.
  test(
    "no eliminated zone has a point that gives the same answer",
    { timeout: 30_000 },
    () => {
      const r = checkSoundness(40, 100);
      expect(r.eliminatedChecked).toBeGreaterThan(100);
      // Kept stations are almost always witnessed: the grid only misses slivers.
      expect(r.keptWithWitness / r.keptTotal).toBeGreaterThan(0.9);
    },
  );

  // Denser rings and more questions: slow, run by hand or nightly with
  // JETLAG_EXHAUSTIVE=1.
  test.skipIf(process.env["JETLAG_EXHAUSTIVE"] !== "1")(
    "exhaustive: 200 questions, rings every 25 m",
    { timeout: 600_000 },
    () => {
      const r = checkSoundness(200, 25);
      expect(r.eliminatedChecked).toBeGreaterThan(500);
      expect(r.keptWithWitness / r.keptTotal).toBeGreaterThan(0.9);
    },
  );
});

// ---- Mask and strict view ------------------------------------------------------

describe("mask polygons", () => {
  /** Planar square-metre area of a 64-gon of radius r. */
  const disk64 = (r: number) =>
    areaM2([[circleRing({ lon: 0, lat: 0.3 }, r, 64)]]);

  const radar = (strict: boolean) =>
    input([
      constraint("q1", {
        kind: "question",
        asked: { question: "radar.r4", anchor: pin(0, 300) },
        answer: "yes",
      }),
    ], { strict });

  test("candidates are the union of the remaining zones", () => {
    const engine = engineOf("golden");
    const { candidates } = engine.mask(radar(false));
    expect(candidates.length).toBe(3);
    // b, c, d are 4.45 km apart, so the three zones are disjoint.
    expect(areaM2(candidates)).toBeCloseTo(3 * disk64(500), -3);
  });

  test("the mask is the border minus the candidates", () => {
    const engine = engineOf("golden");
    const { mask, candidates } = engine.mask(radar(false));
    const border = 4000 * 1200 * 111.31949 * 110.574; // mdeg box, m²
    const total = areaM2(mask) + areaM2(candidates);
    expect(Math.abs(total - border) / border).toBeLessThan(1e-4);
    // The mask has one outer ring and one hole per zone.
    expect(mask.length).toBe(1);
    expect(mask[0]!.length).toBe(1 + 3);
  });

  test("points of a remaining zone are not masked, others are", () => {
    const engine = engineOf("golden");
    const { mask } = engine.mask(radar(false));
    const inMask = (p: LonLat) =>
      mask.some((poly) =>
        pointInRing(p, poly[0]!) &&
        !poly.slice(1).some((h) => pointInRing(p, h))
      );
    expect(inMask(at(0, 300))).toBe(false);
    expect(inMask(at(-40, 300))).toBe(false);
    expect(inMask(at(40, 300))).toBe(false);
    expect(inMask(at(-80, 300))).toBe(true);
    expect(inMask(at(1000, 500))).toBe(true);
  });

  describe("a radar keeps the side the hider is on", () => {
    // The radar is 5 km around c (0, 300). A point is kept when it is in a
    // remaining zone (the candidates) and masked when the mask covers it.
    const radarAnswered = (answer: "yes" | "no") =>
      input([
        constraint("q1", {
          kind: "question",
          asked: { question: "radar.r4", anchor: pin(0, 300) },
          answer,
        }),
      ]);
    const holds =
      (area: readonly (readonly (readonly number[])[][])[]) => (p: LonLat) =>
        area.some((poly) =>
          pointInRing(p, poly[0]!) &&
          !poly.slice(1).some((h) => pointInRing(p, h))
        );
    // At the seekers' station, and 8.9 km away from it (outside the radar).
    const near = at(0, 300);
    const far = at(-80, 300);

    test("yes keeps the circle and masks everything outside it", () => {
      const { mask, candidates } = engineOf("golden").mask(
        radarAnswered("yes"),
      );
      expect(holds(candidates)(near)).toBe(true);
      expect(holds(candidates)(far)).toBe(false);
      expect(holds(mask)(near)).toBe(false);
      expect(holds(mask)(far)).toBe(true);
    });

    test("no masks the circle and keeps everything outside it", () => {
      const { mask, candidates } = engineOf("golden").mask(
        radarAnswered("no"),
      );
      expect(holds(candidates)(near)).toBe(false);
      expect(holds(candidates)(far)).toBe(true);
      expect(holds(mask)(near)).toBe(true);
      expect(holds(mask)(far)).toBe(false);
    });

    test("yes and no keep opposite stations", () => {
      const engine = engineOf("golden");
      const yes = engine.eliminate(radarAnswered("yes")).remaining;
      const no = engine.eliminate(radarAnswered("no")).remaining;
      expect(yes).toContain("st-c");
      expect(no).not.toContain("st-c");
      expect(no).toContain("st-a");
      expect(yes).not.toContain("st-a");
      expect(yes.filter((s) => no.includes(s))).toEqual([]);
    });
  });

  test("with every station remaining the mask holds all 14 zones as holes", () => {
    const { mask } = engineOf("golden").mask(input([]));
    expect(mask[0]!.length).toBe(1 + 14);
  });

  test("an eliminated-everything mask is the border", () => {
    const { mask, candidates } = engineOf("golden").mask(input([
      constraint("q1", { kind: "stations", ids: [], relation: "only" }),
    ]));
    expect(candidates).toEqual([]);
    expect(mask.length).toBe(1);
    expect(mask[0]!.length).toBe(1);
  });

  test("clipped zones are cut by exclusion zones", () => {
    const engine = engineOf("excluded");
    const clipped = engine.mask(input([]));
    const open = engine.mask(input([], { clipZone: false }));
    // c's whole zone is excluded and b's is untouched.
    expect(areaM2(open.candidates) - areaM2(clipped.candidates)).toBeCloseTo(
      disk64(500),
      -3,
    );
  });

  test("strict view: candidates cut by the lens of the end-game constraints", () => {
    const engine = engineOf("golden");
    const lens = STRICT_CASES[2]!.input; // 2300 m circles around (-20, 300) and (20, 300)
    const out = engine.mask(lens);
    expect(out.strictSkipped).toEqual([]);
    expect(out.strict).not.toBeNull();
    // Independent area of {zone of c} ∩ disk1 ∩ disk2 by sampling.
    const c = at(0, 300);
    const d1 = at(-20, 300);
    const d2 = at(20, 300);
    const step = 4;
    let hits = 0;
    for (let e = -500; e <= 500; e += step) {
      for (let n = -500; n <= 500; n += step) {
        if (Math.hypot(e, n) > 500) continue;
        const p = pointAt(
          c,
          Math.atan2(e, n) * 180 / Math.PI,
          Math.hypot(e, n),
        );
        if (
          geodesicDistanceM(p, d1) <= 2300 && geodesicDistanceM(p, d2) <= 2300
        ) {
          hits++;
        }
      }
    }
    const expected = hits * step * step;
    expect(expected).toBeGreaterThan(50_000);
    expect(areaM2(out.strict!)).toBeGreaterThan(expected * 0.97);
    expect(areaM2(out.strict!)).toBeLessThan(expected * 1.03);
    // Without strict mode there is no strict view.
    expect(engine.mask({ ...lens, strict: false }).strict).toBeNull();
  });

  test("strict view skips constraints without a polygon form", () => {
    const engine = engineOf("golden");
    const out = engine.mask(input([
      constraint("land", {
        kind: "question",
        asked: { question: "matching.landmass", anchor: pin(-500, 300) },
        answer: "yes",
      }, { inEndGame: true }),
      constraint("radar", {
        kind: "question",
        asked: { question: "radar.r4", anchor: pin(0, 300) },
        answer: "yes",
      }, { inEndGame: true }),
    ], { strict: true }));
    expect(out.strictSkipped).toEqual(["land"]);
    expect(areaM2(out.strict!)).toBeGreaterThan(0);
  });

  test("strict polygons for the other families cover the expected places", () => {
    const engine = engineOf("golden");
    const strictFor = (c: Constraint) =>
      engine.mask(input([{ ...c, inEndGame: true }], { strict: true }));
    const cases: { c: Constraint; inside: LonLat[]; outside: LonLat[] }[] = [
      {
        c: constraint("therm", {
          kind: "question",
          asked: {
            question: "thermometer.t1",
            start: pin(-100, 300),
            end: pin(-60, 300),
          },
          answer: "hotter",
        }),
        // d is east of the line; a's zone is cut at x = -80; m1a is out.
        inside: [at(40, 300), at(-77, 300)],
        outside: [at(-83, 300), at(-100, 250)],
      },
      {
        c: constraint("coast", {
          kind: "question",
          asked: { question: "measuring.coastline", anchor: pin(-100, 250) },
          answer: "closer",
        }),
        // 110 m south of m2a is nearer the shore; 442 m north is farther.
        inside: [at(150, 249), at(260, 249)],
        outside: [at(150, 254), at(260, 254)],
      },
      {
        c: constraint("admin", {
          kind: "question",
          asked: { question: "matching.admin_1", anchor: pin(-500, 300) },
          answer: "yes",
        }),
        // c's zone straddles the prefecture border at x = 0.
        inside: [at(-80, 300), at(-2, 300)],
        outside: [at(2, 300), at(40, 300)],
      },
    ];
    for (const t of cases) {
      const { strict } = strictFor(t.c);
      for (const p of t.inside) {
        expect(inMulti(p, strict!), `${t.c.id} in`).toBe(true);
      }
      for (const p of t.outside) {
        expect(inMulti(p, strict!), `${t.c.id} out`).toBe(false);
      }
    }
  });
});

function pointInRing(p: LonLat, ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (
      (yi! > p.lat) !== (yj! > p.lat) &&
      p.lon < (xj! - xi!) * (p.lat - yi!) / (yj! - yi!) + xi!
    ) inside = !inside;
  }
  return inside;
}

function inMulti(
  p: LonLat,
  multi: readonly (readonly (readonly (readonly number[])[])[])[],
): boolean {
  return multi.some((poly) =>
    pointInRing(p, poly[0]!) && !poly.slice(1).some((h) => pointInRing(p, h))
  );
}

describe("the runtime guard", () => {
  test("rejects hider data in an untyped request", () => {
    const smuggled = {
      ...input([]),
      constraints: [{
        ...constraint("q1", {
          kind: "question",
          asked: { question: "radar.r4", anchor: pin(0, 300) },
          answer: "yes",
        }),
        hiderFix: { lon: 0, lat: 0.3 },
      }],
    };
    expect(() => assertNoHiderData(smuggled)).toThrow(/hider data/);
    expect(() => assertNoHiderData(input([]))).not.toThrow();
  });
});
