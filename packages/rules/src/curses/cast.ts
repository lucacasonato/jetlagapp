// Casting a curse: every check and every cost (01 §5.1, §5.4, §8.1, §8.2).
//
// `planCast` is pure. It validates the cast intent against the hand, the lock
// and the casting costs, and returns what the machine then turns into events.
// Nothing is consumed unless the whole plan is valid.
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef, CastingCost } from "../catalog/card-schema.ts";
import type { CardId, CardInstance, DeckState } from "../deck/state.ts";
import { activePlayers, type MembershipId, sideOf } from "../game/state.ts";
import type { Rejection } from "../harness.ts";
import {
  currentZone,
  type GeoPoint,
  type PlayState,
  type RunRecord,
} from "../run/state.ts";
import type { DurationBySize } from "../units.ts";
import type {
  CurseConditionOutcome,
  CurseConditionRequest,
  CursePorts,
} from "./ports.ts";
import { checkCastParams } from "./base/params.ts";
import { checkRestrictionParams } from "./restrictions.ts";
import { lockBlocks, ran } from "./rules.ts";
import type {
  ConditionInputs,
  ConditionLevel,
  CurseId,
  CurseIntent,
  PublicCost,
} from "./state.ts";

export type CastPayload = Extract<
  CurseIntent,
  { type: "CastCurse" }
>["payload"];

export interface CastPlan {
  kind: "cast" | "fizzle" | "cost_failed";
  def: CardDef;
  card: CardInstance;
  curseId: CurseId;
  /** Cards that leave the hand for the cost, Discard Me included. */
  discardIds: readonly CardId[];
  /** The server rolled the die (the RNG counter moves). */
  serverDie: boolean;
  dice: { face: number; source: "server" | "physical" } | null;
  cost: PublicCost;
  inputs: readonly ConditionInputs[];
  forfeit: boolean;
  noMoreDraws: boolean;
  params: Readonly<Record<string, unknown>>;
}

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

const NOTHING = "x_nothing";

const isTimeBonus = (d: CardDef) =>
  d.kind === "time_bonus" || d.kind === "time_bonus_pct";

const durationOf = (
  v: DurationBySize | Temporal.Duration,
  size: PlayState["settings"]["size"],
): Temporal.Duration => ("S" in v ? v[size] : v);

const NUMERIC_RECORDS: ReadonlySet<string> = new Set([
  "count",
  "duration",
  "distance",
  "percent",
  "century",
]);

const isPoint = (v: unknown): v is GeoPoint =>
  typeof v === "object" && v !== null &&
  typeof (v as GeoPoint).lat === "number" &&
  typeof (v as GeoPoint).lon === "number";

/**
 * The card a cast spends and the curse it casts. With `copyOf`, the card is a
 * Duplicate of the hand and the curse is another card of the hand, which stays
 * (E-35); the copy pays the curse's own cost.
 */
export function castCard(
  deck: DeckState,
  cardId: CardId,
  copyOf: CardId | undefined,
): { card: CardInstance; def: CardDef; copy: CardInstance | null } | Rejection {
  const card = deck.hand.find((c) => c.id === cardId) ??
    (copyOf === undefined
      ? deck.castNow.find((c) => c.id === cardId)
      : undefined);
  if (card === undefined) return no("error.card_not_in_hand");
  const own = cardDef(card.defId);
  if (copyOf === undefined) {
    if (own === undefined || own.kind !== "curse") {
      return no("error.not_a_curse");
    }
    return { card, def: own, copy: null };
  }
  if (!own?.effects.some((e) => e.type === "duplicate")) {
    return no("error.wrong_card", { defId: card.defId });
  }
  const copy = deck.hand.find((c) => c.id === copyOf);
  if (copy === undefined || copy.id === card.id) {
    return no("error.card_not_in_hand");
  }
  const def = cardDef(copy.defId);
  if (def === undefined || def.kind !== "curse") {
    return no("error.duplicate_target_invalid", { defId: copy.defId });
  }
  return { card, def, copy };
}

export function nextCurseId(run: RunRecord): CurseId {
  return `${run.id}-curse-${run.curses.instances.length + 1}` as CurseId;
}

