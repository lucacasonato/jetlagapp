// Run state, events and intents (01 §1.4, §2.2, §2.4).
//
// `PlayState` wraps the game lifecycle state (RULES-04) and adds the runs. The
// play machine in `machine.ts` composes both. Later rules tasks extend the
// run record and the event union.
import type { DomainEvent, Id, Intent } from "../harness.ts";
import { defineVisibility, pick } from "../visibility.ts";
import type { PairedLength, Size, UnitSystem } from "../units.ts";
import type {
  GameIntent,
  GameLifecycleEvent,
  GameState,
  MembershipId,
  Side,
  TeamId,
} from "../game/state.ts";
import type { Interval, RunExclusions } from "../game/clocks.ts";
import type { DeckEvent, DeckIntent, DeckState } from "../deck/state.ts";
import type { CurseEvent, CurseIntent, CurseState } from "../curses/state.ts";
import {
  type CorrectionEvent,
  type CorrectionIntent,
  type CorrectionsState,
  emptyCorrections,
} from "../corrections/state.ts";
import {
  emptyFeed,
  type FeedEvent,
  type FeedIntent,
  type FeedState,
} from "../feed/state.ts";
import type { RunScore } from "../score/score.ts";
import type {
  ScoringEvent,
  ScoringIntent,
  ScoringState,
} from "../score/settlement.ts";
import type {
  MoveWindow,
  PendingRandomize,
  PowerupEvent,
  PowerupIntent,
  TimeTrapRecord,
} from "../powerups/state.ts";
import type {
  OpenThermometer,
  QuestionEvent,
  QuestionIntent,
  QuestionRecord,
} from "../questions/state.ts";

export type RunId = Id<"Run">;
export type StationId = Id<"Station">;

/** A WGS84 point. Structurally the same as the geo package's point. */
export interface GeoPoint {
  lat: number;
  lon: number;
}

/** The room settings the run lifecycle needs. Frozen when the game exists. */
export interface RunSettings {
  size: Size;
  units: UnitSystem;
  /** How often each team hides. Default 1. */
  rotations: number;
  /** The hiding period starts by itself when planning runs out. */
  planningAutoStart: boolean;
  /** Tell seekers the end game began (R1). Default off. */
  announceEndGameToSeekers: boolean;
  /** `radar.choose` may be a Randomize result (01 §4.6). Default off. */
  randomizeIncludesCustomRadar: boolean;
  /** 01 §5.4. Default `strict` when absent. */
  curseLock?: "strict" | "gating_only";
  /** Where Randomize picks and dice come from (01 §4.6). Default `either` (D1). */
  diceMode: "server" | "physical" | "either";
}

export function defaultRunSettings(
  size: Size,
  units: UnitSystem,
  over: Partial<RunSettings> = {},
): RunSettings {
  return {
    size,
    units,
    rotations: 1,
    planningAutoStart: true,
    announceEndGameToSeekers: false,
    randomizeIncludesCustomRadar: false,
    diceMode: "either",
    ...over,
  };
}

/**
 * Where a run stands (01 §2.4). Roaming and the end game are both `seeking`;
 * `RunRecord.endGame` tells them apart. `scored` and `aborted` are final.
 */
export type RunPhase =
  | "planning"
  | "hiding_period"
  | "seeking"
  | "found_pending"
  | "settlement"
  | "scored"
  | "aborted";

export type RunEndReason = "found" | "sniped" | "hard_out" | "aborted";

export type ZoneCause =
  | "hiding_period_end"
  | "move"
  | "tiny_home"
  | "prosperous_home"
  | "correction";

/** One version of the zone (§1.4). Station and center are hider-team only. */
export interface ZoneVersion {
  validFrom: Temporal.Instant;
  stationId: StationId;
  center: GeoPoint;
  baseRadius: PairedLength;
  /** Product of the Tiny Home and Prosperous Home effects. */
  radiusFactor: number;
  cause: ZoneCause;
}

export type EndGameSource = "computed" | "hider_declared";

export interface EndGameRecord {
  startedAt: Temporal.Instant;
  source: EndGameSource;
  /** The anchor's fix when the end game started. Hider team only. */
  hidingSpot: GeoPoint | null;
}

export interface FoundClaim {
  claimantId: MembershipId;
  claimantSide: Side;
  at: Temporal.Instant;
  /** Added to the auto-confirm timer by outage grace (PLAN R15). */
  graceExtension: Temporal.Duration;
}

