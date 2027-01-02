// What a question tests, drawn in the rulebook's diagram style (DS-10b):
// before it is asked, both outcomes around where the seekers stand; after it
// is answered, the side the hider is on. Plain functions of public data: the
// ask point, the pins, the radius and the features of the pinned map. Nothing
// here reads a hider position (D6).
import type { MapIndex } from "@jetlag/geo";
import {
  askPointGeometry,
  type BasemapSource,
  type DiagramSite,
  excludedBy,
  type MapScene,
  measuringGeometry,
  type MultiPoly,
  outcomeExclusions,
  type Position,
  type QuestionGeometry,
  type QuestionOverlay,
  type QuestionVariant,
  radarGeometry,
  tentacleGeometry,
  thermometerGeometry,
  voronoiGeometry,
} from "@jetlag/map";
import {
  getQuestion,
  type Length,
  type QuestionAnswer,
  type QuestionDef,
  type UnitSystem,
} from "@jetlag/rules";
import type { TextContent } from "@jetlag/ui";
import { ref } from "../screens.ts";
import { metresOf } from "./ask-location.ts";
import { distanceOf } from "./questions-model.ts";

/** A point as the rules hold it. */
export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

/** One question, as far as its shape goes. */
export interface PreviewSpec {
  readonly id: string;
  readonly catalogId: string;
  /** Where it is asked from: the end pin of a thermometer. */
  readonly anchor: LatLon;
  /** A thermometer's start pin. Without one a thermometer is being started. */
  readonly start?: LatLon | undefined;
  /** A radar's own distance. */
  readonly customRadius?: Length | null | undefined;
  /** The answer, once there is one. */
  readonly answer?: QuestionAnswer | undefined;
}

export interface PreviewContext {
  /** The game border, in degrees. */
  readonly border: MultiPoly;
  /** The pinned map's features, for the questions about places. */
  readonly index: MapIndex | undefined;
  readonly units: UnitSystem;
}

/** The overlay and the sentence that says what it shows. */
export interface QuestionShape {
  readonly overlay: QuestionOverlay;
  readonly description: TextContent;
}

/** One answer a question can get, and what it would rule out (hatched). */
export interface PreviewOutcome {
  readonly label: TextContent;
  readonly excluded: MultiPoly;
}

/**
 * Before a question is asked: one picture per answer, each hatching what
 * that answer would rule out. None for a question with nothing to tell apart.
 */
export function outcomesOf(
  shape: QuestionShape,
  border: MultiPoly,
): readonly PreviewOutcome[] {
  return outcomeExclusions(shape.overlay.geometry, border).map((o) => ({
    label: ref(`maps.diagram.label.${o.label}`),
    excluded: o.excluded,
  }));
}

/**
 * Once a question is asked: what its answer rules out, hatched. Nothing while
 * it waits for the answer; then only its line and star show.
 */
export function answeredExclusion(
  shape: QuestionShape,
  border: MultiPoly,
): MultiPoly {
  return excludedBy(shape.overlay, border);
}

/** How many places a matching or measuring preview draws around the seekers. */
const SITES = 8;

const at = (p: LatLon): Position => [p.lon, p.lat];

/** The question's own distance: a radar's radius, a tentacle's reach. */
function radiusOf(
  def: QuestionDef,
  spec: PreviewSpec,
  units: UnitSystem,
): Length | undefined {
  if (def.id === "radar.choose") return spec.customRadius ?? undefined;
  return distanceOf(def, units);
}

/** The map layer a question reads, when it reads one. */
function layerOf(def: QuestionDef): string | undefined {
  const c = def.computation;
  return c !== undefined && "layer" in c ? c.layer : undefined;
}

type CategorySet = NonNullable<
  ReturnType<MapIndex["categories"]["get"]>
>;

function categoryOf(
  index: MapIndex | undefined,
  layer: string | undefined,
): CategorySet | undefined {
  if (layer === undefined || index === undefined) return undefined;
  return (index.categories as ReadonlyMap<string, CategorySet>).get(layer);
}

/** The places of `layer` nearest to `p`, nearest first. */
function sitesNear(
  index: MapIndex | undefined,
  layer: string | undefined,
  p: LatLon,
  count: number,
): DiagramSite[] {
  const set = categoryOf(index, layer);
  if (set === undefined) return [];
  return set.index.nearest(p, count).map((hit) => siteOf(set, hit.index));
}

function siteOf(set: CategorySet, i: number): DiagramSite {
  return {
    id: set.ids[i]!,
    name: set.names[i] ?? "",
    at: [set.lon[i]!, set.lat[i]!],
  };
}

/** The places of `layer` within `radiusM` of `p`. */
function sitesWithin(
  index: MapIndex | undefined,
  layer: string | undefined,
  p: LatLon,
  radiusM: number,
): DiagramSite[] {
  const set = categoryOf(index, layer);
  if (set === undefined) return [];
  return set.index.within(p, radiusM).map((hit) => siteOf(set, hit.index));
}

/** The answer as a side of the diagram, or `undefined` when it has none. */
function sideOf(
  answer: QuestionAnswer | undefined,
): QuestionAnswer["kind"] | undefined {
  return answer?.kind;
}

const VARIANT_OF: Record<string, QuestionVariant> = {
  radar: "radar",
  thermometer: "thermometer",
  matching: "voronoi",
  measuring: "measuring",
  tentacle: "tentacle",
  photo: "radar",
};

/**
 * The question's shape for a viewer that sees what the seekers see: a
 * preview until a drawable answer is there, then the answered side. A
 * question whose shape this cannot draw still gets its ask point.
 */
