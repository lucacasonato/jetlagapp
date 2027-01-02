// The questions of the catalog as a list the hider can search, for the cast of
// the Gilded Inquiry and the prediction of the Soothsayer: each as the
// sentence the seekers would ask, with its category under it.
import { questionsForSize, type Size } from "@jetlag/rules";
import type { IconName } from "@jetlag/tokens";
import type { MsgRef, PickOption } from "@jetlag/ui";
import { refOf } from "./controllers/questions-model.ts";
import { ref } from "./screens.ts";
import { sentenceOf } from "../views/sentence.ts";

export function questionChoices(
  size: Size,
  resolve: (ref: MsgRef) => string,
): PickOption[] {
  return questionsForSize(size).map((def) => ({
    value: def.id,
    label: resolve(sentenceOf(resolve, refOf(def))),
    // The list is read by category: each has its heading and its icon.
    group: {
      id: def.category,
      label: ref(`question.category.${def.category}.name`),
      icon: `category.${def.category}` as IconName,
    },
  }));
}

/** One question's sentence, for a line that names it. */
export function questionSentence(
  id: string,
  size: Size,
  resolve: (ref: MsgRef) => string,
): string | undefined {
  return questionChoices(size, resolve).find((q) => q.value === id)?.label;
}
