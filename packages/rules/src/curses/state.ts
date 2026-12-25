// Curse state, events and intents (01 §1.7, §2.2, §2.6, §5.4).
//
// The state lives on the run record (`RunRecord.curses`). `machine.ts` decides
// and `evolveCurses` folds. A curse is one `CurseInstance` from `CurseCast`
// until `CurseEnded`. The card sits in `deck.inPlay` meanwhile.
//
// Visibility (01 §9): every cast curse is public, with its cost evidence and
// the outcome of each condition. The condition inputs, the casting in
// progress, a failed cost and a fizzled curse are hider-team only.
import type { CardDefId, EvidenceKind } from "../catalog/card-schema.ts";
import { cardDef } from "../catalog/all-cards.ts";
import type { QuestionCategory } from "../catalog/questions.ts";
import type { ClockTimer } from "../game/clocks.ts";
import type { MembershipId } from "../game/state.ts";
import type { DomainEvent, Id, Intent } from "../harness.ts";
import type { CardId } from "../deck/state.ts";
import type { GeoPoint, PlayState } from "../run/state.ts";
import type { WatchId } from "../score/settlement.ts";
import { defineVisibility, pick, type VisibilityRules } from "../visibility.ts";
import type { CurseConditionOutcome } from "./ports.ts";
import { initialRest, type RestState } from "./restrictions.ts";
import {
  type CurseSpecial,
  evolveSpecial,
  SPECIAL_EVENT_TYPES,
  type SpecialEvent,
  specialVisibility,
} from "./special.ts";

export type CurseId = Id<"CurseInstance">;
export type CastId = Id<"CurseCast">;

/** One piece of evidence: a media id, a link, a text or a number. */
export interface CurseEvidence {
  kind: EvidenceKind;
  ref: string;
  caption?: string;
}

export type ConditionLevel = "computed" | "classifier" | "asserted";
export type ConditionResultKind =
  | "met"
  | "asserted_inputs_stale"
  | "asserted_inputs_missing"
  | "asserted"
  | "classifier_overridden";

/** What seekers see of one condition (01 §9). */
export interface PublicCondition {
  conditionId: string;
  level: ConditionLevel;
  outcome: ConditionResultKind;
  assertedBy?: MembershipId;
}

/** The inputs behind a condition. Hider team only until the run is revealed. */
export interface ConditionInputs extends PublicCondition {
  evaluatedAt: Temporal.Instant;
  report: CurseConditionOutcome | null;
}

/** What was paid, as everyone sees it. */
export interface PublicCost {
  evidence: readonly CurseEvidence[];
  /** The recorded count, duration, category and so on. */
  record: string | number | null;
  dice: { face: number; source: "server" | "physical" } | null;
  conditions: readonly PublicCondition[];
  /** Game-clock time of a timed physical cost. */
  costTimer: { elapsed: Temporal.Duration; exceeded: boolean } | null;
}

export type CurseEndReason =
  | "cleared"
  | "expired"
  | "counter_exhausted"
  | "watch_triggered"
  | "forfeit_used"
  | "applied";

export interface Cooldown {
  /** `attempt`, `doorway:<label>`. */
  key: string;
  timer: ClockTimer;
}

export interface CurseAttempt {
  id: string;
  at: Temporal.Instant;
  by: MembershipId;
  evidence: readonly CurseEvidence[];
  outcome: "pending_review" | "success" | "fail";
}

export interface GateState {
  blocks: readonly ("questions" | "transit")[];
  requirementId: string;
  by: "seekers_claim_hider_confirms" | "auto" | "subgame";
  evidenceKinds: readonly EvidenceKind[];
  dwell: Temporal.Duration | null;
  attemptCooldown: Temporal.Duration | null;
  status: "open" | "claimed" | "cleared";
  dwellStartedAt: Temporal.Instant | null;
  /** The open claim. `graceExtension` is outage grace (PLAN R15). */
  claim: {
    attemptId: string;
    at: Temporal.Instant;
    graceExtension: Temporal.Duration;
  } | null;
  clearedAt: Temporal.Instant | null;
  clearedVia: "hider" | "auto" | "timeout" | null;
  /**
   * Who the requirement applies to: the human seekers at the cast, plus the
   * egg when an Egg Partner curse is live (Lemon, Water Weight; E-20).
   */
  subjects: number;
}

