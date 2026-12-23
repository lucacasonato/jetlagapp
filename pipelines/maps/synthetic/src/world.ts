import { degToE6, e6ToDeg, type PointE6 } from "@jetlag/geo/format";
import type { Preset } from "./presets.ts";
import {
  Plane,
  pointInPolygon,
  polygonArea,
  type Rect,
  type XY,
} from "./plane.ts";
import type { Rng } from "./rng.ts";

export type PolylineFeature = { id: string; line: XY[] };
export type RectFeature = { id: string; rect: Rect };

/** Layer geometry that the feature index is computed from. Not emitted as files. */
export type Layers = {
  coastline: PolylineFeature[];
  international_border: PolylineFeature[];
  admin_border_1: PolylineFeature[];
  admin_border_2: PolylineFeature[];
  high_speed_line: PolylineFeature[];
  water: RectFeature[];
  /** Index 0 = level 1. Empty array = level not applicable. */
  divisions: RectFeature[][];
  /** Share of the bbox covered by each level, 0..100. */
  divisionCoveragePct: number[];
  landmass: RectFeature[];
};

export type ExclusionDef = {
  id: string;
  ring: XY[];
  polygonE6: PointE6[];
  windows?: { start: string; end: string }[];
};

export type World = {
  plane: Plane;
  /** Border ring in E6 and in the plane. */
  borderE6: PointE6[];
  border: XY[];
  bbox: Rect;
  bboxE6: [number, number, number, number];
  areaM2: number;
  exclusions: ExclusionDef[];
  layers: Layers;
  /** A point inside the border and outside every exclusion. */
  sample(rng: Rng, opts?: { uniformShare?: number; sigmaScale?: number }): XY;
};

function toE6Ring(plane: Plane, ring: XY[]): { e6: PointE6[]; xy: XY[] } {
  const e6: PointE6[] = [];
  const xy: XY[] = [];
  for (const [x, y] of ring) {
    const [lon, lat] = plane.toLonLat(x, y);
    const p: PointE6 = [degToE6(lon), degToE6(lat)];
    e6.push(p);
    xy.push(plane.toXY(e6ToDeg(p[0]), e6ToDeg(p[1])));
  }
  return { e6, xy };
}

