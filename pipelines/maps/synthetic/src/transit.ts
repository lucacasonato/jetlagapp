import {
  degToE6,
  e6ToDeg,
  type PointE6,
  TRANSIT_MODES,
  type TransitMode,
} from "@jetlag/geo/format";
import { LINE_PREFIX } from "./names.ts";
import type { Preset } from "./presets.ts";
import type { Plane, XY } from "./plane.ts";
import type { Rng } from "./rng.ts";

/** Station position in the map plane, metres. */
export type StationPoint = { x: number; y: number };

export type Pattern = {
  line: number;
  stations: number[];
  stops: string;
  /** E6 points. */
  shape: PointE6[];
  source: "gtfs" | "osm";
  tripCount: number | null;
  weekdayMask: number | null;
  serviceStart: string | null;
  serviceEnd: string | null;
  headsignStation: number;
};

export type Line = {
  id: string;
  name: string;
  color: number;
  mode: TransitMode;
  stations: number[];
};

export type Transit = {
  lines: Line[];
  patterns: Pattern[];
  /** Per-station mode bitmask. */
  stationModes: number[];
  /** Station indexes not served by any pattern. */
  unserved: number[];
};

const PALETTE = [
  0xe53935,
  0x1e88e5,
  0x43a047,
  0xfb8c00,
  0x8e24aa,
  0x00acc1,
  0x6d4c41,
  0xfdd835,
  0x3949ab,
  0xd81b60,
];

/**
 * Build lines by walking the nearest unassigned station, then derive stop
 * patterns (local both ways, plus an express where the line is long).
 */
