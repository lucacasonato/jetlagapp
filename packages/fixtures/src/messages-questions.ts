// Message fixtures for the question components (DS-08). Same rules as
// `messages.ts`: stories take text from here only, each entry is a message
// reference, and the texts are in `messages/en/fixture-questions.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const questionMessages = {
  curse: {
    spotty: ref("fixture.question.curseSpotty"),
    void: ref("fixture.question.curseVoid"),
    drained: ref("fixture.question.curseDrained"),
    zipped: ref("fixture.question.curseZipped"),
  },
  /** Why a category or a question cannot be asked. */
  reason: {
    spotty: ref("fixture.question.reasonSpotty"),
    size: ref("fixture.question.reasonSize"),
    drained: ref("fixture.question.reasonDrained"),
    pending: ref("fixture.question.reasonPending"),
  },
  strip: {
    noQuestion: ref("fixture.question.noQuestion"),
    move: ref("fixture.question.moveWindow"),
  },
  explain: {
    inside: ref("fixture.question.explainInside"),
    outside: ref("fixture.question.explainOutside"),
    diagram: ref("fixture.question.diagram"),
  },
  photoAlt: ref("fixture.question.photoAlt"),
  /** Map rule text per category, as a map's content would give it. */
  definition: {
    matching: ref("fixture.question.definitionMatching"),
    measuring: ref("fixture.question.definitionMeasuring"),
    radar: ref("fixture.question.definitionRadar"),
    thermometer: ref("fixture.question.definitionThermometer"),
    photo: ref("fixture.question.definitionPhoto"),
    tentacle: ref("fixture.question.definitionTentacle"),
  },
  example: {
    in: [
      ref("fixture.question.exampleIn"),
      ref("fixture.question.exampleIn2"),
    ],
    out: [
      ref("fixture.question.exampleOut"),
      ref("fixture.question.exampleOut2"),
    ],
  },
} as const;

/** Names of places on the fixture map, as user-visible data. */
export const FIXTURE_PLACE_NAMES: readonly string[] = [
  "Kunsthaus",
  "Landesmuseum",
  "Museum Rietberg",
  "Uhrenmuseum Beyer",
  "Zoologisches Museum",
  "Haus Konstruktiv",
];

/** A curator's note on a map rule. User-entered text on the map. */
export const FIXTURE_CURATOR_NOTE =
  "Checked against the city's museum list in May.";
