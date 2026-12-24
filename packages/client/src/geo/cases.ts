// Shared inputs of the geo host tests on the Monaco fixture map (MAP-08): the
// pack files, the hider's questions and the seekers' constraints. Used by the
// Vitest, Deno and browser tests, so they cannot drift apart. Test support,
// not part of the package's API.
import { REAL_MAP_PINS, type RealMapReader } from "@jetlag/fixtures";
import type { EliminationInput } from "@jetlag/geo";
import { type GeoAnswerInput, type GeoFix, m } from "@jetlag/rules";
import {
  CASES,
  type Place,
  PLACES,
} from "../../../fixtures/test/real-map-cases.ts";
import type { MapPackSource } from "./pack.ts";

export { type Place, PLACES };

/** The pack of the Monaco map, read file by file from `reader`. */
export async function monacoPackSource(
  reader: RealMapReader,
): Promise<MapPackSource> {
  const pin = REAL_MAP_PINS.monaco;
  return {
    manifest: await reader(`${pin}.manifest.json`),
    manifestSha256: pin,
    read: async (path) => {
      try {
        return await reader(path.slice(path.lastIndexOf("/") + 1));
      } catch {
        return null;
      }
    },
  };
}

/** The instant every case is judged at. A function: Temporal may be loaded after this module. */
export const now = (): Temporal.Instant =>
  Temporal.Instant.from("2026-12-22T18:00:00Z");

export function fix(place: Place, ageSeconds = 5, accuracyM = 5): GeoFix {
  const [lon, lat] = PLACES[place];
  return {
    lon,
    lat,
    accuracyM,
    fixAt: now().subtract({ seconds: ageSeconds }),
  };
}

/** A hider's question as the device computes it: the seekers' ask point and the hider's own fix. */
export function ask(
  question: string,
  seeker: Place,
  hider: GeoFix | null,
): GeoAnswerInput {
  return {
    question: question as GeoAnswerInput["question"],
    units: "metric",
    now: now(),
    hider,
    anchor: fix(seeker, 0),
  };
}

/**
 * Cases the map's own availability report disables (MAP-05): the bundle marks
 * `admin_division_1` below half coverage, so the port refuses the question on
 * the device and on the server alike (`GeoUnavailableError`, see pack.test.ts).
 */
const DISABLED_ON_THE_PACK: ReadonlySet<string> = new Set([
  "admin-country-same",
]);

/**
 * The Monaco cases of MAP-08, checked by hand against the map, as the hider's
 * device asks them. `answer` is the value or `{ place }`.
 */
export const hiderQuestions = (): readonly {
  id: string;
  input: GeoAnswerInput;
  answer: unknown;
}[] =>
  CASES.filter((c) => !DISABLED_ON_THE_PACK.has(c.id)).map((c) => ({
    id: c.id,
    input: ask(c.question, c.seeker, fix(c.hider)),
    answer: c.answer,
  }));

/** The seekers' constraints: the smallest radar around the Casino answered yes. */
export function monacoElimination(): EliminationInput {
  const [lon, lat] = PLACES.casino;
  return {
    units: "metric",
    zoneRadius: m(500),
    generation: 0,
    strict: false,
    constraints: [{
      id: "q1",
      generation: 0,
      enabled: true,
      possiblyFalse: false,
      inEndGame: false,
      spec: {
        kind: "question",
        asked: { question: "radar.r1", anchor: { lon, lat, accuracyM: 5 } },
        answer: "yes",
      },
    }],
  };
}
