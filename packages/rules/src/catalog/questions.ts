// Question catalog (01 §4.1-4.5). Data only: IDs, numbers, enums and
// durations. All visible text lives in content files (01 §0.6, V2-6) under
// keys derived from these IDs.
import {
  PHOTO_QUESTION_DEADLINE,
  STANDARD_QUESTION_DEADLINE,
} from "../constants.ts";
import {
  type DurationBySize,
  ft,
  type ImperialLength,
  km,
  kmh,
  m,
  mi,
  mph,
  type PairedLength,
  type PairedSpeed,
  type Size,
} from "../units.ts";
import { MAP_LAYER_IDS, type MapLayerId } from "./map-layers.ts";

export type QuestionCategory =
  | "matching"
  | "measuring"
  | "radar"
  | "thermometer"
  | "photo"
  | "tentacle";

export type QuestionGroup =
  | "transit"
  | "admin"
  | "borders"
  | "natural"
  | "places_of_interest"
  | "public_utilities";

/** Stable forever. `<category>.<slug>`; also the content key stem. */
export type QuestionDefId = string;

export type AnswerKind =
  | "yes"
  | "no"
  | "closer"
  | "further"
  | "hotter"
  | "colder"
  | "photo"
  | "place"
  | "not_within_reach"
  | "null"
  | "cannot_answer";

export { MAP_LAYER_IDS };
export type { MapLayerId };

/**
 * A distance printed for a photo spec. The metric member is null only where
 * the printed materials give no metric value.
 */
export type QuestionMeasure =
  | PairedLength
  | { readonly imperial: ImperialLength; readonly metric: null };

/**
 * A number printed in a question's specification, for content to use as a
 * message argument.
 */
export type QuestionValue = number | PairedLength | PairedSpeed;

/** Cards the hider draws and keeps for one answered question. */
export type QuestionReward = {
  readonly draw: number;
  readonly keep: number;
};

export interface CategoryDef {
  readonly id: QuestionCategory;
  readonly reward: QuestionReward;
  /** Reward while Overflowing Chalice is active. */
  readonly chaliceReward: QuestionReward;
  readonly deadline: DurationBySize;
  readonly answerKinds: readonly AnswerKind[];
  readonly sizes: readonly Size[];
  /** Default Spotty Memory die face. Seekers may reassign before the first roll. */
  readonly dieFace: number;
}

export type ComputationSpec =
  | { readonly kind: "radar" }
  | { readonly kind: "thermometer" }
  | { readonly kind: "matching_nearest"; readonly layer: MapLayerId }
  | {
    readonly kind: "matching_containing";
    readonly layer: MapLayerId;
    readonly enclosedCountsAsMatch?: boolean;
  }
  | { readonly kind: "matching_station_name_length" }
  | { readonly kind: "matching_transit_line" }
  | { readonly kind: "matching_street" }
  | { readonly kind: "measuring_distance"; readonly layer: MapLayerId }
  | { readonly kind: "measuring_elevation" }
  | { readonly kind: "tentacle"; readonly layer: MapLayerId };

export type QuestionPrecondition =
  | { readonly kind: "seekers_on_moving_transit"; readonly check: "classifier" }
  | { readonly kind: "size_in"; readonly sizes: readonly Size[] }
  | { readonly kind: "map_layers_available" };

export type SeekerInputSpec =
  | { readonly kind: "ask_fix"; readonly required: true }
  | { readonly kind: "thermometer_pins" }
  | { readonly kind: "custom_distance" }
  | { readonly kind: "riding_route_pattern" };

export interface QuestionDef {
  readonly id: QuestionDefId;
  readonly category: QuestionCategory;
  readonly group?: QuestionGroup;
  /** Game sizes the question is available in. */
  readonly sizes: readonly Size[];
  /** Radar, thermometer and tentacle distance, as printed per unit system. */
  readonly param?: PairedLength | { readonly kind: "custom" };
  readonly answerKinds: readonly AnswerKind[];
  readonly answerSource: "computed" | "human";
  /** Present iff `answerSource` is "computed". */
  readonly computation?: ComputationSpec;
  readonly requiredLayers: readonly MapLayerId[];
  readonly preconditions: readonly QuestionPrecondition[];
  readonly seekerInputs: readonly SeekerInputSpec[];
  /**
   * Lengths named in the question's specification (photo questions), for
   * content to use as message arguments.
   */
  readonly measures?: readonly QuestionMeasure[];
  /**
   * Other numbers the specification prints (a speed, a zoom factor), by the
   * name of the message argument. Not `param`, the question's own distance.
   */
  readonly params?: Readonly<Record<string, QuestionValue>>;
}