/** Human seekers on the seeker side, for `minSeekers` (E-19). */
export function seekerCount(state: PlayState): number {
  return activePlayers(state.game).filter((m) =>
    sideOf(state.game, m) === "seeker_side"
  ).length;
}

type Discard = Extract<CastingCost, { type: `discard_${string}` }>;

const isDiscard = (c: CastingCost): c is Discard =>
  c.type.startsWith("discard");

/** The cards the hider offered for a discard cost, checked against the cost. */
function payDiscard(
  cost: Discard,
  hand: readonly CardInstance[],
  card: CardInstance,
  payload: CastPayload,
  size: PlayState["settings"]["size"],
): readonly CardId[] | Rejection {
  const others = hand.filter((c) => c.id !== card.id);
  const pay = payload.discard;
  if (pay !== undefined && "discardMe" in pay) {
    const me = others.find((c) => c.id === pay.discardMe);
    if (me === undefined || cardDef(me.defId)?.play.kind !== "payment_only") {
      return no("error.curse_discard_me_invalid");
    }
    return [me.id];
  }
  if (cost.type === "discard_hand") return others.map((c) => c.id);
  if (pay === undefined) return no("error.curse_discard_required");
  const ids = pay.cardIds;
  if (new Set(ids).size !== ids.length) {
    return no("error.curse_discard_invalid");
  }
  const picked: CardDef[] = [];
  for (const id of ids) {
    const c = others.find((x) => x.id === id);
    const d = c === undefined ? undefined : cardDef(c.defId);
    if (d === undefined) return no("error.curse_discard_invalid");
    picked.push(d);
  }
  const eligible = (d: CardDef): boolean => {
    switch (cost.type) {
      case "discard_any":
        return d.id !== NOTHING;
      case "discard_kind":
        return cost.kind === "curse"
          ? d.kind === "curse"
          : cost.kind === "powerup"
          ? d.countsAsPowerupForCosts
          : isTimeBonus(d);
      case "discard_def":
        return cost.defIds.includes(d.id);
      case "discard_time_minutes":
        return d.kind === "time_bonus";
      default:
        return false;
    }
  };
  if (!picked.every(eligible)) return no("error.curse_discard_ineligible");
  if (cost.type === "discard_time_minutes") {
    const need = cost.atLeast[size];
    const have = picked.reduce(
      (sum, d) => sum.add((d.value as DurationBySize)[size]),
      Temporal.Duration.from("PT0S"),
    );
    if (Temporal.Duration.compare(have, need, { relativeTo: undefined }) < 0) {
      return no("error.curse_discard_minutes", {
        needed: need.total("minute"),
      });
    }
  } else if (
    (cost.type === "discard_any" || cost.type === "discard_kind" ||
      cost.type === "discard_def") && ids.length !== cost.count
  ) {
    return no("error.curse_discard_count", { count: cost.count });
  }
  return ids;
}

type Judged = ConditionInputs | Rejection;
const isRejection = (v: unknown): v is Rejection =>
  typeof v === "object" && v !== null && "code" in v;

/** One condition cost against the port's report and the hider's assertion. */
function judge(
  id: string,
  level: ConditionLevel,
  report: CurseConditionOutcome | null,
  asserted: boolean,
  who: MembershipId,
  now: Temporal.Instant,
): Judged {
  const base = { conditionId: id, evaluatedAt: now, report };
  const met = (): ConditionInputs => ({ ...base, level, outcome: "met" });
  const assert = (
    outcome: ConditionInputs["outcome"],
  ): Judged =>
    asserted
      ? { ...base, level, outcome, assertedBy: who }
      : no("error.curse_condition_assertion_required", { condition: id });
  const failed = () => no("error.curse_condition_failed", { condition: id });

  if (level === "asserted" || report === null) return assert("asserted");
  switch (report.check) {
    case "computed":
      return report.pass ? met() : failed();
    case "partial":
      if (!report.pass) return failed();
      return report.missing.length === 0
        ? met()
        : assert("asserted_inputs_stale");
    case "classifier":
      return report.hint === "off_transit" ? met() : assert(
        report.hint === "on_transit" ? "classifier_overridden" : "asserted",
      );
    case "asserted":
      switch (report.reason) {
        case "hider_fix_unusable":
          // The hider's own location never falls back (01 §8.1).
          return no("error.hider_location_required");
        case "missing_input":
          return no("error.curse_condition_input_missing", { condition: id });
        case "no_seeker_fix":
          return assert("asserted_inputs_missing");
        default:
          return assert("asserted");
      }
  }
}