export interface TimedState {
  timer: ClockTimer;
  ruleId: string;
  /** Per-key cooldown length (Jammed Door doorways). */
  cooldown: Temporal.Duration | null;
  expired: boolean;
}

export interface ConstraintState {
  constraintId: string;
  check: "computed" | "classifier" | "asserted";
  of: number;
  remaining: number;
  /** The seekers declared the constraint met for the next question. */
  satisfied: boolean;
  evidence: readonly CurseEvidence[];
  /** Quill: the category the seekers spelled. Reset with each question. */
  declared: string | null;
  /** Blind Wanderer: the seekers' position at the cast. Public. */
  reference: GeoPoint | null;
}

export interface WatchState {
  watchId: WatchId;
  failure: string;
  award: Temporal.Duration;
  once: boolean;
  /** `pending_gate`: waits for the gate to clear. */
  status: "pending_gate" | "active" | "triggered";
  triggers: number;
}

/** Hidden Hangman, played outside the app (outcomes are logged). */
export interface HangmanState {
  kind: "hangman";
  /** Seeker losses so far. */
  losses: number;
  /** Losses after which the final wait starts (S1/M2/L3). */
  limit: number;
  /** The wait after the last loss, then the curse is cleared. */
  finalWait: Temporal.Duration;
}

/** Curses cleared by playing a game. Others add their state here. */
export type SubgameState = HangmanState;

export interface CurseInstance {
  id: CurseId;
  cardId: CardId;
  defId: CardDefId;
  castAt: Temporal.Instant;
  status: "active" | "ended";
  endedAt: Temporal.Instant | null;
  endReason: CurseEndReason | null;
  /** Public cast parameters (destination pin, chosen category, ...). */
  params: Readonly<Record<string, unknown>>;
  cost: PublicCost;
  gate: GateState | null;
  timed: TimedState | null;
  constraint: ConstraintState | null;
  /** Seabird: the gate clears by itself when this runs out. */
  autoClear: ClockTimer | null;
  watch: WatchState | null;
  /** The cost took the next question's reward. */
  forfeit: "pending" | "used" | null;
  /** The curse has a rest-of-run effect with no clear of its own. */
  persistent: boolean;
  subgame: SubgameState | null;
  /** The state of the expansion curses with their own rules (RULES-11b). */
  special: CurseSpecial | null;
  cooldowns: readonly Cooldown[];
  attempts: readonly CurseAttempt[];
  /** Bans, the rolled category, the transit restriction (RULES-10b). */
  rest: RestState | null;
}

/** A cost with a timer or a must-cast-immediately cost in progress (§2.6). */
export interface CastingRecord {
  castId: CastId;
  cardId: CardId;
  defId: CardDefId;
  startedAt: Temporal.Instant;
  mustCastImmediately: boolean;
}

export interface CurseState {
  instances: readonly CurseInstance[];
  casting: CastingRecord | null;
  /** Cost dice rolled by the server so far; the RNG counter of the next. */
  diceRolls: number;
}

export function emptyCurses(): CurseState {
  return { instances: [], casting: null, diceRolls: 0 };
}

export const isLive = (c: CurseInstance): boolean => c.status === "active";

// ---------------------------------------------------------------------------
// Events

type CEv<T extends string, P> = DomainEvent<T, P>;

