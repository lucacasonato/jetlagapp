// Question fixtures, generated from the question catalog in @jetlag/rules.
// Only data and message keys. Text comes from content files (V2-6).
import {
  type AnswerKind,
  CATEGORIES,
  type CategoryDef,
  getCategory,
  lengthIn,
  type PairedLength,
  type QuestionCategory,
  questionDeadline,
  type QuestionDef,
  type QuestionReward,
  QUESTIONS,
  questionsForSize,
  type Size,
  SIZES,
  type UnitSystem,
} from "@jetlag/rules";
import type { Length } from "@jetlag/rules";

/** Content keys for a category (01 §0.6). */
export type CategoryKeys = {
  readonly name: string;
  readonly template: string;
  readonly answer: Readonly<Partial<Record<AnswerKind, string>>>;
};

/** Content keys for a question. */
export type QuestionKeys = {
  readonly subject: string;
  readonly clarification: string;
  readonly definitionRef: string;
};

export function categoryKeys(category: QuestionCategory): CategoryKeys {
  const def = getCategory(category);
  return {
    name: `question.category.${category}.name`,
    template: `question.category.${category}.template`,
    answer: Object.fromEntries(
      def.answerKinds.map((
        kind,
      ) => [kind, `question.category.${category}.answer.${kind}`]),
    ),
  };
}

export function questionKeys(def: QuestionDef): QuestionKeys {
  return {
    subject: `question.${def.id}.subject`,
    clarification: `question.${def.id}.clarification`,
    definitionRef: `question.${def.id}.definitionRef`,
  };
}

/** A catalog question with its content keys. */
export type QuestionFixture = {
  readonly def: QuestionDef;
  readonly category: CategoryDef;
  readonly keys: QuestionKeys;
};

/** A question as it applies in one room: a size and a unit system. */
export type QuestionInRoom = QuestionFixture & {
  readonly size: Size;
  readonly units: UnitSystem;
  /** The radar, thermometer or tentacle distance in the room's units. */
  readonly distance: Length | null;
  readonly deadline: Temporal.Duration;
  readonly reward: QuestionReward;
};

function fixtureOf(def: QuestionDef): QuestionFixture {
  return { def, category: getCategory(def.category), keys: questionKeys(def) };
}

/** Every question in the catalog, in catalog order. */
export function allQuestions(): readonly QuestionFixture[] {
  return QUESTIONS.map(fixtureOf);
}

export function questionFixture(id: string): QuestionFixture {
  const def = QUESTIONS.find((q) => q.id === id);
  if (def === undefined) throw new RangeError(`unknown question: ${id}`);
  return fixtureOf(def);
}

/** The questions available in a size: 58 (S), 71 (M), 80 (L). */
export function questionsBySize(size: Size): readonly QuestionFixture[] {
  return questionsForSize(size).map(fixtureOf);
}

/** Questions of one category available in a size. */
export function questionsOfCategory(
  category: QuestionCategory,
  size: Size,
): readonly QuestionFixture[] {
  return questionsBySize(size).filter((q) => q.def.category === category);
}

/** Categories available in a size (no tentacles in S). */
export function categoriesForSize(size: Size): readonly CategoryDef[] {
  return CATEGORIES.filter((c) => c.sizes.includes(size));
}

/** The question as it applies in a room of `size` with `units`. */
export function questionInRoom(
  fixture: QuestionFixture,
  size: Size,
  units: UnitSystem,
): QuestionInRoom {
  const param = fixture.def.param;
  const distance = param === undefined || "kind" in param
    ? null
    : lengthIn(param as PairedLength, units);
  return {
    ...fixture,
    size,
    units,
    distance,
    deadline: questionDeadline(fixture.def, size),
    reward: fixture.category.reward,
  };
}

/** Every question for every size and unit system. */
export function allQuestionsInRooms(): readonly QuestionInRoom[] {
  const units: UnitSystem[] = ["imperial", "metric"];
  return SIZES.flatMap((size) =>
    questionsBySize(size).flatMap((q) =>
      units.map((u) => questionInRoom(q, size, u))
    )
  );
}