const ALL: readonly Size[] = ["S", "M", "L"];
const M_UP: readonly Size[] = ["M", "L"];
const L_ONLY: readonly Size[] = ["L"];

export const CATEGORIES: readonly CategoryDef[] = [
  {
    id: "matching",
    reward: { draw: 3, keep: 1 },
    chaliceReward: { draw: 4, keep: 1 },
    deadline: STANDARD_QUESTION_DEADLINE,
    answerKinds: ["yes", "no", "null"],
    sizes: ALL,
    dieFace: 1,
  },
  {
    id: "measuring",
    reward: { draw: 3, keep: 1 },
    chaliceReward: { draw: 4, keep: 1 },
    deadline: STANDARD_QUESTION_DEADLINE,
    answerKinds: ["closer", "further", "null"],
    sizes: ALL,
    dieFace: 2,
  },
  {
    id: "radar",
    reward: { draw: 2, keep: 1 },
    chaliceReward: { draw: 3, keep: 1 },
    deadline: STANDARD_QUESTION_DEADLINE,
    answerKinds: ["yes", "no"],
    sizes: ALL,
    dieFace: 3,
  },
  {
    id: "thermometer",
    reward: { draw: 2, keep: 1 },
    chaliceReward: { draw: 3, keep: 1 },
    deadline: STANDARD_QUESTION_DEADLINE,
    answerKinds: ["hotter", "colder"],
    sizes: ALL,
    dieFace: 4,
  },
  {
    id: "photo",
    reward: { draw: 1, keep: 1 },
    chaliceReward: { draw: 2, keep: 1 },
    deadline: PHOTO_QUESTION_DEADLINE,
    answerKinds: ["photo", "cannot_answer"],
    sizes: ALL,
    dieFace: 5,
  },
  {
    id: "tentacle",
    reward: { draw: 4, keep: 2 },
    chaliceReward: { draw: 5, keep: 2 },
    deadline: STANDARD_QUESTION_DEADLINE,
    answerKinds: ["place", "not_within_reach", "null"],
    sizes: M_UP,
    dieFace: 6,
  },
];

const CATEGORY_BY_ID: ReadonlyMap<QuestionCategory, CategoryDef> = new Map(
  CATEGORIES.map((c) => [c.id, c]),
);

export function getCategory(id: QuestionCategory): CategoryDef {
  const def = CATEGORY_BY_ID.get(id);
  if (def === undefined) throw new RangeError(`unknown category: ${id}`);
  return def;
}

// Layers used by the questions below.
const L = {
  airport: "commercial_airport",
  park: "park",
  amusementPark: "amusement_park",
  zoo: "zoo",
  aquarium: "aquarium",
  golfCourse: "golf_course",
  museum: "museum",
  movieTheater: "movie_theater",
  hospital: "hospital",
  library: "library",
  consulate: "foreign_consulate",
  mountain: "mountain",
  landmass: "landmass",
  admin1: "admin_division_1",
  admin2: "admin_division_2",
  admin3: "admin_division_3",
  admin4: "admin_division_4",
  borderInternational: "international_border",
  borderAdmin1: "admin_border_1",
  borderAdmin2: "admin_border_2",
  coastline: "coastline",
  waterNamed: "body_of_water",
  dem: "elevation",
  railStations: "rail_station",
  highSpeedLines: "high_speed_line",
  metroLines: "metro_line",
  stopPatterns: "patterns",
  streets: "street",
} as const satisfies Record<string, MapLayerId>;

const ASK_FIX: SeekerInputSpec = { kind: "ask_fix", required: true };
const LAYERS_AVAILABLE: QuestionPrecondition = { kind: "map_layers_available" };