export interface CastArgs {
  state: PlayState;
  run: RunRecord;
  now: Temporal.Instant;
  who: MembershipId;
  payload: CastPayload;
  ports: CursePorts;
}

export function planCast(a: CastArgs): CastPlan | Rejection {
  const { state, run, now, who, payload, ports } = a;
  const { size, units } = state.settings;
  const deck = run.deck;
  const spent = castCard(deck, payload.cardId, payload.copyOf);
  if ("code" in spent) return spent;
  const { card, def, copy } = spent;
  if (def.play.kind !== "any_time" && def.play.kind !== "immediately_on_keep") {
    return no("error.card_not_playable");
  }

  // A cost in progress belongs to one card and blocks every other cast.
  const casting = run.curses.casting;
  const costs = def.costs;
  const needsStart = costs.some((c) =>
    c.type === "physical" &&
    (c.timer !== undefined || c.mustCastImmediately === true)
  );
  if (casting !== null) {
    if (
      casting.cardId !== card.id ||
      (payload.castId !== undefined && payload.castId !== casting.castId)
    ) {
      return no("error.curse_cast_in_progress");
    }
  } else if (needsStart) {
    return no("error.curse_cost_not_started");
  }
  // Nothing can be cast while a must-cast-now cost is open, so the lock
  // cannot have become taken since it started (01 §5.4).
  if (casting?.mustCastImmediately !== true && lockBlocks(state, def)) {
    return no("error.curse_lock_held");
  }

  if (def.notInEndGame && run.endGame !== null) {
    return no("error.curse_not_in_end_game");
  }
  if (def.minSeekers !== undefined && seekerCount(state) < def.minSeekers) {
    return no("error.curse_min_seekers", { min: def.minSeekers });
  }

  const discards = costs.filter(isDiscard);
  if (discards.length > 1) return no("error.curse_unsupported_cost");

  // The physical cost may fail and keep the card (`canFail`).
  const physical = costs.find((c) => c.type === "physical");
  if (payload.costFailed === true) {
    if (physical?.type !== "physical" || physical.canFail !== true) {
      return no("error.curse_cost_cannot_fail");
    }
    return {
      kind: "cost_failed",
      def,
      card,
      curseId: nextCurseId(run),
      discardIds: [],
      serverDie: false,
      dice: null,
      cost: emptyCost(),
      inputs: [],
      forfeit: false,
      noMoreDraws: false,
      params: {},
    };
  }

  let discardIds: readonly CardId[] = [];
  if (discards.length === 1) {
    // The copied curse is not part of its own payment, unless the whole hand
    // goes (Open Mind), like the original Move of a copied Move (E-35).
    const hand = copy === null || discards[0]!.type === "discard_hand"
      ? deck.hand
      : deck.hand.filter((c) => c.id !== copy.id);
    const paid = payDiscard(discards[0]!, hand, card, payload, size);
    if (isRejection(paid)) return paid;
    discardIds = paid;
  }

  // Physical cost: evidence, record and the cost timer.
  let evidence: PublicCost["evidence"] = [];
  let record: PublicCost["record"] = null;
  let costTimer: PublicCost["costTimer"] = null;
  if (physical?.type === "physical") {
    evidence = payload.evidence ?? [];
    if (
      physical.evidence.length > 0 &&
      !evidence.some((e) => physical.evidence.includes(e.kind))
    ) {
      return no("error.curse_evidence_required");
    }
    if (physical.record !== undefined) {
      const r = payload.record;
      const numeric = NUMERIC_RECORDS.has(physical.record);
      if (
        r === undefined ||
        (numeric && !(typeof r === "number" && Number.isFinite(r) && r >= 0)) ||
        (!numeric && !(typeof r === "string" && r.length > 0))
      ) {
        return no("error.curse_record_missing");
      }
      record = r;
    }
    if (physical.timer !== undefined && casting !== null) {
      const max = durationOf(physical.timer, size);
      const spent = ran(state, "curse_cost", casting.startedAt, now);
      if (
        physical.record === "duration" && typeof record === "number" &&
        record > max.total("second")
      ) {
        return no("error.curse_record_exceeds_timer");
      }
      costTimer = {
        elapsed: spent,
        exceeded: Temporal.Duration.compare(spent, max) > 0,
      };
    }
  }

  const homeAddress = costs.some((c) => c.type === "share_home_address");
  if (
    homeAddress &&
    (typeof payload.homeAddress !== "string" || payload.homeAddress === "")
  ) {
    return no("error.curse_home_address_required");
  }

  // Conditions: computed and classified ones go to the port, asserted ones
  // need the hider's tick (01 §8.1).
  const params = payload.params ?? {};
  const badParams = checkCastParams(def, params) ??
    checkRestrictionParams(def, params, state, run);
  if (badParams !== null) return badParams;
  const asserted = new Set(payload.assertions ?? []);
  const conditionCosts = costs.flatMap((c) =>
    c.type === "condition"
      ? [{ id: c.id, level: c.check as ConditionLevel }]
      : c.type === "zone_radius" && c.mustBeInsideNewZone
      ? [{ id: "zone_radius", level: "computed" as ConditionLevel }]
      : []
  );
  const needsPort = costs.some((c) =>
    (c.type === "condition" && c.check !== "asserted") ||
    (c.type === "zone_radius" && c.mustBeInsideNewZone)
  );
  let reports: readonly { id: string; outcome: CurseConditionOutcome }[] = [];
  if (needsPort) {
    const zone = currentZone(run);
    const req: CurseConditionRequest = {
      card: def,
      size,
      units,
      now,
      ...(zone === undefined ? {} : { zone }),
      ...(isPoint(params["destination"])
        ? { destination: params["destination"] }
        : {}),
      ...(typeof params["pattern"] === "number"
        ? { pattern: params["pattern"] }
        : {}),
    };
    reports = ports.conditions.evaluate(req);
  }
  const inputs: ConditionInputs[] = [];
  for (const c of conditionCosts) {
    const report = reports.find((r) => r.id === c.id)?.outcome ?? null;
    const j = judge(c.id, c.level, report, asserted.has(c.id), who, now);
    if (isRejection(j)) return j;
    inputs.push(j);
  }

  // Dice last: the card is spent whatever the roll (01 §2.6).
  let dice: CastPlan["dice"] = null;
  let serverDie = false;
  let fizzle = false;
  const die = costs.find((c) => c.type === "dice");
  if (die?.type === "dice") {
    let face = payload.diceRoll;
    if (face === undefined) {
      face = ports.rng.stream(`curse-dice/${run.id}`, run.curses.diceRolls)
        .die(die.sides);
      serverDie = true;
    } else if (!Number.isInteger(face) || face < 1 || face > die.sides) {
      return no("error.curse_dice_invalid");
    }
    dice = { face, source: serverDie ? "server" : "physical" };
    fizzle = die.noEffectOn.includes(face);
  }

  return {
    kind: fizzle ? "fizzle" : "cast",
    def,
    card,
    curseId: nextCurseId(run),
    discardIds,
    serverDie,
    dice,
    cost: {
      evidence,
      record,
      dice,
      conditions: inputs.map(({ conditionId, level, outcome, assertedBy }) => ({
        conditionId,
        level,
        outcome,
        ...(assertedBy === undefined ? {} : { assertedBy }),
      })),
      costTimer,
    },
    inputs,
    forfeit: costs.some((c) => c.type === "forfeit_next_reward"),
    noMoreDraws: costs.some((c) => c.type === "no_more_draws"),
    params,
  };
}

export function emptyCost(): PublicCost {
  return {
    evidence: [],
    record: null,
    dice: null,
    conditions: [],
    costTimer: null,
  };
}
