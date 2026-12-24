import { expect, test } from "vitest";
import { cardDef } from "@jetlag/rules";
import { STORY_CARDS, storyCard } from "../storydata-cards.ts";
import { bonusIn, bonusTotal, constraintStatus, overflowOf } from "./cards.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

test("the overflow is how far the hand is over the limit, and never for no limit", () => {
  expect(overflowOf(5, 6)).toBe(0);
  expect(overflowOf(6, 6)).toBe(0);
  expect(overflowOf(8, 6)).toBe(2);
  expect(overflowOf(30, "unlimited")).toBe(0);
});

test("a time bonus is worth the value of the size, from the catalog", () => {
  const card = storyCard(STORY_CARDS.bonusBig);
  const def = cardDef(STORY_CARDS.bonusBig)!;
  const value = def.value as Record<"S" | "M" | "L", Temporal.Duration>;
  expect(bonusIn(card, "small")?.total({ unit: "minutes" })).toBe(
    value.S.total({ unit: "minutes" }),
  );
  expect(bonusIn(card, "large")?.total({ unit: "minutes" })).toBe(
    value.L.total({ unit: "minutes" }),
  );
  // A card that is no time bonus has none.
  expect(bonusIn(storyCard(STORY_CARDS.veto), "medium")).toBeUndefined();
});

test("the bonus in hand adds the time bonuses and nothing else", () => {
  const hand = [
    storyCard(STORY_CARDS.bonusBig, "M", "a"),
    storyCard(STORY_CARDS.bonusSmall, "M", "b"),
    storyCard(STORY_CARDS.veto, "M", "c"),
    storyCard(STORY_CARDS.bonusPercent, "M", "d"),
  ];
  const large = bonusIn(hand[0]!, "medium")!.add(bonusIn(hand[1]!, "medium")!);
  expect(bonusTotal(hand, "medium").total({ unit: "minutes" })).toBe(
    large.total({ unit: "minutes" }),
  );
  expect(bonusTotal([], "medium").total({ unit: "minutes" })).toBe(0);
});

const hand = [
  storyCard(STORY_CARDS.bonusBig, "M", "a"),
  storyCard(STORY_CARDS.bonusSmall, "M", "b"),
  storyCard(STORY_CARDS.veto, "M", "c"),
  storyCard(STORY_CARDS.discardMe, "M", "me"),
];

test("a cost of N cards is met by exactly N, and more is invalid", () => {
  const cost = { type: "count", count: 2 } as const;
  expect(constraintStatus(hand, [], cost, "medium")).toMatchObject({
    satisfied: false,
    invalid: false,
    have: 0,
    need: 2,
  });
  expect(constraintStatus(hand, ["a", "b"], cost, "medium").satisfied).toBe(
    true,
  );
  expect(constraintStatus(hand, ["a", "b", "c"], cost, "medium")).toMatchObject(
    { satisfied: false, invalid: true },
  );
  // An id that is not in the hand counts for nothing.
  expect(constraintStatus(hand, ["a", "zzz"], cost, "medium").have).toBe(1);
});

test("a cost in minutes is met when the bonuses chosen reach it", () => {
  const cost = { type: "minutes", atLeast: minutes(20) } as const;
  const big = bonusIn(hand[0]!, "medium")!.total({ unit: "minutes" });
  const small = bonusIn(hand[1]!, "medium")!.total({ unit: "minutes" });
  expect(big + small).toBeGreaterThanOrEqual(20);
  expect(constraintStatus(hand, ["b"], cost, "medium")).toMatchObject({
    satisfied: false,
    have: small,
    need: 20,
  });
  expect(constraintStatus(hand, ["a", "b"], cost, "medium").satisfied).toBe(
    true,
  );
  // Cards that are no bonus add no minutes.
  expect(constraintStatus(hand, ["c"], cost, "medium").have).toBe(0);
});

test("a cost of the whole hand needs every card", () => {
  const cost = { type: "hand" } as const;
  expect(constraintStatus(hand, ["a", "b", "c"], cost, "medium").satisfied)
    .toBe(
      false,
    );
  expect(
    constraintStatus(hand, ["a", "b", "c", "me"], cost, "medium").satisfied,
  ).toBe(true);
});

test("Discard Me pays a count or a minutes cost whole, but not the whole hand", () => {
  expect(
    constraintStatus(hand, ["me"], { type: "count", count: 3 }, "medium", "me"),
  ).toMatchObject({ satisfied: true, have: 3, need: 3 });
  expect(
    constraintStatus(
      hand,
      ["me"],
      { type: "minutes", atLeast: minutes(20) },
      "medium",
      "me",
    ).satisfied,
  ).toBe(true);
  expect(
    constraintStatus(hand, ["me"], { type: "hand" }, "medium", "me").satisfied,
  ).toBe(false);
  // Without the card named, it is one card like any other.
  expect(
    constraintStatus(hand, ["me"], { type: "count", count: 3 }, "medium")
      .satisfied,
  ).toBe(false);
});