export function buildWorld(preset: Preset, rng: Rng): World {
  const plane = new Plane(preset.centerLon, preset.centerLat);
  const W = preset.halfKm[0] * 1000;
  const H = preset.halfKm[1] * 1000;

  // Border: a star-shaped polygon, so it is always simple.
  const bRng = rng.fork("border");
  const phases = [
    bRng.range(0, 6.28),
    bRng.range(0, 6.28),
    bRng.range(0, 6.28),
  ];
  const vertices = 64;
  const raw: XY[] = [];
  for (let k = 0; k < vertices; k++) {
    const t = (2 * Math.PI * k) / vertices;
    const noise =
      (Math.sin(2 * t + phases[0]!) + Math.sin(3 * t + phases[1]!) * 0.7 +
        Math.sin(5 * t + phases[2]!) * 0.4) / 2.1;
    const r = 0.88 + 0.12 * noise;
    raw.push([W * r * Math.cos(t), H * r * Math.sin(t)]);
  }
  const { e6: borderE6, xy: border } = toE6Ring(plane, raw);

  const xs = border.map((p) => p[0]);
  const ys = border.map((p) => p[1]);
  const bbox: Rect = {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
  const lons = borderE6.map((p) => p[0]);
  const lats = borderE6.map((p) => p[1]);
  const bboxE6: [number, number, number, number] = [
    Math.min(...lons),
    Math.min(...lats),
    Math.max(...lons),
    Math.max(...lats),
  ];
  const bw = bbox.x1 - bbox.x0;
  const bh = bbox.y1 - bbox.y0;

  const inBorder = (x: number, y: number) => pointInPolygon(x, y, border);

  // Exclusion zones: octagons fully inside the border.
  const exclusions: ExclusionDef[] = [];
  const eRng = rng.fork("exclusions");
  const exR = Math.min(bw, bh) * (preset.name === "small" ? 0.05 : 0.025);
  for (let i = 0; i < preset.exclusions; i++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const cx = eRng.range(bbox.x0, bbox.x1);
      const cy = eRng.range(bbox.y0, bbox.y1);
      const r = exR * eRng.range(0.6, 1.2);
      const ring: XY[] = [];
      for (let k = 0; k < 8; k++) {
        const t = (2 * Math.PI * k) / 8;
        ring.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
      }
      if (!ring.every(([x, y]) => inBorder(x, y))) continue;
      const q = toE6Ring(plane, ring);
      const def: ExclusionDef = {
        id: `ex_${i + 1}`,
        ring: q.xy,
        polygonE6: q.e6,
      };
      if (i === 1) {
        def.windows = [{
          start: "2027-03-01T00:00:00Z",
          end: "2027-03-31T23:59:59Z",
        }];
      }
      exclusions.push(def);
      break;
    }
  }
  const inExclusion = (x: number, y: number) =>
    exclusions.some((e) => pointInPolygon(x, y, e.ring));

  // Clusters ("cities").
  const cRng = rng.fork("clusters");
  const clusters: { x: number; y: number; sigma: number; weight: number }[] =
    [];
  while (clusters.length < preset.clusters) {
    const x = cRng.range(bbox.x0, bbox.x1);
    const y = cRng.range(bbox.y0, bbox.y1);
    if (!inBorder(x, y)) continue;
    clusters.push({
      x,
      y,
      sigma: cRng.range(...preset.clusterSigmaKm) * 1000,
      weight: 0.2 + cRng.next() ** 2,
    });
  }
  const totalWeight = clusters.reduce((s, c) => s + c.weight, 0);

  const sample: World["sample"] = (r, opts = {}) => {
    const uniformShare = opts.uniformShare ?? preset.uniformShare;
    const sigmaScale = opts.sigmaScale ?? 1;
    for (let attempt = 0; attempt < 10_000; attempt++) {
      let x: number;
      let y: number;
      if (r.chance(uniformShare)) {
        x = r.range(bbox.x0, bbox.x1);
        y = r.range(bbox.y0, bbox.y1);
      } else {
        let pick = r.next() * totalWeight;
        let c = clusters[0]!;
        for (const cl of clusters) {
          pick -= cl.weight;
          if (pick <= 0) {
            c = cl;
            break;
          }
        }
        x = c.x + r.gauss() * c.sigma * sigmaScale;
        y = c.y + r.gauss() * c.sigma * sigmaScale;
      }
      if (inBorder(x, y) && !inExclusion(x, y)) return [x, y];
    }
    throw new Error("could not sample a point inside the border");
  };

  // Layers.
  const lRng = rng.fork("layers");
  const wobble = (n: number) =>
    Array.from({ length: n }, () => lRng.range(-1, 1));

  const coastY = bbox.y0 + bh * 0.03;
  const coastW = wobble(41);
  const coastline: PolylineFeature[] = [{
    id: "coast_1",
    line: coastW.map((
      w,
      i,
    ): XY => [bbox.x0 + (bw * i) / 40, coastY + w * bh * 0.015]),
  }];
  const northY = bbox.y1 - bh * 0.02;
  const northW = wobble(41);
  const northLine = northW.map((
    w,
    i,
  ): XY => [bbox.x0 + (bw * i) / 40, northY + w * bh * 0.01]);
  const international_border: PolylineFeature[] = [
    { id: "intl_1", line: northLine.slice(0, 21) },
    { id: "intl_2", line: northLine.slice(20) },
  ];

  const gridLines = (g: number, prefix: string): PolylineFeature[] => {
    const out: PolylineFeature[] = [];
    for (let k = 1; k < g; k++) {
      const x = bbox.x0 + (bw * k) / g;
      const y = bbox.y0 + (bh * k) / g;
      out.push({ id: `${prefix}_v${k}`, line: [[x, bbox.y0], [x, bbox.y1]] });
      out.push({ id: `${prefix}_h${k}`, line: [[bbox.x0, y], [bbox.x1, y]] });
    }
    return out;
  };
  const admin_border_1 = gridLines(preset.divisionGrid[0], "ab1");
  const admin_border_2 = gridLines(preset.divisionGrid[1], "ab2");

  const high_speed_line: PolylineFeature[] = [];
  for (let i = 0; i < preset.hsrLines; i++) {
    const pts: XY[] = [];
    const y0 = bbox.y0 + bh * lRng.range(0.2, 0.8);
    const y1 = bbox.y0 + bh * lRng.range(0.2, 0.8);
    for (let k = 0; k <= 8; k++) {
      const f = k / 8;
      pts.push([
        bbox.x0 + bw * f,
        y0 + (y1 - y0) * f + lRng.range(-1, 1) * bh * 0.04,
      ]);
    }
    high_speed_line.push({ id: `hsr_${i + 1}`, line: pts });
  }

  const water: RectFeature[] = [];
  const wSize = Math.min(bw, bh) * (preset.name === "small" ? 0.04 : 0.02);
  for (let i = 0; i < preset.waterBodies; i++) {
    const [cx, cy] = sample(lRng, { uniformShare: 0.8 });
    const hw = wSize * lRng.range(0.3, 1.5);
    const hh = wSize * lRng.range(0.3, 1.5);
    water.push({
      id: `water_${String(i + 1).padStart(3, "0")}`,
      rect: { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh },
    });
  }

  const divisions: RectFeature[][] = [];
  const divisionCoveragePct: number[] = [];
  preset.divisionGrid.forEach((g, level0) => {
    if (g === 0) {
      divisions.push([]);
      divisionCoveragePct.push(0);
      return;
    }
    const level = level0 + 1;
    const span = level === 4
      ? Math.round(g * Math.sqrt(preset.level4Coverage))
      : g;
    const cells: RectFeature[] = [];
    for (let i = 0; i < span; i++) {
      for (let j = 0; j < span; j++) {
        cells.push({
          id: `d${level}_${i}_${j}`,
          rect: {
            x0: bbox.x0 + (bw * i) / g,
            y0: bbox.y0 + (bh * j) / g,
            x1: bbox.x0 + (bw * (i + 1)) / g,
            y1: bbox.y0 + (bh * (j + 1)) / g,
          },
        });
      }
    }
    divisions.push(cells);
    divisionCoveragePct.push(Math.round(((span * span) / (g * g)) * 1000) / 10);
  });

  const landmass: RectFeature[] = [{
    id: "landmass_1",
    rect: { x0: bbox.x0, x1: bbox.x1, y0: coastY, y1: bbox.y1 },
  }];

  return {
    plane,
    borderE6,
    border,
    bbox,
    bboxE6,
    areaM2: polygonArea(border),
    exclusions,
    layers: {
      coastline,
      international_border,
      admin_border_1,
      admin_border_2,
      high_speed_line,
      water,
      divisions,
      divisionCoveragePct,
      landmass,
    },
    sample,
  };
}