export function questionShapeOf(
  spec: PreviewSpec,
  context: PreviewContext,
): QuestionShape | undefined {
  let def: QuestionDef;
  try {
    def = getQuestion(spec.catalogId);
  } catch {
    return undefined;
  }
  const { border, index, units } = context;
  const id = spec.id;
  const side = sideOf(spec.answer);
  const result = (geometry: QuestionGeometry, answered: boolean) => ({
    overlay: {
      viewer: "seeker" as const,
      mode: answered ? "result" as const : "preview" as const,
      geometry,
    },
  });
  const askOnly = () => ({
    ...result(
      askPointGeometry({
        id,
        border,
        anchor: at(spec.anchor),
        category: def.category,
        variant: VARIANT_OF[def.category] ?? "radar",
      }),
      false,
    ),
    description: ref("game.questions.preview.askOnly"),
  });
  try {
    const kind = def.computation?.kind;
    if (kind === "radar") {
      const radius = radiusOf(def, spec, units);
      if (radius === undefined) return askOnly();
      const answered = side === "yes" || side === "no";
      return {
        ...result(
          radarGeometry({
            id,
            border,
            anchor: at(spec.anchor),
            radiusM: metresOf(radius),
            answer: side === "no" ? "no" : "yes",
          }),
          answered,
        ),
        description: answered
          ? ref("game.questions.preview.result")
          : ref("game.questions.preview.radar", { radius }),
      };
    }
    if (kind === "thermometer") {
      const target = distanceOf(def, units);
      if (spec.start === undefined) {
        // Being started: the start pin and how far to travel from it.
        if (target === undefined) return askOnly();
        const ring = radarGeometry({
          id,
          border,
          anchor: at(spec.anchor),
          radiusM: metresOf(target),
          answer: "yes",
        });
        return {
          ...result(
            {
              ...ring,
              variant: "thermometer",
              category: "thermometer",
              regions: [],
            },
            false,
          ),
          description: ref("game.questions.preview.thermometerStart", {
            distance: target,
          }),
        };
      }
      const answered = side === "hotter" || side === "colder";
      return {
        ...result(
          thermometerGeometry({
            id,
            border,
            start: at(spec.start),
            end: at(spec.anchor),
            answer: side === "colder" ? "colder" : "hotter",
          }),
          answered,
        ),
        description: answered
          ? ref("game.questions.preview.result")
          : ref("game.questions.preview.thermometer"),
      };
    }
    if (kind === "matching_nearest") {
      const sites = sitesNear(index, layerOf(def), spec.anchor, SITES);
      if (sites.length < 2) return askOnly();
      const answered = side === "yes" || side === "no";
      return {
        ...result(
          voronoiGeometry({
            id,
            border,
            anchor: at(spec.anchor),
            sites,
            answer: side === "no" ? "no" : "yes",
          }),
          answered,
        ),
        description: answered
          ? ref("game.questions.preview.result")
          : ref("game.questions.preview.matching"),
      };
    }
    if (kind === "measuring_distance") {
      const sites = sitesNear(index, layerOf(def), spec.anchor, SITES);
      if (sites.length === 0) return askOnly();
      const answered = side === "closer" || side === "further";
      return {
        ...result(
          measuringGeometry({
            id,
            border,
            anchor: at(spec.anchor),
            sites,
            answer: side === "further" ? "further" : "closer",
          }),
          answered,
        ),
        description: answered
          ? ref("game.questions.preview.result")
          : ref("game.questions.preview.measuring"),
      };
    }
    if (kind === "tentacle") {
      const radius = radiusOf(def, spec, units);
      if (radius === undefined) return askOnly();
      const radiusM = metresOf(radius);
      const options = sitesWithin(index, layerOf(def), spec.anchor, radiusM);
      if (options.length === 0) return askOnly();
      const answered = side === "place" || side === "not_within_reach";
      return {
        ...result(
          tentacleGeometry({
            id,
            border,
            anchor: at(spec.anchor),
            radiusM,
            options,
            answer: spec.answer?.kind === "place"
              ? spec.answer.featureId
              : null,
          }),
          answered,
        ),
        description: answered
          ? ref("game.questions.preview.result")
          : ref("game.questions.preview.tentacle", { radius }),
      };
    }
    return askOnly();
  } catch (error) {
    // A shape that cannot be built: the ask point still says where.
    console.warn(error);
    return askOnly();
  }
}

/** The game border of a scene, as one multipolygon. */
export function borderOf(scene: MapScene): MultiPoly {
  return scene.border.features.flatMap((f) =>
    f.geometry.coordinates as unknown as MultiPoly
  );
}

/** The game's map, as the Map tab's controller holds it. */
export interface SceneSource {
  snapshot():
    | { readonly kind: "loading" | "unavailable" }
    | {
      readonly kind: "ready";
      readonly scene: MapScene;
      readonly basemap: BasemapSource | null;
    };
  onChange(listener: () => void): () => void;
}

export interface LoadedScene {
  readonly scene: MapScene;
  readonly basemap: BasemapSource | null;
  readonly border: MultiPoly;
}

/**
 * Follows `source` until its scene is there, then calls `onScene` once. The
 * scene is built once for a game: nothing after that is worth following.
 */
export function awaitScene(
  source: SceneSource | undefined,
  onScene: (scene: LoadedScene) => void,
): () => void {
  if (source === undefined) return () => {};
  let done = false;
  const look = () => {
    if (done) return;
    const s = source.snapshot();
    if (s.kind !== "ready") return;
    done = true;
    onScene({ scene: s.scene, basemap: s.basemap, border: borderOf(s.scene) });
  };
  const off = source.onChange(look);
  look();
  return () => {
    done = true;
    off();
  };
}
