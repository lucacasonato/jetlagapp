// The rules package's `GeoPort` on the geo engine (RULES-06, 05 §2.5).
//
// One port serves one game on one pinned map version. It is synchronous, so
// the map must be loaded first (`GeoMaps.acquire`). Every computed answer is
// appended to the replay log with its inputs.
import {
  type AnswerExplanation,
  type AnswerInput,
  type AnswerResult,
  type AnswerValue,
  classifyTransit,
  computeAnswer,
  geodesicDistanceCm,
  latestUsableSample,
  lengthToCmExact,
  type SeekerTrack,
  suggestPatterns,
} from "@jetlag/geo";
import {
  type ComputedAnswer,
  type GeoAnswerInput,
  type GeoAnswerResult,
  type GeoFix,
  type GeoPort,
  getQuestion,
  type Length,
  type MapLayerId,
  type QuestionDefId,
  type SeekerSideFacts,
  type TransitState,
  type UnitSystem,
} from "@jetlag/rules";
import type { Logger } from "../log.ts";
import type { GeoMap } from "./maps.ts";
import { GEO_ENGINE_VERSION, type ReplayLog } from "./replay.ts";

export class GeoUnavailableError extends Error {
  readonly code = "geo.layer_unavailable";
  constructor(question: string, layer: string) {
    super(`geo: ${question} needs layer ${layer}, which this map lacks`);
    this.name = "GeoUnavailableError";
  }
}

/** What the port needs from the game around it. */
export interface GeoPortContext {
  gameId: string;
  replay: ReplayLog;
  logger?: Logger;
  /** The seekers' tracks, for the transit classifier. */
  seekers(): readonly SeekerTrack[];
  /** The instant the transit classifier judges at. */
  now(): Temporal.Instant;
  /**
   * The hider's locked station (a bundle station id), or `null` before one is
   * locked. `GeoAnswerInput` does not carry it, and the station questions
   * (name length, transit line) are decided by it.
   */
  hiderStation(): string | null;
}

const SEEKER_POINT = (f: GeoFix) => ({
  lat: f.lat,
  lon: f.lon,
  accuracyM: f.accuracyM,
});

/** Nearest bundle station to a point: the seekers' station for name length. */
function nearestStation(map: GeoMap, p: { lat: number; lon: number }): string {
  const hit = map.prepared.index.stations.index.nearest(p, 1)[0];
  if (hit === undefined) throw new RangeError("geo: the map has no stations");
  return hit.id;
}

/** Patterns are named by their position in the bundle's pattern table. */
function patternIndex(routePattern: string | undefined): number {
  const n = routePattern === undefined ? NaN : Number(routePattern);
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError("geo: the route pattern is not a pattern index");
  }
  return n;
}

/** The engine's input for a port input, or `null` when a station is missing. */
export function toAnswerInput(
  map: GeoMap,
  hiderStation: string | null,
  input: GeoAnswerInput,
): AnswerInput | null {
  const common = { units: input.units, now: input.now, hider: input.hider };
  const q = input.question;
  if (q === "radar.choose") {
    if (input.customRadius === undefined) {
      throw new RangeError("geo: radar.choose needs a distance");
    }
    return {
      ...common,
      question: q,
      anchor: SEEKER_POINT(input.anchor),
      distance: input.customRadius,
    };
  }
  if (q.startsWith("thermometer.")) {
    if (input.thermometer === undefined) {
      throw new RangeError("geo: a thermometer needs both pins");
    }
    return {
      ...common,
      question: q as "thermometer.t1",
      start: SEEKER_POINT(input.thermometer.start),
      end: SEEKER_POINT(input.thermometer.end),
    };
  }
  if (q === "matching.station_name_length") {
    if (hiderStation === null) return null;
    return {
      ...common,
      question: q,
      hiderStation,
      seekerStation: nearestStation(map, input.anchor),
    };
  }
  if (q === "matching.transit_line") {
    if (hiderStation === null) return null;
    return {
      ...common,
      question: q,
      hiderStation,
      pattern: patternIndex(input.routePattern),
    };
  }
  return {
    ...common,
    question: q,
    anchor: SEEKER_POINT(input.anchor),
  } as AnswerInput;
}

