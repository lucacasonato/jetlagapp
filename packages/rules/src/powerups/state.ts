// Powerup plays and the Move window: state, events and intents (01 §2.7, §5.3,
// §6.5, §8.2).
//
// The decisions are in `engine.ts`. Veto and Randomize end in the question
// events of RULES-06, the draw powerups in the deck events of RULES-07. What
// is new here is the record of a play and the Move window.
//
// A play is public when it changes what the seekers can do (Veto, Randomize,
// Move). Silent plays (the draw and expand powerups, and a Duplicate that
// copies one) are hider team only (01 §9).
import type { CardDefId } from "../catalog/card-schema.ts";
import type { QuestionDefId } from "../catalog/questions.ts";
import type { DomainEvent, Id, Intent } from "../harness.ts";
import type { Length } from "../units.ts";
import { defineVisibility, pick } from "../visibility.ts";
import type { MembershipId } from "../game/state.ts";
import type { CardId } from "../deck/state.ts";
import type { GeoFix, QuestionId } from "../questions/state.ts";
import type { StationId } from "../run/state.ts";

export type TimeTrapId = Id<"TimeTrap">;

/** The open Move window of a run (01 §2.7). */
export interface MoveWindow {
  startedAt: Temporal.Instant;
  /** On the game clock. A pause or a rest stops it; a server outage does not extend it. */
  duration: Temporal.Duration;
  /** Public from `MoveStarted` on. */
  originalStation: StationId;
  /** The latest declared new station. Hider team only. */
  declared: StationId | null;
}

/**
 * A Randomize that waits for the seekers (01 §4.6). The card is spent. The
 * question is frozen: its deadline does not run, the hider cannot answer it
 * and no card can be played on it. It ends in `QuestionRandomized`.
 *
 * - `roll`: the room plays with a physical die and the pool has at most 6
 *   entries. The seekers enter the roll.
 * - `radius`: the pick is `radar.choose`. The seekers enter the distance; the
 *   replacement's deadline starts then (E-53).
 */
export interface PendingRandomize {
  questionId: QuestionId;
  stage: "roll" | "radius";
  /** Hider team only. The spent Randomize (or Duplicate). */
  cardId: CardId;
  /** Hider team only. The anchor's fix pinned at the play. */
  hiderFix: GeoFix | null;
  startedAt: Temporal.Instant;
  /** The numbered pool, in catalog order. Public. */
  pool: readonly QuestionDefId[];
  /** Known from the `radius` stage on. */
  pick: QuestionDefId | null;
  roll: number | null;
}

/**
 * A placed Time Trap (01 §1.7, §3.6). The station, the growth rule and the
 * placement point on the hider clock are public, so everyone can show its
 * value as it grows.
 */
export interface TimeTrapRecord {
  id: TimeTrapId;
  stationId: StationId;
  placedAt: Temporal.Instant;
  /** Growth is measured from here on the hider clock. */
  placedAtHiderClock: Temporal.Duration;
  /** Catalog `interval` for the game size. */
  interval: Temporal.Duration;
  /** Catalog `step` for the game size. */
  step: Temporal.Duration;
  triggeredAt: Temporal.Instant | null;
  triggeredBy: MembershipId | "classifier" | null;
  /** Frozen at the trigger. */
  valueAtTrigger: Temporal.Duration | null;
}

// ---------------------------------------------------------------------------
// Events

type PEv<T extends string, P> = DomainEvent<T, P>;

export type PowerupEvent =
  /**
   * A Time Trap was placed. The card went to `in_play` in `CardsDiscarded`
   * (hider team only), so its id is not repeated here.
   */
  | PEv<"TimeTrapPlaced", {
    trapId: TimeTrapId;
    stationId: StationId;
    placedAtHiderClock: Temporal.Duration;
    interval: Temporal.Duration;
    step: Temporal.Duration;
  }>
  /**
   * A seeker visited or passed through the station. `value` is frozen at
   * `passedAt`, the moment of the pass on the hider clock (E-59). `override`
   * is true when a player claimed it and the classifier had no pass for it.
   * `BonusAwarded` follows when the value is above zero.
   */
  | PEv<"TimeTrapTriggered", {
    trapId: TimeTrapId;
    stationId: StationId;
    value: Temporal.Duration;
    passedAt: Temporal.Instant;
    by: MembershipId | "classifier";
    override: boolean;
  }>
  /**
   * A powerup was played as itself. `defId` is the card; `isPublic` is true
   * for Veto, Randomize and Move.
   */
  | PEv<"PowerupPlayed", {
    cardId: CardId;
    defId: CardDefId;
    isPublic: boolean;
  }>
  /**
   * A Duplicate was played as a copy of another card. The copied card stays
   * in the hand (01 §5.3). The effect's own events follow.
   */
  | PEv<"DuplicatePlayed", {
    cardId: CardId;
    copiedCardId: CardId;
    copiedDefId: CardDefId;
    isPublic: boolean;
  }>
  /** The original station is public (the D6 exception for Move). */
  | PEv<"MoveStarted", {
    originalStation: StationId;
    duration: Temporal.Duration;
  }>
  | PEv<"MoveStationDeclared", {
    stationId: StationId;
    declaredBy: MembershipId;
    /** As on `HiderStationDeclared`. */
    farFromAnchor: boolean | null;
    auditFlagged: boolean | null;
    anchorDistanceMeters: number | null;
  }>
  /**
   * The window is over. `endedAt` is when it ran out on the game clock; the
   * event itself can be written later. The new zone, if a station was
   * declared, is `ZoneChanged` with the cause `move`.
   */
  | PEv<"MoveEnded", { endedAt: Temporal.Instant }>
  /** Physical die: the seekers roll for the numbered pool. */
  | PEv<"RandomizeRollRequested", {
    questionId: QuestionId;
    pool: readonly QuestionDefId[];
    cardId: CardId;
    hiderFix: GeoFix | null;
  }>
  /** The pick is `radar.choose`: the seekers enter a distance. */
  | PEv<"RandomizeRadiusRequested", {
    questionId: QuestionId;
    pick: QuestionDefId;
    roll: number | null;
    cardId: CardId;
    hiderFix: GeoFix | null;
  }>;

