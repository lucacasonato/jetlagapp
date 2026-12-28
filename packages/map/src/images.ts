// Marker images for the GL layers, drawn on a canvas from the palette and the
// shape paths. They are registered with `map.addImage` once per theme.
// Role is a shape as well as a colour: seekers are discs, hiders are rounded
// squares, so the two read apart in greyscale (04 §3.8, DS4).

import { fade, mix, withAlpha } from "./colour.ts";
import { IMAGE_RATIO } from "./layers.ts";
import type { MapPalette } from "./palette.ts";
import { playerIconName, type PlayerRole } from "./players.ts";
import { STATION_STATES, type StationState } from "./scene.ts";
import { ANNOTATION_MARKS, type AnnotationMark } from "./annotations.ts";
import {
  cone,
  disc,
  GLYPH_BOX,
  hexagon,
  PIN_PATH,
  POI_CATEGORY_KEYS,
  POI_GLYPHS,
  SHAPE_BOX,
  squircle,
  star,
} from "./shapes.ts";
import { STALENESS_TIERS, type StalenessTier } from "./staleness.ts";

export interface MapImage {
  readonly name: string;
  readonly image: ImageData;
  readonly stretch?: {
    readonly stretchX: [number, number][];
    readonly stretchY: [number, number][];
    readonly content: [number, number, number, number];
  };
}

function canvas(size: number): [CanvasRenderingContext2D, HTMLCanvasElement] {
  const el = document.createElement("canvas");
  el.width = Math.round(size * IMAGE_RATIO);
  el.height = Math.round(size * IMAGE_RATIO);
  const ctx = el.getContext("2d", { willReadFrequently: true });
  if (ctx === null) throw new Error("2D canvas is not available");
  ctx.scale(IMAGE_RATIO, IMAGE_RATIO);
  return [ctx, el];
}

function capture(el: HTMLCanvasElement): ImageData {
  const ctx = el.getContext("2d")!;
  return ctx.getImageData(0, 0, el.width, el.height);
}

function drawStation(p: MapPalette, state: StationState): MapImage {
  const [ctx, el] = canvas(SHAPE_BOX);
  const s = p.station;
  const fill = (path: string, colour: string) => {
    ctx.fillStyle = colour;
    ctx.fill(new Path2D(path));
  };
  const stroke = (
    path: string,
    colour: string,
    width: number,
    dash: number[] = [],
  ) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.setLineDash(dash);
    ctx.stroke(new Path2D(path));
  };
  const casing = fade(p.base.label.halo, 0.9);
  const big = hexagon(13);
  switch (state) {
    case "default":
      stroke(big, casing, 5);
      fill(big, s.default.fill);
      stroke(big, s.default.ring, 2.25);
      break;
    case "candidate":
      stroke(big, casing, 5);
      fill(big, s.default.fill);
      stroke(big, s.default.ring, 2.25);
      stroke(hexagon(6.5), p.candidate.edge, 1.75);
      break;
    case "eliminated":
      stroke(hexagon(11), fade(casing, 0.8), 4.5);
      stroke(hexagon(11), s.eliminated, 1.75);
      break;
    case "selected": {
      const larger = hexagon(15);
      stroke(larger, casing, 5);
      fill(larger, s.default.ring);
      fill(hexagon(8.5), s.default.fill);
      break;
    }
    case "revealed":
      stroke(big, casing, 5);
      fill(big, s.default.fill);
      stroke(big, p.zone.revealed, 2.5, [3.2, 2.4]);
      break;
    case "timeTrap": {
      stroke(big, casing, 5);
      fill(big, s.timeTrap);
      stroke(big, s.default.ring, 2.25);
      // A stopwatch: ring, crown and one hand.
      const c = SHAPE_BOX / 2;
      ctx.strokeStyle = s.default.ring;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(c, c + 1, 4.4, 0, Math.PI * 2);
      ctx.moveTo(c - 1.6, c - 5.4);
      ctx.lineTo(c + 1.6, c - 5.4);
      ctx.moveTo(c, c + 1);
      ctx.lineTo(c + 2.4, c - 1.4);
      ctx.stroke();
      break;
    }
  }
  return { name: `station:${state}`, image: capture(el) };
}

