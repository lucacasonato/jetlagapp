// The expansion curses with rules of their own (RULES-11b; 01 §4.8, §5.5.2):
// Trickster, Void, Chasm, Gilded Inquiry, Soothsayer, Untethered Spirit, Long
// Shot, Post Office, Seventh Seal, Tiny and Prosperous Home, Divine Blessing
// and Open Mind.
//
// Everything here is pure. `machine.ts` calls in with an `Emit`, which is its
// accumulator seen through the few methods these curses need.
import { cardDef } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import { getQuestion, type QuestionDefId } from "../catalog/questions.ts";
import type { Deadline, DecideContext, Rejection } from "../harness.ts";
import { activePlayers, type MembershipId, sideOf } from "../game/state.ts";
import type {
  AskedHookResult,
  QuestionHooks,
  QuestionRewardModifiers,
} from "../questions/ports.ts";
import { questionOf } from "../questions/rules.ts";
import { isOpen, type QuestionId } from "../questions/state.ts";
import type { Rng } from "../rng.ts";
import {
  activeRun,
  currentZone,
  type GeoPoint,
  type PlayState,
  type RunRecord,
  type ZoneVersion,
} from "../run/state.ts";
import { forSize, type Size } from "../units.ts";
import type { CastPlan } from "./cast.ts";
import { conflictsWithLive } from "./constraints.ts";
import type { CursePorts } from "./ports.ts";
import { hiderClockOf, liveCurses, timerEnd } from "./rules.ts";
import {
  type CurseSpecial,
  type LongShotOutcome,
  specialOfKind,
} from "./special.ts";
import type {
  CurseEndReason,
  CurseEventType,
  CurseId,
  CurseInstance,
  CurseIntent,
} from "./state.ts";

const cmp = Temporal.Instant.compare;

/**
 * Faces of the die behind Void and Chasm. The card says "a die" and the
 * catalog gives the faces that trigger, so a standard six-sided die.
 */
export const CURSE_DIE_SIDES = 6;

/** What these curses need from the machine's accumulator. */
export interface Emit {
  readonly state: PlayState;
  readonly run: RunRecord;
  readonly ctx: DecideContext;
  curse(type: CurseEventType, payload: never): void;
  deck(type: string, payload: unknown, by?: "system" | "actor"): void;
  zone(payload: ZoneVersion): void;
  /** A run event, drafted but not folded into `state` (the play machine folds it). */
  runEvent(type: string, payload: unknown): void;
  settle(id: CurseId, reason: CurseEndReason): void;
}

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

type CastPayload = Extract<CurseIntent, { type: "CastCurse" }>["payload"];

// ---------------------------------------------------------------------------
// Cast

/** The special state a curse starts with. Timers start at `now`. */
export function specialParts(
  def: CardDef,
  now: Temporal.Instant,
): { special: CurseSpecial | null; persistent: boolean } {
  let special: CurseSpecial | null = null;
  let persistent = false;
  for (const e of def.effects) {
    switch (e.type) {
      case "lie_allowance":
        special = {
          kind: "lie_allowance",
          remaining: e.questions,
          covered: [],
          used: false,
        };
        break;
      case "auto_veto_dice":
        special = {
          kind: "dice",
          mode: "veto",
          on: e.vetoOn,
          remaining: e.questions,
          rolls: 0,
        };
        break;
      case "auto_randomize_dice":
        special = {
          kind: "dice",
          mode: "randomize",
          on: e.randomizeOn,
          remaining: e.questions,
          rolls: 0,
        };
        break;
      case "secret_question_trap":
        special = { kind: "secret_trap", secret: null, removed: null };
        break;
      case "question_area_ban":
        special = { kind: "area_ban", zones: [] };
        break;
      case "reward_modifier":
        if (e.mod === "prediction") {
          special = { kind: "prediction", predicted: null, records: [] };
          persistent = true;
        }
        break;
      case "endgame_free_movement":
        special = { kind: "untethered" };
        persistent = true;
        break;
      case "subgame":
        if (e.kind === "long_shot") {
          const window = def.params?.["guessWindow"];
          if (!(window instanceof Temporal.Duration)) {
            throw new Error(`${def.id} has no guess window in the catalog`);
          }
          special = {
            kind: "long_shot",
            window: { startedAt: now, duration: window },
            extension: Temporal.Duration.from("PT0S"),
            outcome: null,
          };
        }
        if (e.kind === "sniper") {
          const window = def.params?.["window"];
          if (!(window instanceof Temporal.Duration)) {
            throw new Error(`${def.id} has no photo window in the catalog`);
          }
          special = {
            kind: "sniper",
            window: { startedAt: now, duration: window },
            extension: Temporal.Duration.from("PT0S"),
            photo: null,
            outcome: null,
          };
        }
        break;
    }
  }
  if (def.costs.some((c) => c.type === "share_home_address")) {
    special = { kind: "post_office" };
  }
  return { special, persistent };
}

