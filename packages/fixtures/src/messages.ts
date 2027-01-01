// Message fixtures for stories and tests (04 §4.7, §6.5). Stories take text
// from here only, never as inline strings. Each entry is a message reference
// (a key with parameters), so it resolves in whatever locale the gallery
// shows: catalog, pseudo or right-to-left. The texts are in
// `messages/en/fixture.json`, a catalog of its own that never ships.
//
// Parameters that hold Temporal values are built by functions, because
// Temporal must be loaded first (`loadTemporal()` from @jetlag/time).

import type { PairedLength } from "@jetlag/rules";

/** A message key with its parameters. Structurally the same as `MsgRef`. */
export interface FixtureRef {
  readonly key: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

const ref = (key: string, params?: Record<string, unknown>): FixtureRef =>
  params === undefined ? { key } : { key, params };

/** Plain messages, by name. */
export const fixtureMessages = {
  text: {
    short: ref("fixture.text.short"),
    title: ref("fixture.text.title"),
    body: ref("fixture.text.body"),
    /** German compound words, for wrapping tests. */
    long: ref("fixture.text.long"),
    /** Bold and italic markup. */
    markup: ref("fixture.text.markup"),
  },
  action: {
    ask: ref("fixture.action.ask"),
    share: ref("fixture.action.share"),
    long: ref("fixture.action.long"),
  },
  reason: {
    pending: ref("fixture.reason.pending"),
  },
  icon: {
    radar: ref("fixture.icon.radar"),
    curse: ref("fixture.icon.curse"),
    powerup: ref("fixture.icon.powerup"),
    timeBonus: ref("fixture.icon.timeBonus"),
  },
  announce: {
    overdue: ref("fixture.announce.overdue"),
  },
  screen: {
    hint: ref("fixture.screen.hint"),
  },
} as const;

/** "Meet at {name} station." The name is a user-supplied string. */
export const station = (name: string): FixtureRef =>
  ref("fixture.text.station", { name });

/** "Waiting for {count} player(s)", with plural rules. */
export const waiting = (count: number): FixtureRef =>
  ref("fixture.text.waiting", { count });

/** Shows a formatted value (from `@jetlag/ui` formatters) as text. */
export const value = (formatted: string): FixtureRef =>
  ref("fixture.text.value", { value: formatted });

/** "{remaining} left to answer", in the narrow duration style. */
export const timeLeft = (remaining: Temporal.Duration): FixtureRef =>
  ref("fixture.time.left", { remaining });

/** A countdown in digital style: `4:32`. */
export const digitalTime = (remaining: Temporal.Duration): FixtureRef =>
  ref("fixture.time.digital", { remaining });

/** "Game day starts {start}" in the game's time zone. */
export const startsAt = (start: Temporal.Instant): FixtureRef =>
  ref("fixture.time.starts", { start });

/** "Seekers are {distance} away." in the game's unit system. */
export const distanceAway = (metres: number): FixtureRef =>
  ref("fixture.distance.away", { distance: { metres } });

/** A rules value (paired imperial and metric), never converted. */
export const radarWithin = (radius: PairedLength): FixtureRef =>
  ref("fixture.distance.radar", { radius });

/** "Answer deadline in {remaining}." for announcements. */
export const deadlineAnnouncement = (
  remaining: Temporal.Duration,
): FixtureRef => ref("fixture.announce.deadline", { remaining });

/** The pending-questions line of the demo screen. */
export const pendingQuestions = (count: number): FixtureRef =>
  ref("fixture.screen.pending", { count });

// Fixtures for the display, feedback and container components (DS-04b).
export { displayMessages } from "./messages-display.ts";

// Fixtures for the flow, reference, media and session components (DS-04c).
export { flowMessages, rulesRadius } from "./messages-flow.ts";
// Fixtures for the feed components (DS-07).
export { feedMessages, feedReadout } from "./messages-feed.ts";
// Fixtures for the card, curse, dice and pause components (DS-09).
export {
  cardMessages,
  clearRequirementKey,
  costConditionKey,
} from "./messages-cards.ts";
// Fixtures for the game, time, lobby and onboarding components (DS-06).
export {
  durationText,
  gameMessages,
  scrubBack,
  scrubForward,
} from "./messages-game.ts";

// Fixtures for the navigation components (DS-05).
export {
  navBackResult,
  navDepth,
  navDirty,
  navMessages,
  navReselected,
  navRow,
  navSelected,
  navVetoes,
} from "./messages-nav.ts";
// Fixtures for the question components (DS-08).
export {
  FIXTURE_CURATOR_NOTE,
  FIXTURE_PLACE_NAMES,
  questionMessages,
} from "./messages-questions.ts";
// Fixtures for the scoring and results components (DS-12).
export { resultsMessages } from "./messages-results.ts";
// Fixtures for the map components (DS-10a).
export {
  askedFrom,
  askPreview,
  frameRate,
  mapMessages,
  mapScale,
  tapped,
} from "./messages-map.ts";
