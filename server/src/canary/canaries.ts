// The planted values of the visibility canary suite (TEST-02, 05 §11.3) and
// the rules that say when one of them may reach someone who is not on the
// hider team. Everything here is data: a leak is a canary that shows up where
// no rule allows it, so a new reveal has to be written down on purpose.
//
// A canary is a string that cannot occur by accident (a station id, the digits
// of a coordinate, the bytes of a photo). Each one is planted in a different
// piece of hider-only state.
import type { GeoPoint } from "@jetlag/rules";

export interface Canary {
  /** Stable name, used by the reveal rules and in failure messages. */
  readonly id: string;
  /** What the value stands for. */
  readonly what: string;
  /** The run it belongs to (0 or 1). Decides which team may hold it. */
  readonly run: number;
  /** Strings searched for in every captured text. */
  readonly needles: readonly string[];
  /** The member who made the value. Their own device may always read it back. */
  readonly owner?: string;
}

/** A point whose digits are searched for, not just the point itself. */
export function digitsOf(point: GeoPoint): string[] {
  return [String(point.lat), String(point.lon)];
}

const point = (lat: number, lon: number): GeoPoint => ({ lat, lon });

// -- run 1: team A (ada, bo) hides ------------------------------------------

export const R1 = {
  stationId: "stn_cnry_r1_alpha",
  station: point(47.3812391, 8.5409871),
  /** The hider's anchor fix while the questions are asked and answered. */
  fix: point(47.3814402, 8.5410213),
  /** Where the Move sends the zone. */
  moveStationId: "stn_cnry_r1_bravo",
  moveStation: point(47.3818246, 8.5421133),
  /** The hiding spot of the end game, and its one correction. */
  spot: point(47.3819055, 8.5415537),
  spotCorrected: point(47.3819871, 8.5416092),
  /** A position uploaded over the WebSocket by the hider. */
  uplink: point(47.3815918, 8.5412264),
  /** A condition fact the server computed for a curse cast. */
  conditionFact: "cnry_r1_condition_fact",
  /** The home address a Post Office cast carries. */
  homeAddress: "9 Cnry Lane, Hauptbahnhof Plaza",
  /** A card in the hider's hand that is never played. */
  heldCardDef: "tb_6_9_15",
  /** What the Soothsayer predicts, and the question the Gilded Inquiry traps. */
  prediction: "measuring.aquarium",
  gildedSecret: "measuring.zoo",
  trickAnswerFix: point(47.3816777, 8.5411999),
  /** A photo the hider uploaded and never sent. */
  draftPhoto: "CNRY-DRAFT-PHOTO-R1",
  /** The photo that was sent as an answer. Seekers may have it. */
  sentPhoto: "CNRY-SENT-PHOTO-R1",
} as const;

// -- run 2: team B (cy, di) hides -------------------------------------------

export const R2 = {
  stationId: "stn_cnry_r2_charlie",
  station: point(47.3902755, 8.5153688),
  fix: point(47.3905123, 8.5156041),
  spot: point(47.3906338, 8.5157712),
  uplink: point(47.3907441, 8.5158363),
  draftPhoto: "CNRY-DRAFT-PHOTO-R2",
} as const;

/** Every station the script can declare, for the `StationPort`. */
export const STATIONS: Readonly<Record<string, GeoPoint>> = {
  [R1.stationId]: R1.station,
  [R1.moveStationId]: R1.moveStation,
  [R2.stationId]: R2.station,
};