type Extra = {
  group?: QuestionGroup;
  sizes?: readonly Size[];
  param?: PairedLength | { readonly kind: "custom" };
  computation?: ComputationSpec;
  requiredLayers?: readonly MapLayerId[];
  preconditions?: readonly QuestionPrecondition[];
  seekerInputs?: readonly SeekerInputSpec[];
  measures?: readonly QuestionMeasure[];
  params?: Readonly<Record<string, QuestionValue>>;
};

function question(
  category: QuestionCategory,
  slug: string,
  extra: Extra = {},
): QuestionDef {
  const cat = getCategory(category);
  const requiredLayers = extra.requiredLayers ?? [];
  const preconditions = [
    ...(requiredLayers.length > 0 ? [LAYERS_AVAILABLE] : []),
    ...(extra.preconditions ?? []),
  ];
  return {
    id: `${category}.${slug}`,
    category,
    ...(extra.group === undefined ? {} : { group: extra.group }),
    sizes: extra.sizes ?? cat.sizes,
    ...(extra.param === undefined ? {} : { param: extra.param }),
    answerKinds: cat.answerKinds,
    answerSource: category === "photo" ? "human" : "computed",
    ...(extra.computation === undefined
      ? {}
      : { computation: extra.computation }),
    requiredLayers,
    preconditions,
    seekerInputs: extra.seekerInputs ?? [ASK_FIX],
    ...(extra.measures === undefined ? {} : { measures: extra.measures }),
    ...(extra.params === undefined ? {} : { params: extra.params }),
  };
}

const nearest = (slug: string, group: QuestionGroup, layer: MapLayerId) =>
  question("matching", slug, {
    group,
    computation: { kind: "matching_nearest", layer },
    requiredLayers: [layer],
  });

const containing = (
  slug: string,
  group: QuestionGroup,
  layer: MapLayerId,
  enclosedCountsAsMatch?: boolean,
) =>
  question("matching", slug, {
    group,
    computation: {
      kind: "matching_containing",
      layer,
      ...(enclosedCountsAsMatch === undefined ? {} : { enclosedCountsAsMatch }),
    },
    requiredLayers: [layer],
  });

const distanceTo = (
  slug: string,
  group: QuestionGroup,
  layer: MapLayerId,
  params?: Readonly<Record<string, QuestionValue>>,
) =>
  question("measuring", slug, {
    group,
    computation: { kind: "measuring_distance", layer },
    requiredLayers: [layer],
    ...(params === undefined ? {} : { params }),
  });

const radar = (slug: string, param: PairedLength) =>
  question("radar", slug, { param, computation: { kind: "radar" } });

const thermometer = (
  slug: string,
  param: PairedLength,
  sizes: readonly Size[],
) =>
  question("thermometer", slug, {
    sizes,
    param,
    computation: { kind: "thermometer" },
    seekerInputs: [ASK_FIX, { kind: "thermometer_pins" }],
  });

const photo = (
  slug: string,
  sizes: readonly Size[],
  measures?: readonly QuestionMeasure[],
  params?: Readonly<Record<string, QuestionValue>>,
) =>
  question("photo", slug, {
    sizes,
    ...(measures ? { measures } : {}),
    ...(params ? { params } : {}),
  });

const tentacle = (
  slug: string,
  layer: MapLayerId,
  param: PairedLength,
  sizes: readonly Size[],
) =>
  question("tentacle", slug, {
    sizes,
    param,
    computation: { kind: "tentacle", layer },
    requiredLayers: [layer],
  });

const matching: readonly QuestionDef[] = [
  nearest("commercial_airport", "transit", L.airport),
  question("matching", "transit_line", {
    group: "transit",
    computation: { kind: "matching_transit_line" },
    requiredLayers: [L.stopPatterns],
    preconditions: [{ kind: "seekers_on_moving_transit", check: "classifier" }],
    seekerInputs: [ASK_FIX, { kind: "riding_route_pattern" }],
  }),
  question("matching", "station_name_length", {
    group: "transit",
    computation: { kind: "matching_station_name_length" },
    requiredLayers: [L.railStations],
  }),
  question("matching", "street_or_path", {
    group: "transit",
    computation: { kind: "matching_street" },
    requiredLayers: [L.streets],
  }),
  containing("admin_1", "admin", L.admin1),
  containing("admin_2", "admin", L.admin2),
  containing("admin_3", "admin", L.admin3),
  containing("admin_4", "admin", L.admin4),
  nearest("mountain", "natural", L.mountain),
  containing("landmass", "natural", L.landmass, true),
  nearest("park", "natural", L.park),
  nearest("amusement_park", "places_of_interest", L.amusementPark),
  nearest("zoo", "places_of_interest", L.zoo),
  nearest("aquarium", "places_of_interest", L.aquarium),
  nearest("golf_course", "places_of_interest", L.golfCourse),
  nearest("museum", "places_of_interest", L.museum),
  nearest("movie_theater", "places_of_interest", L.movieTheater),
  nearest("hospital", "public_utilities", L.hospital),
  nearest("library", "public_utilities", L.library),
  nearest("foreign_consulate", "public_utilities", L.consulate),
];