export type CurseEvent =
  | CEv<"CurseCastingStarted", CastingRecord>
  | CEv<"CurseCastingAbandoned", { castId: CastId }>
  | CEv<"CurseConditionsEvaluated", {
    curseId: CurseId;
    cardId: CardId;
    defId: CardDefId;
    results: readonly ConditionInputs[];
  }>
  | CEv<"CurseCostFailed", { cardId: CardId; defId: CardDefId }>
  | CEv<"CurseFizzled", {
    cardId: CardId;
    defId: CardDefId;
    face: number;
    source: "server" | "physical";
  }>
  | CEv<"CurseCast", {
    curseId: CurseId;
    cardId: CardId;
    defId: CardDefId;
    params: Readonly<Record<string, unknown>>;
    cost: PublicCost;
    /** The server rolled one cost die: the RNG counter moves. */
    serverDie: boolean;
    forfeit: boolean;
    /** The curse's timers start now (`castAt` is the event time). */
    gate: GateState | null;
    timed: TimedState | null;
    constraint: ConstraintState | null;
    autoClear: ClockTimer | null;
    watch: WatchState | null;
    persistent: boolean;
    subgame: SubgameState | null;
    special: CurseSpecial | null;
  }>
  | CEv<"CurseDwellStarted", { curseId: CurseId; by: MembershipId }>
  | CEv<"CurseClearClaimed", {
    curseId: CurseId;
    attemptId: string;
    by: MembershipId;
    evidence: readonly CurseEvidence[];
  }>
  | CEv<"CurseClearConfirmed", {
    curseId: CurseId;
    attemptId: string | null;
    via: "hider" | "auto" | "timeout";
    confirmedBy: MembershipId | null;
  }>
  | CEv<"CurseClearDisputed", {
    curseId: CurseId;
    attemptId: string;
    by: MembershipId;
  }>
  | CEv<"CurseClaimDeadlineExtended", {
    curseId: CurseId;
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>
  | CEv<"CurseHangmanLossLogged", {
    curseId: CurseId;
    by: MembershipId;
    /** Total losses after this one. */
    losses: number;
  }>
  | CEv<"CurseCooldownStarted", {
    curseId: CurseId;
    key: string;
    duration: Temporal.Duration;
  }>
  | CEv<"CurseConstraintSatisfied", {
    curseId: CurseId;
    by: MembershipId;
    evidence: readonly CurseEvidence[];
    declared?: string;
  }>
  | CEv<"CurseCounterDecremented", {
    curseId: CurseId;
    remaining: number;
    questionId: string;
  }>
  | CEv<"CurseRewardForfeitUsed", { curseId: CurseId; questionId: string }>
  | CEv<"CurseWatchTriggered", {
    curseId: CurseId;
    failure: string;
    by: MembershipId;
    triggers: number;
  }>
  | CEv<"CurseSpottyMappingSet", {
    curseId: CurseId;
    mapping: readonly QuestionCategory[];
    by: MembershipId;
  }>
  | CEv<"CurseCategoryRolled", {
    curseId: CurseId;
    face: number;
    category: QuestionCategory;
    source: "server" | "physical";
    /** Server dice used, rerolls included: the RNG counter moves. */
    serverDice: number;
    by: MembershipId;
  }>
  | CEv<"CurseForcedActionDone", { curseId: CurseId; by: MembershipId }>
  | CEv<"CurseExpired", { curseId: CurseId }>
  | CEv<"CurseEnded", { curseId: CurseId; reason: CurseEndReason }>
  | SpecialEvent;

export type CurseEventType = CurseEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;
const REVEAL_AT_END = [{ kind: "end_of_run", project: "full" }] as const;
const HIDER = { visibility: "hider_team", reveals: REVEAL_AT_END } as const;

const baseVisibility = defineVisibility<Exclude<CurseEvent, SpecialEvent>>({
  CurseCastingStarted: HIDER,
  CurseCastingAbandoned: HIDER,
  CurseConditionsEvaluated: HIDER,
  // The cast was never made. A fizzle is not announced (03 §2.9.6).
  CurseCostFailed: HIDER,
  CurseFizzled: HIDER,
  CurseCast: PUBLIC,
  CurseDwellStarted: PUBLIC,
  CurseClearClaimed: PUBLIC,
  CurseClearConfirmed: PUBLIC,
  CurseClearDisputed: PUBLIC,
  CurseClaimDeadlineExtended: PUBLIC,
  CurseHangmanLossLogged: PUBLIC,
  CurseCooldownStarted: PUBLIC,
  CurseConstraintSatisfied: PUBLIC,
  CurseCounterDecremented: PUBLIC,
  CurseRewardForfeitUsed: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["curseId"]),
    reveals: REVEAL_AT_END,
  },
  CurseWatchTriggered: PUBLIC,
  // The seekers and the hider both need the rolled category (01 §9).
  CurseSpottyMappingSet: PUBLIC,
  CurseCategoryRolled: PUBLIC,
  CurseForcedActionDone: PUBLIC,
  CurseExpired: PUBLIC,
  CurseEnded: PUBLIC,
});