function drawPlayer(
  p: MapPalette,
  role: PlayerRole,
  tier: StalenessTier,
  self: boolean,
): MapImage {
  const [ctx, el] = canvas(SHAPE_BOX);
  const colours = role === "hider" ? p.player.hider : p.player.seeker;
  const shape = role === "hider" ? squircle(10.5, 4.5) : disc(11);
  const outer = role === "hider" ? squircle(14.5, 7) : disc(14.5);
  const lostInk = mix(p.base.label.text, p.base.land, 0.35);
  ctx.lineJoin = "round";
  if (tier === "lost") {
    // Last known place: hollow, grey, no heading.
    ctx.setLineDash([]);
    ctx.strokeStyle = fade(p.base.label.halo, 0.9);
    ctx.lineWidth = 6;
    ctx.stroke(new Path2D(shape));
    ctx.strokeStyle = lostInk;
    ctx.lineWidth = 2.5;
    ctx.stroke(new Path2D(shape));
    return {
      name: playerIconName(role, tier, self),
      image: capture(el),
    };
  }
  if (tier === "stale") {
    // Old fix: a faint fill and a dashed ring in the role colour. The ring
    // does the work on any ground, white or dark, where the fill is faint.
    const ring = role === "hider" ? squircle(13, 6) : disc(13);
    ctx.fillStyle = fade(colours.disc, 0.4);
    ctx.fill(new Path2D(shape));
    ctx.strokeStyle = colours.disc;
    ctx.lineWidth = 2.25;
    ctx.setLineDash([3.6, 3]);
    ctx.stroke(new Path2D(ring));
    return { name: playerIconName(role, tier, self), image: capture(el) };
  }
  if (self) {
    // Own marker: an outer ring in the role colour with a gap.
    ctx.setLineDash([]);
    ctx.strokeStyle = colours.disc;
    ctx.lineWidth = 2;
    ctx.stroke(new Path2D(outer));
  }
  ctx.fillStyle = colours.disc;
  ctx.fill(new Path2D(shape));
  ctx.strokeStyle = colours.ring;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([]);
  ctx.stroke(new Path2D(shape));
  return { name: playerIconName(role, tier, self), image: capture(el) };
}

function drawCone(p: MapPalette, role: PlayerRole): MapImage {
  const [ctx, el] = canvas(SHAPE_BOX);
  const colour = role === "hider" ? p.player.hider.disc : p.player.seeker.disc;
  ctx.fillStyle = fade(colour, 0.3);
  ctx.fill(new Path2D(cone(15.5, 30)));
  return { name: `cone:${role}`, image: capture(el) };
}

function drawPoi(
  p: MapPalette,
  key: (typeof POI_CATEGORY_KEYS)[number],
): MapImage | undefined {
  const glyph = POI_GLYPHS[key];
  if (glyph === undefined) return undefined;
  const [ctx, el] = canvas(SHAPE_BOX);
  const pin = new Path2D(PIN_PATH);
  ctx.lineJoin = "round";
  ctx.strokeStyle = fade(p.base.label.halo, 0.9);
  ctx.lineWidth = 5;
  ctx.stroke(pin);
  ctx.fillStyle = p.poi.pin;
  ctx.fill(pin);
  ctx.strokeStyle = p.poi.glyph;
  ctx.lineWidth = 1.75;
  ctx.stroke(pin);
  const scale = 13 / GLYPH_BOX;
  ctx.save();
  ctx.translate(16 - 13 / 2, 13.5 - 13 / 2);
  ctx.scale(scale, scale);
  ctx.fillStyle = p.poi.glyph;
  ctx.fill(new Path2D(glyph), "evenodd");
  ctx.restore();
  return { name: `poi:${key}`, image: capture(el) };
}

function drawHatch(p: MapPalette): MapImage {
  const size = 12;
  const [ctx, el] = canvas(size);
  ctx.fillStyle = fade(p.exclusion, 0.1);
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = fade(p.exclusion, 0.55);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const offset of [-size, 0, size]) {
    ctx.moveTo(offset, size);
    ctx.lineTo(offset + size, 0);
  }
  ctx.stroke();
  return { name: "hatch", image: capture(el) };
}

