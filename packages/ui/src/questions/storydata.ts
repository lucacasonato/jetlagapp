// Shared data for the question stories (DS-08), from the fixtures. Call these
// from a story's render, not at module load, because the fixtures use
// Temporal.
//
// `fromGame` shows how a controller turns a folded question record into a
// view. The seeker's mapping reads only the fields a seeker's stream holds:
// it never touches the computation or the true provenance.

import {
  type AnyGameStateName,
  fixtureEpoch,
  fixturePictures,
  gameState,
  questionsBySize,
} from "@jetlag/fixtures";
import {
  FIXTURE_CURATOR_NOTE,
  FIXTURE_PLACE_NAMES,
  questionMessages,
} from "@jetlag/fixtures/messages";
import {
  deadlineAt,
  getCategory,
  type PairedLength,
  type QuestionCategory,
  type QuestionRecord,
} from "@jetlag/rules";
import { type TextContent, type UserText, userText } from "../msg.ts";
import {
  type ActiveItem,
  type AnswerView,
  type CatalogCategory,
  type CategoryDefinitionView,
  type ComputedProposal,
  type FeatureView,
  type HiderQuestion,
  type PinView,
  QUESTION_CATEGORIES,
  type QuestionRef,
  type QuestionState,
  type SeekerQuestion,
} from "./questions.ts";

const at = (seconds: number): Temporal.Instant =>
  fixtureEpoch().add({ seconds });

/** When the question stories start their clock: two minutes into a five-minute deadline. */
export function storyQuestionClock(): Temporal.Instant {
  return at(120);
}

export const STORY_MAP_VERSION = "12";

/** The first question of a category in a medium game, with its printed distance. */
export function storyRef(category: QuestionCategory): QuestionRef {
  const def = questionsBySize("M").find((q) =>
    q.def.category === category &&
    q.def.id !== "radar.choose"
  )!.def;
  const param = def.param;
  return {
    id: def.id,
    category,
    ...(param === undefined || "kind" in param
      ? {}
      : { distance: param as PairedLength }),
  };
}

const DEFAULT_ANSWER: Readonly<Record<QuestionCategory, () => AnswerView>> = {
  matching: () => ({ kind: "yes" }),
  measuring: () => ({ kind: "closer" }),
  radar: () => ({ kind: "yes" }),
  thermometer: () => ({ kind: "hotter" }),
  photo: () => {
    const pictures = fixturePictures();
    return {
      kind: "photo",
      photos: [{
        id: "photo-1",
        src: pictures.platform,
        alt: questionMessages.photoAlt,
      }],
    };
  },
  tentacle: () => ({ kind: "place", name: userText(FIXTURE_PLACE_NAMES[0]!) }),
};

export function storyAnswer(category: QuestionCategory): AnswerView {
  return DEFAULT_ANSWER[category]();
}

const ASKER: UserText = userText("Ben");

export interface StoryQuestionOptions {
  readonly id?: string;
  readonly repetition?: number;
  readonly answer?: AnswerView;
  readonly provenance?: "computed" | "asserted" | "human";
  readonly tricksterWindow?: boolean;
  readonly audit?: "corrected" | "disputed";
  readonly curse?: TextContent;
  readonly blockedReason?: TextContent;
  readonly pins?: readonly PinView[];
  readonly paused?: boolean;
}

const ANSWERED: readonly QuestionState[] = [
  "answered",
  "cannotAnswer",
  "notWithinReach",
  "null",
];
const OPEN: readonly QuestionState[] = ["pending", "overdue", "answerQueued"];

