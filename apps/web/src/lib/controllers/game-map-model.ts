// What the Map tab draws for a viewer (02 §3), as plain functions of the
// viewer's folded state: which layers exist for the role and phase (§3.2),
// the players, the zones, the question shapes and the elimination engine's
// input. Nothing here reads anything the viewer was not sent; the server's
// visibility rules (D6) decide that. A seeker's state has no hider station,
// zone or position, so none of these can produce one for a seeker.
import type { LocItem } from "@jetlag/api/realtime";
import type { AskedQuestion, Constraint, EliminationInput } from "@jetlag/geo";
import {
  hiderPrivate,
  type LayerAvailability,
  lookOf,
  type MultiPoly,
  type QuestionOverlay,
  radarGeometry,
  shownInMode,
  thermometerGeometry,
  type ZoneInput,
} from "@jetlag/map";
import {
  forSize,
  getQuestion,
  HIDING_ZONE_RADIUS,
  type Length,
  lengthIn,
  type QuestionAnswer,
  type QuestionRecord,
  type RunRecord,
} from "@jetlag/rules";
import type { MapPlayer } from "@jetlag/ui";
import type { RoomFacts } from "./room-facts.ts";
import type { ViewerRole } from "./game-model.ts";
import { metresOf } from "./ask-location.ts";
import type { ManualConstraint } from "./annotation-model.ts";

/** A zone change as the viewer was sent it: seekers get no centre. */
export interface ZoneChange {
  readonly validFrom: Temporal.Instant;
  readonly radiusFactor: number;
  readonly cause: string;
}

/** Whether the questions and the elimination belong on the map now. */
function seekingOrLater(run: RunRecord | undefined): boolean {
  return run !== undefined && run.phase !== "planning" &&
    run.phase !== "hiding_period";
}

/**
 * The player and zone layers a viewer may have (02 §3.2). Overlays are the
 * questions and the elimination: seekers from the start of seeking, the
 * hider as the read-only "seekers' view" (§3.3).
 */
export function availabilityOf(
  role: ViewerRole,
  run: RunRecord | undefined,
  options: { revealedZone: boolean; questions: boolean },
): LayerAvailability {
  const overlays = seekingOrLater(run)
    ? [
      ...(options.questions ? ["questions" as const] : []),
      "eliminated" as const,
      "candidates" as const,
    ]
    : [];
  const revealed = options.revealedZone ? ["revealed" as const] : [];
  switch (role) {
    case "hider":
      return {
        players: ["self", "team", "seekers"],
        zones: ["own", "preview", ...revealed],
        overlays,
      };
    case "seeker":
      // The seekers' own notes and drawings (02 §3.2): theirs alone.
      return {
        players: ["self", "team"],
        zones: revealed,
        overlays,
        annotations: run !== undefined,
      };
    case "spectator":
      return { players: [], zones: revealed, overlays };
  }
}

/** Layers the hider has but that start switched off: the seekers' view. */
export const HIDER_OFF_AT_START = ["eliminated", "candidates"] as const;

/** A fix of this device, on server time. */
export interface OwnFix {
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
  readonly fixAt: Temporal.Instant;
}

/**
 * The players on the map: the positions the server sent, named from the
 * roster, and this device's own fix when it is newer than the server's echo.
 */
export function playersOf(
  locations: readonly LocItem[],
  facts: RoomFacts,
  hiderTeamId: string | undefined,
  own: OwnFix | undefined,
): MapPlayer[] {
  const viewerTeam =
    facts.members.find((m) => m.membershipId === facts.viewer)?.teamId ?? null;
  const players: MapPlayer[] = [];
  for (const item of locations) {
    const member = facts.members.find((m) => m.membershipId === item.subject);
    if (member === undefined) continue;
    const self = item.subject === facts.viewer;
    const fixAt = Temporal.Instant.from(item.at);
    if (
      self && own !== undefined &&
      Temporal.Instant.compare(own.fixAt, fixAt) >= 0
    ) continue;
    const role = member.teamId !== null && member.teamId === hiderTeamId
      ? "hider"
      : "seeker";
    const group = self
      ? "self"
      : member.teamId !== null && member.teamId === viewerTeam
      ? "team"
      : "seekers";
    // TODO(SCR-13): the hider's position under Untethered Spirit has no
    // player group of its own for seekers yet; it is drawn with the team's.
    players.push({
      id: item.subject,
      name: member.displayName,
      role,
      group: group === "seekers" && role === "hider" ? "team" : group,
      position: [item.lng, item.lat],
      ...(item.hdg === undefined ? {} : { heading: item.hdg }),
      accuracyM: item.acc,
      fixAt,
    });
  }
  if (
    own !== undefined && !players.some((p) => p.id === facts.viewer)
  ) {
    const me = facts.members.find((m) => m.membershipId === facts.viewer);
    if (me !== undefined) {
      players.push({
        id: facts.viewer,
        name: me.displayName,
        role: me.teamId !== null && me.teamId === hiderTeamId
          ? "hider"
          : "seeker",
        group: "self",
        position: [own.lon, own.lat],
        accuracyM: own.accuracyM,
        fixAt: own.fixAt,
      });
    }
  }
  return players;
}

