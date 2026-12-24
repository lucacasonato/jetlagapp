// State, events and visibility of the expansion curses that need more than
// the generic gate, timer and constraint parts (RULES-11b; 01 §4.8, §5.5.2):
// Trickster, Void, Chasm, Gilded Inquiry, Soothsayer, Untethered Spirit, Long
// Shot and Post Office.
//
// `CurseInstance.special` holds the state. Parts that only the hider team may
// know (the Gilded question, the Soothsayer prediction, the Trickster lie) are
// set by hider-team events, so a seeker's fold of the projected stream never
// has them.
import type { ClockTimer } from "../game/clocks.ts";
import type { MembershipId } from "../game/state.ts";
import type { DomainEvent } from "../harness.ts";
import type { GeoPoint, PlayState } from "../run/state.ts";
import { defineVisibility } from "../visibility.ts";
import type {
  CurseEvidence,
  CurseId,
  CurseInstance,
  CurseState,
  GateState,
} from "./state.ts";

/** One prediction of Curse of the Soothsayer, judged when the question is asked. */
export interface PredictionRecord {
  /** The asked question (the original, if it was randomized away). */
  questionId: string;
  predicted: string;
  actual: string;
  hit: boolean;
}

export type LongShotOutcome = "correct" | "wrong" | "timeout";

/** How a Sniper ended: the hider confirmed the photo, rejected it, or no photo came. */
export type SniperOutcome = "caught" | "rejected" | "timeout";

/** The photo the seekers took of the hider, waiting for the hider's verdict. */
export interface SniperPhoto {
  by: MembershipId;
  /** When it was taken: the hider clock stops here if it is confirmed. */
  capturedAt: Temporal.Instant;
  /** When the server got it. The 60 s window is judged against this. */
  receivedAt: Temporal.Instant;
  evidence: readonly CurseEvidence[];
  /** Outage grace (PLAN R15) for the hider's verdict. */
  graceExtension: Temporal.Duration;
}

export type CurseSpecial =
  /** Trickster: the next `window` questions are in the window (§4.8). */
  | {
    kind: "lie_allowance";
    /** Questions of the window still to come. */
    remaining: number;
    /** Asked questions in the window, oldest first. */
    covered: readonly string[];
    /** Hider team only. */
    used: boolean;
  }
  /** Void (`veto`) and Chasm (`randomize`): a die for each of the next questions. */
  | {
    kind: "dice";
    mode: "veto" | "randomize";
    /** Faces that trigger the effect. */
    on: readonly number[];
    remaining: number;
    /** Dice rolled so far: the RNG counter of the next one. */
    rolls: number;
  }
  /** Gilded Inquiry. */
  | {
    kind: "secret_trap";
    /** The secret question. Hider team only. */
    secret: string | null;
    /** The question that triggered the trap: gone for the rest of the run. */
    removed: string | null;
  }
  /** Soothsayer. Hider team only, all of it. */
  | {
    kind: "prediction";
    predicted: string | null;
    records: readonly PredictionRecord[];
  }
  /** Untethered Spirit: the tracker is reversed and the hider may move (E-44). */
  | { kind: "untethered" }
  /** Long Shot: the guess window, then the freeze (a gate). */
  | {
    kind: "long_shot";
    window: ClockTimer;
    /** Outage grace (PLAN R15): the guess is made in the app. */
    extension: Temporal.Duration;
    outcome: LongShotOutcome | null;
  }
  /** Sniper: the photo window, the photo and the verdict (01 §5.5.2). */
  | {
    kind: "sniper";
    window: ClockTimer;
    /** Outage grace (PLAN R15): the photo is uploaded in the app. */
    extension: Temporal.Duration;
    photo: SniperPhoto | null;
    outcome: SniperOutcome | null;
  }
  /** Post Office: the address went to the seekers in its own event. */
  | { kind: "post_office" }
  /** Plagued Word: every question bans its surroundings until the curse expires. */
  | {
    kind: "area_ban";
    zones: readonly { questionId: string; center: GeoPoint }[];
  };

export type SpecialKind = CurseSpecial["kind"];

/** The special state of `kind` on a curse, or `undefined`. */
export function specialOfKind<K extends SpecialKind>(
  c: CurseInstance,
  kind: K,
): Extract<CurseSpecial, { kind: K }> | undefined {
  return c.special?.kind === kind
    ? (c.special as Extract<CurseSpecial, { kind: K }>)
    : undefined;
}

// ---------------------------------------------------------------------------
// Events

type SEv<T extends string, P> = DomainEvent<T, P>;