function publicFields(
  state: QuestionState,
  category: QuestionCategory,
  options: StoryQuestionOptions,
) {
  const ref = storyRef(category);
  const reward = getCategory(category).reward;
  const answered = ANSWERED.includes(state);
  const answer: AnswerView | undefined = !answered
    ? undefined
    : state === "cannotAnswer"
    ? { kind: "cannot_answer" }
    : state === "notWithinReach"
    ? { kind: "not_within_reach" }
    : state === "null"
    ? { kind: "null" }
    : options.answer ?? storyAnswer(category);
  const overdue = state === "overdue";
  return {
    id: options.id ?? `q-${state}-${category}`,
    question: ref,
    state,
    repetition: options.repetition ?? 1,
    cost: { draw: reward.draw, keep: reward.keep },
    ...(state === "catalog" || state === "draft" || state === "blocked"
      ? {}
      : { askedBy: ASKER, askedAt: at(0) }),
    ...(options.pins === undefined ? {} : { pins: options.pins }),
    ...(OPEN.includes(state)
      ? {
        deadline: {
          startedAt: at(0),
          deadline: overdue ? at(60) : at(300),
          ...(options.paused === true
            ? {
              pausedAt: at(100),
              pausedReason: "move" as const,
              remainingAtPause: Temporal.Duration.from({ seconds: 200 }),
            }
            : {}),
        },
      }
      : {}),
    ...(answer === undefined ? {} : { answer }),
    ...(answered
      ? {
        provenance: {
          kind: options.provenance ??
            (category === "photo" ? "human" : "computed"),
        } as const,
      }
      : {}),
    tricksterWindow: options.tricksterWindow ?? false,
    mapVersion: STORY_MAP_VERSION,
    ...(options.audit === undefined ? {} : { audit: options.audit }),
    ...(options.curse === undefined ? {} : { curse: options.curse }),
    ...(options.blockedReason === undefined
      ? {}
      : { blockedReason: options.blockedReason }),
    ...(state === "randomized" ? { replacementId: "q-pending-radar" } : {}),
  };
}

/** A seeker's view of a question in `state`. */
export function seekerQuestion(
  state: QuestionState,
  category: QuestionCategory,
  options: StoryQuestionOptions = {},
): SeekerQuestion {
  return { viewer: "seeker", ...publicFields(state, category, options) };
}

/** A hider's view: the same, with what only the hider's team knows. */
export function hiderQuestion(
  state: QuestionState,
  category: QuestionCategory,
  options: StoryQuestionOptions & { readonly tricksterUsed?: boolean } = {},
): HiderQuestion {
  const answered = ANSWERED.includes(state);
  const asserted = options.provenance === "asserted";
  return {
    viewer: "hider",
    ...publicFields(state, category, options),
    private: {
      tricksterUsed: options.tricksterUsed ?? false,
      ...(answered
        ? {
          reward: {
            drew: getCategory(category).reward.draw,
            kept: getCategory(category).reward.keep,
          },
          ...(asserted
            ? {
              asserted: {
                reason: "stale" as const,
                age: Temporal.Duration.from({ minutes: 6 }),
              },
            }
            : category === "photo"
            ? {}
            : {
              basis: { fix: { at: at(52), accuracyM: 12 }, computedAt: at(60) },
            }),
        }
        : {}),
      explanation: questionMessages.explain.inside,
    },
  };
}

export const STORY_STATES: readonly QuestionState[] = [
  "catalog",
  "draft",
  "queued",
  "pending",
  "answerQueued",
  "answered",
  "vetoed",
  "randomized",
  "overdue",
  "cannotAnswer",
  "notWithinReach",
  "null",
  "blocked",
  "autoVetoed",
];

/** One card per state, in the category that shows that state best. */
export function storyStateCard(state: QuestionState): SeekerQuestion {
  const category: QuestionCategory = state === "notWithinReach"
    ? "tentacle"
    : state === "null"
    ? "matching"
    : state === "cannotAnswer"
    ? "photo"
    : "radar";
  return seekerQuestion(state, category, {
    repetition: state === "catalog" ? 2 : 1,
    ...(state === "autoVetoed" ? { curse: questionMessages.curse.void } : {}),
    ...(state === "blocked"
      ? { blockedReason: questionMessages.reason.drained }
      : {}),
  });
}

/** The pins of a thermometer: where the seekers started, and where they are. */
export function storyPins(): readonly PinView[] {
  return [
    { id: "pin-start", kind: "start", manual: false, at: at(-600) },
    { id: "pin-end", kind: "end", manual: true, at: at(0) },
  ];
}