export const curseVisibility: VisibilityRules<CurseEvent> = {
  ...baseVisibility,
  ...specialVisibility,
};

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

/** How a discard cost is paid (01 §5.3). */
export type DiscardPayment =
  | { cardIds: readonly CardId[] }
  /** Discard Me pays the whole cost. */
  | { discardMe: CardId };

export type CurseIntent =
  // Hider.
  /** With `copyOf`, `cardId` is a Duplicate and `copyOf` the curse it copies. */
  | Intent<"StartCurseCost", { cardId: CardId; copyOf?: CardId }>
  | Intent<"AbandonCurseCost", { castId: CastId }>
  | Intent<"CastCurse", {
    cardId: CardId;
    /**
     * A Duplicate casts a copy of this curse of the hand: `cardId` is the
     * Duplicate, which is spent. The original stays in the hand (E-35).
     */
    copyOf?: CardId;
    /** The started cost this cast completes. */
    castId?: CastId;
    discard?: DiscardPayment;
    /** A physical die roll; without it the server rolls. */
    diceRoll?: number;
    evidence?: readonly CurseEvidence[];
    record?: string | number;
    /** The physical cost failed and the card is kept (`canFail`). */
    costFailed?: boolean;
    /** Condition ids the hider asserts (A, C->A, classifier override). */
    assertions?: readonly string[];
    /** Public cast parameters, e.g. `destination` and `pattern`. */
    params?: Readonly<Record<string, unknown>>;
    /** Post Office. Delivered to the seeker side only, never kept in state. */
    homeAddress?: string;
    /** Gilded Inquiry: the secret question (`catalogId`). Hider team only. */
    secret?: string;
  }>
  | Intent<"ConfirmCurseClear", { curseId: CurseId }>
  | Intent<"DisputeCurseClear", { curseId: CurseId }>
  /** Sniper: the hider's verdict on the seekers' photo. */
  | Intent<"ConfirmSniperPhoto", { curseId: CurseId }>
  | Intent<"RejectSniperPhoto", { curseId: CurseId }>
  /** Soothsayer: the question the hider expects next (secret, `catalogId`). */
  | Intent<"PredictQuestion", { curseId: CurseId; catalogId: string }>
  // Seekers.
  /** Sniper: the photo of the hider, taken at `capturedAt`. */
  | Intent<"SubmitSniperPhoto", {
    curseId: CurseId;
    capturedAt: Temporal.Instant;
    evidence: readonly CurseEvidence[];
  }>
  /** Long Shot: the station the seekers name. */
  | Intent<"GuessLongShotStation", { curseId: CurseId; stationId: string }>
  | Intent<"StartCurseDwell", { curseId: CurseId }>
  | Intent<"ClaimCurseClear", {
    curseId: CurseId;
    evidence: readonly CurseEvidence[];
  }>
  | Intent<"SatisfyCurseConstraint", {
    curseId: CurseId;
    evidence?: readonly CurseEvidence[];
    /** Quill: the category spelled. */
    category?: string;
  }>
  | Intent<"StartCurseCooldown", { curseId: CurseId; key: string }>
  | Intent<"LogHangmanResult", {
    curseId: CurseId;
    /**
     * `seekers_lost`: either side logs a lost game.
     * `hider_missed_reply`: the hider side admits missing the reply window.
     */
    result: "seekers_lost" | "hider_missed_reply";
  }>
  /** Spotty Memory: face to category, before the first roll. */
  | Intent<"SetSpottyMapping", {
    curseId: CurseId;
    categories: readonly QuestionCategory[];
  }>
  /** Spotty Memory: the roll owed. Without `face` the server rolls. */
  | Intent<"RollSpottyCategory", { curseId: CurseId; face?: number }>
  /** U-Turn: the seekers report that they did it. */
  | Intent<"CompleteForcedAction", { curseId: CurseId }>
  // Either side.
  | Intent<"ReportWatchFailure", { curseId: CurseId }>;

export const CURSE_INTENT_TYPES: ReadonlySet<string> = new Set<
  CurseIntent["type"]
