// Rest-of-run restrictions and forced actions (01 §5.5, RULES-10b):
// Drained Brain (question bans), Spotty Memory (a rolled category),
// Urban Explorer (no asking on transit) and U-Turn (a forced action).
//
// The state is derived from the catalog effect and the public cast params, so
// the `CurseCast` event does not carry it (`initialRest`). Everything here is
// pure. `machine.ts` turns the plans into events and `hooks.ts` joins the
// gates to the question engine.
import type { CardDef, EffectSpec } from "../catalog/card-schema.ts";
import {
  CATEGORIES,
  type QuestionCategory,
  type QuestionDef,
  type QuestionDefId,
  questionsForSize,
} from "../catalog/questions.ts";
import type { Rejection } from "../harness.ts";
import type { Rng } from "../rng.ts";
import type { AskGateInput } from "../questions/ports.ts";
import { openQuestion } from "../questions/rules.ts";
import { activeRun, type PlayState, type RunRecord } from "../run/state.ts";
import type { Size } from "../units.ts";
import { liveCurses } from "./rules.ts";
import type { CurseInstance } from "./state.ts";

export type RestState =
  /** Drained Brain: these questions cannot be asked for the rest of the run. */
  | { kind: "question_ban"; banned: readonly QuestionDefId[] }
  /**
   * Spotty Memory: `mapping[face - 1]` is the category that face disables.
   * `rolls` counts the rolls made; one is owed after the cast and after every
   * question asked since.
   */
  | {
    kind: "category_disable";
    mapping: readonly QuestionCategory[];
    disabled: QuestionCategory | null;
    rolls: number;
    questionsAtCast: number;
  }
  /** Urban Explorer: no asking on transit or in a station area. */
  | { kind: "no_ask_on_transit" }
  /** U-Turn: the seekers must do something once; they report it done. */
  | { kind: "forced_action"; ruleId: string; done: boolean };

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

type Effect<T extends EffectSpec["type"]> = Extract<EffectSpec, { type: T }>;

function effectOf<T extends EffectSpec["type"]>(
  def: CardDef,
  type: T,
): Effect<T> | undefined {
  return def.effects.find((e): e is Effect<T> => e.type === type);
}

/** Rule id of the Urban Explorer restriction (catalog). */
const NO_ASK_ON_TRANSIT = "urban_explorer_no_transit_asking";

// ---------------------------------------------------------------------------
// Spotty Memory's die

/** Faces of the die: the highest default face of a question category. */
export const SPOTTY_DIE_SIDES = Math.max(...CATEGORIES.map((c) => c.dieFace));

/** The categories of a game size in default face order. */
export function defaultMapping(size: Size): readonly QuestionCategory[] {
  return CATEGORIES.filter((c) => c.sizes.includes(size))
    .sort((a, b) => a.dieFace - b.dieFace)
    .map((c) => c.id);
}

/** Rolls the seekers still owe: one after the cast, one per question asked. */
export function rollsOwed(
  run: RunRecord,
  rest: Extract<RestState, { kind: "category_disable" }>,
): number {
  const asked = run.questions.slice(rest.questionsAtCast)
    .filter((q) => q.replacedQuestionId === null).length;
  return 1 + asked - rest.rolls;
}

export interface SpottyRoll {
  face: number;
  category: QuestionCategory;
  source: "server" | "physical";
  /** Server dice consumed, rerolled faces included (the RNG counter moves). */
  serverDice: number;
}

/**
 * A roll for the current mapping. The server loops until the face is on the
 * mapping (a six in a game with five categories is rerolled, E-7); a physical
 * face off the mapping is refused so the seekers roll again.
 */
export function planSpottyRoll(
  rest: Extract<RestState, { kind: "category_disable" }>,
  physicalFace: number | undefined,
  rng: Rng,
  runId: string,
  counter: number,
): SpottyRoll | Rejection {
  const faces = rest.mapping.length;
  if (physicalFace !== undefined) {
    if (
      !Number.isInteger(physicalFace) || physicalFace < 1 ||
      physicalFace > SPOTTY_DIE_SIDES
    ) {
      return no("error.curse_dice_invalid");
    }
    if (physicalFace > faces) return no("error.curse_roll_reroll");
    return {
      face: physicalFace,
      category: rest.mapping[physicalFace - 1]!,
      source: "physical",
      serverDice: 0,
    };
  }
  for (let used = 1;; used++) {
    const face = rng.stream(`curse-dice/${runId}`, counter + used - 1)
      .die(SPOTTY_DIE_SIDES);
    if (face <= faces) {
      return {
        face,
        category: rest.mapping[face - 1]!,
        source: "server",
        serverDice: used,
      };
    }
  }
}