/** What a proposal says: the answer, the fix behind it and when it was computed. */
export function storyProposal(
  answer: AnswerView,
  options: { readonly borderline?: boolean } = {},
): ComputedProposal {
  return {
    answer,
    mapVersion: STORY_MAP_VERSION,
    computedAt: at(60),
    fix: { at: at(52), accuracyM: 12 },
    borderline: options.borderline ?? false,
  };
}

export function storyFeatures(count = 6): readonly FeatureView[] {
  return FIXTURE_PLACE_NAMES.slice(0, count).map((name, index) => ({
    id: `feature-${index}`,
    name: userText(name),
    distanceMetres: 420 + index * 380,
  }));
}

export function storyDefinition(
  category: QuestionCategory,
  name: TextContent = questionMessages.definition[category],
): CategoryDefinitionView {
  return {
    id: `definition-${category}`,
    category,
    name: { key: `question.category.${category}.name` },
    definition: name,
    count: 42,
    includedExamples: questionMessages.example.in,
    excludedExamples: questionMessages.example.out,
    curatorNote: userText(FIXTURE_CURATOR_NOTE),
    mapVersion: STORY_MAP_VERSION,
  };
}

export function storyDefinitions(): readonly CategoryDefinitionView[] {
  return QUESTION_CATEGORIES.map((category) => storyDefinition(category));
}

/** The catalog of a medium game: tiles and a catalog card for each question. */
export function storyCatalog(
  options: { readonly spotty?: QuestionCategory; readonly repeat?: string } =
    {},
): {
  readonly categories: readonly CatalogCategory[];
  readonly entries: readonly SeekerQuestion[];
} {
  const all = questionsBySize("M");
  const categories: CatalogCategory[] = QUESTION_CATEGORIES.map((category) => {
    const list = all.filter((q) => q.def.category === category);
    const reward = getCategory(category).reward;
    const locked = options.spotty === category;
    return {
      category,
      cost: { draw: reward.draw, keep: reward.keep },
      remaining: category === "photo" ? 0 : list.length,
      total: list.length,
      state: locked
        ? "disabled"
        : category === "photo"
        ? "allAsked"
        : "available",
      ...(locked ? { disabledReason: questionMessages.reason.spotty } : {}),
    };
  });
  const entries = all.map((q, index): SeekerQuestion => {
    const param = q.def.param;
    const base = seekerQuestion("catalog", q.def.category, {
      id: q.def.id,
      repetition: q.def.id === options.repeat ? 2 : 1,
      ...(index === 3
        ? { blockedReason: questionMessages.reason.drained }
        : {}),
    });
    return {
      ...base,
      question: {
        id: q.def.id,
        category: q.def.category,
        ...(param === undefined || "kind" in param
          ? {}
          : { distance: param as PairedLength }),
      },
    };
  });
  return { categories, entries };
}

/** Items of the active strip, for a seeker or a hider. */
export function storyActiveItems(
  kind: "none" | "one" | "many",
): readonly ActiveItem[] {
  if (kind === "none") return [];
  const question: ActiveItem = {
    id: "item-question",
    kind: "question",
    category: "radar",
    label: { key: "question.category.radar.name" },
    timer: { kind: "answer", deadline: at(300), startedAt: at(0) },
  };
  if (kind === "one") return [question];
  return [
    question,
    {
      id: "item-curse",
      kind: "curse",
      label: questionMessages.curse.zipped,
      blocking: true,
      timer: { kind: "curse", deadline: at(900), startedAt: at(0) },
    },
    {
      id: "item-void",
      kind: "curse",
      label: questionMessages.curse.void,
      untilCleared: true,
    },
    {
      id: "item-move",
      kind: "move",
      label: questionMessages.strip.move,
      timer: { kind: "move", deadline: at(240), startedAt: at(0) },
    },
    {
      id: "item-traps",
      kind: "timeTraps",
      label: questionMessages.strip.move,
      count: 2,
    },
  ];
}

