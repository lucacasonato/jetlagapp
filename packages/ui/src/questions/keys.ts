import type { QuestionCategory } from "@jetlag/rules";
import type { MsgRef, TextContent } from "../msg.ts";
import type {
  AnswerKind,
  AnswerView,
  QuestionRef,
  QuestionState,
} from "./questions.ts";

// Message keys of the question components. The question texts are in the
// content files (`content/en/questions.json`); a component never writes a
// sentence of its own. Keys are written out so the key check can see them.

export const CATEGORY_NAME_KEYS: Readonly<Record<QuestionCategory, string>> = {
  matching: "question.category.matching.name",
  measuring: "question.category.measuring.name",
  radar: "question.category.radar.name",
  thermometer: "question.category.thermometer.name",
  photo: "question.category.photo.name",
  tentacle: "question.category.tentacle.name",
};

export const CATEGORY_TEMPLATE_KEYS: Readonly<
  Record<QuestionCategory, string>
> = {
  matching: "question.category.matching.template",
  measuring: "question.category.measuring.template",
  radar: "question.category.radar.template",
  thermometer: "question.category.thermometer.template",
  photo: "question.category.photo.template",
  tentacle: "question.category.tentacle.template",
};

export const ANSWER_KEYS: Readonly<Record<AnswerKind, string>> = {
  yes: "ask.answer.yes",
  no: "ask.answer.no",
  closer: "ask.answer.closer",
  further: "ask.answer.further",
  hotter: "ask.answer.hotter",
  colder: "ask.answer.colder",
  place: "ask.answer.place",
  photo: "ask.answer.photo",
  not_within_reach: "ask.answer.notWithinReach",
  null: "ask.answer.null",
  cannot_answer: "ask.answer.cannotAnswer",
};

/** The hero button text for sending an answer ("Send: Yes"). */
export const SEND_KEYS: Readonly<Record<AnswerKind, string>> = {
  yes: "ask.send.yes",
  no: "ask.send.no",
  closer: "ask.send.closer",
  further: "ask.send.further",
  hotter: "ask.send.hotter",
  colder: "ask.send.colder",
  place: "ask.send.place",
  photo: "ask.send.photo",
  not_within_reach: "ask.send.notWithinReach",
  null: "ask.send.null",
  cannot_answer: "ask.send.cannotAnswer",
};

/** The answer a question of this category can be given, for the asserted list. */
export const CHOICES: Readonly<
  Record<QuestionCategory, readonly AnswerKind[]>
> = {
  matching: ["yes", "no"],
  measuring: ["closer", "further"],
  radar: ["yes", "no"],
  thermometer: ["hotter", "colder"],
  photo: [],
  tentacle: ["place", "not_within_reach"],
};

/** The answers a hider may assert for a category, other than a place. */
export function assertable(category: QuestionCategory): readonly AnswerView[] {
  return CHOICES[category].flatMap((kind): AnswerView[] => {
    switch (kind) {
      case "yes":
      case "no":
      case "closer":
      case "further":
      case "hotter":
      case "colder":
      case "not_within_reach":
        return [{ kind }];
      default:
        return [];
    }
  });
}

export function answerRef(answer: AnswerView): MsgRef {
  return { key: ANSWER_KEYS[answer.kind] };
}

/** The answer as text to draw: a place is its name as written. */
export function answerMsg(answer: AnswerView): TextContent {
  return answer.kind === "place" ? answer.name : answerRef(answer);
}

/** The one-sentence status of a question that has no answer, for the summary. */
export const SUMMARY_STATE_KEYS: Readonly<Record<QuestionState, string>> = {
  catalog: "ask.summary.state.catalog",
  draft: "ask.summary.state.draft",
  queued: "ask.summary.state.queued",
  pending: "ask.summary.state.pending",
  answerQueued: "ask.summary.state.answerQueued",
  answered: "ask.summary.state.answered",
  vetoed: "ask.summary.state.vetoed",
  randomized: "ask.summary.state.randomized",
  overdue: "ask.summary.state.overdue",
  cannotAnswer: "ask.summary.state.cannotAnswer",
  notWithinReach: "ask.summary.state.notWithinReach",
  null: "ask.summary.state.null",
  blocked: "ask.summary.state.blocked",
  autoVetoed: "ask.summary.state.autoVetoed",
};

/** The answer's words, resolved. A place is its name as written. */
export function answerText(
  resolve: (ref: MsgRef) => string,
  answer: AnswerView,
): string {
  return answer.kind === "place"
    ? answer.name.userText
    : resolve(answerRef(answer));
}

/**
 * The question as a sentence, from the content template. `resolve` is the
 * messages context's, so the subject follows the locale.
 */
export function sentenceRef(
  resolve: (ref: MsgRef) => string,
  question: QuestionRef,
): MsgRef {
  const subject = resolve({ key: `question.${question.id}.subject` });
  return {
    key: CATEGORY_TEMPLATE_KEYS[question.category],
    params: {
      subject,
      ...(question.distance === undefined
        ? {}
        : { distance: question.distance }),
    },
  };
}