/** Whether the special part still has something to happen. */
export function specialLive(c: CurseInstance, run: RunRecord): boolean {
  const s = c.special;
  if (s === null) return false;
  switch (s.kind) {
    case "lie_allowance":
      return s.remaining > 0 || s.covered.some((id) => {
        const q = questionOf(run, id as QuestionId);
        return q !== undefined && isOpen(q);
      });
    case "dice":
      return s.remaining > 0;
    case "secret_trap":
      return s.removed === null;
    case "prediction":
    case "untethered":
      return true;
    case "long_shot":
    case "sniper":
      return s.outcome === null;
    case "post_office":
    case "area_ban": // its timer keeps the curse
      return false;
  }
}

/** Checks that need the run, before any event is made. */
export function precheckCast(
  plan: CastPlan,
  payload: CastPayload,
  state: PlayState,
  run: RunRecord,
): Rejection | null {
  const def = plan.def;
  const size = state.settings.size;
  if (conflictsWithLive(def, state)) return no("error.curse_conflict");
  if (def.effects.some((e) => e.type === "role_assignment")) {
    // The hider names one seeker (01 §5.5.2 Passenger Princess).
    const who = payload.params?.["member"];
    const seekers = activePlayers(state.game).filter((m) =>
      sideOf(state.game, m) === "seeker_side"
    );
    if (!seekers.some((m) => m.id === who)) {
      return no("error.curse_member_required");
    }
  }
  if (
    def.effects.some((e) => e.type === "zone_radius") &&
    currentZone(run) === undefined
  ) {
    return no("error.curse_no_zone");
  }
  // One open deck operation of a kind at a time.
  for (const e of def.effects) {
    if (e.type !== "deck_modifier") continue;
    if (e.op === "reorder_top" && run.deck.reorder !== null) {
      return no("error.reorder_open");
    }
    if (e.op === "search_pick" && run.deck.search !== null) {
      return no("error.search_open");
    }
  }
  if (def.effects.some((e) => e.type === "secret_question_trap")) {
    if (payload.secret === undefined || !questionExists(payload.secret, size)) {
      return no("error.curse_secret_required");
    }
  }
  return null;
}

function questionExists(id: string, size: Size): boolean {
  try {
    return getQuestion(id).sizes.includes(size);
  } catch {
    return false;
  }
}

/** The events of a cast that come after `CurseCast`. */
export function castEffects(
  acc: Emit,
  plan: CastPlan,
  payload: CastPayload,
): void {
  const { def, curseId } = plan;
  const now = acc.ctx.now;

  if (
    payload.secret !== undefined &&
    def.effects.some((e) => e.type === "secret_question_trap")
  ) {
    acc.curse("CurseSecretChosen", {
      curseId,
      catalogId: payload.secret,
    } as never);
  }
  if (def.costs.some((c) => c.type === "tracker_reversed")) {
    acc.curse("TrackerReversed", { curseId } as never);
  }
  if (
    def.costs.some((c) => c.type === "share_home_address") &&
    payload.homeAddress !== undefined
  ) {
    acc.curse("CurseHomeAddressShared", {
      curseId,
      address: payload.homeAddress,
    } as never);
  }

  for (const e of def.effects) {
    switch (e.type) {
      case "zone_radius": {
        const zone = currentZone(acc.run);
        if (zone === undefined) break;
        // The Tiny Home card is the one that also scores.
        const tiny = def.effects.some((x) =>
          x.type === "score" && x.op === "bonus_cards_multiplier"
        );
        acc.zone({
          ...zone,
          validFrom: now,
          radiusFactor: zone.radiusFactor * e.factor,
          cause: tiny ? "tiny_home" : "prosperous_home",
        });
        break;
      }
      case "score":
        if (e.op === "double_current_hiding_time") {
          // The hiding time so far, bonuses excluded, counted once more.
          acc.deck("AwardBonus", {
            source: { kind: "seventh_seal", curseId },
            amount: hiderClockOf(acc.state, acc.run, now),
          }, "system");
        }
        break;
      case "reward_modifier":
        if (e.mod === "keep_all") {
          acc.deck(
            "SetRewardModifier",
            { modifier: "divine_blessing" },
            "system",
          );
        }
        break;
      case "deck_modifier":
        deckModifier(acc, def, curseId, e);
        break;
      case "hand_limit":
        // Sniper's limit applies only if the seekers fail its subgame.
        if (
          e.unlimited === true &&
          !def.effects.some((x) => x.type === "subgame")
        ) {
          acc.deck(
            "ChangeHandLimit",
            { unlimited: true, cause: def.id },
            "system",
          );
        }
        break;
    }
  }
}