/** A station's position, from the pinned map. */
export type StationAt = (id: string) => readonly [number, number] | undefined;

/** The base radius of the hiding zone, in metres. */
export function baseRadiusM(facts: RoomFacts): number {
  return metresOf(
    lengthIn(
      forSize(HIDING_ZONE_RADIUS, facts.settings.size),
      facts.settings.units,
    ),
  );
}

/**
 * The zones the viewer may see. The hider's own zone and the tentative pick
 * of the hiding period come only from the hider's state, and only as
 * `HiderPrivate`. Seekers see a zone once it is public: the station left by a
 * Move, or every zone once the run is revealed.
 */
export function zonesOf(
  role: ViewerRole,
  run: RunRecord | undefined,
  facts: RoomFacts,
  stationAt: StationAt,
  revealed: boolean,
): ZoneInput[] {
  if (run === undefined) return [];
  const zones: ZoneInput[] = [];
  const base = baseRadiusM(facts);
  const current = run.zones.at(-1);
  if (role === "hider" && !revealed) {
    if (current !== undefined) {
      zones.push(hiderPrivate({
        id: `zone:${run.id}`,
        variant: "own" as const,
        center: [current.center.lon, current.center.lat] as const,
        radiusM: base * current.radiusFactor,
      }));
    } else if (run.station !== null) {
      const at = stationAt(run.station);
      if (at !== undefined) {
        zones.push(hiderPrivate({
          id: `pick:${run.id}`,
          variant: "preview" as const,
          center: at,
          radiusM: base,
        }));
      }
    }
  }
  // A Move shows everyone the station the hider left (01 §9).
  const left = run.move?.originalStation;
  const leftAt = left === undefined ? undefined : stationAt(left);
  if (left !== undefined && leftAt !== undefined) {
    zones.push({
      id: `left:${run.id}`,
      variant: "revealed",
      center: leftAt,
      radiusM: base,
    });
  }
  if (revealed && current !== undefined) {
    zones.push({
      id: `zone:${run.id}`,
      variant: "revealed",
      center: [current.center.lon, current.center.lat],
      radiusM: base * current.radiusFactor,
    });
  }
  return zones;
}

/** The answer the engine reads, or `undefined` when it rules nothing out. */
function answerValue(
  answer: QuestionAnswer,
): Extract<Constraint["spec"], { kind: "question" }>["answer"] | undefined {
  switch (answer.kind) {
    case "yes":
    case "no":
    case "closer":
    case "further":
    case "hotter":
    case "colder":
    case "not_within_reach":
    case "null":
      return answer.kind;
    case "place":
      return { place: answer.featureId };
    default:
      return undefined;
  }
}

/** The question as the seekers asked it, from its public record. */
export function askedOf(
  q: QuestionRecord,
  nearestStation: (p: { lat: number; lon: number }) => string | undefined,
): AskedQuestion | undefined {
  const anchor = {
    lat: q.askLocation.lat,
    lon: q.askLocation.lon,
    accuracyM: q.askLocation.accuracyM,
  };
  const id = q.catalogId as string;
  if (id === "radar.choose") {
    return q.customRadius === null
      ? undefined
      : { question: "radar.choose", anchor, distance: q.customRadius };
  }
  if (id.startsWith("thermometer.")) {
    const t = q.thermometer;
    if (t === null) return undefined;
    return {
      question: id as "thermometer.t1",
      start: {
        lat: t.startFix.lat,
        lon: t.startFix.lon,
        accuracyM: t.startFix.accuracyM,
      },
      end: {
        lat: t.endFix.lat,
        lon: t.endFix.lon,
        accuracyM: t.endFix.accuracyM,
      },
    };
  }
  if (id === "matching.station_name_length") {
    const seekerStation = nearestStation(anchor);
    return seekerStation === undefined
      ? undefined
      : { question: id, seekerStation };
  }
  if (id === "matching.transit_line") {
    const pattern = Number(q.routePattern);
    return Number.isInteger(pattern) && pattern >= 0
      ? { question: id, pattern }
      : undefined;
  }
  if (id.startsWith("photo.")) return undefined;
  return { question: id, anchor } as AskedQuestion;
}

/** How many Moves came before `at`: the zone generation (02 §4.1). */
function generationAt(
  moves: readonly Temporal.Instant[],
  at: Temporal.Instant,
): number {
  return moves.filter((m) => Temporal.Instant.compare(m, at) <= 0).length;
}

