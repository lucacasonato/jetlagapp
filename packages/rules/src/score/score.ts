// The run score, in the exact order of 01 §7.1. Pure.
//
//   B = H + S
//   hand bonus = scale(fixed + pct + duplicate copies, tinyMultiplier)
//   total = B + hand bonus + A
//
// Percentages are taken of B alone and do not stack. Awards are not
// multiplied by Tiny Home. All values are exact-time durations; the total is
// balanced to hours and truncated to whole seconds.
import { balance, scale, ZERO } from "@jetlag/time";
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import type { Id } from "../harness.ts";
import type { CardId, CardInstance } from "../deck/state.ts";
import type { Size } from "../units.ts";

export type AwardId = Id<"BonusAward">;

export type AwardSource =
  | { kind: "time_trap"; cardId?: CardId; trapId?: string }
  /** Egg, Lemon, Water Weight, souvenir, Endless Tumble hit. */
  | { kind: "curse_penalty"; defId: string; failure?: string }
  /** Value = the hider clock when the Seventh Seal was cast (01 §7.1). */
  | { kind: "seventh_seal"; curseId?: string };

export interface BonusAward {
  id: AwardId;
  source: AwardSource;
  amount: Temporal.Duration;
  /** Only `awarded` counts. */
  status: "awarded" | "pending" | "revoked";
  awardedAt: Temporal.Instant;
}

export interface DuplicateAssignment {
  duplicateCardId: CardId;
  copiesCardId: CardId;
}

/** The score breakdown (01 §7.1). */
export interface RunScore {
  /** H. */
  hiderClock: Temporal.Duration;
  /** S. */
  seventhSeal: Temporal.Duration;
  /** B = H + S. */
  base: Temporal.Duration;
  handFixed: Temporal.Duration;
  handPct: Temporal.Duration;
  duplicate: Temporal.Duration;
  duplicateAssignments: readonly DuplicateAssignment[];
  /** A factor, not a time. */
  tinyMultiplier: number;
  handBonus: Temporal.Duration;
  /** A. */
  awards: Temporal.Duration;
  total: Temporal.Duration;
  computedAt: Temporal.Instant;
  /** After the settlement dispute window closes. */
  finalizedAt: Temporal.Instant | null;
}

/**
 * One term of the formula, as a key of `RunScore` (01 §7.1). `part` terms are
 * the inputs of the next `subtotal` or `total`; `factor` is not a time.
 */
export interface ScoreTerm {
  readonly term:
    | "hiderClock"
    | "seventhSeal"
    | "base"
    | "handFixed"
    | "handPct"
    | "duplicate"
    | "tinyMultiplier"
    | "handBonus"
    | "awards"
    | "total";
  /** The symbol the formula uses, where it has one. */
  readonly symbol?: "H" | "S" | "B" | "A";
  readonly role: "part" | "subtotal" | "factor" | "total";
  /** The part of the formula the term belongs to. */
  readonly group: "base" | "hand" | "awards" | "total";
}

/**
 * The terms of the score in the order of the formula: H, S, B, the hand
 * (fixed, percentage, Duplicate copies, Tiny Home factor, hand bonus), A and
 * the total. Screens that show a breakdown take their rows from here.
 */
export const SCORE_TERMS: readonly ScoreTerm[] = [
  { term: "hiderClock", symbol: "H", role: "part", group: "base" },
  { term: "seventhSeal", symbol: "S", role: "part", group: "base" },
  { term: "base", symbol: "B", role: "subtotal", group: "base" },
  { term: "handFixed", role: "part", group: "hand" },
  { term: "handPct", role: "part", group: "hand" },
  { term: "duplicate", role: "part", group: "hand" },
  { term: "tinyMultiplier", role: "factor", group: "hand" },
  { term: "handBonus", role: "subtotal", group: "hand" },
  { term: "awards", symbol: "A", role: "part", group: "awards" },
  { term: "total", role: "total", group: "total" },
];

export interface ScoreInput {
  size: Size;
  /** H at the end of the run. */
  hiderClock: Temporal.Duration;
  awards: readonly BonusAward[];
  /** The hand at the end of the run. */
  hand: readonly CardInstance[];
  /** The hider's choices. Anything not valid or not set gets the default. */
  assignments: readonly DuplicateAssignment[];
  /** Tiny Home effects cast this run, a Duplicate of it included. */
  tinyHomeCasts: number;
  computedAt: Temporal.Instant;
}

/**
 * The share each Tiny Home cast adds to held time bonus cards, from the
 * catalog: the card's multiplier minus one (01 §7.1).
 */
export function tinyHomeBonus(): number {
  const effect = cardDef("x_curse_tiny_home")?.effects.find((e) =>
    e.type === "score" && e.op === "bonus_cards_multiplier"
  );
  if (effect?.type !== "score" || effect.value === undefined) {
    throw new Error("Tiny Home has no bonus cards multiplier in the catalog");
  }
  return effect.value - 1;
}

const cmp = Temporal.Duration.compare;
const sum = (ds: Iterable<Temporal.Duration>): Temporal.Duration => {
  let total = ZERO;
  for (const d of ds) total = total.add(d);
  return balance(total);
};

