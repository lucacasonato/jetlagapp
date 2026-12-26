// Marker images for the GL layers, drawn on a canvas from the palette and the
// shape paths. They are registered with `map.addImage` once per theme.
// Role is a shape as well as a colour: seekers are discs, hiders are rounded
// squares, so the two read apart in greyscale (04 §3.8, DS4).

import { fade, mix } from "./colour.ts";
import { IMAGE_RATIO } from "./layers.ts";
import type { MapPalette } from "./palette.ts";
import { playerIconName, type PlayerRole } from "./players.ts";
import { STATION_STATES, type StationState } from "./scene.ts";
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
function drawChip(p: MapPalette): MapImage {
  const w = 24;
  const h = 14;
  const [ctx, el] = canvas(w);
  // The canvas is square; only the top `h` rows are used.
  const r = h / 2;
  const path = `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${
    w - r
  } ${h}H${r}A${r} ${r} 0 0 1 ${r} 0Z`;
  ctx.fillStyle = p.base.label.halo;
  ctx.fill(new Path2D(path));
  ctx.strokeStyle = fade(p.base.label.text, 0.45);
  ctx.lineWidth = 1;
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
    name: "chip",
    image,
    stretch: {
      stretchX: [[px(r), px(w - r)]],
      stretchY: [[px(h / 2 - 1), px(h / 2 + 1)]],
      content: [px(r), px(2), px(w - r), px(h - 2)],
    },
  };
}

/** The names of the images `drawImages` makes, without drawing them. */
export function imageNames(): string[] {
  const names: string[] = ["hatch", "chip"];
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
  out.push(drawHatch(palette), drawChip(palette));
  return out;
}
