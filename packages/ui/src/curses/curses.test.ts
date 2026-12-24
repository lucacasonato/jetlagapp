import { expect, test } from "vitest";
import { cardDef } from "@jetlag/rules";
import {
  clearRequirementKey,
  costConditionKey,
} from "@jetlag/fixtures/messages";
import { STORY_CARDS, storyCard, storyCurse } from "../storydata-cards.ts";
import { type CastCost, costVerdict } from "./cast.ts";
import { CURSE_STATES, isEnded, STATE_ICONS, STATE_KEYS } from "./curses.ts";
import { type EvidenceItem, evidenceState } from "./evidence.ts";
import { needsChoice, POWERUP_EFFECTS } from "./powerup.ts";

const item = (upload: EvidenceItem["upload"]): EvidenceItem => ({
  id: upload,
  kind: "photo",
  alt: { key: "x" },
  upload,
});

test("a curse has ended in five of its ten states, and each state has a word and a glyph", () => {
  expect(CURSE_STATES.filter(isEnded)).toEqual([
    "cleared",
    "expired",
    "autoCleared",
    "penaltyAwarded",
    "cancelled",
  ]);
  for (const state of CURSE_STATES) {
    expect(STATE_KEYS[state]).toBe(`game.curse.state.${state}`);
    expect(STATE_ICONS[state]).toBeTruthy();
  }
});

test("the evidence state is the worst of its pieces", () => {
  expect(evidenceState([])).toBe("empty");
  expect(evidenceState([item("submitted")])).toBe("submitted");
  expect(evidenceState([item("submitted"), item("queued")])).toBe("queued");
  expect(evidenceState([item("queued"), item("uploading")])).toBe("uploading");
  expect(evidenceState([item("uploading"), item("capturing")])).toBe(
    "capturing",
  );
  expect(evidenceState([item("capturing"), item("failed")])).toBe("failed");
});

const hand = [
  storyCard(STORY_CARDS.bonusBig, "M", "a"),
  storyCard(STORY_CARDS.veto, "M", "b"),
];

test("a discard cost can move on when the cards chosen meet it", () => {
  const cost: CastCost = {
    type: "discard",
    constraint: { type: "count", count: 2 },
    cards: hand,
  };
  expect(costVerdict(cost, ["a"], "medium")).toEqual({
    valid: false,
    reason: "game.cast.invalid.discard",
  });
  expect(costVerdict(cost, ["a", "b"], "medium")).toEqual({ valid: true });
});

test("a die, a coin and a number cost need their result", () => {
  const die: CastCost = { type: "dice", result: null, noEffectOn: [1] };
  expect(costVerdict(die, [], "medium").valid).toBe(false);
  expect(costVerdict({ ...die, result: 1 }, [], "medium").valid).toBe(true);
  const coin: CastCost = { type: "coin", result: null };
  expect(costVerdict(coin, [], "medium").valid).toBe(false);
  expect(costVerdict({ ...coin, result: "tails" }, [], "medium").valid).toBe(
    true,
  );
  const number: CastCost = {
    type: "number",
    label: { key: "x" },
    value: null,
    min: 0,
    max: 9,
    onChange: () => {},
  };
  expect(costVerdict(number, [], "medium").valid).toBe(false);
  expect(costVerdict({ ...number, value: 0 }, [], "medium").valid).toBe(true);
});

test("a physical cost waits for the evidence to be sent", () => {
  const base = {
    type: "physical",
    instruction: { key: "x" },
    requirements: [],
    onPick: () => {},
  } as const;
  const verdict = (items: EvidenceItem[]) =>
    costVerdict({ ...base, items }, [], "medium");
  expect(verdict([])).toEqual({
    valid: false,
    reason: "game.cast.invalid.evidence",
  });
  expect(verdict([item("uploading")]).valid).toBe(false);
  expect(verdict([item("failed")]).valid).toBe(false);
  expect(verdict([item("queued")]).valid).toBe(false);
  expect(verdict([item("submitted")]).valid).toBe(true);
});

test("a condition cost needs the condition to hold", () => {
  const condition = (status: "pass" | "fail" | "unknown"): CastCost => ({
    type: "condition",
    condition: { id: "c", label: { key: "x" }, status },
  });
  expect(costVerdict(condition("pass"), [], "medium").valid).toBe(true);
  expect(costVerdict(condition("fail"), [], "medium").valid).toBe(false);
  expect(costVerdict(condition("unknown"), [], "medium").valid).toBe(false);
  expect(costVerdict({ type: "none" }, [], "medium").valid).toBe(true);
});

test("three of the powerups need a choice before they are played", () => {
  expect(POWERUP_EFFECTS.filter(needsChoice)).toEqual([
    "discardDraw",
    "duplicate",
    "timeTrap",
  ]);
});

test("card text is the content keys with the catalog's values, never a number of ours", () => {
  const door = cardDef(STORY_CARDS.jammedDoor)!;
  const card = storyCard(STORY_CARDS.jammedDoor, "L");
  expect(card.name).toEqual({ key: "card.curse_jammed_door.name" });
  const text = card.text as { key: string; params: Record<string, unknown> };
  expect(text.key).toBe("card.curse_jammed_door.text");
  // The duration is the catalog's, for the size, as a Temporal value.
  const duration = text.params["duration"] as Temporal.Duration;
  expect(duration.total({ unit: "hours" })).toBe(3);
  expect(Object.keys(text.params).sort()).toEqual(
    Object.keys(door.messageArgs).sort(),
  );
  expect(card.kind).toBe("curse");
  expect(card.cost).toBeDefined();
});

test("a paired length stays paired: the game's units pick the member", () => {
  const card = storyCard(STORY_CARDS.tumble, "M");
  const text = card.text as { params: Record<string, unknown> };
  const distance = text.params["distance"] as Record<string, unknown>;
  expect(distance).toHaveProperty("imperial");
  expect(distance).toHaveProperty("metric");
});

test("a curse's clear requirement is the content key of its gate", () => {
  const curse = storyCurse(STORY_CARDS.luxuryCar);
  expect(curse.requirement?.key).toBe(
    clearRequirementKey(cardDef(STORY_CARDS.luxuryCar)!),
  );
  expect(costConditionKey(cardDef(STORY_CARDS.bridgeTroll)!)).not.toBeNull();
});
