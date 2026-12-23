import type { PointCategoryKey } from "@jetlag/geo/format";

export type PresetName = "small" | "japan";

export type Preset = {
  name: PresetName;
  centerLon: number;
  centerLat: number;
  /** Half extent of the border's bounding box, km. */
  halfKm: readonly [x: number, y: number];
  stationCount: number;
  tz: string;
  script: "latin" | "kanji";
  clusters: number;
  /** Std dev of a cluster, km. */
  clusterSigmaKm: readonly [min: number, max: number];
  /** Share of points placed uniformly instead of in clusters. */
  uniformShare: number;
  exclusions: number;
  /** Grid cells per axis for division levels 1..4. 0 = level not applicable. */
  divisionGrid: readonly [number, number, number, number];
  /** Share of the bbox the 4th division level covers, 0..1. */
  level4Coverage: number;
  /** Line chain length range, stations. */
  chainLength: readonly [min: number, max: number];
  /** Hop limit between consecutive stations of a line, km. */
  hopKm: number;
  metroLines: number;
  hsrLines: number;
  waterBodies: number;
  /** Features per point category. rail_station / any_transit_stop are multiples of stationCount. */
  poiCounts: Record<
    Exclude<PointCategoryKey, "rail_station" | "any_transit_stop">,
    number
  >;
  railStationShare: number;
  anyStopShare: number;
  recommendedSize: "S" | "M" | "L";
  basemapMaxZoom: number;
};

export const PRESETS: Record<PresetName, Preset> = {
  // About 80 stations over ~150 km2 (02 §2.6, size S).
  small: {
    name: "small",
    centerLon: 8.54,
    centerLat: 47.37,
    halfKm: [7.8, 7.8],
    stationCount: 80,
    tz: "Europe/Zurich",
    script: "latin",
    clusters: 3,
    clusterSigmaKm: [1.2, 2.2],
    uniformShare: 0.15,
    exclusions: 1,
    divisionGrid: [2, 3, 6, 0],
    level4Coverage: 0,
    chainLength: [4, 10],
    hopKm: 2.5,
    metroLines: 1,
    hsrLines: 0,
    waterBodies: 2,
    poiCounts: {
      commercial_airport: 0,
      mountain: 3,
      park: 14,
      amusement_park: 1,
      zoo: 1,
      aquarium: 0,
      golf_course: 2,
      museum: 9,
      movie_theater: 5,
      hospital: 4,
      library: 6,
      foreign_consulate: 3,
      post_office: 12,
      bridge: 8,
    },
    railStationShare: 0.6,
    anyStopShare: 1.3,
    recommendedSize: "S",
    basemapMaxZoom: 15,
  },
  // About 8,500 stations over ~380,000 km2 (02 §2.6, Japan-scale L).
  japan: {
    name: "japan",
    centerLon: 137.0,
    centerLat: 36.0,
    halfKm: [450, 350],
    stationCount: 8500,
    tz: "Asia/Tokyo",
    script: "kanji",
    clusters: 60,
    clusterSigmaKm: [8, 28],
    uniformShare: 0.12,
    exclusions: 3,
    divisionGrid: [7, 14, 40, 24],
    level4Coverage: 0.7,
    chainLength: [6, 24],
    hopKm: 14,
    metroLines: 6,
    hsrLines: 2,
    waterBodies: 25,
    poiCounts: {
      commercial_airport: 90,
      mountain: 1500,
      park: 3500,
      amusement_park: 150,
      zoo: 120,
      aquarium: 100,
      golf_course: 1200,
      museum: 2500,
      movie_theater: 600,
      hospital: 2000,
      library: 1800,
      foreign_consulate: 120,
      post_office: 4000,
      bridge: 3000,
    },
    railStationShare: 0.7,
    anyStopShare: 1.4,
    recommendedSize: "L",
    basemapMaxZoom: 13,
  },
};