export const isDuplicate = (def: CardDef | undefined): boolean =>
  def?.effects.some((e) => e.type === "duplicate") === true;

function defOf(card: CardInstance): CardDef {
  const def = cardDef(card.defId);
  if (def === undefined) throw new RangeError(`unknown card: ${card.defId}`);
  return def;
}

/** The value of a time bonus card, or `null` for any other card. */
export function bonusValue(
  def: CardDef,
  size: Size,
  base: Temporal.Duration,
): Temporal.Duration | null {
  if (def.kind === "time_bonus" && def.value !== undefined) {
    return (def.value as Record<Size, Temporal.Duration>)[size];
  }
  if (def.kind === "time_bonus_pct" && def.value !== undefined) {
    return scale(base, (def.value as { percent: number }).percent / 100);
  }
  return null;
}

/** S: the Seventh Seal awards. */
export function seventhSealTotal(
  awards: readonly BonusAward[],
): Temporal.Duration {
  return sum(
    awards.filter((a) =>
      a.status === "awarded" && a.source.kind === "seventh_seal"
    )
      .map((a) => a.amount),
  );
}

/** A: every other awarded bonus. */
export function otherAwardsTotal(
  awards: readonly BonusAward[],
): Temporal.Duration {
  return sum(
    awards.filter((a) =>
      a.status === "awarded" && a.source.kind !== "seventh_seal"
    )
      .map((a) => a.amount),
  );
}

/**
 * The time bonus each Duplicate in `hand` copies: the hider's valid choice, or
 * the highest-value bonus in hand (the first on a tie). Two Duplicates may
 * copy the same card. `copiesCardId` is `null` when there is no bonus.
 */
export function resolveDuplicates(
  hand: readonly CardInstance[],
  size: Size,
  base: Temporal.Duration,
  chosen: readonly DuplicateAssignment[],
): {
  duplicateCardId: CardId;
  copiesCardId: CardId | null;
  value: Temporal.Duration;
}[] {
  const values = new Map<CardId, Temporal.Duration>();
  for (const card of hand) {
    const v = bonusValue(defOf(card), size, base);
    if (v !== null) values.set(card.id, v);
  }
  let best: { id: CardId; value: Temporal.Duration } | null = null;
  for (const [id, value] of values) {
    if (best === null || cmp(value, best.value) > 0) best = { id, value };
  }
  return hand.filter((c) => isDuplicate(defOf(c))).map((dup) => {
    const choice = chosen.find((a) => a.duplicateCardId === dup.id);
    const picked = choice !== undefined && values.has(choice.copiesCardId)
      ? { id: choice.copiesCardId, value: values.get(choice.copiesCardId)! }
      : best;
    return {
      duplicateCardId: dup.id,
      copiesCardId: picked?.id ?? null,
      value: picked?.value ?? ZERO,
    };
  });
}

export function computeRunScore(input: ScoreInput): RunScore {
  const H = balance(input.hiderClock);
  const S = seventhSealTotal(input.awards);
  const B = balance(H.add(S));

  const fixed: Temporal.Duration[] = [];
  const pct: Temporal.Duration[] = [];
  for (const card of input.hand) {
    const def = defOf(card);
    if (def.kind === "time_bonus") {
      fixed.push(bonusValue(def, input.size, B)!);
    } else if (def.kind === "time_bonus_pct") {
      pct.push(bonusValue(def, input.size, B)!);
    }
  }
  const copies = resolveDuplicates(
    input.hand,
    input.size,
    B,
    input.assignments,
  );
  const handFixed = sum(fixed);
  const handPct = sum(pct);
  const duplicate = sum(copies.map((c) => c.value));

  const tinyMultiplier = 1 + tinyHomeBonus() * input.tinyHomeCasts;
  const handBonus = scale(
    handFixed.add(handPct).add(duplicate),
    tinyMultiplier,
  );
  const awards = otherAwardsTotal(input.awards);
  const total = B.add(handBonus).add(awards).round({
    largestUnit: "hour",
    smallestUnit: "second",
    roundingMode: "trunc",
  });
  return {
    hiderClock: H,
    seventhSeal: S,
    base: B,
    handFixed,
    handPct,
    duplicate,
    duplicateAssignments: copies.flatMap((c) =>
      c.copiesCardId === null
        ? []
        : [{ duplicateCardId: c.duplicateCardId, copiesCardId: c.copiesCardId }]
    ),
    tinyMultiplier,
    handBonus,
    awards,
    total,
    computedAt: input.computedAt,
    finalizedAt: null,
  };
}

/**
 * What seekers see of a run in progress: H + S + the awards. The hand bonus
 * stays hidden until the run is revealed (01 §7.3, §9).
 */
export function publicRunScore(
  hiderClock: Temporal.Duration,
  awards: readonly BonusAward[],
): Temporal.Duration {
  return balance(
    hiderClock.add(seventhSealTotal(awards)).add(otherAwardsTotal(awards)),
  );
}