>([
  "StartCurseCost",
  "AbandonCurseCost",
  "CastCurse",
  "ConfirmCurseClear",
  "DisputeCurseClear",
  "PredictQuestion",
  "GuessLongShotStation",
  "SubmitSniperPhoto",
  "ConfirmSniperPhoto",
  "RejectSniperPhoto",
  "StartCurseDwell",
  "ClaimCurseClear",
  "SatisfyCurseConstraint",
  "StartCurseCooldown",
  "LogHangmanResult",
  "SetSpottyMapping",
  "RollSpottyCategory",
  "CompleteForcedAction",
  "ReportWatchFailure",
]);

export const CURSE_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(curseVisibility),
);

// ---------------------------------------------------------------------------
// Evolve

type RunCurses = (c: CurseState) => CurseState;

function updateCurses(
  state: PlayState,
  runId: string | undefined,
  f: RunCurses,
): PlayState {
  return {
    ...state,
    runs: state.runs.map((r) =>
      r.id === runId ? { ...r, curses: f(r.curses) } : r
    ),
  };
}

const mapInstance = (
  s: CurseState,
  id: CurseId,
  f: (c: CurseInstance) => CurseInstance,
): CurseState => ({
  ...s,
  instances: s.instances.map((c) => c.id === id ? f(c) : c),
});

const isSpecial = (e: CurseEvent): e is SpecialEvent =>
  SPECIAL_EVENT_TYPES.has(e.type);