/** The age chip: a rounded rectangle that stretches with its text. */
function drawChip(
  p: MapPalette,
  name = "chip",
  fill = p.base.label.halo,
  edge = fade(p.base.label.text, 0.45),
  edgeWidth = 1,
): MapImage {
  const w = 24;
  const h = 14;
  const [ctx, el] = canvas(w);
  // The canvas is square; only the top `h` rows are used.
  const r = h / 2;
  const path = `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${
    w - r
  } ${h}H${r}A${r} ${r} 0 0 1 ${r} 0Z`;
  ctx.fillStyle = fill;
  ctx.fill(new Path2D(path));
  ctx.strokeStyle = edge;
  ctx.lineWidth = edgeWidth;
  ctx.stroke(new Path2D(path));
  const full = capture(el);
  const rows = Math.round(h * IMAGE_RATIO);
  const image = new ImageData(
    full.data.slice(0, full.width * rows * 4),
    full.width,
    rows,
  );
  const px = (n: number) => Math.round(n * IMAGE_RATIO);
  return {
    name,
    image,
    stretch: {
      stretchX: [[px(r), px(w - r)]],
      stretchY: [[px(h / 2 - 1), px(h / 2 + 1)]],
      content: [px(r), px(2), px(w - r), px(h - 2)],
    },
  };
}