/**
 * 5-Minute King, Prophet and Empty Mind change the deck through the deck
 * machine's own intents (01 §5.5.2, §6). The hider's part, the new order or
 * the picks, comes later in `ReorderTop` and `SearchPick`.
 */
function deckModifier(
  acc: Emit,
  def: CardDef,
  curseId: CurseId,
  e: Extract<CardDef["effects"][number], { type: "deck_modifier" }>,
): void {
  switch (e.op) {
    case "remove_def":
      acc.deck("RemoveFromDeck", {
        defIds: e.defIds ?? [],
        cause: def.id,
      }, "system");
      break;
    case "reorder_top":
      acc.deck("OpenReorder", { curseId, count: e.n ?? 0 }, "system");
      break;
    case "search_pick":
      acc.deck("OpenSearch", { curseId, picks: e.n ?? 0 }, "system");
      break;
  }
}

// ---------------------------------------------------------------------------
// Question hooks

const rootOf = (run: RunRecord, id: QuestionId): QuestionId => {
  let q = questionOf(run, id);
  while (q?.replacedQuestionId != null) {
    const up = questionOf(run, q.replacedQuestionId);
    if (up === undefined) break;
    q = up;
  }
  return q?.id ?? id;
};

function face(
  rng: Rng,
  run: RunRecord,
  c: CurseInstance,
  rolls: number,
): number {
  return rng.stream(`curse-dice/${run.id}/${c.id}`, rolls).die(CURSE_DIE_SIDES);
}