export type SpecialEvent =
  /**
   * A question of a curse window was asked (Trickster, Void, Chasm). `roll` is
   * the die of Void and Chasm, `null` if none was rolled (Gilded vetoed first).
   */
  | SEv<"CurseWindowAdvanced", {
    curseId: CurseId;
    questionId: string;
    remaining: number;
    roll: {
      face: number;
      effect: "veto" | "randomize" | "none";
    } | null;
  }>
  /** The hider used the one lie. Revealed at run end. */
  | SEv<"TricksterLieUsed", { curseId: CurseId; questionId: string }>
  | SEv<"CurseSecretChosen", { curseId: CurseId; catalogId: string }>
  /** The trap fired: the question is vetoed and removed for the run. */
  | SEv<"CurseTrapTriggered", {
    curseId: CurseId;
    questionId: string;
    catalogId: string;
  }>
  | SEv<"SoothsayerPredicted", { curseId: CurseId; catalogId: string }>
  | SEv<"SoothsayerResolved", { curseId: CurseId } & PredictionRecord>
  /** The tracker is reversed from now until the run ends (D6 exception). */
  | SEv<"TrackerReversed", { curseId: CurseId }>
  /**
   * The Long Shot guess was judged. `guess` is the station the seekers named.
   * A correct guess is the one D6 exception that shows the station.
   */
  | SEv<"LongShotResolved", {
    curseId: CurseId;
    outcome: LongShotOutcome;
    by: MembershipId | null;
    guess: string | null;
    /** The freeze that starts now, `null` when the guess was right. */
    freeze: Temporal.Duration | null;
  }>
  | SEv<"LongShotDeadlineExtended", {
    curseId: CurseId;
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>
  /** A seeker uploaded the photo of the hider inside the window. */
  | SEv<"SniperPhotoSubmitted", {
    curseId: CurseId;
    by: MembershipId;
    capturedAt: Temporal.Instant;
    evidence: readonly CurseEvidence[];
  }>
  /**
   * The verdict. `caught` ends the run in its own event; the other outcomes
   * give the hider five cards and an unlimited hand.
   */
  | SEv<"SniperResolved", {
    curseId: CurseId;
    outcome: SniperOutcome;
    by: MembershipId | null;
  }>
  | SEv<"SniperDeadlineExtended", {
    curseId: CurseId;
    /** `photo`: the 60 s window. `verdict`: the hider's time to answer. */
    target: "photo" | "verdict";
    from: Temporal.Instant;
    to: Temporal.Instant;
    extendBy: Temporal.Duration;
  }>
  /** Plagued Word: the question made a zone, centered on where it was asked. */
  | SEv<"CurseAreaBanned", {
    curseId: CurseId;
    questionId: string;
    center: GeoPoint;
  }>
  /** Post Office. Only the seeker side gets the address. */
  | SEv<"CurseHomeAddressShared", { curseId: CurseId; address: string }>;

export type SpecialEventType = SpecialEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;
const REVEAL_AT_END = [{ kind: "end_of_run", project: "full" }] as const;
const HIDER = { visibility: "hider_team", reveals: REVEAL_AT_END } as const;

export const specialVisibility = defineVisibility<SpecialEvent>({
  // The die is public: the question was or was not vetoed in front of everyone.
  CurseWindowAdvanced: PUBLIC,
  // Seekers must not learn whether the lie was used (§4.8).
  TricksterLieUsed: HIDER,
  CurseSecretChosen: HIDER,
  CurseTrapTriggered: PUBLIC,
  // A prediction, even that one exists, is a hider secret.
  SoothsayerPredicted: HIDER,
  SoothsayerResolved: HIDER,
  TrackerReversed: PUBLIC,
  LongShotResolved: {
    visibility: "hider_team",
    // The seekers know their own guess and the verdict, never the station.
    redact: (p) => ({
      curseId: p.curseId,
      outcome: p.outcome,
      by: p.by,
      freeze: p.freeze,
      ...(p.outcome === "correct" ? {} : { guess: p.guess }),
    }),
    reveals: [
      {
        kind: "long_shot_correct_guess",
        correct: (p) => p.outcome === "correct",
        project: "full",
      },
      ...REVEAL_AT_END,
    ],
  },
  LongShotDeadlineExtended: PUBLIC,
  // The photo, the verdict and the end of the run are in front of everyone.
  SniperPhotoSubmitted: PUBLIC,
  SniperResolved: PUBLIC,
  SniperDeadlineExtended: PUBLIC,
  // The zones are public: the seekers must know where they cannot ask.
  CurseAreaBanned: PUBLIC,
  // Never revealed: the address is the hider's, kept from the hider's own
  // projection and from the public one.
  CurseHomeAddressShared: { visibility: "seeker_side", reveals: [] },
});

export const SPECIAL_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(specialVisibility),
);

// ---------------------------------------------------------------------------
// Evolve. Own helpers: `state.ts` imports this module.