export type PowerupEventType = PowerupEvent["type"];

const REVEAL_AT_END = [{ kind: "end_of_run", project: "full" }] as const;
const PUBLIC = { visibility: "public", reveals: [] } as const;

/**
 * Visibility of the powerup events (01 §2.2, §9). The original station of a
 * Move is public by design, and the new station is not. The hand moves in
 * `CardsDiscarded`, which only gives the others the hand size.
 */
export const powerupVisibility = defineVisibility<PowerupEvent>({
  // Time Trap stations and values are public (01 §9).
  TimeTrapPlaced: PUBLIC,
  TimeTrapTriggered: PUBLIC,
  PowerupPlayed: {
    visibility: "hider_team",
    visibilityWhen: (p) => p.isPublic ? "public" : "hider_team",
    reveals: REVEAL_AT_END,
  },
  DuplicatePlayed: {
    visibility: "hider_team",
    visibilityWhen: (p) => p.isPublic ? "public" : "hider_team",
    reveals: REVEAL_AT_END,
  },
  MoveStarted: { visibility: "public", reveals: [] },
  MoveStationDeclared: { visibility: "hider_team", reveals: REVEAL_AT_END },
  MoveEnded: { visibility: "public", reveals: [] },
  // The pool, the roll and the pick reach the seekers anyway in the redacted
  // `QuestionRandomized`. The card and the fix are the hider's.
  RandomizeRollRequested: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["questionId", "pool"]),
    reveals: REVEAL_AT_END,
  },
  RandomizeRadiusRequested: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["questionId", "pick", "roll"]),
    reveals: REVEAL_AT_END,
  },
});

// ---------------------------------------------------------------------------
// Intents. The actor is a member of the hider team, except the two entries
// of a Randomize, which the seekers make.

/** Arguments that depend on the card a Duplicate copies. */
export interface DuplicateArgs {
  /** Veto, Randomize: the pending question. */
  questionId?: QuestionId;
  /** Randomize: the anchor's latest fix, pinned by the server. */
  hiderFix?: GeoFix | null;
  /** Randomize: the seekers roll a physical die (`diceMode` either). */
  physicalDice?: boolean;
  /** Discard X Draw Y: the X other cards to discard. */
  discardIds?: readonly CardId[];
  /** Time Trap: the station to trap. */
  stationId?: StationId;
  /**
   * A curse: the arguments of the cast (the payment, evidence, parameters),
   * as in `CastCurse` without `cardId` and `copyOf`.
   */
  cast?: Readonly<Record<string, unknown>>;
}

export type PowerupIntent =
  /** The hider places a Time Trap (01 §8.2 PlaceTimeTrap). */
  | Intent<"PlaceTimeTrap", { cardId: CardId; stationId: StationId }>
  /**
   * A seeker visited or passed through the station. The system sends it for
   * a classifier hit. Either side may claim it too; a claim the classifier
   * cannot back is an override and is flagged (01 §8.2 TriggerTimeTrap).
   */
  | Intent<"TriggerTimeTrap", { trapId: TimeTrapId }>
  | Intent<"PlayVeto", { cardId: CardId; questionId: QuestionId }>
  | Intent<"PlayRandomize", {
    cardId: CardId;
    questionId: QuestionId;
    /** The anchor's latest fix, pinned by the server. */
    hiderFix: GeoFix | null;
    /**
     * The seekers roll a physical die for the numbered pool (pool of at most
     * 6). Required with `diceMode` physical, allowed with either, refused
     * with server. Otherwise the server draws the pick.
     */
    physicalDice?: boolean;
  }>
  /** Discard X Draw Y, Draw 1 Expand 1 and Draw 2 Expand 2 (01 §5.3). */
  | Intent<"PlayDrawPowerup", {
    cardId: CardId;
    /** Exactly X other cards. Empty for the Expand cards. */
    discardIds: readonly CardId[];
  }>
  | Intent<"PlayMove", { cardId: CardId }>
  /** A seeker enters the physical roll, 1 to the pool size. */
  | Intent<"EnterRandomizeRoll", { roll: number }>
  /** A seeker enters the distance of a `radar.choose` pick. */
  | Intent<"SubmitRandomizeRadius", { customRadius: Length }>
  | Intent<
    "PlayDuplicate",
    { cardId: CardId; targetCardId: CardId } & DuplicateArgs
  >;

export const POWERUP_INTENT_TYPES: ReadonlySet<string> = new Set<
  PowerupIntent["type"]
>([
  "PlaceTimeTrap",
  "TriggerTimeTrap",
  "PlayVeto",
  "PlayRandomize",
  "PlayDrawPowerup",
  "PlayMove",
  "PlayDuplicate",
  "EnterRandomizeRoll",
  "SubmitRandomizeRadius",
]);

export const POWERUP_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(powerupVisibility),
);