/** Trickster, Void, Chasm, Gilded Inquiry and Soothsayer for the questions engine. */
export function expansionHooks(ports: CursePorts | undefined): QuestionHooks {
  return {
    banned(state, def) {
      // The Gilded question is gone for the rest of the run, trap spent or not.
      const run = activeRun(state);
      return run?.curses.instances.some((c) =>
        c.special?.kind === "secret_trap" && c.special.removed === def.id
      ) ?? false;
    },

    onAsked({ state, def, replacedQuestionId, replacedVia, randomPool }) {
      const run = activeRun(state);
      if (run === undefined) return {};
      const live = liveCurses(state);
      const out: {
        -readonly [K in keyof AskedHookResult]: AskedHookResult[K];
      } = {};
      const fresh = replacedQuestionId === null;
      if (fresh) {
        // The marker is the same for every question of the window (§4.8).
        const t = live.find((c) =>
          c.special?.kind === "lie_allowance" && c.special.remaining > 0
        );
        if (t !== undefined) out.tricksterWindow = t.id;
      }
      // 1. Gilded: the secret question, also as a replacement (E-25).
      const trap = live.find((c) =>
        c.special?.kind === "secret_trap" && c.special.removed === null &&
        c.special.secret === def.id
      );
      if (trap !== undefined) {
        return { ...out, autoOutcome: { kind: "gilded_veto" } };
      }
      if (ports === undefined) return out;
      const dice = live.flatMap((c) =>
        c.special?.kind === "dice" && c.special.remaining > 0
          ? [{ c, s: c.special }]
          : []
      );
      // 2. Chasm rolls on a new ask only.
      if (fresh) {
        for (const { c, s } of dice) {
          if (s.mode !== "randomize") continue;
          if (!s.on.includes(face(ports.rng, run, c, s.rolls))) continue;
          // `radar.choose` needs a distance the seekers have not given.
          const pool = randomPool().filter((id: QuestionDefId) =>
            id !== "radar.choose"
          );
          if (pool.length === 0) continue;
          const pick = ports.rng.stream(`curse-pick/${run.id}/${c.id}`, s.rolls)
            .pick(pool);
          return { ...out, autoOutcome: { kind: "chasm_randomized", pick } };
        }
      }
      // 3. Void rolls on what is finally asked: a new ask, or Chasm's pick.
      if (fresh || replacedVia === "chasm") {
        for (const { c, s } of dice) {
          if (s.mode !== "veto") continue;
          if (s.on.includes(face(ports.rng, run, c, s.rolls))) {
            return { ...out, autoOutcome: { kind: "void_veto" } };
          }
        }
      }
      return out;
    },

    tricksterAllowance(state, questionId) {
      const run = activeRun(state);
      if (run === undefined) return null;
      const root = rootOf(run, questionId as QuestionId);
      for (const c of liveCurses(state)) {
        const s = c.special;
        if (
          s?.kind === "lie_allowance" && !s.used && s.covered.includes(root)
        ) {
          return c.id;
        }
      }
      return null;
    },

    rewardModifiers(state, questionId): QuestionRewardModifiers {
      const run = activeRun(state);
      if (run === undefined) return {};
      const root = rootOf(run, questionId as QuestionId);
      let factor: number | undefined;
      for (const c of liveCurses(state)) {
        const s = c.special;
        if (s?.kind !== "prediction") continue;
        const r = s.records.find((x) => x.questionId === root);
        if (r !== undefined) factor = (factor ?? 1) * (r.hit ? 3 : 0);
      }
      return factor === undefined ? {} : { soothsayerFactor: factor };
    },
  };
}

// ---------------------------------------------------------------------------
// After a question intent

interface QDraft {
  type: string;
  payload: Record<string, unknown>;
}

/** The follow-ups of Trickster, dice, Gilded and Soothsayer. `acc.state` has the question events. */
export function afterQuestion(
  acc: Emit,
  intentType: string,
  events: readonly QDraft[],
  rng: Rng,
): void {
  // Gilded also fires on a replacement that a Randomize card made (E-25).
  triggerGilded(acc, events);
  if (intentType === "AskQuestion") afterAsk(acc, events, rng);
  if (intentType === "SendAnswer") {
    const prov = events.find((e) =>
      e.type === "QuestionAnswerProvenance" &&
      typeof e.payload["tricksterInstance"] === "string"
    );
    if (prov !== undefined) {
      acc.curse("TricksterLieUsed", {
        curseId: prov.payload["tricksterInstance"],
        questionId: prov.payload["questionId"],
      } as never);
    }
  }
  settleSpecials(acc);
}

/** Gilded Inquiry: the secret question was asked (or picked as a replacement). */
function triggerGilded(acc: Emit, events: readonly QDraft[]): void {
  const gilded = events.find((e) =>
    e.type === "QuestionAutoResolved" && e.payload["outcome"] === "gilded_veto"
  );
  if (gilded === undefined) return;
  const vetoed = events.find((e) =>
    e.type === "QuestionAsked" &&
    e.payload["questionId"] === gilded.payload["questionId"]
  );
  const catalogId = vetoed?.payload["catalogId"] as string | undefined;
  const trap = liveCurses(acc.state).find((c) =>
    c.special?.kind === "secret_trap" && c.special.removed === null &&
    c.special.secret === catalogId
  );
  if (trap === undefined || catalogId === undefined) return;
  acc.curse("CurseTrapTriggered", {
    curseId: trap.id,
    questionId: gilded.payload["questionId"],
    catalogId,
  } as never);
  // Draw blocked while Empty Mind's no-draw is active.
  if (!acc.run.deck.modifiers.noMoreDraws) {
    acc.deck("GrantDraw", {
      source: { kind: "gilded_inquiry", curseId: trap.id },
      draw: gildedDraw(trap),
      keep: "all",
    }, "system");
  }
}

