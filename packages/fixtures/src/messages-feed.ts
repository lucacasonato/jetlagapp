// Message fixtures for the feed components (DS-07). Same rules as
// `messages.ts`: stories take text from here only, each entry is a message
// reference, and the texts are in `messages/en/fixture-feed.json`.

import type { FixtureRef } from "./messages.ts";

const ref = (key: string, params?: Record<string, unknown>): FixtureRef =>
  params === undefined ? { key } : { key, params };

export const feedMessages = {
  action: {
    receive: ref("fixture.feed.receive"),
    send: ref("fixture.feed.send"),
    softBlockOn: ref("fixture.feed.softBlockOn"),
    softBlockOff: ref("fixture.feed.softBlockOff"),
    grant: ref("fixture.feed.grant"),
    openOutbox: ref("fixture.feed.openOutbox"),
  },
  reason: {
    zippedLip: ref("fixture.feed.zippedLip"),
    stale: ref("fixture.feed.problemStale"),
  },
  name: {
    photo: ref("fixture.feed.photo"),
    video: ref("fixture.feed.video"),
    channel: ref("fixture.feed.channel"),
    location: ref("fixture.feed.location"),
  },
  alt: {
    platform: ref("fixture.feed.altPlatform"),
    tram: ref("fixture.feed.altTram"),
  },
  summary: {
    message: ref("fixture.feed.summaryMessage"),
    reaction: ref("fixture.feed.summaryReaction"),
    answer: ref("fixture.feed.summaryAnswer"),
    evidence: ref("fixture.feed.summaryEvidence"),
  },
  card: {
    title: ref("fixture.feed.cardTitle"),
    summary: ref("fixture.feed.cardSummary"),
    detail: ref("fixture.feed.cardDetail"),
    payload: ref("fixture.feed.cardPayload"),
  },
  reconciled: ref("fixture.feed.reconciled"),
  voiceExcerpt: ref("fixture.feed.voiceExcerpt"),
  openedLocation: ref("fixture.feed.openedLocation"),
} as const;

/** Readouts of the story harnesses: counters with plural rules. */
export const feedReadout = {
  sent: (count: number): FixtureRef => ref("fixture.feed.sent", { count }),
  overridden: (count: number): FixtureRef =>
    ref("fixture.feed.overridden", { count }),
  recorded: (count: number): FixtureRef =>
    ref("fixture.feed.recorded", { count }),
  discarded: (count: number): FixtureRef =>
    ref("fixture.feed.discarded", { count }),
  tooShort: (count: number): FixtureRef =>
    ref("fixture.feed.tooShort", { count }),
  permissionAsked: (count: number): FixtureRef =>
    ref("fixture.feed.permissionAsked", { count }),
  retried: (count: number): FixtureRef =>
    ref("fixture.feed.retried", { count }),
  loaded: (count: number): FixtureRef => ref("fixture.feed.loaded", { count }),
  lastAction: (action: string): FixtureRef =>
    ref("fixture.feed.lastAction", { action }),
  haptics: (log: string): FixtureRef => ref("fixture.feed.haptics", { log }),
  lastDuration: (duration: Temporal.Duration): FixtureRef =>
    ref("fixture.feed.lastDuration", { duration }),
  playing: (position: Temporal.Duration): FixtureRef =>
    ref("fixture.feed.playing", { position }),
  advance: (step: Temporal.Duration): FixtureRef =>
    ref("fixture.feed.advance", { step }),
};