/** The one allowed correction of the hiding-spot pin (PLAN R14). */
export interface HidingSpotCorrection {
  at: Temporal.Instant;
  /** The pin before the correction, kept for the audit. */
  from: GeoPoint;
  to: GeoPoint;
}

export interface RunRecord {
  id: RunId;
  /** 0-based position in the game. */
  index: number;
  /** 0-based. */
  rotation: number;
  hiderTeamId: TeamId;
  phase: RunPhase;
  /** The previous hider's spot, or the host's point for the first run. */
  startLocation: GeoPoint | null;
  planningStartedAt: Temporal.Instant;
  hidingPeriodStartedAt: Temporal.Instant | null;
  hidingPeriod: Temporal.Duration | null;
  /** The hider clock starts here (V2-3). */
  seekingStartedAt: Temporal.Instant | null;
  /** The last declared station. It locks when the hiding period ends. */
  station: StationId | null;
  stationFarFromAnchor: boolean | null;
  /** The anchor's fix was over the audit distance from the station (R14). */
  stationAuditFlagged: boolean | null;
  /** The member whose device is "the hider's location" (R4, E-17). */
  anchor: MembershipId | null;
  /** History. The last entry is the current zone. Empty until a station locks. */
  zones: readonly ZoneVersion[];
  endGame: EndGameRecord | null;
  /** Set once the hider has used the correction. */
  hidingSpotCorrection: HidingSpotCorrection | null;
  /** The open found claim, if any. A dispute removes it. */
  claim: FoundClaim | null;
  disputes: number;
  /** The hider clock stops here: the found claim, or the hard-out. */
  stoppedAt: Temporal.Instant | null;
  endedAt: Temporal.Instant | null;
  endReason: RunEndReason | null;
  /** Why the run was aborted. `null` unless `endReason` is `aborted`. */
  abortReason: "hard_out_void" | "did_not_hide" | "host" | null;
  /** Typed inputs for the hider clock: Move windows and overdue questions. */
  exclusions: RunExclusions;
  /** The open Move window (01 §2.7). */
  move: MoveWindow | null;
  /** A Move window ended without a new station: the hider still owes one. */
  moveStationDue: boolean;
  /** A Randomize that waits for the seekers' roll or distance (01 §4.6). */
  randomizePending: PendingRandomize | null;
  /** Placed Time Traps, oldest first (RULES-11a). */
  timeTraps: readonly TimeTrapRecord[];
  /** Draw pile, hand and offers (RULES-07). */
  deck: DeckState;
  /** Awards, settlement prompts and the score (RULES-07). */
  scoring: ScoringState;
  /** Every question asked in this run, oldest first (RULES-06). */
  questions: readonly QuestionRecord[];
  /** The thermometer being travelled, if any. */
  thermometer: OpenThermometer | null;
  /** Cast curses and the cost in progress (RULES-09). */
  curses: CurseState;
}

export interface PlayState {
  game: GameState;
  settings: RunSettings;
  runs: readonly RunRecord[];
  /** Corrections and disputes (RULES-13). */
  corrections: CorrectionsState;
  /** Chat and its markers. Not tied to a run (03 §6). */
  feed: FeedState;
}

export function initialPlayState(
  game: GameState,
  settings: RunSettings,
): PlayState {
  return {
    game,
    settings,
    runs: [],
    corrections: emptyCorrections(),
    feed: emptyFeed(),
  };
}

export function currentRun(state: PlayState): RunRecord | undefined {
  return state.runs.at(-1);
}

export function isFinal(run: RunRecord): boolean {
  return run.phase === "scored" || run.phase === "aborted";
}

/** The run in progress: the last one, unless it is final. */
export function activeRun(state: PlayState): RunRecord | undefined {
  const run = currentRun(state);
  return run !== undefined && !isFinal(run) ? run : undefined;
}

export function currentZone(run: RunRecord): ZoneVersion | undefined {
  return run.zones.at(-1);
}

/**
 * Seeking has started but the hider has not declared a station (E-1), or a
 * Move window ended without one (01 §2.7).
 */
export function stationObligation(run: RunRecord): boolean {
  return run.phase === "seeking" &&
    (run.zones.length === 0 || run.moveStationDue);
}

export function openMoveWindow(run: RunRecord): Interval | undefined {
  return run.exclusions.moveWindows.find((i) => i.end === null);
}

// ---------------------------------------------------------------------------
// Events

type RunEv<T extends string, P> = DomainEvent<T, P>;