export const CANARIES: readonly Canary[] = [
  {
    id: "r1.station",
    what: "the declared station of run 1",
    run: 0,
    needles: [R1.stationId, ...digitsOf(R1.station)],
  },
  {
    id: "r1.fix",
    what: "the hider's anchor fix in run 1 (ask and answer)",
    run: 0,
    needles: digitsOf(R1.fix),
  },
  {
    id: "r1.move_station",
    what: "the station the Move sent the zone to",
    run: 0,
    needles: [R1.moveStationId, ...digitsOf(R1.moveStation)],
  },
  {
    id: "r1.spot",
    what: "the hiding spot of run 1, and its correction",
    run: 0,
    needles: [...digitsOf(R1.spot), ...digitsOf(R1.spotCorrected)],
  },
  {
    id: "r1.uplink",
    what: "a position the hider uploaded",
    run: 0,
    needles: digitsOf(R1.uplink),
  },
  {
    id: "r1.condition",
    what: "a curse condition fact from the server",
    run: 0,
    needles: [R1.conditionFact],
  },
  {
    id: "r1.address",
    what: "the home address of a Post Office cast",
    run: 0,
    needles: [R1.homeAddress],
  },
  {
    id: "r1.trickster",
    what: "the Trickster lie: the override flag, the event and the real fix",
    run: 0,
    needles: [
      "trickster_override",
      "TricksterLieUsed",
      ...digitsOf(R1.trickAnswerFix),
    ],
  },
  {
    id: "r1.soothsayer",
    what: "the Soothsayer prediction, and that there is one",
    run: 0,
    needles: [
      `"${R1.prediction}"`,
      "SoothsayerPredicted",
      "SoothsayerResolved",
    ],
  },
  {
    id: "r1.gilded",
    what: "the Gilded Inquiry secret question, and that it was chosen",
    run: 0,
    needles: [`"${R1.gildedSecret}"`, "CurseSecretChosen"],
  },
  {
    id: "r1.draft_photo",
    what: "the bytes of a photo that was uploaded and not sent",
    run: 0,
    needles: [R1.draftPhoto],
    owner: "ada",
  },
  {
    id: "r1.sent_photo",
    what: "the bytes of the photo sent as an answer",
    run: 0,
    needles: [R1.sentPhoto],
  },
  {
    id: "r2.station",
    what: "the declared station of run 2",
    run: 1,
    needles: [R2.stationId, ...digitsOf(R2.station)],
  },
  {
    id: "r2.fix",
    what: "the hider's anchor fix in run 2",
    run: 1,
    needles: digitsOf(R2.fix),
  },
  {
    id: "r2.spot",
    what: "the hiding spot of run 2",
    run: 1,
    needles: digitsOf(R2.spot),
  },
  {
    id: "r2.uplink",
    what: "a position the new hider uploaded",
    run: 1,
    needles: digitsOf(R2.uplink),
  },
  {
    id: "r2.draft_photo",
    what: "a photo the new hider uploaded and never sent",
    run: 1,
    needles: [R2.draftPhoto],
    owner: "cy",
  },
];

/**
 * A card the hider holds and never plays. A card's id says its run, so this is
 * made once the card is in the hand. Its definition is no secret by itself:
 * the same card is drawn again in the next run.
 */
export function heldCard(cardId: string): Canary {
  return {
    id: "r1.hand",
    what: "a card the hider holds and never plays",
    run: 0,
    needles: [`"${cardId}"`],
  };
}

// -- reveal rules -----------------------------------------------------------

/**
 * A fact the world records from the committed events: `<type>` once an event
 * of that type has been committed, `<type>#<run>` for one in run `<run>`
 * (0-based), and `game_ended`.
 */
export type Fact = string;

export interface RevealRule {
  /** The canary this opens, or `*` for every canary of the run. */
  readonly canary: string;
  /** Allowed from the moment this fact holds. */
  readonly from: Fact;
  /**
   * For a reveal the projection marks: the stream item must be a `revealed`
   * view opened by this exception. Without it the fact alone decides.
   */
  readonly revealedBy?: string;
  /** Only items of this stream. Without it, any stream. */
  readonly stream?: string;
  /** Narrows the rule to some of the canary's needles. Default: all of them. */
  readonly only?: readonly string[];
  /** The D6 exception or the rule that makes it public. */
  readonly rule:
    | "end_of_run"
    | "end_of_game"
    | "move_original_station"
    | "next_run_start"
    | "seeker_side_by_card"
    | "public_by_purpose";
  readonly why: string;
}

/**
 * When a canary may be seen by a viewer outside the hider team (RULES-12, D6).
 * A canary that is not listed is hider-only for the whole game.
 *
 * The end-of-run reveal projects events committed from `RunRevealed` on, so it
 * does not reach events committed earlier. The suite does not look for those
 * reveals; it only allows them, because a canary in a later commit of the
 * same run is the rule working.
 */
