// What a question reward is, after the modifiers (01 §6.4). Pure.
//
// The question module (RULES-06) fills `RewardInput` when a question is
// resolved and sends it to the deck as an `EarnReward` intent. The modifiers
// that live for the whole run (Empty Mind, Chalice, Divine Blessing) are part
// of the deck state.
import { getCategory, type QuestionCategory } from "../catalog/questions.ts";
import type { Id } from "../harness.ts";
import type {
  PendingDraw,
  RewardModifiers,
  RewardSkipReason,
} from "./state.ts";

/** One resolved question, as the deck needs it. */
export interface RewardInput {
  questionId: Id<"Question">;
  category: QuestionCategory;
  /** 1 for the first ask (01 §4.5). */
  repetition: number;
  /** Answered after the deadline: no cards. */
  answeredLate: boolean;
  /** Vetoed: no cards. */
  vetoed: boolean;
  /** Gilded Inquiry or Impressionable Consumer took this reward. */
  rewardForfeited: boolean;
  /** The Soothsayer prediction for this question, if there was one. */
  soothsayer: "hit" | "miss" | null;
}

export interface RewardPlan {
  steps: readonly PendingDraw[];
  skipped: RewardSkipReason | null;
  /** One Chalice charge is used up. */
  chaliceConsumed: boolean;
}

/** Evaluation order of 01 §6.4. */
export function planReward(
  input: RewardInput,
  modifiers: RewardModifiers,
): RewardPlan {
  const none = (skipped: RewardSkipReason): RewardPlan => ({
    steps: [],
    skipped,
    chaliceConsumed: false,
  });
  if (!Number.isInteger(input.repetition) || input.repetition < 1) {
    throw new RangeError(`repetition must be an integer >= 1`);
  }
  if (modifiers.noMoreDraws) return none("no_more_draws");
  if (input.answeredLate) return none("late");
  if (input.vetoed) return none("vetoed");
  if (input.rewardForfeited) return none("forfeited");

  const multiplier = input.soothsayer === null
    ? 1
    : input.soothsayer === "hit"
    ? 3
    : 0;
  if (multiplier === 0) return none("soothsayer_miss");

  const chalice = modifiers.chaliceCharges > 0;
  const base = getCategory(input.category);
  const reward = chalice ? base.chaliceReward : base.reward;
  const keep = modifiers.divineBlessing ? reward.draw : reward.keep;
  const length = input.repetition * multiplier;
  const steps: PendingDraw[] = [];
  for (let repetition = 1; repetition <= input.repetition; repetition++) {
    for (let step = 1; step <= multiplier; step++) {
      steps.push({
        source: {
          kind: "question",
          questionId: input.questionId,
          repetition,
          multiplierStep: step,
        },
        draw: reward.draw,
        keep,
        sequenceIndex: steps.length + 1,
        sequenceLength: length,
        pickWindow: null,
      });
    }
  }
  return { steps, skipped: null, chaliceConsumed: chalice };
}