function afterAsk(acc: Emit, events: readonly QDraft[], rng: Rng): void {
  const asked = events.filter((e) => e.type === "QuestionAsked");
  const root = asked.find((e) => e.payload["replacedQuestionId"] === null);
  if (root === undefined) return;
  const rootId = root.payload["questionId"] as string;
  const rootCatalog = root.payload["catalogId"] as string;
  const autos = events.filter((e) => e.type === "QuestionAutoResolved");
  const outcomeOn = (outcome: string, questionId?: string) =>
    autos.find((a) =>
      a.payload["outcome"] === outcome &&
      (questionId === undefined || a.payload["questionId"] === questionId)
    );
  const gilded = outcomeOn("gilded_veto");
  const run = acc.run;

  // Empty Mind: the picks not made before this question are forfeited (Q-RULE-22).
  if (run.deck.search !== null) acc.deck("LapseSearch", {}, "system");
  const live = liveCurses(acc.state);

  // Soothsayer: the prediction is locked by the ask.
  for (const c of live) {
    const s = c.special;
    if (s?.kind !== "prediction" || s.predicted === null) continue;
    acc.curse("SoothsayerResolved", {
      curseId: c.id,
      questionId: rootId,
      predicted: s.predicted,
      actual: rootCatalog,
      hit: s.predicted === rootCatalog,
    } as never);
  }

  const gildedQuestion = gilded?.payload["questionId"];
  for (const c of live) {
    const s = c.special;
    if (s?.kind === "area_ban") {
      const at = root.payload["askLocation"] as GeoPoint;
      acc.curse("CurseAreaBanned", {
        curseId: c.id,
        questionId: rootId,
        center: { lat: at.lat, lon: at.lon },
      } as never);
    }
    if (s?.kind === "lie_allowance" && s.remaining > 0) {
      acc.curse("CurseWindowAdvanced", {
        curseId: c.id,
        questionId: rootId,
        remaining: s.remaining - 1,
        roll: null,
      } as never);
    } else if (s?.kind === "dice" && s.remaining > 0) {
      const randomize = s.mode === "randomize";
      // Gilded vetoes first; Void also skips a Chasm pick that Gilded vetoed.
      const rolled = randomize
        ? gildedQuestion !== rootId
        : gildedQuestion === undefined;
      const effect = randomize
        ? outcomeOn("chasm_randomized", rootId) !== undefined
          ? "randomize"
          : "none"
        : outcomeOn("void_veto") !== undefined
        ? "veto"
        : "none";
      acc.curse("CurseWindowAdvanced", {
        curseId: c.id,
        questionId: rootId,
        remaining: s.remaining - 1,
        roll: rolled ? { face: face(rng, run, c, s.rolls), effect } : null,
      } as never);
    }
  }
}

/** The cards Gilded Inquiry draws, from its catalog entry. */
function gildedDraw(c: CurseInstance): number {
  const e = cardDef(c.defId)?.effects.find((x) =>
    x.type === "secret_question_trap"
  );
  return e?.type === "secret_question_trap" ? e.reward.drawKeep : 0;
}

/** Ends the curses whose part has run out. */
export function settleSpecials(acc: Emit): void {
  for (const c of liveCurses(acc.state)) {
    if (c.special === null) continue;
    if (c.special.kind === "lie_allowance" || c.special.kind === "dice") {
      acc.settle(c.id, "counter_exhausted");
    } else if (c.special.kind === "secret_trap") {
      acc.settle(c.id, "cleared");
    }
  }
}

// ---------------------------------------------------------------------------
// Intents

/** Soothsayer: the hider locks a prediction for the next question. */
export function predictQuestion(
  acc: Emit,
  payload: { curseId: CurseId; catalogId: string },
): Rejection | null {
  const c = acc.run.curses.instances.find((x) => x.id === payload.curseId);
  if (c === undefined || c.status !== "active") {
    return no("error.unknown_curse");
  }
  if (specialOfKind(c, "prediction") === undefined) {
    return no("error.curse_not_soothsayer");
  }
  if (!questionExists(payload.catalogId, acc.state.settings.size)) {
    return no("error.unknown_question");
  }
  acc.curse("SoothsayerPredicted", {
    curseId: c.id,
    catalogId: payload.catalogId,
  } as never);
  return null;
}

export const guessEnd = (
  state: PlayState,
  s: Extract<CurseSpecial, { kind: "long_shot" }>,
): Temporal.Instant | null =>
  timerEnd(state, "long_shot_window", {
    startedAt: s.window.startedAt,
    duration: s.window.duration.add(s.extension),
  });

