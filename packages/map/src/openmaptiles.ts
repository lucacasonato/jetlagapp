// The basemap on a hosted provider's tiles (02 §2.2 "Basemap fallback"):
// OpenFreeMap serves the OpenMapTiles schema, not the Protomaps one, so its
// layers get their own short style here, in the same Protomaps flavour as
// our own basemap (`palette.ts`). It is the map the editor draws before a
// draft has a build: land, water, parks, roads, rail, borders and place
// names, no POIs, no shields, no house numbers.
//
// Schema: https://openmaptiles.org/schema/ (source layers `water`,
// `waterway`, `landcover`, `landuse`, `park`, `building`, `transportation`,
// `boundary`, `place`, `water_name`, `transportation_name`).

import type { ExpressionSpecification, LayerSpecification } from "maplibre-gl";
import type { Flavor } from "@protomaps/basemaps";

export interface OpenMapTilesFonts {
  readonly regular: readonly string[];
  readonly medium: readonly string[];
  readonly italic: readonly string[];
}

/** The name in the label language, else the local name. */
function nameIn(lang: string): ExpressionSpecification {
  return ["coalesce", ["get", `name:${lang}`], ["get", "name"]];
}

const zoomed = (
  stops: readonly (readonly [number, number])[],
): ExpressionSpecification =>
  [
    "interpolate",
    ["exponential", 1.4],
    ["zoom"],
    ...stops.flat(),
  ] as unknown as ExpressionSpecification;

const ROAD_CLASSES = {
  highway: ["motorway", "trunk"],
  major: ["primary", "secondary", "tertiary"],
  minor: ["minor", "service"],
} as const;

function roads(
  source: string,
  flavor: Flavor,
): LayerSpecification[] {
  const kinds = [
    {
      id: "minor",
      classes: ROAD_CLASSES.minor,
      minzoom: 12,
      fill: flavor.minor_a,
      casing: flavor.minor_casing,
      width: [[12, 0.5], [14, 2], [18, 12]] as const,
    },
    {
      id: "major",
      classes: ROAD_CLASSES.major,
      minzoom: 7,
      fill: flavor.major,
      casing: flavor.major_casing_late,
      width: [[7, 0.4], [10, 1], [14, 4], [18, 18]] as const,
    },
    {
      id: "highway",
      classes: ROAD_CLASSES.highway,
      minzoom: 4,
      fill: flavor.highway,
      casing: flavor.highway_casing_late,
      width: [[4, 0.4], [8, 1], [12, 3], [18, 20]] as const,
    },
  ];
  const layers: LayerSpecification[] = [];
  for (const kind of kinds) {
    const filter: ExpressionSpecification = [
      "all",
      ["in", ["get", "class"], ["literal", [...kind.classes]]],
      ["!=", ["get", "brunnel"], "tunnel"],
    ];
    layers.push({
      id: `omt_roads_${kind.id}_casing`,
      type: "line",
      source,
      "source-layer": "transportation",
      minzoom: Math.max(kind.minzoom, 10),
      filter,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": kind.casing,
        "line-gap-width": zoomed(kind.width),
        "line-width": zoomed([[10, 0.5], [16, 1.5]]),
      },
    });
    layers.push({
      id: `omt_roads_${kind.id}`,
      type: "line",
      source,
      "source-layer": "transportation",
      minzoom: kind.minzoom,
      filter,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": kind.fill, "line-width": zoomed(kind.width) },
    });
  }
  return layers;
}