/** The seekers' strip when nothing is pending. */
export function storyNoQuestionItems(): readonly ActiveItem[] {
  return [{
    id: "item-none",
    kind: "noQuestion",
    label: questionMessages.strip.noQuestion,
  }];
}

// ---------------------------------------------------------------------------
// From a real game

function nameOf(
  game: ReturnType<typeof gameState>,
  membershipId: string,
): UserText {
  const member = game.room.memberships.find((m) => m.id === membershipId);
  const user = game.room.users.find((u) => u.id === member?.userId);
  return userText(user?.displayName ?? membershipId);
}

function answerView(record: QuestionRecord): AnswerView | undefined {
  const sent = record.answer;
  if (sent === null) return undefined;
  const a = sent.answer;
  switch (a.kind) {
    case "place":
      return { kind: "place", name: userText(a.featureId) };
    case "photo":
      return { kind: "photo", photos: [] };
    default:
      return { kind: a.kind };
  }
}

function stateOf(record: QuestionRecord): QuestionState {
  if (record.status === "pending") return "pending";
  if (record.status === "overdue") return "overdue";
  switch (record.outcome) {
    case "vetoed":
      return "vetoed";
    case "auto_vetoed":
      return "autoVetoed";
    case "randomized_away":
      return "randomized";
    case "cannot_answer":
      return "cannotAnswer";
    default:
      break;
  }
  const a = record.answer?.answer.kind;
  if (a === "not_within_reach") return "notWithinReach";
  if (a === "null") return "null";
  return "answered";
}

/**
 * The last question of a fixture game. A seeker's view takes the public
 * fields of the record only: the record in this fixture is the hider's full
 * fold, so the mapping is where the seeker's cut is drawn.
 */
export function fromGame(
  name: AnyGameStateName,
  viewer: "seeker" | "hider",
): SeekerQuestion | HiderQuestion {
  const game = gameState(name);
  const run = game.state.runs.at(-1)!;
  const record = run.questions.at(-1)!;
  const state = stateOf(record);
  const open = state === "pending" || state === "overdue";
  const projected = open ? deadlineAt(game.state, run, record) : null;
  const category = getCategory(record.category);
  const def =
    questionsBySize("M").find((q) => q.def.id === record.catalogId)!.def;
  const param = def.param;
  const answer = answerView(record);
  const provenance = record.answer?.publicProvenance;
  const base: SeekerQuestion = {
    viewer: "seeker",
    id: record.id,
    question: {
      id: record.catalogId,
      category: record.category,
      ...(param === undefined || "kind" in param
        ? {}
        : { distance: param as PairedLength }),
    },
    state,
    repetition: record.repetition,
    cost: { draw: category.reward.draw, keep: category.reward.keep },
    askedBy: nameOf(game, record.askedBy),
    askedAt: record.askedAt,
    ...(open
      ? {
        deadline: {
          startedAt: record.deadline.startedAt,
          deadline: projected ??
            record.deadline.startedAt.add(record.deadline.duration),
        },
      }
      : {}),
    ...(answer === undefined ? {} : { answer }),
    ...(provenance === undefined ? {} : {
      provenance: {
        kind: provenance === "asserted_location_unavailable"
          ? "asserted"
          : provenance,
      },
    }),
    tricksterWindow: record.tricksterWindow !== null,
    mapVersion: STORY_MAP_VERSION,
  };
  if (viewer === "seeker") return base;
  const computation = record.computation;
  return {
    ...base,
    viewer: "hider",
    private: {
      tricksterUsed: record.answer?.provenance === "trickster_override",
      ...(computation?.hiderFix == null ? {} : {
        basis: {
          fix: {
            at: computation.hiderFix.fixAt,
            accuracyM: computation.hiderFix.accuracyM,
          },
          computedAt: computation.computedAt,
        },
      }),
      ...(record.answer?.provenance === "asserted_location_unavailable"
        ? {
          asserted: {
            reason: computation?.status === "location_stale"
              ? ("stale" as const)
              : ("missing" as const),
          },
        }
        : {}),
    },
  };
}