export function evolveCurses(state: PlayState, event: CurseEvent): PlayState {
  if (isSpecial(event)) return evolveSpecial(state, event);
  const at = event.at;
  const runId = event.runId;
  switch (event.type) {
    case "CurseCastingStarted":
      return updateCurses(state, runId, (s) => ({
        ...s,
        casting: { ...event.payload },
      }));

    case "CurseCastingAbandoned":
    case "CurseCostFailed":
      return updateCurses(state, runId, (s) => ({ ...s, casting: null }));

    case "CurseConditionsEvaluated":
      return state;

    case "CurseFizzled":
      return updateCurses(state, runId, (s) => ({
        ...s,
        casting: null,
        diceRolls: s.diceRolls + (event.payload.source === "server" ? 1 : 0),
      }));

    case "CurseCast": {
      const p = event.payload;
      const instance: CurseInstance = {
        id: p.curseId,
        cardId: p.cardId,
        defId: p.defId,
        castAt: at,
        status: "active",
        endedAt: null,
        endReason: null,
        params: p.params,
        cost: p.cost,
        gate: p.gate,
        timed: p.timed,
        constraint: p.constraint,
        autoClear: p.autoClear,
        watch: p.watch,
        forfeit: p.forfeit ? "pending" : null,
        persistent: p.persistent,
        subgame: p.subgame,
        special: p.special,
        cooldowns: [],
        attempts: [],
        rest: initialRest(
          cardDef(p.defId)!,
          p.params,
          state.settings.size,
          state.runs.find((r) => r.id === runId),
        ),
      };
      return updateCurses(state, runId, (s) => ({
        ...s,
        casting: null,
        diceRolls: s.diceRolls + (p.serverDie ? 1 : 0),
        instances: [...s.instances, instance],
      }));
    }

    case "CurseDwellStarted":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            gate: c.gate === null ? null : { ...c.gate, dwellStartedAt: at },
          })),
      );

    case "CurseClearClaimed": {
      const p = event.payload;
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, p.curseId, (c) => ({
            ...c,
            attempts: [...c.attempts, {
              id: p.attemptId,
              at,
              by: p.by,
              evidence: p.evidence,
              outcome: "pending_review",
            }],
            gate: c.gate === null ? null : {
              ...c.gate,
              status: "claimed",
              claim: {
                attemptId: p.attemptId,
                at,
                graceExtension: Temporal.Duration.from("PT0S"),
              },
            },
          })),
      );
    }

    case "CurseClearConfirmed": {
      const p = event.payload;
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, p.curseId, (c) => ({
            ...c,
            attempts: c.attempts.map((a) =>
              a.id === p.attemptId ? { ...a, outcome: "success" } : a
            ),
            gate: c.gate === null ? null : {
              ...c.gate,
              status: "cleared",
              claim: null,
              clearedAt: at,
              clearedVia: p.via,
            },
            watch: c.watch === null
              ? null
              : c.watch.status === "pending_gate"
              ? { ...c.watch, status: "active" }
              // A repeating watch is about the gate's task (Endless Tumble's
              // rolls): it is spent when the gate clears.
              : !c.watch.once && c.watch.status === "active"
              ? { ...c.watch, status: "triggered" }
              : c.watch,
          })),
      );
    }

    case "CurseClearDisputed": {
      const p = event.payload;
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, p.curseId, (c) => ({
            ...c,
            attempts: c.attempts.map((a) =>
              a.id === p.attemptId ? { ...a, outcome: "fail" } : a
            ),
            gate: c.gate === null
              ? null
              : { ...c.gate, status: "open", claim: null },
          })),
      );
    }

    case "CurseClaimDeadlineExtended":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            gate: c.gate === null || c.gate.claim === null ? c.gate : {
              ...c.gate,
              claim: {
                ...c.gate.claim,
                graceExtension: c.gate.claim.graceExtension.add(
                  event.payload.extendBy,
                ),
              },
            },
          })),
      );

    case "CurseHangmanLossLogged":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            subgame: c.subgame === null
              ? null
              : { ...c.subgame, losses: event.payload.losses },
          })),
      );

    case "CurseCooldownStarted": {
      const p = event.payload;
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, p.curseId, (c) => ({
            ...c,
            cooldowns: [
              ...c.cooldowns.filter((k) => k.key !== p.key),
              { key: p.key, timer: { startedAt: at, duration: p.duration } },
            ],
          })),
      );
    }

    case "CurseConstraintSatisfied":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            constraint: c.constraint === null ? null : {
              ...c.constraint,
              satisfied: true,
              evidence: event.payload.evidence,
              declared: event.payload.declared ?? null,
            },
          })),
      );

    case "CurseCounterDecremented":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            constraint: c.constraint === null ? null : {
              ...c.constraint,
              remaining: event.payload.remaining,
              satisfied: false,
              evidence: [],
              declared: null,
            },
          })),
      );

    case "CurseRewardForfeitUsed":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            forfeit: "used",
          })),
      );

    case "CurseWatchTriggered":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            watch: c.watch === null ? null : {
              ...c.watch,
              triggers: event.payload.triggers,
              status: c.watch.once ? "triggered" : c.watch.status,
            },
          })),
      );

    case "CurseSpottyMappingSet":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            rest: c.rest?.kind === "category_disable"
              ? { ...c.rest, mapping: event.payload.mapping }
              : c.rest,
          })),
      );

    case "CurseCategoryRolled":
      return updateCurses(state, runId, (s) => ({
        ...mapInstance(s, event.payload.curseId, (c) => ({
          ...c,
          rest: c.rest?.kind === "category_disable"
            ? {
              ...c.rest,
              disabled: event.payload.category,
              rolls: c.rest.rolls + 1,
            }
            : c.rest,
        })),
        diceRolls: s.diceRolls + event.payload.serverDice,
      }));

    case "CurseForcedActionDone":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            persistent: false,
            rest: c.rest?.kind === "forced_action"
              ? { ...c.rest, done: true }
              : c.rest,
          })),
      );

    case "CurseExpired":
      return updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, event.payload.curseId, (c) => ({
            ...c,
            timed: c.timed === null ? null : { ...c.timed, expired: true },
            // Expiry ends every cooldown (Jammed Door).
            cooldowns: [],
          })),
      );

    case "CurseEnded": {
      const p = event.payload;
      const next = updateCurses(
        state,
        runId,
        (s) =>
          mapInstance(s, p.curseId, (c) => ({
            ...c,
            status: "ended",
            endedAt: at,
            endReason: p.reason,
          })),
      );
      return releaseCard(next, runId, p.curseId);
    }
  }
}

/** The card of an ended curse goes from play to the discard pile. */
function releaseCard(
  state: PlayState,
  runId: string | undefined,
  curseId: CurseId,
): PlayState {
  return {
    ...state,
    runs: state.runs.map((r) => {
      if (r.id !== runId) return r;
      const cardId = r.curses.instances.find((c) => c.id === curseId)?.cardId;
      const card = r.deck.inPlay.find((c) => c.id === cardId);
      if (card === undefined) return r;
      return {
        ...r,
        deck: {
          ...r.deck,
          inPlay: r.deck.inPlay.filter((c) => c.id !== card.id),
          discardPile: [...r.deck.discardPile, card],
        },
      };
    }),
  };
}