function computed(answer: AnswerValue): ComputedAnswer {
  if (typeof answer === "object") {
    return { kind: "place", featureId: answer.place };
  }
  return { kind: answer };
}

/** The port result for an engine result. `trace` carries the explanation, for the hider only. */
export function toPortResult(
  result: AnswerResult,
  input: GeoAnswerInput,
): GeoAnswerResult {
  if (result.status === "location_unavailable") return result;
  return {
    status: "answer",
    answer: computed(result.answer),
    borderline: result.borderline,
    trace: { explanation: result.explanation, marginCm: result.marginCm },
    // Station questions use no fix. Report the one the hider sent, if any.
    basis: result.basis ?? {
      fixAt: input.hider?.fixAt ?? input.now,
      accuracyM: input.hider?.accuracyM ?? 0,
    },
  };
}

/**
 * What the seekers' side of an explanation says. Only fields that come from
 * the seekers' own inputs: nothing of the hider's side, no margin.
 */
function seekerPart(e: AnswerExplanation): SeekerSideFacts {
  switch (e.kind) {
    case "radar":
      return { kind: e.kind, radiusCm: e.radiusCm };
    case "thermometer":
      return { kind: e.kind };
    case "matching_division":
      return { kind: e.kind, level: e.level, seeker: e.seeker };
    case "matching_nearest":
    case "measuring_distance":
      return { kind: e.kind, layer: e.layer, seeker: e.seeker };
    case "matching_landmass":
    case "matching_street":
    case "matching_station_name_length":
      return { kind: e.kind, seeker: e.seeker };
    case "matching_transit_line":
      return {
        kind: e.kind,
        line: e.line,
        headsign: e.headsign,
        stops: e.stops,
      };
    case "tentacle":
      return {
        kind: e.kind,
        layer: e.layer,
        radiusCm: e.radiusCm,
        candidates: e.candidates,
      };
    case "measuring_elevation":
      return { kind: e.kind, seekerDm: e.seekerDm };
  }
}

export class EngineGeoPort implements GeoPort {
  readonly #map: GeoMap;
  readonly #ctx: GeoPortContext;
  readonly #features = new Map<MapLayerId, ReadonlySet<string>>();

  constructor(map: GeoMap, ctx: GeoPortContext) {
    this.#map = map;
    this.#ctx = ctx;
  }

  layerAvailable(layer: MapLayerId): boolean {
    return this.#map.layers.has(layer);
  }

  hasFeature(layer: MapLayerId, featureId: string): boolean {
    let ids = this.#features.get(layer);
    if (ids === undefined) {
      ids = this.#featureIds(layer);
      this.#features.set(layer, ids);
    }
    return ids.has(featureId);
  }