/**
 * The elimination engine's input from what the seekers know: the run's
 * answered questions with their public answers (02 §4.3). The hider's own
 * state holds more, but only public fields are read, so the hider's
 * "seekers' view" is the seekers' own.
 */
export function eliminationInputOf(
  run: RunRecord,
  facts: RoomFacts,
  zoneChanges: readonly ZoneChange[],
  nearestStation: (p: { lat: number; lon: number }) => string | undefined,
  manual: readonly ManualConstraint[] = [],
): EliminationInput {
  const moves = zoneChanges.filter((z) => z.cause === "move").map((z) =>
    z.validFrom
  );
  const factor = zoneChanges.at(-1)?.radiusFactor ?? 1;
  const base = lengthIn(
    forSize(HIDING_ZONE_RADIUS, facts.settings.size),
    facts.settings.units,
  );
  const constraints: Constraint[] = [];
  for (const q of run.questions) {
    if (q.answer === null) continue;
    if (q.outcome !== "answered" && q.outcome !== "answered_late") continue;
    const answer = answerValue(q.answer.answer);
    const asked = askedOf(q, nearestStation);
    if (answer === undefined || asked === undefined) continue;
    constraints.push({
      id: q.id,
      generation: generationAt(moves, q.askedAt),
      enabled: true,
      possiblyFalse: q.tricksterWindow !== null ||
        q.answer.publicProvenance === "asserted_location_unavailable",
      inEndGame: false,
      spec: { kind: "question", asked, answer },
    });
  }
  // The seekers' own drawn areas and station marks (02 §4.6). They apply to
  // the zone epoch in play, and each can be switched off.
  for (const m of manual) {
    constraints.push({
      id: m.id,
      generation: moves.length,
      enabled: m.enabled,
      possiblyFalse: false,
      inEndGame: false,
      spec: m.spec,
    });
  }
  // TODO(SCR-13): constraints from public curse and powerup events
  // (outside_circles, closer_to, Long Shot) join here.
  return {
    units: facts.settings.units,
    zoneRadius: { ...base, value: base.value * factor } as Length,
    generation: moves.length,
    constraints,
    // The strict view needs the end-game constraints, which no question
    // marks yet; the default view is exact per station (02 §4.4).
    strict: false,
  };
}

/**
 * The shapes of the run's radar and thermometer questions as answered, in
 * the rulebook's diagram style (DS-10b). The other kinds are drawn by the
 * elimination mask. Seekers' overlays only: no hider position.
 */
export function questionOverlaysOf(
  run: RunRecord,
  facts: RoomFacts,
  border: MultiPoly,
): QuestionOverlay[] {
  const overlays: QuestionOverlay[] = [];
  for (const q of run.questions) {
    if (q.answer === null) continue;
    const kind = q.answer.answer.kind;
    const id = q.catalogId as string;
    try {
      if (id.startsWith("radar.") && (kind === "yes" || kind === "no")) {
        const def = getQuestion(q.catalogId);
        const param = def.param as unknown;
        const radius: Length | undefined = id === "radar.choose"
          ? q.customRadius ?? undefined
          : isPaired(param)
          ? lengthIn(param, facts.settings.units)
          : undefined;
        if (radius === undefined) continue;
        overlays.push({
          viewer: "seeker",
          mode: "result",
          geometry: radarGeometry({
            id: q.id,
            border,
            anchor: [q.askLocation.lon, q.askLocation.lat],
            radiusM: metresOf(radius),
            answer: kind,
          }),
        });
      } else if (
        id.startsWith("thermometer.") && q.thermometer !== null &&
        (kind === "hotter" || kind === "colder")
      ) {
        overlays.push({
          viewer: "seeker",
          mode: "result",
          geometry: thermometerGeometry({
            id: q.id,
            border,
            start: [q.thermometer.startFix.lon, q.thermometer.startFix.lat],
            end: [q.thermometer.endFix.lon, q.thermometer.endFix.lat],
            answer: kind,
          }),
        });
      }
    } catch (error) {
      // A shape that cannot be built is left out; the mask still shows it.
      console.warn(error);
    }
  }
  return overlays;
}

/**
 * How each drawn side of the questions is filled (`lookOf`), in order. After
 * a radar the side the hider is on is `yes` (solid), whatever the answer: the
 * hatched `no` look is the ruled-out one.
 */
export function shadingOf(
  questions: readonly QuestionOverlay[],
): readonly string[] {
  return questions.flatMap((q) =>
    q.geometry.regions.filter((r) =>
      shownInMode(q.mode, r) && r.polygons.length > 0
    )
      .map((r) => lookOf(q.mode, r))
  );
}

function isPaired(
  value: unknown,
): value is Parameters<typeof lengthIn>[0] {
  return typeof value === "object" && value !== null &&
    "metric" in value && "imperial" in value;
}