export type RunEvent =
  | RunEv<"RunPlanningStarted", {
    runIndex: number;
    rotation: number;
    hiderTeamId: TeamId;
    startLocation: GeoPoint | null;
    /** `null` when planning does not end by itself. */
    planningLimit: Temporal.Duration | null;
  }>
  | RunEv<"HidingPeriodStarted", {
    duration: Temporal.Duration;
    trigger: "hider" | "auto";
  }>
  | RunEv<"HiderStationDeclared", {
    stationId: StationId;
    declaredBy: MembershipId;
    /** The anchor's fix is over the warning distance away. `null`: no fix. */
    farFromAnchor: boolean | null;
    /** Over the audit distance away: flagged for the post-run audit. */
    auditFlagged: boolean | null;
    /** Whole meters from the anchor's fix to the station. `null`: no fix. */
    anchorDistanceMeters: number | null;
  }>
  | RunEv<"LocationAnchorChanged", { membershipId: MembershipId }>
  | RunEv<"HidingPeriodEnded", Record<string, never>>
  /**
   * Testing only: a player cut the hiding period short (`TestSkipHiding`).
   * It changes nothing by itself; the `HidingPeriodEnded` and `ZoneChanged`
   * that follow in the same step are the ones a timeout makes. It stays in the
   * log so the audit shows the period did not run out.
   */
  | RunEv<"TestHidingSkipped", { scheduledEndAt: Temporal.Instant | null }>
  | RunEv<"ZoneChanged", ZoneVersion>
  | RunEv<"EndGameDetected", {
    seekerId: MembershipId;
    offTransitFor: Temporal.Duration;
  }>
  | RunEv<"EndGameStarted", {
    source: EndGameSource;
    hidingSpot: GeoPoint | null;
  }>
  | RunEv<"HidingSpotCorrected", {
    from: GeoPoint;
    to: GeoPoint;
    /** Whole meters between the two pins. */
    distanceMeters: number;
  }>
  | RunEv<"EndGameAnnounced", Record<string, never>>
  | RunEv<"HiderFoundClaimed", {
    claimantId: MembershipId;
    claimantSide: Side;
  }>
  | RunEv<"HiderFoundConfirmed", {
    confirmedBy: MembershipId | null;
    via: "other_side" | "auto" | "hard_out";
  }>
  | RunEv<"HiderFoundDisputed", { disputedBy: MembershipId }>
  | RunEv<"ClaimDeadlineExtended", {
    /** The downtime window that caused it. */
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>
  | RunEv<"RunHardOutSettled", { stoppedAt: Temporal.Instant }>
  /**
   * The hider confirmed the seekers' Sniper photo (01 §5.5.2). The hider clock
   * stopped when the photo was taken, so no found claim is needed.
   */
  | RunEv<"RunSniped", {
    curseId: string;
    by: MembershipId;
    stoppedAt: Temporal.Instant;
  }>
  /** `version` is 1 for the first score; a correction scores again (§8.3). */
  | RunEv<"RunScored", { score: RunScore; version: number }>
  | RunEv<"RunAborted", {
    reason: "hard_out_void" | "did_not_hide" | "host";
  }>
  | RunEv<"RunRevealed", Record<string, never>>;

export type RunEventType = RunEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;
const REVEAL_AT_END = [{ kind: "end_of_run", project: "full" }] as const;

/**
 * Visibility of the run events (01 §9). The station, zone, anchor and hiding
 * spot are hider-team only until `RunRevealed`. Seekers get the zone's radius
 * factor, which is public. The end game reaches seekers only through
 * `EndGameAnnounced`, which the machine emits only when
 * `announceEndGameToSeekers` is on (R1), so no payload is ever shared.
 */
export const runVisibility = defineVisibility<RunEvent>({
  RunPlanningStarted: PUBLIC,
  HidingPeriodStarted: PUBLIC,
  HiderStationDeclared: { visibility: "hider_team", reveals: REVEAL_AT_END },
  LocationAnchorChanged: { visibility: "hider_team", reveals: REVEAL_AT_END },
  HidingPeriodEnded: PUBLIC,
  TestHidingSkipped: PUBLIC,
  ZoneChanged: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["validFrom", "radiusFactor", "cause"]),
    reveals: REVEAL_AT_END,
  },
  EndGameDetected: { visibility: "hider_team", reveals: REVEAL_AT_END },
  EndGameStarted: { visibility: "hider_team", reveals: REVEAL_AT_END },
  HidingSpotCorrected: { visibility: "hider_team", reveals: REVEAL_AT_END },
  EndGameAnnounced: PUBLIC,
  HiderFoundClaimed: PUBLIC,
  HiderFoundConfirmed: PUBLIC,
  HiderFoundDisputed: PUBLIC,
  ClaimDeadlineExtended: PUBLIC,
  RunHardOutSettled: PUBLIC,
  RunSniped: PUBLIC,
  // The hand bonus is hider-only until the run is revealed (01 §9). RunRevealed
  // follows at once, so seekers get the full score then.
  RunScored: {
    visibility: "hider_team",
    redact: (p) => ({
      version: p.version,
      score: pick(p.score, [
        "hiderClock",
        "seventhSeal",
        "base",
        "awards",
        "computedAt",
        "finalizedAt",
      ]),
    }),
    reveals: REVEAL_AT_END,
  },
  RunAborted: PUBLIC,
  RunRevealed: PUBLIC,
});

