// The central event union and its visibility registry (05 §4.5).
//
// To add an event module (say `FooEvent` in `foo.ts`, with
// `export const fooVisibility = defineVisibility<FooEvent>({...})`):
//   1. import both here,
//   2. add `| FooEvent` to `GameEvent`,
//   3. replace `{}` below with `mergeRules(fooVisibility, ...)`.
// Skipping step 3 fails the type check, because `createVisibility` needs a
// rule for every type in `GameEvent`.

import {
  type CorrectionEvent,
  correctionVisibility,
} from "./corrections/state.ts";
import { type CurseEvent, curseVisibility } from "./curses/state.ts";
import { type DeckEvent, deckVisibility } from "./deck/state.ts";
import {
  type GameLifecycleEvent,
  gameLifecycleVisibility,
} from "./game/state.ts";
import { type RunEvent, runVisibility } from "./run/state.ts";
import { type ScoringEvent, scoringVisibility } from "./score/settlement.ts";
import { type QuestionEvent, questionVisibility } from "./questions/state.ts";
import { type PowerupEvent, powerupVisibility } from "./powerups/state.ts";
import { type FeedEvent, feedVisibility } from "./feed/state.ts";
import {
  createVisibility,
  type EventVisibility,
  mergeRules,
} from "./visibility.ts";

// Each rules task adds its event union here.
export type GameEvent =
  | GameLifecycleEvent
  | RunEvent
  | DeckEvent
  | ScoringEvent
  | QuestionEvent
  | CurseEvent
  | PowerupEvent
  | CorrectionEvent
  | FeedEvent;

export const gameVisibility: EventVisibility<GameEvent> = createVisibility<
  GameEvent
>(mergeRules(
  gameLifecycleVisibility,
  runVisibility,
  deckVisibility,
  scoringVisibility,
  questionVisibility,
  curseVisibility,
  powerupVisibility,
  correctionVisibility,
  feedVisibility,
));
