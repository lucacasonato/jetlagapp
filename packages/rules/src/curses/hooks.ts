// How curses reach the questions engine (RULES-06 `QuestionHooks`).
//
// Used here: the ask gate, the bans and the reward modifiers (generic
// restrictions, RULES-10a/10b). The expansion curses (`expansion.ts`) add
// `onAsked`, `tricksterAllowance`, their bans and reward modifiers; the
// computed constraints (`constraints.ts`) join the ask gate.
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
import { constraintGate, JUDGED_CONSTRAINTS } from "./constraints.ts";
import { expansionHooks } from "./expansion.ts";
import type { CursePorts } from "./ports.ts";
import { liveCurses } from "./rules.ts";

/**
 * Evidence the seekers must attach when they declare a next-question
 * constraint met (01 §8.2). The constraints with a computed check are judged
 * by the ask gate instead (`constraints.ts`). Quill needs the photos of the
 * letters, Post Office the photo of the mailed letter.
 */
export const CONSTRAINT_EVIDENCE: Readonly<
  Record<string, readonly EvidenceKind[]>
> = {
  ransom_note_photo_attached: ["photo"],
  quill_category_matches_spelled: ["photo"],
  post_office_letter_mailed: ["photo"],
};

const no = (
  code: string,
  params: NonNullable<Rejection["params"]>,
): Rejection => ({
  code,
  params,
});

/** `ports` is what the expansion curses roll dice and judge constraints with. */
export function curseHooks(ports?: CursePorts): QuestionHooks {
  const expansion = expansionHooks(ports);
  return {
    banned: (state, def) =>
      bannedByCurses(state, def) || expansion.banned!(state, def),
    onAsked: expansion.onAsked!,
    tricksterAllowance: expansion.tricksterAllowance!,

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
        const judged = ports !== undefined &&
          k !== null && JUDGED_CONSTRAINTS.has(k.constraintId);
        if (k !== null && !judged && k.remaining > 0 && !k.satisfied) {
          return no("error.curse_constraint_unmet", {
            curse: c.defId,
            constraint: k.constraintId,
          });
        }
      }
      const restricted = restrictionGate(input);
      if (restricted !== null) return restricted;
      return ports === undefined ? null : constraintGate(input, ports);
    },

    rewardModifiers(state, questionId): QuestionRewardModifiers {
      const mods = expansion.rewardModifiers!(state, questionId);
      return liveCurses(state).some((c) => c.forfeit === "pending")
        ? { ...mods, forfeited: true }
        : mods;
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