export function buildTransit(
  preset: Preset,
  rng: Rng,
  plane: Plane,
  stations: readonly StationPoint[],
): Transit {
  const n = stations.length;
  const hop = preset.hopKm * 1000;
  const cell = hop;
  const key = (cx: number, cy: number) => (cx + 5000) * 10_000 + (cy + 5000);
  const grid = new Map<number, number[]>();
  const cellOf = (i: number): [number, number] => [
    Math.floor(stations[i]!.x / cell),
    Math.floor(stations[i]!.y / cell),
  ];
  for (let i = 0; i < n; i++) {
    const [cx, cy] = cellOf(i);
    const k = key(cx, cy);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }

  const lineOf = new Int32Array(n).fill(-1);
  const skip = new Uint8Array(n); // orphans, never put in a line
  for (let i = 0; i < n; i++) if (rng.chance(0.02)) skip[i] = 1;

  const nearest = (from: number, ok: (j: number) => boolean): number => {
    const [cx, cy] = cellOf(from);
    let best = -1;
    let bestD = hop;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = grid.get(key(cx + dx, cy + dy));
        if (!list) continue;
        for (const j of list) {
          if (j === from || !ok(j)) continue;
          const d = Math.hypot(
            stations[j]!.x - stations[from]!.x,
            stations[j]!.y - stations[from]!.y,
          );
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
      }
    }
    return best;
  };

  const chains: number[][] = [];
  const taken = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (skip[s] || taken[s]) continue;
    const want = rng.int(preset.chainLength[0], preset.chainLength[1]);
    const chain = [s];
    taken[s] = 1;
    while (chain.length < want) {
      const next = nearest(
        chain[chain.length - 1]!,
        (j) => !taken[j] && !skip[j],
      );
      if (next < 0) break;
      chain.push(next);
      taken[next] = 1;
    }
    if (chain.length < 2) {
      taken[s] = 0;
      skip[s] = 1;
      continue;
    }
    chains.push(chain);
  }
  chains.forEach((c, li) => c.forEach((s) => (lineOf[s] = li)));

  // Interchanges: some lines end at a station that already belongs to another line.
  for (let li = 0; li < chains.length; li++) {
    if (!rng.chance(0.4)) continue;
    const chain = chains[li]!;
    const inChain = new Set(chain);
    const j = nearest(
      chain[chain.length - 1]!,
      (c) => lineOf[c]! >= 0 && !inChain.has(c),
    );
    if (j >= 0) chain.push(j);
  }

  // Modes: the densest long chains are metro, the rest are drawn.
  const length = (c: number[]) => {
    let d = 0;
    for (let i = 1; i < c.length; i++) {
      d += Math.hypot(
        stations[c[i]!]!.x - stations[c[i - 1]!]!.x,
        stations[c[i]!]!.y - stations[c[i - 1]!]!.y,
      );
    }
    return d;
  };
  const minMetroStations = preset.name === "small" ? 5 : 10;
  const metroOrder = chains
    .map((c, i) => ({ i, spacing: length(c) / c.length, len: c.length }))
    .filter((c) => c.len >= minMetroStations)
    .sort((a, b) => a.spacing - b.spacing || a.i - b.i)
    .slice(0, preset.metroLines)
    .map((c) => c.i);
  const metro = new Set(metroOrder);
  const modes: TransitMode[] = [
    "rail",
    "rail",
    "rail",
    "light_rail",
    "tram",
    "tram",
    "bus",
    "bus",
    "monorail",
  ];

  const lines: Line[] = chains.map((stationsOfLine, i) => {
    const mode: TransitMode = metro.has(i) ? "metro" : rng.pick(modes);
    return {
      id: `ln_${String(i + 1).padStart(4, "0")}`,
      name: `${rng.pick(LINE_PREFIX)}${rng.int(1, 99)}`,
      color: rng.pick(PALETTE),
      mode,
      stations: stationsOfLine,
    };
  });

  const toE6 = (x: number, y: number): PointE6 => {
    const [lon, lat] = plane.toLonLat(x, y);
    return [degToE6(lon), degToE6(lat)];
  };

  const patterns: Pattern[] = [];
  lines.forEach((line, li) => {
    const st = line.stations;
    // Shape: the stations plus one jittered point between each pair.
    const shape: PointE6[] = [];
    for (let i = 0; i < st.length; i++) {
      const a = stations[st[i]!]!;
      shape.push(toE6(a.x, a.y));
      if (i + 1 < st.length) {
        const b = stations[st[i + 1]!]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const off = rng.range(-1, 1) * Math.min(100, len * 0.05);
        const mx = (a.x + b.x) / 2 - ((b.y - a.y) / len) * off;
        const my = (a.y + b.y) / 2 + ((b.x - a.x) / len) * off;
        shape.push(toE6(mx, my));
      }
    }
    const gtfs = rng.chance(0.9);
    const base = {
      line: li,
      source: gtfs ? ("gtfs" as const) : ("osm" as const),
      tripCount: gtfs ? rng.int(8, 220) : null,
      weekdayMask: gtfs ? rng.pick([127, 31, 127, 96]) : null,
      serviceStart: gtfs ? "2026-12-14" : null,
      serviceEnd: gtfs ? "2027-12-11" : null,
    };
    patterns.push({
      ...base,
      stations: st,
      stops: "1".repeat(st.length),
      shape,
      headsignStation: st[st.length - 1]!,
    });
    patterns.push({
      ...base,
      tripCount: base.tripCount === null
        ? null
        : Math.max(1, base.tripCount - rng.int(0, 6)),
      stations: [...st].reverse(),
      stops: "1".repeat(st.length),
      shape: [...shape].reverse(),
      headsignStation: st[0]!,
    });
    if (st.length >= 8 && line.mode !== "tram" && line.mode !== "bus") {
      const stops = st.map((
        _,
        i,
      ) => (i === 0 || i === st.length - 1 || i % 3 === 0 ? "1" : "0")).join(
        "",
      );
      patterns.push({
        ...base,
        tripCount: base.tripCount === null
          ? null
          : Math.max(1, Math.floor(base.tripCount / 3)),
        stations: st,
        stops,
        shape,
        headsignStation: st[st.length - 1]!,
      });
    }
  });

  const stationModes = new Array<number>(n).fill(0);
  const unserved: number[] = [];
  for (const line of lines) {
    const bit = 1 << TRANSIT_MODES.indexOf(line.mode);
    for (const s of line.stations) stationModes[s] = stationModes[s]! | bit;
  }
  for (let i = 0; i < n; i++) {
    if (stationModes[i] === 0) {
      stationModes[i] = 1 << TRANSIT_MODES.indexOf("bus");
      unserved.push(i);
    }
  }

  return { lines, patterns, stationModes, unserved };
}

export function lineShapeXY(plane: Plane, pattern: Pattern): XY[] {
  return pattern.shape.map(([lon, lat]) =>
    plane.toXY(e6ToDeg(lon), e6ToDeg(lat))
  );
}
