// Message fixtures for the scoring and results components (DS-12). Same rules
// as `messages.ts`: stories take text from here only, each entry is a message
// reference, and the texts are in `messages/en/fixture-results.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const resultsMessages = {
  /** Names of cards in a hand, as the content files name them. */
  card: {
    timeBonus: ref("fixture.results.cardTimeBonus"),
    percent: ref("fixture.results.cardPercent"),
    duplicate: ref("fixture.results.cardDuplicate"),
  },
  award: {
    egg: ref("fixture.results.awardEgg"),
  },
  /** Buttons of the stories. */
  action: {
    replay: ref("fixture.results.replay"),
    correct: ref("fixture.results.correct"),
    original: ref("fixture.results.original"),
    hider: ref("fixture.results.hider"),
    seeker: ref("fixture.results.seeker"),
    reveal: ref("fixture.results.reveal"),
  },
} as const;