// The EU definition of high-speed rail the rules recommend: 155 mph / 250 km/h
// on lines built for it, about 124 mph / 200 km/h on upgraded lines.
const HIGH_SPEED_NEW_LINE: PairedSpeed = {
  imperial: mph(155),
  metric: kmh(250),
};
const HIGH_SPEED_UPGRADED_LINE: PairedSpeed = {
  imperial: mph(124),
  metric: kmh(200),
};
// A body of water that joins the ocean counts as coast if the waterway is never
// narrower than this (1 mi / 1.6 km).
const COASTLINE_CHANNEL_WIDTH: PairedLength = {
  imperial: mi(1),
  metric: km(1.6),
};

const measuring: readonly QuestionDef[] = [
  distanceTo("commercial_airport", "transit", L.airport),
  distanceTo("high_speed_line", "transit", L.highSpeedLines, {
    newLineSpeed: HIGH_SPEED_NEW_LINE,
    upgradedLineSpeed: HIGH_SPEED_UPGRADED_LINE,
  }),
  distanceTo("rail_station", "transit", L.railStations),
  distanceTo("international_border", "borders", L.borderInternational),
  distanceTo("admin_1_border", "borders", L.borderAdmin1),
  distanceTo("admin_2_border", "borders", L.borderAdmin2),
  question("measuring", "sea_level", {
    group: "natural",
    computation: { kind: "measuring_elevation" },
    requiredLayers: [L.dem],
  }),
  distanceTo("body_of_water", "natural", L.waterNamed),
  distanceTo("coastline", "natural", L.coastline, {
    channelWidth: COASTLINE_CHANNEL_WIDTH,
  }),
  distanceTo("mountain", "natural", L.mountain),
  distanceTo("park", "natural", L.park),
  distanceTo("amusement_park", "places_of_interest", L.amusementPark),
  distanceTo("zoo", "places_of_interest", L.zoo),
  distanceTo("aquarium", "places_of_interest", L.aquarium),
  distanceTo("golf_course", "places_of_interest", L.golfCourse),
  distanceTo("museum", "places_of_interest", L.museum),
  distanceTo("movie_theater", "places_of_interest", L.movieTheater),
  distanceTo("hospital", "public_utilities", L.hospital),
  distanceTo("library", "public_utilities", L.library),
  distanceTo("foreign_consulate", "public_utilities", L.consulate),
];

// Paired values are exactly as printed. They are not conversions of each
// other (radar 50 mi is 80 km, thermometer 50 mi is 75 km).
const radars: readonly QuestionDef[] = [
  radar("r1", { imperial: mi(0.25), metric: m(500) }),
  radar("r2", { imperial: mi(0.5), metric: km(1) }),
  radar("r3", { imperial: mi(1), metric: km(2) }),
  radar("r4", { imperial: mi(3), metric: km(5) }),
  radar("r5", { imperial: mi(5), metric: km(10) }),
  radar("r6", { imperial: mi(10), metric: km(15) }),
  radar("r7", { imperial: mi(25), metric: km(40) }),
  radar("r8", { imperial: mi(50), metric: km(80) }),
  radar("r9", { imperial: mi(100), metric: km(160) }),
  question("radar", "choose", {
    param: { kind: "custom" },
    computation: { kind: "radar" },
    seekerInputs: [ASK_FIX, { kind: "custom_distance" }],
  }),
];

const thermometers: readonly QuestionDef[] = [
  thermometer("t1", { imperial: mi(0.5), metric: km(1) }, ALL),
  thermometer("t2", { imperial: mi(3), metric: km(5) }, ALL),
  thermometer("t3", { imperial: mi(10), metric: km(15) }, M_UP),
  thermometer("t4", { imperial: mi(50), metric: km(75) }, L_ONLY),
];

