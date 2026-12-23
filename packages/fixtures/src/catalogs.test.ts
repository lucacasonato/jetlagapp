import { describe, expect, test } from "vitest";
import { BASE_CARDS, QUESTIONS, SIZES } from "@jetlag/rules";
import {
  allCards,
  allCardsInRooms,
  allQuestions,
  allQuestionsInRooms,
  cardFixture,
  cardInRoom,
  cardsOfKind,
  categoriesForSize,
  categoryKeys,
  questionFixture,
  questionInRoom,
  questionsBySize,
  questionsOfCategory,
} from "./index.ts";

describe("questions", () => {
  test("cover the whole catalog, with sizes 58 / 71 / 80", () => {
    expect(allQuestions()).toHaveLength(QUESTIONS.length);
    expect(questionsBySize("S")).toHaveLength(58);
    expect(questionsBySize("M")).toHaveLength(71);
    expect(questionsBySize("L")).toHaveLength(80);
  });

  test("tentacles are absent in S", () => {
    expect(questionsOfCategory("tentacle", "S")).toEqual([]);
    expect(questionsOfCategory("tentacle", "M").length).toBeGreaterThan(0);
    expect(categoriesForSize("S")).toHaveLength(5);
    expect(categoriesForSize("L")).toHaveLength(6);
  });

  test("carry content keys and no text", () => {
    for (const q of allQuestions()) {
      expect(q.keys.subject).toBe(`question.${q.def.id}.subject`);
      expect(q.keys.clarification).toBe(`question.${q.def.id}.clarification`);
      expect(q.keys.definitionRef).toBe(`question.${q.def.id}.definitionRef`);
    }
    const keys = categoryKeys("radar");
    expect(keys.name).toBe("question.category.radar.name");
    expect(keys.answer["yes"]).toBe("question.category.radar.answer.yes");
    expect(keys.answer["hotter"]).toBeUndefined();
  });

  test("radar distances are the printed value of the unit system", () => {
    const radar = allQuestions().find((q) =>
      q.def.id.startsWith("radar.") &&
      q.def.param !== undefined && !("kind" in q.def.param)
    )!;
    const imperial = questionInRoom(radar, "S", "imperial");
    const metric = questionInRoom(radar, "S", "metric");
    expect(imperial.distance).toEqual(
      (radar.def.param as { imperial: unknown }).imperial,
    );
    expect(metric.distance).toEqual(
      (radar.def.param as { metric: unknown }).metric,
    );
    // Never converted: a paired value has two different printed numbers.
    expect(imperial.distance).not.toEqual(metric.distance);
  });

  test("deadlines and rewards come from the catalog", () => {
    const photo = questionsOfCategory("photo", "L")[0]!;
    expect(questionInRoom(photo, "L", "metric").deadline.toString()).toBe(
      "PT20M",
    );
    expect(questionInRoom(photo, "S", "metric").deadline.toString()).toBe(
      "PT10M",
    );
    expect(questionInRoom(photo, "S", "metric").reward).toEqual({
      draw: 1,
      keep: 1,
    });
  });

  test("every question in every room resolves", () => {
    const all = allQuestionsInRooms();
    expect(all).toHaveLength((58 + 71 + 80) * 2);
    for (const q of all) expect(q.deadline).toBeInstanceOf(Temporal.Duration);
    expect(() => questionFixture("nope")).toThrow(RangeError);
  });
});

describe("cards", () => {
  test("are the whole base catalog", () => {
    expect(allCards()).toHaveLength(BASE_CARDS.length);
    expect(cardsOfKind("curse")).toHaveLength(24);
    expect(cardsOfKind("time_bonus")).toHaveLength(5);
    expect(() => cardFixture("nope")).toThrow(RangeError);
  });

  test("carry content keys", () => {
    for (const c of allCards()) {
      expect(c.keys.name).toBe(`card.${c.def.id}.name`);
      expect(c.keys.text).toBe(`card.${c.def.id}.text`);
      expect(c.keys.cost).toBe(`card.${c.def.id}.cost`);
      expect(c.keys.clarification !== null).toBe(c.def.hasClarification);
    }
  });

  test("every card resolves its message arguments in every room", () => {
    const rooms = allCardsInRooms();
    expect(rooms).toHaveLength(BASE_CARDS.length * SIZES.length * 2);
    for (const c of rooms) {
      expect(Object.keys(c.args).sort()).toEqual(
        Object.keys(c.def.messageArgs).sort(),
      );
    }
  });

  test("time bonuses resolve per size", () => {
    const tb = cardsOfKind("time_bonus")[0]!;
    expect(cardInRoom(tb, "S", "metric").bonus?.toString()).toBe("PT2M");
    expect(cardInRoom(tb, "M", "metric").bonus?.toString()).toBe("PT3M");
    expect(cardInRoom(tb, "L", "metric").bonus?.toString()).toBe("PT5M");
    expect(cardInRoom(cardFixture("veto"), "L", "metric").bonus).toBeNull();
  });

  test("paired lengths pick the unit system, never convert", () => {
    const withDistance = allCards().find((c) =>
      Object.values(c.def.messageArgs).some((r) => r.includes("istance"))
    )!;
    const imperial = cardInRoom(withDistance, "M", "imperial").args;
    const metric = cardInRoom(withDistance, "M", "metric").args;
    expect(imperial).not.toEqual(metric);
  });
});
