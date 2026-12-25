// Next-question constraints that the server judges when the seekers ask
// (01 §5.5.2): Rewind, Grass-Toucher, Blind Wanderer (computed), Freewheeler
// (classified) and Quill (the category must match what the seekers spelled).
//
// The distances come from the `CurseConditionPort`; this module only decides
// which constraint needs which input and what the answer means.
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import { CATEGORIES } from "../catalog/questions.ts";
import type { Rejection } from "../harness.ts";
import type { AskGateInput } from "../questions/ports.ts";
import { activeRun, type GeoPoint, type PlayState } from "../run/state.ts";
import type { CursePorts } from "./ports.ts";
import { liveCurses } from "./rules.ts";
import type { ConstraintState } from "./state.ts";

export const REWIND = "rewind_ask_from_last_place";
export const GRASS_TOUCHER = "grass_toucher_far_from_named_street";
export const BLIND_WANDERER = "ask_far_from_cast_location";
export const FREEWHEELER = "ask_on_moving_transit";
export const QUILL = "quill_category_matches_spelled";
/** Plagued Word: the port judges a point against one zone of the card's radius. */
export const AREA_BAN = "question_area_ban";

/**
 * Subgames the seekers play offline and claim as done: Mind Meld, Oracle and
 * Pong. A failed attempt is the hider's dispute, which starts the attempt
 * cooldown of the card (01 §3.5).
 */
export const CLAIMABLE_SUBGAMES: ReadonlySet<string> = new Set([
  "mind_meld_same_word",
  "oracle_three_correct",
  "pong_same_distance_landed",
]);

/** The constraints this module judges when it has a port. */
export const JUDGED_CONSTRAINTS: ReadonlySet<string> = new Set([
  REWIND,
  GRASS_TOUCHER,
  BLIND_WANDERER,
  FREEWHEELER,
  QUILL,
]);

const isFreewheeler = (def: CardDef): boolean =>
  def.effects.some((e) =>
    e.type === "next_question_constraint" && e.constraint === FREEWHEELER
  );

const isUrbanExplorer = (def: CardDef): boolean =>
  def.effects.some((e) =>
    e.type === "persistent_restriction" &&
    e.ruleId === "urban_explorer_no_transit_asking"
  );

/** An Urban Explorer is live: no asking on transit (restrictions). */
const explorerLive = (state: PlayState): boolean =>
  liveCurses(state).some((c) => c.rest?.kind === "no_ask_on_transit");

/**
 * Freewheeler (ask on moving transit) and Urban Explorer (never ask on
 * transit) contradict each other, so the second one cannot be cast while the
 * first is live (E-27).
 */
export function conflictsWithLive(def: CardDef, state: PlayState): boolean {
  if (isFreewheeler(def)) return explorerLive(state);
  if (!isUrbanExplorer(def)) return false;
  return liveCurses(state).some((c) =>
    c.constraint?.constraintId === FREEWHEELER && c.constraint.remaining > 0
  );
}

const reject = (
  code: string,
  params: NonNullable<Rejection["params"]>,
): Rejection => ({ code, params });

/** Why a seeker declaration for the constraint is not valid, or `null`. */
export function declarationCheck(
  k: ConstraintState,
  category: string | undefined,
): Rejection | null {
  if (k.constraintId !== QUILL) return null;
  if (!CATEGORIES.some((c) => c.id === category)) {
    return { code: "error.curse_category_required" };
  }
  return null;
}

/**
 * The ask gate for the judged constraints. `null` lets the ask through. With
 * no fix (the composer asking what is disabled) a computed constraint does
 * not block; the ask itself is judged.
 */
export function constraintGate(
  input: AskGateInput,
  ports: CursePorts,
): Rejection | null {
  const run = activeRun(input.state);
  if (run === undefined) return null;
  for (const c of liveCurses(input.state)) {
    const ban = c.special?.kind === "area_ban" ? c.special : undefined;
    const banCard = ban === undefined ? undefined : cardDef(c.defId);
    if (ban !== undefined && banCard !== undefined && input.askFix !== null) {
      for (const zone of ban.zones) {
        const out = ports.conditions.constraint({
          card: banCard,
          constraint: AREA_BAN,
          size: input.state.settings.size,
          units: input.state.settings.units,
          now: input.now,
          askFix: input.askFix,
          manual: input.askFixManual,
          reference: zone.center,
        });
        if (out.check === "computed" && !out.pass) {
          return reject("error.curse_area_banned", {
            curse: c.defId,
            question: zone.questionId,
          });
        }
      }
    }
    const k = c.constraint;
    if (
      k === null || k.remaining === 0 || !JUDGED_CONSTRAINTS.has(k.constraintId)
    ) {
      continue;
    }
    const unmet = () =>
      reject("error.curse_constraint_unmet", {
        curse: c.defId,
        constraint: k.constraintId,
      });
    if (k.constraintId === QUILL) {
      if (!k.satisfied || k.declared !== input.def.category) return unmet();
      continue;
    }
    // A Freewheeler that meets an Urban Explorer (a correction can bring them
    // together) asks the impossible: it stops applying (E-27).
    if (k.constraintId === FREEWHEELER && explorerLive(input.state)) continue;
    if (input.askFix === null) continue;
    const card = cardDef(c.defId);
    if (card === undefined) continue;
    let reference: GeoPoint | null = null;
    if (k.constraintId === REWIND) {
      const last = run.questions.at(-1);
      // Nothing was asked yet: nothing to return to.
      if (last === undefined) continue;
      reference = last.askLocation;
    } else if (k.constraintId === BLIND_WANDERER) {
      reference = k.reference;
    }
    const out = ports.conditions.constraint({
      card,
      constraint: k.constraintId,
      size: input.state.settings.size,
      units: input.state.settings.units,
      now: input.now,
      askFix: input.askFix,
      manual: input.askFixManual,
      reference,
    });
    switch (out.check) {
      case "computed":
        if (!out.pass) {
          return reject("error.curse_constraint_failed", {
            curse: c.defId,
            constraint: k.constraintId,
          });
        }
        break;
      case "classifier":
        // The seekers may override the classifier by declaring (flagged).
        if (out.hint !== "on_transit" && !k.satisfied) return unmet();
        break;
      case "asserted":
        if (!k.satisfied) return unmet();
        break;
    }
  }
  return null;
}
