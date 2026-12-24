// Message fixtures for the game, time, lobby and onboarding components
// (DS-06). Same rules as `messages.ts`: stories take text from here only,
// each entry is a message reference, and the texts are in
// `messages/en/fixture-game.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string): FixtureRef => ({ key });

export const gameMessages = {
  /** Labels for timers. */
  label: {
    answer: ref("fixture.game.labelAnswer"),
    hiding: ref("fixture.game.labelHiding"),
    curse: ref("fixture.game.labelCurse"),
    cooldown: ref("fixture.game.labelCooldown"),
    move: ref("fixture.game.labelMove"),
    long: ref("fixture.game.labelLong"),
  },
  value: {
    long: ref("fixture.game.valueLong"),
  },
  action: {
    goOffline: ref("fixture.game.goOffline"),
    goOfflineUrgent: ref("fixture.game.goOfflineUrgent"),
    goOnline: ref("fixture.game.goOnline"),
    nextRun: ref("fixture.game.nextRun"),
  },
  reason: {
    notOffered: ref("fixture.game.notOffered"),
  },
} as const;

/** A duration written out, for values such as a card's per-size time. */
export const durationText = (value: Temporal.Duration): FixtureRef => ({
  key: "fixture.game.duration",
  params: { value },
});

/** The scrubber buttons of the time stories. */
export const scrubBack = (step: Temporal.Duration): FixtureRef => ({
  key: "fixture.game.scrubBack",
  params: { step },
});

export const scrubForward = (step: Temporal.Duration): FixtureRef => ({
  key: "fixture.game.scrubForward",
  params: { step },
});