  #featureIds(layer: MapLayerId): ReadonlySet<string> {
    const { map, prepared } = this.#map;
    const category = (prepared.index.categories as ReadonlyMap<
      string,
      { ids: readonly string[] }
    >).get(layer);
    if (category !== undefined) return new Set(category.ids);
    if (layer === "street") {
      return new Set((map.streets ?? []).map((w) => w.id));
    }
    const features = (map.layers as Record<string, { id: string }[]>)[layer];
    return new Set((features ?? []).map((f) => f.id));
  }

  pinsFarEnough(
    start: { lat: number; lon: number },
    end: { lat: number; lon: number },
    distance: Length,
  ): boolean {
    return geodesicDistanceCm(start, end) >= lengthToCmExact(distance);
  }

  seekerSideFacts(input: {
    readonly question: QuestionDefId;
    readonly units: UnitSystem;
    readonly anchor: GeoFix;
    readonly customRadius?: Length;
    readonly routePattern?: string;
  }): SeekerSideFacts {
    const def = getQuestion(input.question);
    if (def.computation === undefined) return {};
    this.#requireLayers(input.question);
    // The seekers' side of the explanation does not depend on the hider, so
    // put the hider on the anchor and keep only the seekers' parts.
    const fix = { ...input.anchor, accuracyM: 0 };
    const now = input.anchor.fixAt;
    let hiderStation = null;
    if (input.question === "matching.transit_line") {
      const pattern = this.#map.prepared.index
        .patterns[patternIndex(input.routePattern)];
      if (pattern === undefined) throw new RangeError("geo: unknown pattern");
      hiderStation = this.#map.prepared.index.stations
        .ids[pattern.stations[0]!]!;
    } else if (input.question === "matching.station_name_length") {
      hiderStation = nearestStation(this.#map, input.anchor);
    }
    const engineInput = toAnswerInput(this.#map, hiderStation, {
      question: input.question,
      units: input.units,
      now,
      hider: fix,
      anchor: input.anchor,
      // Thermometer pins are not part of the seekers' inputs yet; both on the
      // anchor, so only the seekers' own part is read.
      ...(def.computation.kind === "thermometer"
        ? { thermometer: { start: input.anchor, end: input.anchor } }
        : {}),
      ...(input.customRadius === undefined
        ? {}
        : { customRadius: input.customRadius }),
      ...(input.routePattern === undefined
        ? {}
        : { routePattern: input.routePattern }),
    });
    if (engineInput === null) return {};
    const result = computeAnswer(this.#map.map, engineInput);
    if (result.status !== "answer") return {};
    return seekerPart(result.explanation);
  }

  seekersTransit(): TransitState {
    const now = this.#ctx.now();
    const moving: SeekerTrack[] = [];
    let known = 0;
    for (const track of this.#ctx.seekers()) {
      if (latestUsableSample(track, now) === null) continue;
      const c = classifyTransit(this.#map.map, track.samples);
      if (c.state === "unknown") continue;
      known++;
      if (c.state === "on_transit") moving.push(track);
    }
    if (known === 0 || moving.length !== known) {
      return { onMovingTransit: false, routePattern: null };
    }
    // One pattern that every moving seeker's trail fits, or none.
    const fits = moving.map((track) =>
      new Set(
        suggestPatterns(this.#map.map, track.samples).map((f) => f.pattern),
      )
    );
    const common = [...fits[0]!].filter((p) => fits.every((f) => f.has(p)));
    const only = common.length === 1 ? common[0]! : null;
    return {
      onMovingTransit: true,
      routePattern: only === null ? null : String(only),
    };
  }

  computeAnswer(input: GeoAnswerInput): GeoAnswerResult {
    this.#requireLayers(input.question);
    const engineInput = toAnswerInput(
      this.#map,
      this.#ctx.hiderStation(),
      input,
    );
    // No locked station yet: the hider asserts, as without a fix. The engine
    // did not run, so there is nothing to replay.
    if (engineInput === null) {
      return { status: "location_unavailable", reason: "missing" };
    }
    const result: AnswerResult = computeAnswer(this.#map.map, engineInput);
    const replayId = this.#ctx.replay.append({
      gameId: this.#ctx.gameId,
      kind: "answer",
      subject: input.question,
      at: input.now,
      mapVersionId: this.#map.mapVersionId,
      geoAlgoVersion: this.#map.geoAlgoVersion,
      engineVersion: GEO_ENGINE_VERSION,
      inputs: engineInput,
      outputs: result,
    });
    this.#ctx.logger?.debug("geo.computed", {
      gameId: this.#ctx.gameId,
      kind: "answer",
      subject: input.question,
      mapVersionId: this.#map.mapVersionId,
      replayId,
      status: result.status,
    });
    return toPortResult(result, input);
  }

  #requireLayers(question: QuestionDefId): void {
    for (const layer of getQuestion(question).requiredLayers) {
      if (!this.#map.layers.has(layer)) {
        throw new GeoUnavailableError(question, layer);
      }
    }
  }
}
