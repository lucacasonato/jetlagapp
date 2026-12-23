import { expect, test } from "vitest";
import { km, m } from "@jetlag/rules";
import { computeAnswer } from "../answer/index.ts";
import type { AnswerInput } from "../answer/index.ts";
import { deltaDecode } from "../format/index.ts";
import { readBundle } from "../reader.ts";
import { japanMap } from "../test-support/synthetic.ts";
import { EliminationEngine } from "./engine.ts";
import { constraint, input } from "./fixtures.ts";
import type { AskedQuestion } from "./types.ts";

// The Japan-scale synthetic map has 8,500 stations. Questions are answered
// for a hidden station by the answer engine (this test file only: the
// elimination engine never sees the hider). The hider's own station must
// survive every constraint, and each constraint can only remove stations.
test("40 constraints on 8,500 stations keep the hider's station", async () => {
  const bundle = await readBundle((await japanMap()).bundleBytes);
  const lon = deltaDecode(bundle.stations.lonE6).map((x) => x / 1e6);
  const lat = deltaDecode(bundle.stations.latE6).map((x) => x / 1e6);
  const answerMap = { bundle, layers: {}, dem: { elevationM: () => 0 } };
  const now = Temporal.Instant.from("2026-12-22T18:11:03Z");
  const hiderIndex = 4321;
  const hider = {
    lon: lon[hiderIndex]!,
    lat: lat[hiderIndex]!,
    accuracyM: 5,
    fixAt: now.subtract({ seconds: 5 }),
  };
  const pin = (i: number, o = 0) => ({
    lon: lon[i]! + o,
    lat: lat[i]! + o,
    accuracyM: 5,
  });

  const questions: AskedQuestion[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * 797 + 13) % lon.length;
    questions.push({
      question: "radar.choose",
      anchor: pin(a),
      distance: km(60 + i * 40),
    });
    questions.push({
      question: "thermometer.t2",
      start: pin(a),
      end: pin((a + 1000) % lon.length, 0.01),
    });
  }
  for (const poi of ["museum", "park", "zoo", "hospital", "library"]) {
    for (let i = 0; i < 2; i++) {
      const a = (i * 1301 + 7) % lon.length;
      questions.push({
        question: `matching.${poi}` as "matching.park",
        anchor: pin(a),
      });
      questions.push({
        question: `measuring.${poi}` as "measuring.park",
        anchor: pin(a),
      });
    }
  }
  const constraints = questions.map((asked, i) => {
    const r = computeAnswer(answerMap, {
      units: "metric",
      now,
      hider,
      ...asked,
    } as AnswerInput);
    if (r.status !== "answer") throw new Error("answer unavailable");
    return constraint(`c${i}`, { kind: "question", asked, answer: r.answer });
  });

  const engine = new EliminationEngine({
    bundle,
    layers: {},
    dem: answerMap.dem,
  });
  const hiderStation = bundle.stations.id[hiderIndex]!;
  let previous = Infinity;
  for (let n = 5; n <= constraints.length; n += 5) {
    const r = engine.eliminate(input(constraints.slice(0, n), {
      zoneRadius: m(500),
    }));
    expect(r.remaining, `after ${n} constraints`).toContain(hiderStation);
    expect(r.remaining.length).toBeLessThanOrEqual(previous);
    previous = r.remaining.length;
  }
  expect(previous).toBeLessThan(100);
  // A warm engine and a cold one give the same result.
  const cold = new EliminationEngine({
    bundle,
    layers: {},
    dem: answerMap.dem,
  }).eliminate(input(constraints, { zoneRadius: m(500) }));
  expect(cold.remaining.length).toBe(previous);

  const { candidates, mask } = engine.mask(
    input(constraints, { zoneRadius: m(500) }),
  );
  expect(candidates.length).toBeGreaterThan(0);
  expect(candidates.length).toBeLessThanOrEqual(previous);
  expect(mask.length).toBeGreaterThan(0);
}, 120_000);
