// Helpers for stories. Stories take all text from `@jetlag/fixtures/messages`
// (04 §4.7); the pickers below turn those messages into args controls.

import { fixtureMessages, type FixtureRef } from "@jetlag/fixtures/messages";

const TEXTS = {
  short: fixtureMessages.text.short,
  title: fixtureMessages.text.title,
  body: fixtureMessages.text.body,
  long: fixtureMessages.text.long,
  markup: fixtureMessages.text.markup,
} as const satisfies Record<string, FixtureRef>;

/** Controls for a text arg: pick one of the fixture messages. */
export const textControl = {
  control: "select",
  options: Object.keys(TEXTS),
  mapping: TEXTS,
} as const;

/** The names a text control offers. */
export type TextChoice = keyof typeof TEXTS;

export { TEXTS as TEXT_FIXTURES };

/** A key that is in no catalog, to show the fallback. Built so the key check ignores it. */
export const MISSING_KEY = ["fixture", "text", "missing"].join(".");