/** Diagonal lines across a tile of `size` css pixels, over a flat `ground`. */
function hatchTile(
  name: string,
  size: number,
  ground: string | undefined,
  line: string,
  width: number,
): MapImage {
  const [ctx, el] = canvas(size);
  if (ground !== undefined) {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.strokeStyle = line;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (const offset of [-size, 0, size]) {
    ctx.moveTo(offset, size);
    ctx.lineTo(offset + size, 0);
  }
  ctx.stroke();
  return { name, image: capture(el) };
}

/** One chevron per tile, pointing up or down: the thermometer's two sides. */
function chevronTile(
  name: string,
  direction: "up" | "down",
  ground: string,
  line: string,
): MapImage {
  const size = 12;
  const [ctx, el] = canvas(size);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const [near, far] = direction === "up" ? [7.5, 4.5] : [4.5, 7.5];
  ctx.beginPath();
  ctx.moveTo(3.5, near);
  ctx.lineTo(6, far);
  ctx.lineTo(8.5, near);
  ctx.stroke();
  return { name, image: capture(el) };
}

/** The seekers' ask point: a filled star, or an outlined one for an end point. */
function drawStar(p: MapPalette, outline: boolean): MapImage {
  const [ctx, el] = canvas(SHAPE_BOX);
  const path = new Path2D(star(12.5, 5.4));
  ctx.lineJoin = "round";
  ctx.strokeStyle = fade(p.base.label.halo, 0.9);
  ctx.lineWidth = 5;
  ctx.stroke(path);
  ctx.fillStyle = outline ? p.base.label.halo : p.diagram.askPoint;
  ctx.fill(path);
  ctx.strokeStyle = p.diagram.askPoint;
  ctx.lineWidth = outline ? 2 : 1.5;
  ctx.stroke(path);
  return {
    name: outline ? "diagram:askEnd" : "diagram:ask",
    image: capture(el),
  };
}

/** The diagram's patterns and stars, and the elimination hatch. */
function drawOverlayImages(p: MapPalette): MapImage[] {
  const d = p.diagram;
  return [
    hatchTile("eliminated-hatch", 8, undefined, p.eliminated.hatch, 1),
    // The "no" side is what the question rules out: the mask's own look.
    hatchTile("diagram:no", 8, p.eliminated.fill, p.eliminated.hatch, 1),
    chevronTile("diagram:hotter", "up", d.hotter, withAlpha(d.hotter, 0.55)),
    chevronTile("diagram:colder", "down", d.colder, withAlpha(d.colder, 0.55)),
    drawStar(p, false),
    drawStar(p, true),
  ];
}

/** The names of the images `drawImages` makes, without drawing them. */
export function imageNames(): string[] {
  const names: string[] = [
    "hatch",
    "chip",
    "diagram:label",
    "eliminated-hatch",
    "diagram:no",
    "diagram:hotter",
    "diagram:colder",
    "diagram:ask",
    "diagram:askEnd",
  ];
  names.push("ann:pin", "ann:label", "ann:label-selected", "ann:eliminate");
  for (const mark of ANNOTATION_MARKS) names.push(`ann:mark:${mark}`);
  for (const state of STATION_STATES) names.push(`station:${state}`);
  for (const role of ["seeker", "hider"] as const) {
    for (const tier of STALENESS_TIERS) {
      for (const self of [false, true]) {
        names.push(playerIconName(role, tier, self));
      }
    }
    names.push(`cone:${role}`);
  }
  for (const key of POI_CATEGORY_KEYS) {
    if (POI_GLYPHS[key] !== undefined) names.push(`poi:${key}`);
  }
  return names;
}

/** Every image the overlay layers name, for one theme. */
export function drawImages(palette: MapPalette): MapImage[] {
  const out: MapImage[] = [];
  for (const state of STATION_STATES) out.push(drawStation(palette, state));
  for (const role of ["seeker", "hider"] as const) {
    for (const tier of STALENESS_TIERS) {
      for (const self of [false, true]) {
        out.push(drawPlayer(palette, role, tier, self));
      }
    }
    out.push(drawCone(palette, role));
  }
  for (const key of POI_CATEGORY_KEYS) {
    const poi = drawPoi(palette, key);
    if (poi !== undefined) out.push(poi);
  }
  out.push(
    drawHatch(palette),
    drawChip(palette),
    drawChip(
      palette,
      "diagram:label",
      palette.diagram.labelHalo,
      palette.diagram.label,
    ),
    ...drawOverlayImages(palette),
    ...drawAnnotationImages(palette),
  );
  return out;
}

/** A station mark: a badge with a glyph, so the mark reads without colour. */
function drawMark(p: MapPalette, mark: AnnotationMark): MapImage {
  const size = 22;
  const c = size / 2;
  const [ctx, el] = canvas(size);
  const m = p.annotation.mark;
  const fill: Record<AnnotationMark, string> = {
    cleared: m.cleared,
    eliminated: m.eliminated,
    suspect: m.suspect,
    photo_match: m.photoMatch,
    photo_mismatch: m.photoMismatch,
  };
  ctx.beginPath();
  ctx.arc(c, c, 8.75, 0, Math.PI * 2);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = fade(p.annotation.casing, 0.95);
  ctx.stroke();
  ctx.fillStyle = fill[mark];
  ctx.fill();
  ctx.strokeStyle = m.glyph;
  ctx.fillStyle = m.glyph;
  ctx.lineWidth = 1.75;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const stroke = (path: string) => ctx.stroke(new Path2D(path));
  const camera = () => {
    ctx.lineWidth = 1.4;
    stroke("M6.4 9.4h2.1l1-1.5h3l1 1.5h2.1v5.6H6.4z");
    ctx.beginPath();
    ctx.arc(c, 12.1, 1.7, 0, Math.PI * 2);
    ctx.stroke();
  };
  switch (mark) {
    case "cleared":
      stroke("M7.2 11.3l2.6 2.6 5-5.1");
      break;
    case "eliminated":
      stroke("M7.8 7.8l6.4 6.4M14.2 7.8l-6.4 6.4");
      break;
    case "suspect":
      stroke("M8.7 8.9a2.4 2.4 0 1 1 3.3 2.2c-.6.3-1 .8-1 1.4v.4");
      ctx.beginPath();
      ctx.arc(c, 15.3, 0.95, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "photo_match":
      camera();
      break;
    case "photo_mismatch":
      camera();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = fill[mark];
      stroke("M5.6 16.4L16.4 5.6");
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = m.glyph;
      stroke("M6.2 16.4L16.4 6.2");
      break;
  }
  return { name: `ann:mark:${mark}`, image: capture(el) };
}

/** The seekers' pin: the place pin's shape, filled with the pen's ink. */
function drawAnnotationPin(p: MapPalette): MapImage {
  const [ctx, el] = canvas(SHAPE_BOX);
  const pin = new Path2D(PIN_PATH);
  ctx.lineJoin = "round";
  ctx.strokeStyle = fade(p.annotation.casing, 0.95);
  ctx.lineWidth = 4;
  ctx.stroke(pin);
  ctx.fillStyle = p.annotation.ink;
  ctx.fill(pin);
  ctx.beginPath();
  ctx.arc(16, 13.5, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = p.annotation.casing;
  ctx.fill();
  return { name: "ann:pin", image: capture(el) };
}

/** A crosshatch over the elimination fill: ruled out by hand. */
function drawEliminateTile(p: MapPalette): MapImage {
  const size = 8;
  const [ctx, el] = canvas(size);
  ctx.fillStyle = p.eliminated.fill;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = p.annotation.eliminateHatch;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const offset of [-size, 0, size]) {
    ctx.moveTo(offset, size);
    ctx.lineTo(offset + size, 0);
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset + size, size);
  }
  ctx.stroke();
  return { name: "ann:eliminate", image: capture(el) };
}

function drawAnnotationImages(p: MapPalette): MapImage[] {
  const halo = p.annotation.casing;
  return [
    drawAnnotationPin(p),
    drawEliminateTile(p),
    drawChip(p, "ann:label", halo, p.annotation.ink, 1.5),
    drawChip(p, "ann:label-selected", halo, p.annotation.selected, 2.5),
    ...ANNOTATION_MARKS.map((mark) => drawMark(p, mark)),
  ];
}