/** The OpenMapTiles layers in the flavour of our basemap. */
export function openMapTilesLayers(
  source: string,
  flavor: Flavor,
  options: { readonly lang: string; readonly fonts: OpenMapTilesFonts },
): LayerSpecification[] {
  const name = nameIn(options.lang);
  const { fonts } = options;
  return [
    {
      id: "background",
      type: "background",
      paint: { "background-color": flavor.background },
    },
    {
      id: "omt_landcover",
      type: "fill",
      source,
      "source-layer": "landcover",
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "wood",
          flavor.wood_a,
          "grass",
          flavor.park_a,
          "ice",
          flavor.glacier,
          "sand",
          flavor.sand,
          "wetland",
          flavor.scrub_a,
          "rock",
          flavor.scrub_b,
          flavor.earth,
        ],
        "fill-opacity": zoomed([[0, 0.6], [10, 1]]),
      },
      filter: ["!=", ["get", "class"], "farmland"],
    },
    {
      id: "omt_landuse",
      type: "fill",
      source,
      "source-layer": "landuse",
      minzoom: 9,
      filter: [
        "in",
        ["get", "class"],
        [
          "literal",
          [
            "hospital",
            "school",
            "university",
            "college",
            "industrial",
            "military",
            "cemetery",
            "stadium",
            "pitch",
          ],
        ],
      ],
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "hospital",
          flavor.hospital,
          ["school", "university", "college"],
          flavor.school,
          "industrial",
          flavor.industrial,
          "military",
          flavor.military,
          flavor.park_b,
        ],
      },
    },
    {
      id: "omt_park",
      type: "fill",
      source,
      "source-layer": "park",
      paint: { "fill-color": flavor.park_a },
    },
    {
      id: "omt_water",
      type: "fill",
      source,
      "source-layer": "water",
      filter: ["!=", ["get", "brunnel"], "tunnel"],
      paint: { "fill-color": flavor.water },
    },
    {
      id: "omt_waterway",
      type: "line",
      source,
      "source-layer": "waterway",
      minzoom: 8,
      filter: ["!=", ["get", "brunnel"], "tunnel"],
      paint: {
        "line-color": flavor.water,
        "line-width": zoomed([[8, 0.5], [14, 2], [18, 6]]),
      },
    },
    {
      id: "omt_buildings",
      type: "fill",
      source,
      "source-layer": "building",
      minzoom: 14,
      paint: { "fill-color": flavor.buildings, "fill-opacity": 0.6 },
    },
    ...roads(source, flavor),
    {
      id: "omt_rail",
      type: "line",
      source,
      "source-layer": "transportation",
      minzoom: 10,
      filter: [
        "all",
        ["==", ["get", "class"], "rail"],
        ["!=", ["get", "brunnel"], "tunnel"],
      ],
      paint: {
        "line-color": flavor.railway,
        "line-width": zoomed([[10, 0.5], [16, 2]]),
        "line-dasharray": [0.3, 0.75],
      },
    },
    {
      id: "omt_boundaries_region",
      type: "line",
      source,
      "source-layer": "boundary",
      minzoom: 4,
      filter: [
        "all",
        ["==", ["get", "admin_level"], 4],
        ["!=", ["get", "maritime"], 1],
      ],
      paint: {
        "line-color": flavor.boundaries,
        "line-width": zoomed([[4, 0.5], [10, 1]]),
        "line-dasharray": [2, 2],
      },
    },
    {
      id: "omt_boundaries_country",
      type: "line",
      source,
      "source-layer": "boundary",
      filter: [
        "all",
        ["==", ["get", "admin_level"], 2],
        ["!=", ["get", "maritime"], 1],
      ],
      paint: {
        "line-color": flavor.boundaries,
        "line-width": zoomed([[0, 0.6], [6, 1.2], [12, 2]]),
      },
    },
    {
      id: "omt_water_label",
      type: "symbol",
      source,
      "source-layer": "water_name",
      filter: ["==", ["geometry-type"], "Point"],
      layout: {
        "text-field": name,
        "text-font": [...fonts.italic],
        "text-size": zoomed([[0, 10], [10, 13]]),
        "text-max-width": 8,
      },
      paint: {
        "text-color": flavor.ocean_label,
        "text-halo-color": flavor.background,
        "text-halo-width": 1,
      },
    },
    {
      id: "omt_roads_label",
      type: "symbol",
      source,
      "source-layer": "transportation_name",
      minzoom: 13,
      filter: [
        "in",
        ["get", "class"],
        ["literal", [...ROAD_CLASSES.highway, ...ROAD_CLASSES.major]],
      ],
      layout: {
        "symbol-placement": "line",
        "text-field": name,
        "text-font": [...fonts.regular],
        "text-size": 12,
      },
      paint: {
        "text-color": flavor.roads_label_major,
        "text-halo-color": flavor.roads_label_major_halo,
        "text-halo-width": 1.5,
      },
    },
    {
      id: "omt_places_subplace",
      type: "symbol",
      source,
      "source-layer": "place",
      minzoom: 11,
      filter: [
        "in",
        ["get", "class"],
        ["literal", [
          "village",
          "hamlet",
          "suburb",
          "quarter",
          "neighbourhood",
        ]],
      ],
      layout: {
        "text-field": name,
        "text-font": [...fonts.regular],
        "text-size": zoomed([[11, 11], [16, 14]]),
        "text-max-width": 7,
      },
      paint: {
        "text-color": flavor.subplace_label,
        "text-halo-color": flavor.subplace_label_halo,
        "text-halo-width": 1.5,
      },
    },
    {
      id: "omt_places_locality",
      type: "symbol",
      source,
      "source-layer": "place",
      minzoom: 4,
      filter: ["in", ["get", "class"], ["literal", ["city", "town"]]],
      layout: {
        "text-field": name,
        "text-font": [...fonts.medium],
        "text-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          4,
          ["case", ["==", ["get", "class"], "city"], 11, 9],
          12,
          ["case", ["==", ["get", "class"], "city"], 18, 14],
        ],
        "text-max-width": 7,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      },
      paint: {
        "text-color": flavor.city_label,
        "text-halo-color": flavor.city_label_halo,
        "text-halo-width": 1.5,
      },
    },
    {
      id: "omt_places_region",
      type: "symbol",
      source,
      "source-layer": "place",
      minzoom: 4,
      maxzoom: 9,
      filter: ["==", ["get", "class"], "state"],
      layout: {
        "text-field": name,
        "text-font": [...fonts.regular],
        "text-size": 11,
        "text-transform": "uppercase",
        "text-letter-spacing": 0.08,
        "text-max-width": 8,
      },
      paint: {
        "text-color": flavor.state_label,
        "text-halo-color": flavor.state_label_halo,
        "text-halo-width": 1,
      },
    },
    {
      id: "omt_places_country",
      type: "symbol",
      source,
      "source-layer": "place",
      maxzoom: 9,
      filter: ["==", ["get", "class"], "country"],
      layout: {
        "text-field": name,
        "text-font": [...fonts.medium],
        "text-size": zoomed([[2, 11], [6, 16]]),
        "text-max-width": 8,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      },
      paint: {
        "text-color": flavor.country_label,
        "text-halo-color": flavor.background,
        "text-halo-width": 1,
      },
    },
  ];
}
