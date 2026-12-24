import { expect, test } from "vitest";
import { userText } from "../msg.ts";
import {
  answerMsg,
  answerText,
  assertable,
  CATEGORY_NAME_KEYS,
  CATEGORY_TEMPLATE_KEYS,
  sentenceRef,
  SUMMARY_STATE_KEYS,
} from "./keys.ts";
import {
  QUESTION_CATEGORIES,
  QUESTION_STATES,
  type QuestionPublic,
  type SeekerQuestion,
} from "./questions.ts";

const resolve = (ref: { key: string }) => `<${ref.key}>`;

test("every category and state has a key", () => {
  for (const category of QUESTION_CATEGORIES) {
    expect(CATEGORY_NAME_KEYS[category]).toBe(
      `question.category.${category}.name`,
    );
    expect(CATEGORY_TEMPLATE_KEYS[category]).toBe(
      `question.category.${category}.template`,
    );
  }
  for (const state of QUESTION_STATES) {
    expect(SUMMARY_STATE_KEYS[state]).toBe(
      `ask.summary.state.${state}`,
    );
  }
});

test("the sentence is the category's template with the subject resolved", () => {
  const ref = sentenceRef(resolve, {
    id: "matching.museum",
    category: "matching",
  });
  expect(ref).toEqual({
    key: "question.category.matching.template",
    params: { subject: "<question.matching.museum.subject>" },
  });
});

test("a radar sentence carries its distance and asks for no subject text", () => {
  const distance = {
    imperial: { unit: "mi", value: 0.25 },
    metric: { unit: "m", value: 500 },
  } as const;
  const ref = sentenceRef(resolve, {
    id: "radar.500m",
    category: "radar",
    distance,
  });
  expect(ref.params?.["distance"]).toBe(distance);
});

test("a place answer is its name as written; others are catalog words", () => {
  const place = { kind: "place", name: userText("Kunsthaus") } as const;
  expect(answerText(resolve, place)).toBe("Kunsthaus");
  expect(answerMsg(place)).toEqual(userText("Kunsthaus"));
  expect(answerText(resolve, { kind: "yes" })).toBe("<ask.answer.yes>");
});

test("a hider may assert the answers of the category, never a place or a photo", () => {
  expect(assertable("radar").map((a) => a.kind)).toEqual(["yes", "no"]);
  expect(assertable("thermometer").map((a) => a.kind)).toEqual([
    "hotter",
    "colder",
  ]);
  expect(assertable("tentacle").map((a) => a.kind)).toEqual([
    "not_within_reach",
  ]);
  expect(assertable("photo")).toEqual([]);
});

const base: QuestionPublic = {
  id: "q",
  question: { id: "radar.500m", category: "radar" },
  state: "answered",
  repetition: 1,
  cost: { draw: 2, keep: 1 },
  tricksterWindow: true,
};

test("a seeker's view has no member for the hider's side (type level)", () => {
  const ok: SeekerQuestion = { viewer: "seeker", ...base };
  expect(Object.keys(ok)).not.toContain("private");
  const leaky: SeekerQuestion = {
    viewer: "seeker",
    ...base,
    // @ts-expect-error `private` is the hider's side and not a seeker's field
    private: { tricksterUsed: true },
  };
  expect(leaky.viewer).toBe("seeker");
  // The public provenance has no member for an override or for a fix.
  const provenance: QuestionPublic["provenance"] = {
    kind: "asserted",
    // @ts-expect-error the reason and the fix age are the hider's side
    reason: "stale",
  };
  expect(provenance?.kind).toBe("asserted");
});