export const REVEAL_RULES: readonly RevealRule[] = [
  {
    canary: "*",
    from: "RunRevealed#0",
    revealedBy: "end_of_run",
    rule: "end_of_run",
    why: "01 §9: the run's secrets open to everyone once the run is revealed",
  },
  {
    canary: "*",
    from: "RunRevealed#1",
    revealedBy: "end_of_run",
    rule: "end_of_run",
    why: "01 §9: the run's secrets open to everyone once the run is revealed",
  },
  {
    canary: "r1.station",
    from: "MoveStarted#0",
    only: [R1.stationId],
    rule: "move_original_station",
    why: "D6: a Move shows the station the hiders are leaving",
  },
  {
    canary: "r1.spot",
    from: "RunPlanningStarted#1",
    only: digitsOf(R1.spotCorrected),
    rule: "next_run_start",
    why:
      "01 §2.4: the next run starts where the last hider was found, and the " +
      "start point is public",
  },
  {
    canary: "r1.address",
    from: "CurseHomeAddressShared#0",
    stream: "seeker_side",
    rule: "seeker_side_by_card",
    why: "RULES-11b: Post Office sends the address to the seeker side, and " +
      "to nobody else (not spectators, not the hider team)",
  },
  {
    canary: "r1.sent_photo",
    from: "QuestionAnswered#0",
    rule: "public_by_purpose",
    why: "the photo is the answer to a question the seekers asked",
  },
];

/** The team that hides each run (0-based), for what the hider stream may carry. */
export const HIDERS_OF_RUN: readonly (readonly string[])[] = [
  ["ada", "bo"],
  ["cy", "di"],
];

// -- seekers' annotations (SRV-22) -------------------------------------------
//
// The other direction: values only the seeker side of a run may hold. The
// seekers draw them, and they must never reach the hider team, a spectator,
// or the seekers of another run (annotations are not shared after the run).

/** Who seeks each run: the teams that do not hide it. Eve only watches. */
export const SEEKERS_OF_RUN: readonly (readonly string[])[] = [
  ["cy", "di"],
  ["ada", "bo"],
];

export const ANN1 = {
  pin: point(47.4123457, 8.6234561),
  pinNote: "CNRY-ANN-R1-PIN-NOTE",
  ring: [
    point(47.4134561, 8.6245671),
    point(47.4134562, 8.6256781),
    point(47.4145673, 8.6256782),
  ],
  label: "CNRY-ANN-R1-LABEL",
  stationNote: "CNRY-ANN-R1-STATION-NOTE",
  /** Where an edit moves the pin. */
  moved: point(47.4156784, 8.6267893),
  /** The note of an annotation that is deleted. */
  deletedNote: "CNRY-ANN-R1-DELETED",
} as const;

export const ANN2 = {
  pin: point(47.4267891, 8.6378912),
  pinNote: "CNRY-ANN-R2-PIN-NOTE",
} as const;

export const ANNOTATION_CANARIES: readonly Canary[] = [
  {
    id: "r1.ann_pin",
    what: "a seekers' pin and its note in run 1",
    run: 0,
    needles: [...digitsOf(ANN1.pin), ANN1.pinNote],
  },
  {
    id: "r1.ann_area",
    what: "a seekers' eliminate area in run 1",
    run: 0,
    needles: ANN1.ring.flatMap(digitsOf),
  },
  {
    id: "r1.ann_label",
    what: "a seekers' label and a station note in run 1",
    run: 0,
    needles: [ANN1.label, ANN1.stationNote],
  },
  {
    id: "r1.ann_moved",
    what: "where an edit moved a pin in run 1",
    run: 0,
    needles: digitsOf(ANN1.moved),
  },
  {
    id: "r1.ann_deleted",
    what: "the note of a deleted annotation in run 1",
    run: 0,
    needles: [ANN1.deletedNote],
  },
  {
    id: "r2.ann_pin",
    what: "a seekers' pin and its note in run 2",
    run: 1,
    needles: [...digitsOf(ANN2.pin), ANN2.pinNote],
  },
];