function freezeOf(c: CurseInstance, size: Size): Temporal.Duration {
  const e = cardDef(c.defId)?.effects.find((x) => x.type === "freeze");
  if (e?.type !== "freeze") throw new Error(`${c.defId} has no freeze`);
  return forSize(e.duration, size);
}

function resolveLongShot(
  acc: Emit,
  c: CurseInstance,
  outcome: LongShotOutcome,
  by: MembershipId | null,
  guess: string | null,
): void {
  acc.curse("LongShotResolved", {
    curseId: c.id,
    outcome,
    by,
    guess,
    freeze: outcome === "correct" ? null : freezeOf(c, acc.state.settings.size),
  } as never);
  if (outcome === "correct") acc.settle(c.id, "cleared");
}

/** Long Shot: the seekers name a station. The server judges at once. */
export function guessLongShot(
  acc: Emit,
  who: MembershipId,
  payload: { curseId: CurseId; stationId: string },
  ports: CursePorts,
): Rejection | null {
  const c = acc.run.curses.instances.find((x) => x.id === payload.curseId);
  if (c === undefined || c.status !== "active") {
    return no("error.unknown_curse");
  }
  const s = specialOfKind(c, "long_shot");
  if (s === undefined) return no("error.curse_not_long_shot");
  if (s.outcome !== null) return no("error.long_shot_resolved");
  const end = guessEnd(acc.state, s);
  if (end !== null && cmp(end, acc.ctx.now) <= 0) {
    return no("error.long_shot_window_closed");
  }
  const guess = payload.stationId;
  if (
    guess === "" ||
    (ports.stationKnown !== undefined && !ports.stationKnown(guess))
  ) {
    return no("error.unknown_station");
  }
  // After a Move the guess is judged against the current station (E-40).
  const station = currentZone(acc.run)?.stationId ?? acc.run.station;
  resolveLongShot(acc, c, guess === station ? "correct" : "wrong", who, guess);
  return null;
}

/** The guess window ran out: no guess counts as wrong (Q-RULE-12). */
export function longShotTimeout(acc: Emit, c: CurseInstance): void {
  const s = specialOfKind(c, "long_shot");
  if (s === undefined || s.outcome !== null) return;
  resolveLongShot(acc, c, "timeout", null, null);
}

/** Untethered Spirit: the hiding spot is not fixed once the end game starts (E-44). */
export function hiderMovesFreely(state: PlayState): boolean {
  const run = activeRun(state);
  return run !== undefined && run.endGame !== null &&
    liveCurses(state).some((c) => c.special?.kind === "untethered");
}

/** Seekers frozen by a Long Shot cannot make progress on other curses. */
export function seekersFrozen(state: PlayState): boolean {
  return liveCurses(state).some((c) =>
    c.special?.kind === "long_shot" && c.gate !== null &&
    c.gate.status !== "cleared"
  );
}

// ---------------------------------------------------------------------------
// Timers

export interface SpecialDeadline extends Deadline {
  curseId: CurseId;
  kind: "long_shot_guess_expiry";
}

export function specialDeadlines(state: PlayState): SpecialDeadline[] {
  const out: SpecialDeadline[] = [];
  for (const c of liveCurses(state)) {
    const s = specialOfKind(c, "long_shot");
    if (s === undefined || s.outcome !== null) continue;
    const at = guessEnd(state, s);
    if (at !== null) {
      out.push({ at, kind: "long_shot_guess_expiry", curseId: c.id });
    }
  }
  return out;
}

/**
 * Outage grace (PLAN R15): the guess is made in the app, so its deadline
 * moves. The freeze and every other curse timer are real-world time.
 */
export function longShotGrace(
  state: PlayState,
  outage: { from: Temporal.Instant; to: Temporal.Instant },
): { curseId: CurseId; extendBy: Temporal.Duration }[] {
  const out: { curseId: CurseId; extendBy: Temporal.Duration }[] = [];
  for (const d of specialDeadlines(state)) {
    if (cmp(d.at, outage.from) >= 0 && cmp(d.at, outage.to) <= 0) {
      out.push({ curseId: d.curseId, extendBy: outage.from.until(outage.to) });
    }
  }
  return out;
}
