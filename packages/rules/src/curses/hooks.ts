// How curses reach the questions engine (RULES-06 `QuestionHooks`).
//
// Used here: the ask gate, the bans and the reward modifiers. The other hooks
// belong to the curses that need them:
// TODO(RULES-11b): `onAsked` (Gilded, Void, Chasm) and `tricksterAllowance`.
import type { EvidenceKind } from "../catalog/card-schema.ts";
import type { Rejection } from "../harness.ts";
import type {
  QuestionHooks,
  QuestionRewardModifiers,
} from "../questions/ports.ts";
import {
  bannedByCurses,
  restrictionGate,
  restrictionOverridden,
} from "./restrictions.ts";
import { liveCurses } from "./rules.ts";

/**
 * Evidence the seekers must attach when they declare a next-question
 * constraint met (01 §8.2). The constraints with a computed check are judged
 * by the ask gate instead.
 * TODO(RULES-10a): the computed constraints (Blind Wanderer, Rewind,
 * Grass-Toucher, Quill) and the classified one (Freewheeler).
 */
export const CONSTRAINT_EVIDENCE: Readonly<
  Record<string, readonly EvidenceKind[]>
> = {
  ransom_note_photo_attached: ["photo"],
};

const no = (
  code: string,
  params: NonNullable<Rejection["params"]>,
): Rejection => ({
  code,
  params,
});

export function curseHooks(): QuestionHooks {
  return {
    banned: bannedByCurses,

    askOverridden: restrictionOverridden,

    askGate(input) {
      const { state } = input;
      const live = liveCurses(state);
      for (const c of live) {
        if (
          c.gate !== null && c.gate.status !== "cleared" &&
          c.gate.blocks.includes("questions")
        ) {
          return no("error.curse_gate_open", { curse: c.defId });
        }
      }
      for (const c of live) {
        const k = c.constraint;
        if (k !== null && k.remaining > 0 && !k.satisfied) {
          return no("error.curse_constraint_unmet", {
            curse: c.defId,
            constraint: k.constraintId,
          });
        }
      }
      return restrictionGate(input);
    },

    rewardModifiers(state): QuestionRewardModifiers {
      return liveCurses(state).some((c) => c.forfeit === "pending")
        ? { forfeited: true }
        : {};
    },
  };
}

/**
 * Combines hook sets. A ban from any set counts; the first gate that refuses
 * wins; reward modifiers add up (a forfeit from any set counts).
 */
export function composeHooks(
  ...sets: readonly (QuestionHooks | undefined)[]
): QuestionHooks {
  const hooks = sets.filter((h): h is QuestionHooks => h !== undefined);
  return {
    banned: (state, def) => hooks.some((h) => h.banned?.(state, def) === true),
    askGate(input) {
      for (const h of hooks) {
        const r = h.askGate?.(input) ?? null;
        if (r !== null) return r;
      }
      return null;
    },
    askOverridden: (input) =>
      hooks.some((h) => h.askOverridden?.(input) === true),
    onAsked(input) {
      let out = {};
      for (const h of hooks) out = { ...out, ...h.onAsked?.(input) };
      return out;
    },
    tricksterAllowance(state, questionId) {
      for (const h of hooks) {
        const r = h.tricksterAllowance?.(state, questionId) ?? null;
        if (r !== null) return r;
      }
      return null;
    },
    rewardModifiers(state, questionId) {
      let out: QuestionRewardModifiers = {};
      for (const h of hooks) {
        const m = h.rewardModifiers?.(state, questionId) ?? {};
        out = {
          ...(out.forfeited === true || m.forfeited === true
            ? { forfeited: true }
            : {}),
          ...(out.soothsayerFactor === undefined &&
              m.soothsayerFactor === undefined
            ? {}
            : {
              soothsayerFactor: (out.soothsayerFactor ?? 1) *
                (m.soothsayerFactor ?? 1),
            }),
          ...(out.chaliceBonusDraw === undefined &&
              m.chaliceBonusDraw === undefined
            ? {}
            : {
              chaliceBonusDraw: (out.chaliceBonusDraw ?? 0) +
                (m.chaliceBonusDraw ?? 0),
            }),
        };
      }
      return out;
    },
  };
}
