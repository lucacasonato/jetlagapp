// Real answers on the Monaco fixture map. The places are real (Casino
// square, Fontvieille, Port Hercule, Beausoleil) and the expectations were
// checked by hand against the map and the rules, not copied from the engine.
// Vitest (`real-map.test.ts`) and Deno (`real-map_test.ts`) run the same
// list, so a result that depends on the runtime fails in one of them.
import {
  type AnswerInput,
  type AnswerResult,
  computeAnswer,
  geodesicDistanceM,
} from "@jetlag/geo";
import type { RealFixtureMap } from "../src/real-map.ts";

/** `[lon, lat]` in degrees. */
export const PLACES = {
  /** Place du Casino, on the cliff above the sea. */
  casino: [7.4276, 43.7396],
  /** Fontvieille, on reclaimed land at the foot of the Rock. */
  fontvieille: [7.4165, 43.7295],
  /** Port Hercule at sea level. */
  port: [7.4225, 43.7345],
  /** Boulevard du General Leclerc in Beausoleil, France. */
  beausoleil: [7.4245, 43.7455],
  /** Larvotto beach, east of the Grimaldi Forum. */
  larvotto: [7.4355, 43.7455],
} as const satisfies Record<string, readonly [number, number]>;

export type Place = keyof typeof PLACES;

const NOW = "2026-12-22T18:00:00Z";

function input(
  question: string,
  seeker: Place,
  hider: Place,
): AnswerInput {
  const now = Temporal.Instant.from(NOW);
  const [hLon, hLat] = PLACES[hider];
  const [sLon, sLat] = PLACES[seeker];
  return {
    units: "metric",
    now,
    hider: {
      lon: hLon,
      lat: hLat,
      accuracyM: 5,
      fixAt: now.subtract({ seconds: 5 }),
    },
    question,
    anchor: { lon: sLon, lat: sLat, accuracyM: 5 },
  } as AnswerInput;
}

export type Case = {
  readonly id: string;
  readonly question: string;
  readonly seeker: Place;
  readonly hider: Place;
  /** What the case checks, in words. */
  readonly why: string;
  /** The answer value (`{ place }` for tentacles). */
  readonly answer: unknown;
};

export const CASES: readonly Case[] = [
  {
    id: "radar-2km-yes",
    question: "radar.r3",
    seeker: "casino",
    hider: "fontvieille",
    why: "Fontvieille is 1.43 km from the Casino, inside 2 km.",
    answer: "yes",
  },
  {
    id: "radar-2km-no",
    question: "radar.r3",
    seeker: "fontvieille",
    hider: "larvotto",
    why: "Larvotto is 2.35 km from Fontvieille, outside 2 km.",
    answer: "no",
  },
  {
    id: "admin-country-same",
    question: "matching.admin_1",
    seeker: "casino",
    hider: "fontvieille",
    why: "Both are in the Principality.",
    answer: "yes",
  },
  {
    id: "coast-further-fontvieille",
    question: "measuring.coastline",
    seeker: "casino",
    hider: "fontvieille",
    why:
      "The coast is 20 m from the Casino and 170 m from the Fontvieille point.",
    answer: "further",
  },
  {
    id: "sea-level-port-lower",
    question: "measuring.sea_level",
    seeker: "casino",
    hider: "port",
    why: "The port is lower than the Casino terrace.",
    answer: "closer",
  },
  {
    id: "border-closer-casino",
    question: "measuring.international_border",
    seeker: "fontvieille",
    hider: "casino",
    why:
      "The French border is 275 m from the Casino and 336 m from Fontvieille.",
    answer: "closer",
  },
  {
    id: "mountain-nearer-fontvieille",
    question: "measuring.mountain",
    seeker: "casino",
    hider: "fontvieille",
    why: "The only peak, Chemin des Revoires, is above Fontvieille.",
    answer: "closer",
  },
  {
    id: "landmass-same",
    question: "matching.landmass",
    seeker: "casino",
    hider: "fontvieille",
    why: "One landmass.",
    answer: "yes",
  },
  {
    id: "street-different",
    question: "matching.street_or_path",
    seeker: "casino",
    hider: "fontvieille",
    why: "Place du Casino and Avenue Albert II.",
    answer: "no",
  },
  {
    id: "museum-nearest-differs",
    question: "matching.museum",
    seeker: "casino",
    hider: "fontvieille",
    why: "Hauser & Wirth by the Casino, Musee naval at Fontvieille.",
    answer: "no",
  },
  {
    id: "tentacle-museums",
    question: "tentacle.museums",
    seeker: "casino",
    hider: "fontvieille",
    why:
      "Of the ten museums within 2 km of the Casino, the Musee naval is nearest to Fontvieille.",
    answer: { place: "osm:n5589249921" },
  },
];

export function run(map: RealFixtureMap, c: Case): AnswerResult {
  return computeAnswer(map.answerMap, input(c.question, c.seeker, c.hider));
}

/** Straight-line distance between two places, in metres. */
export function distanceM(a: Place, b: Place): number {
  const [aLon, aLat] = PLACES[a];
  const [bLon, bLat] = PLACES[b];
  return geodesicDistanceM({ lon: aLon, lat: aLat }, { lon: bLon, lat: bLat });
}