const mapInstance = (
  s: CurseState,
  id: CurseId,
  f: (c: CurseInstance) => CurseInstance,
): CurseState => ({
  ...s,
  instances: s.instances.map((c) => c.id === id ? f(c) : c),
});

function update(
  state: PlayState,
  runId: string | undefined,
  id: CurseId,
  f: (c: CurseInstance) => CurseInstance,
): PlayState {
  return {
    ...state,
    runs: state.runs.map((r) =>
      r.id === runId ? { ...r, curses: mapInstance(r.curses, id, f) } : r
    ),
  };
}

const withSpecial = (
  c: CurseInstance,
  f: (s: CurseSpecial) => CurseSpecial,
): CurseInstance => c.special === null ? c : { ...c, special: f(c.special) };

/** The freeze after a wrong or missing guess: an open gate on a timer. */
function freezeGate(): GateState {
  return {
    blocks: ["questions", "transit"],
    requirementId: "long_shot_freeze",
    by: "auto",
    evidenceKinds: [],
    dwell: null,
    attemptCooldown: null,
    status: "open",
    dwellStartedAt: null,
    claim: null,
    clearedAt: null,
    clearedVia: null,
    // The timer clears it: nobody claims it.
    subjects: 0,
  };
}

export function evolveSpecial(
  state: PlayState,
  event: SpecialEvent,
): PlayState {
  const run = event.runId;
  switch (event.type) {
    case "CurseWindowAdvanced": {
      const p = event.payload;
      return update(state, run, p.curseId, (c) =>
        withSpecial(c, (s) => {
          if (s.kind === "lie_allowance") {
            return {
              ...s,
              remaining: p.remaining,
              covered: [...s.covered, p.questionId],
            };
          }
          if (s.kind === "dice") {
            return {
              ...s,
              remaining: p.remaining,
              rolls: s.rolls + (p.roll === null ? 0 : 1),
            };
          }
          return s;
        }));
    }

    case "TricksterLieUsed":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) => s.kind === "lie_allowance" ? { ...s, used: true } : s,
        ));

    case "CurseSecretChosen":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "secret_trap"
              ? { ...s, secret: event.payload.catalogId }
              : s,
        ));

    case "CurseTrapTriggered":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "secret_trap"
              ? { ...s, removed: event.payload.catalogId }
              : s,
        ));

    case "SoothsayerPredicted":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "prediction"
              ? { ...s, predicted: event.payload.catalogId }
              : s,
        ));

    case "SoothsayerResolved": {
      const { curseId, ...record } = event.payload;
      return update(state, run, curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "prediction"
              ? { ...s, predicted: null, records: [...s.records, record] }
              : s,
        ));
    }

    case "TrackerReversed":
      return state;

    case "LongShotResolved": {
      const p = event.payload;
      return update(state, run, p.curseId, (c) => {
        const next = withSpecial(
          c,
          (s) => s.kind === "long_shot" ? { ...s, outcome: p.outcome } : s,
        );
        if (p.freeze === null) return next;
        return {
          ...next,
          gate: freezeGate(),
          autoClear: { startedAt: event.at, duration: p.freeze },
        };
      });
    }

    case "LongShotDeadlineExtended":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "long_shot"
              ? { ...s, extension: s.extension.add(event.payload.extendBy) }
              : s,
        ));

    case "SniperPhotoSubmitted": {
      const p = event.payload;
      return update(
        state,
        run,
        p.curseId,
        (c) =>
          withSpecial(c, (s) =>
            s.kind === "sniper"
              ? {
                ...s,
                photo: {
                  by: p.by,
                  capturedAt: p.capturedAt,
                  receivedAt: event.at,
                  evidence: p.evidence,
                  graceExtension: Temporal.Duration.from("PT0S"),
                },
              }
              : s),
      );
    }

    case "SniperResolved":
      return update(state, run, event.payload.curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "sniper" ? { ...s, outcome: event.payload.outcome } : s,
        ));

    case "SniperDeadlineExtended": {
      const p = event.payload;
      return update(state, run, p.curseId, (c) =>
        withSpecial(c, (s) => {
          if (s.kind !== "sniper") return s;
          if (p.target === "photo") {
            return { ...s, extension: s.extension.add(p.extendBy) };
          }
          return s.photo === null ? s : {
            ...s,
            photo: {
              ...s.photo,
              graceExtension: s.photo.graceExtension.add(p.extendBy),
            },
          };
        }));
    }

    case "CurseAreaBanned": {
      const { curseId, questionId, center } = event.payload;
      return update(state, run, curseId, (c) =>
        withSpecial(
          c,
          (s) =>
            s.kind === "area_ban"
              ? { ...s, zones: [...s.zones, { questionId, center }] }
              : s,
        ));
    }

    case "CurseHomeAddressShared":
      return state;
  }
}
