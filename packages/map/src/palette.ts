// The map's colours for one theme, read from the design tokens (04 §2.2.7).
// The style and the marker images are built from this and from nothing else.

import { themes } from "@jetlag/tokens";
import type { Flavor } from "@protomaps/basemaps";
import { mix } from "./colour.ts";

export type MapTheme = "light" | "dark" | "sunlight";

export type MapPalette = (typeof themes)["light"]["map"];

export function mapPalette(theme: MapTheme): MapPalette {
  return themes[theme].map;
}

/** Font names the basemap labels ask for. The surface draws them from CSS. */
export interface MapFonts {
  readonly regular: string;
  readonly medium: string;
  readonly italic: string;
}

/**
 * The Protomaps flavour for a theme. The basemap has about a hundred colours;
 * all of them are mixes of the fourteen `map.base` tokens, so a theme change
 * is a token change.
 */
export function basemapFlavor(theme: MapTheme, fonts: MapFonts): Flavor {
  const b = mapPalette(theme).base;
  const land = b.land;
  const green = (t: number) => mix(land, b.green, t);
  const urban = (t: number) => mix(land, b.urban, t);
  const water = b.water;
  const casing = (t: number) => mix(b.road, b.roadCasing, t);
  return {
    background: land,
    earth: land,
    park_a: green(0.7),
    park_b: green(0.9),
    hospital: urban(0.7),
    industrial: urban(0.5),
    school: urban(0.6),
    wood_a: green(0.6),
    wood_b: green(0.85),
    pedestrian: mix(land, b.road, 0.6),
    scrub_a: green(0.4),
    scrub_b: green(0.55),
    glacier: mix(land, b.road, 0.5),
    sand: urban(0.4),
    beach: urban(0.3),
    aerodrome: urban(0.4),
    runway: b.road,
    water,
    zoo: green(0.5),
    military: urban(0.5),

    tunnel_other_casing: casing(0.4),
    tunnel_minor_casing: casing(0.4),
    tunnel_link_casing: casing(0.4),
    tunnel_major_casing: casing(0.4),
    tunnel_highway_casing: casing(0.4),
    tunnel_other: mix(land, b.road, 0.6),
    tunnel_minor: mix(land, b.road, 0.6),
    tunnel_link: mix(land, b.road, 0.6),
    tunnel_major: mix(land, b.roadMajor, 0.6),
    tunnel_highway: mix(land, b.roadMajor, 0.6),

    pier: urban(0.6),
    buildings: b.building,

    minor_service_casing: casing(0.6),
    minor_casing: b.roadCasing,
    link_casing: b.roadCasing,
    major_casing_late: b.roadCasing,
    highway_casing_late: b.roadCasing,
    other: b.road,
    minor_service: b.road,
    minor_a: b.road,
    minor_b: b.road,
    link: b.roadMajor,
    major_casing_early: b.roadCasing,
    major: b.roadMajor,
    highway_casing_early: b.roadCasing,
    highway: b.roadMajor,

    railway: b.rail,
    boundaries: b.boundary,

    bridges_other_casing: b.roadCasing,
    bridges_minor_casing: b.roadCasing,
    bridges_link_casing: b.roadCasing,
    bridges_major_casing: b.roadCasing,
    bridges_highway_casing: b.roadCasing,
    bridges_other: b.road,
    bridges_minor: b.road,
    bridges_link: b.roadMajor,
    bridges_major: b.roadMajor,
    bridges_highway: b.roadMajor,

    roads_label_minor: mix(b.label.text, land, 0.2),
    roads_label_minor_halo: b.label.halo,
    roads_label_major: b.label.text,
    roads_label_major_halo: b.label.halo,
    ocean_label: b.label.water,
    subplace_label: mix(b.label.text, land, 0.15),
    subplace_label_halo: b.label.halo,
    city_label: b.label.text,
    city_label_halo: b.label.halo,
    state_label: mix(b.label.text, land, 0.3),
    state_label_halo: b.label.halo,
    country_label: mix(b.label.text, land, 0.3),

    address_label: mix(b.label.text, land, 0.4),
    address_label_halo: b.label.halo,

    regular: fonts.regular,
    bold: fonts.medium,
    italic: fonts.italic,
  };
}