// 5 ft / 2 m: distance from obstructions (park), and the side of the square
// section with three distinct elements (place of worship, train platform).
const FIVE_FT_TWO_M: PairedLength = { imperial: ft(5), metric: m(2) };

// "Max 3x zoom" for the two long-range photos.
const PHOTO_MAX_ZOOM = { maxZoom: 3 } as const;

const photos: readonly QuestionDef[] = [
  photo("building_from_station", ALL),
  photo("widest_street", ALL),
  photo("tree", ALL),
  photo("tallest_in_sightline", ALL),
  photo("you", ALL),
  photo("sky", ALL),
  photo("tallest_building_from_station", M_UP),
  photo("trace_nearest_street", M_UP),
  photo("two_buildings", M_UP),
  photo("restaurant_interior", M_UP),
  photo("park", M_UP, [FIVE_FT_TWO_M]),
  photo("grocery_aisle", M_UP),
  photo("place_of_worship", M_UP, [FIVE_FT_TWO_M]),
  photo("train_platform", M_UP, [FIVE_FT_TWO_M]),
  // TODO(Q-CAT-1): the metric length is not printed in the transcription.
  photo("half_mile_streets", L_ONLY, [{ imperial: mi(0.5), metric: null }]),
  photo("tallest_mountain_from_station", L_ONLY, undefined, PHOTO_MAX_ZOOM),
  photo("biggest_water_in_zone", L_ONLY, undefined, PHOTO_MAX_ZOOM),
  photo("five_buildings", L_ONLY),
];

const NEAR: PairedLength = { imperial: mi(1), metric: km(2) };
const FAR: PairedLength = { imperial: mi(15), metric: km(25) };

const tentacles: readonly QuestionDef[] = [
  tentacle("museums", L.museum, NEAR, M_UP),
  tentacle("libraries", L.library, NEAR, M_UP),
  tentacle("movie_theaters", L.movieTheater, NEAR, M_UP),
  tentacle("hospitals", L.hospital, NEAR, M_UP),
  tentacle("metro_lines", L.metroLines, FAR, L_ONLY),
  tentacle("zoos", L.zoo, FAR, L_ONLY),
  tentacle("aquariums", L.aquarium, FAR, L_ONLY),
  tentacle("amusement_parks", L.amusementPark, FAR, L_ONLY),
];

/** All 80 questions, in category order. */
export const QUESTIONS: readonly QuestionDef[] = [
  ...matching,
  ...measuring,
  ...radars,
  ...thermometers,
  ...photos,
  ...tentacles,
];

const QUESTION_BY_ID: ReadonlyMap<QuestionDefId, QuestionDef> = new Map(
  QUESTIONS.map((q) => [q.id, q]),
);

export function getQuestion(id: QuestionDefId): QuestionDef {
  const def = QUESTION_BY_ID.get(id);
  if (def === undefined) throw new RangeError(`unknown question: ${id}`);
  return def;
}

/** Questions available in a game size: 58 (S), 71 (M), 80 (L). */
export function questionsForSize(size: Size): readonly QuestionDef[] {
  return QUESTIONS.filter((q) => q.sizes.includes(size));
}

/** Answer deadline for a question in a game size. */
export function questionDeadline(
  def: QuestionDef,
  size: Size,
): Temporal.Duration {
  return getCategory(def.category).deadline[size];
}

/**
 * Reward steps for the nth ask of a question in a run (01 §4.5). The
 * category reward repeats once per ask and is never combined: asking
 * matching a second time gives draw 3 keep 1 twice, not draw 6 keep 2.
 * `repetition` is 1 for the first ask.
 */
export function rewardSteps(
  category: QuestionCategory,
  repetition: number,
  options: { readonly chalice?: boolean } = {},
): readonly QuestionReward[] {
  if (!Number.isInteger(repetition) || repetition < 1) {
    throw new RangeError(`repetition must be an integer >= 1: ${repetition}`);
  }
  const def = getCategory(category);
  const step = options.chalice === true ? def.chaliceReward : def.reward;
  return Array.from({ length: repetition }, () => ({ ...step }));
}