/** Every event the play machine produces. */
export type PlayEvent =
  | GameLifecycleEvent
  | RunEvent
  | DeckEvent
  | ScoringEvent
  | QuestionEvent
  | CurseEvent
  | PowerupEvent
  | CorrectionEvent
  | FeedEvent;

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

export type PlayStartGame = Intent<"StartGame", {
  hidingOrder: readonly TeamId[];
  rngSeedCommitment: string;
  /** Where every player waits for run 1 (any point in the map). */
  startLocation: GeoPoint | null;
}>;

export type RunIntent =
  | Intent<"StartHidingPeriod", Record<string, never>>
  // Testing only: ends the hiding period now, once the station is declared.
  // Refused unless the machine was built with `testTools` (a server that is
  // not in production).
  | Intent<"TestSkipHiding", Record<string, never>>
  | Intent<"DeclareStation", {
    stationId: StationId;
    /** The anchor's latest fresh fix, pinned by the server. */
    anchorFix: GeoPoint | null;
  }>
  | Intent<"SetLocationAnchor", { membershipId: MembershipId }>
  | Intent<"DeclareEndGame", { hidingSpot: GeoPoint | null }>
  | Intent<"CorrectHidingSpot", {
    spot: GeoPoint;
    /** Asserted by the hider: the spot is publicly accessible (A). */
    publiclyAccessible: boolean;
  }>
  | Intent<"ClaimFound", Record<string, never>>
  | Intent<"ConfirmFound", Record<string, never>>
  | Intent<"DisputeFound", Record<string, never>>
  | Intent<"AbortRun", Record<string, never>>
  // System only: the classifier result for one seeker (§2.4).
  | Intent<"DetectEndGame", {
    seekerId: MembershipId;
    /** How long the seeker has been inside the zone and off transit. */
    offTransitFor: Temporal.Duration;
    hidingSpot: GeoPoint | null;
  }>
  // System only: the server restarted. Extends the found-claim auto-confirm
  // if it fell inside the downtime window (PLAN R15). The other run deadlines
  // are real-world or scheduled and stay where they are.
  | Intent<"OutageGrace", { from: Temporal.Instant; to: Temporal.Instant }>
  // System only. Scores the run once settlement is done (01 §7.2).
  | Intent<"ScoreRun", Record<string, never>>;

export type PlayIntent =
  | Exclude<GameIntent, { type: "StartGame" }>
  | PlayStartGame
  | RunIntent
  | DeckIntent
  | ScoringIntent
  | QuestionIntent
  | CurseIntent
  | PowerupIntent
  | CorrectionIntent
  | FeedIntent;

export const RUN_INTENT_TYPES: ReadonlySet<string> = new Set<
  RunIntent["type"]
>([
  "StartHidingPeriod",
  "TestSkipHiding",
  "DeclareStation",
  "SetLocationAnchor",
  "DeclareEndGame",
  "CorrectHidingSpot",
  "ClaimFound",
  "ConfirmFound",
  "DisputeFound",
  "AbortRun",
  "DetectEndGame",
  "OutageGrace",
  "ScoreRun",
]);

/**
 * The intent the server's `GameDefinition.outageGraceIntent` returns for a
 * downtime window.
 */
export function outageGraceIntent(
  window: { from: Temporal.Instant; to: Temporal.Instant },
): PlayIntent {
  return {
    type: "OutageGrace",
    payload: { from: window.from, to: window.to },
    intentId: `outage-grace:${window.to.toString()}`,
  };
}
