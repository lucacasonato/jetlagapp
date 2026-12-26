// A question as a sentence, from the content template (04 §5.9.3): the subject
// is resolved here so it follows the locale, the distance is the rules'
// value in the game's units.
import type { MsgRef, QuestionRef } from "@jetlag/ui";

export function sentenceOf(
  resolve: (ref: MsgRef) => string,
  question: QuestionRef,
): MsgRef {
  return {
    key: `question.category.${question.category}.template`,
    params: {
      subject: resolve({ key: `question.${question.id}.subject` }),
      ...(question.distance === undefined
        ? {}
        : { distance: question.distance }),
    },
  };
}