/** The seekers' mapping must use every category of the size exactly once. */
export function checkMapping(
  size: Size,
  mapping: readonly QuestionCategory[],
): Rejection | null {
  const all = defaultMapping(size);
  return mapping.length === all.length &&
      all.every((c) => mapping.filter((m) => m === c).length === 1)
    ? null
    : no("error.curse_mapping_invalid");
}

// ---------------------------------------------------------------------------
// Casting

/**
 * Cast checks for the effects in this module. Drained Brain's hider picks
 * the questions as a cast param, `banned` (01 §8.2 DrainedBrainChoose).
 */
export function checkRestrictionParams(
  def: CardDef,
  params: Readonly<Record<string, unknown>>,
  state: PlayState,
  run: RunRecord,
): Rejection | null {
  const ban = effectOf(def, "question_ban");
  if (ban === undefined) return null;
  const banned = params["banned"];
  if (
    !Array.isArray(banned) || banned.length !== ban.count ||
    !banned.every((id) => typeof id === "string")
  ) {
    return no("error.curse_ban_count", { count: ban.count });
  }
  const available = new Map<string, QuestionDef>(
    questionsForSize(state.settings.size).map((d) => [d.id, d]),
  );
  const defs: QuestionDef[] = [];
  for (const id of banned as string[]) {
    const d = available.get(id);
    if (d === undefined) return no("error.curse_ban_unknown_question");
    defs.push(d);
  }
  if (
    ban.distinctCategories &&
    new Set(defs.map((d) => d.category)).size !== defs.length
  ) {
    return no("error.curse_ban_categories");
  }
  // The question being answered is not on the table any more (E-13).
  const open = openQuestion(run);
  if (open !== undefined && defs.some((d) => d.id === open.catalogId)) {
    return no("error.curse_ban_pending");
  }
  return null;
}

/** The restriction a freshly cast curse starts with, or `null`. */
export function initialRest(
  def: CardDef,
  params: Readonly<Record<string, unknown>>,
  size: Size,
  run: RunRecord | undefined,
): RestState | null {
  for (const e of def.effects) {
    switch (e.type) {
      case "question_ban":
        return {
          kind: "question_ban",
          banned: (params["banned"] as readonly string[] | undefined) ?? [],
        };
      case "category_disable_random":
        return {
          kind: "category_disable",
          mapping: defaultMapping(size),
          disabled: null,
          rolls: 0,
          questionsAtCast: run?.questions.length ?? 0,
        };
      case "persistent_restriction":
        if (e.ruleId === NO_ASK_ON_TRANSIT) {
          return { kind: "no_ask_on_transit" };
        }
        break;
      case "forced_action":
        return { kind: "forced_action", ruleId: e.ruleId, done: false };
    }
  }
  return null;
}

/** Overflowing Chalice: the extra-draw charges the cast adds to the deck. */
export function chaliceCharges(def: CardDef): number {
  const e = effectOf(def, "reward_modifier");
  return e?.mod === "extra_draw" ? e.questions ?? 0 : 0;
}

// ---------------------------------------------------------------------------
// Asking

const restOf = (c: CurseInstance): RestState | null => c.rest ?? null;

/** Drained Brain: not askable, and not a Randomize result. */
export function bannedByCurses(state: PlayState, def: QuestionDef): boolean {
  return liveCurses(state).some((c) => {
    const r = restOf(c);
    return r?.kind === "question_ban" && r.banned.includes(def.id);
  });
}

/** The classifier puts the seekers on transit or in a station area. */
function onTransit(input: AskGateInput): boolean {
  const t = input.transit;
  return t.onMovingTransit || t.onTransit === true ||
    t.inStationArea === true;
}

/** Spotty Memory and Urban Explorer, for the ask gate. */
export function restrictionGate(input: AskGateInput): Rejection | null {
  const run = activeRun(input.state);
  for (const c of liveCurses(input.state)) {
    const r = restOf(c);
    if (r === null || run === undefined) continue;
    if (r.kind === "category_disable") {
      if (rollsOwed(run, r) > 0) {
        return no("error.curse_roll_due", { curse: c.defId });
      }
      if (r.disabled === input.def.category) {
        return no("error.category_disabled", {
          curse: c.defId,
          category: r.disabled,
        });
      }
    } else if (
      r.kind === "no_ask_on_transit" && onTransit(input) &&
      !input.transitOverride
    ) {
      return no("error.curse_no_ask_on_transit", { curse: c.defId });
    }
  }
  return null;
}

/**
 * The ask got through only because the seekers overrode the classifier. The
 * question is flagged (`transitOverride`).
 */
export function restrictionOverridden(input: AskGateInput): boolean {
  return input.transitOverride && onTransit(input) &&
    liveCurses(input.state).some((c) =>
      restOf(c)?.kind === "no_ask_on_transit"
    );
}
