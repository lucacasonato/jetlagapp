// Marker shapes as SVG path data. The GL images (Canvas `Path2D`) and the
// Svelte symbol views (`<path d>`) draw from the same strings, so a marker in
// a legend, a list and on the map is one drawing. Colours are not here: they
// come from the palette.

import type { PointCategoryKey } from "@jetlag/geo/format";

/** Side of the square all shapes are drawn on. */
export const SHAPE_BOX = 32;

function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${
    -2 * r
  } 0z`;
}

/** A pointy-top hexagon (the station emblem, 04 §2.2.7) around the box centre. */
export function hexagon(radius: number): string {
  const c = SHAPE_BOX / 2;
  const h = radius * Math.sqrt(3) / 2;
  const pts: [number, number][] = [
    [c, c - radius],
    [c + h, c - radius / 2],
    [c + h, c + radius / 2],
    [c, c + radius],
    [c - h, c + radius / 2],
    [c - h, c - radius / 2],
  ];
  const f = (n: number) => Math.round(n * 100) / 100;
  return `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z`;
}

/** A disc around the box centre. */
export function disc(radius: number): string {
  return circle(SHAPE_BOX / 2, SHAPE_BOX / 2, radius);
}

/** A rounded square around the box centre: the hider's marker shape. */
export function squircle(half: number, radius: number): string {
  const c = SHAPE_BOX / 2;
  const x0 = c - half;
  const x1 = c + half;
  return `M${x0 + radius} ${x0}H${
    x1 - radius
  }A${radius} ${radius} 0 0 1 ${x1} ${x0 + radius}V${
    x1 - radius
  }A${radius} ${radius} 0 0 1 ${x1 - radius} ${x1}H${
    x0 + radius
  }A${radius} ${radius} 0 0 1 ${x0} ${x1 - radius}V${
    x0 + radius
  }A${radius} ${radius} 0 0 1 ${x0 + radius} ${x0}Z`;
}

/** A five-pointed star around the box centre: where the seekers asked. */
export function star(outer: number, inner: number): string {
  const c = SHAPE_BOX / 2;
  const f = (n: number) => Math.round(n * 100) / 100;
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = Math.PI * i / 5;
    pts.push(`${f(c + Math.sin(a) * r)} ${f(c - Math.cos(a) * r)}`);
  }
  return `M${pts.join("L")}Z`;
}

/** A wedge pointing up from the box centre: the heading cone. */
export function cone(radius: number, halfAngleDeg: number): string {
  const c = SHAPE_BOX / 2;
  const a = halfAngleDeg * Math.PI / 180;
  const dx = Math.sin(a) * radius;
  const dy = Math.cos(a) * radius;
  const f = (n: number) => Math.round(n * 100) / 100;
  return `M${c} ${c}L${f(c - dx)} ${f(c - dy)}A${radius} ${radius} 0 0 1 ${
    f(c + dx)
  } ${f(c - dy)}Z`;
}

/** Side of the square the POI glyphs are drawn on. */
export const GLYPH_BOX = 24;

/** POI glyphs, filled, even-odd. One per category that has a marker. */
export const POI_GLYPHS: Readonly<
  Partial<Record<PointCategoryKey, string>>
> = {
  commercial_airport:
    "M10.5 2.5a1.5 1.5 0 0 1 3 0V9l8.5 5v2.2l-8.5-2.4V19l2.5 1.8V22.5L12 21.5l-4 1v-1.7l2.5-1.8v-5.2L2 16.2V14l8.5-5z",
  mountain: "M1.5 20L9 6l4.2 7.4 2.6-4L22.5 20z",
  park: `M12 1.5l6.2 9h-3.4l4.2 6.5H5l4.2-6.5H5.8zM10.8 17h2.4v5.5h-2.4z`,
  amusement_park:
    "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1 2.1V11H4.1A8 8 0 0 1 11 4.1zm2 0A8 8 0 0 1 19.9 11H13zM4.1 13H11v6.9A8 8 0 0 1 4.1 13zm8.9 0h6.9A8 8 0 0 1 13 19.9z",
  zoo:
    `M12 11.5c-3.3 0-6.2 3-6.2 5.6 0 2.4 2 3.4 3.6 3.4 1 0 1.6-.4 2.6-.4s1.6.4 2.6.4c1.6 0 3.6-1 3.6-3.4 0-2.6-2.9-5.6-6.2-5.6z${
      circle(4.6, 10, 2.2)
    }${circle(8.8, 5.6, 2.4)}${circle(15.2, 5.6, 2.4)}${circle(19.4, 10, 2.2)}`,
  aquarium:
    "M2 12c3.200-5.200 9.600-6 13.400-2.200L21.500 6v12l-6.100-3.800C11.600 18 5.200 17.200 2 12zm5.500-1.200a1.100 1.100 0 1 0 0 2.200 1.100 1.100 0 0 0 0-2.200z",
  golf_course:
    "M11 2.500h2v14.500h-2zM13 2.500l7.500 3.800L13 10zM4 20.500c0-1.900 3.600-3.200 8-3.200s8 1.300 8 3.200v1H4z",
  museum:
    "M12 1.500L1.500 7.500V10h21V7.500zM3.500 11.500h3.600v7H3.500zM10.200 11.500h3.600v7h-3.600zM16.900 11.500h3.600v7h-3.600zM1.500 19.500h21v3h-21z",
  movie_theater: "M1.500 5.500h14v13h-14zM16.500 9.500L22.500 6v12l-6-3.500z",
  hospital: "M9 2.500h6V9h6.500v6H15v6.500H9V15H2.500V9H9z",
  library:
    "M2.500 4.500H11a2 2 0 0 1 1 .6 2 2 0 0 1 1-.6h8.500v15H13a1 1 0 0 0-1 .6 1 1 0 0 0-1-.6H2.500zM11 6.500H4.500v11H11zm2 0v11h6.500v-11z",
  foreign_consulate: "M4.500 2.500h2v19h-2zM6.500 3.500h13v9.500h-13z",
  post_office: "M1.500 5h21v14h-21zM4.500 7.500L12 13l7.500-5.500z",
  bridge:
    "M1.500 18h21v2.500h-21zM3.800 18C3.800 11.500 7.800 8 12 8s8.200 3.500 8.200 10H18C18 12.600 15.200 10.300 12 10.300S6 12.600 6 18z",
};

/** The categories drawn as POI markers. Stations and transit stops are not POIs. */
export const POI_CATEGORY_KEYS: readonly PointCategoryKey[] = [
  "commercial_airport",
  "mountain",
  "park",
  "amusement_park",
  "zoo",
  "aquarium",
  "golf_course",
  "museum",
  "movie_theater",
  "hospital",
  "library",
  "foreign_consulate",
  "post_office",
  "bridge",
];

/** A map pin (rounded head, short point) in the shape box. Anchor: bottom centre. */
export const PIN_PATH =
  "M16 30.500C12 25 5.500 20.500 5.500 13.500a10.500 10.500 0 0 1 21 0C26.500 20.500 20 25 16 30.500z";
