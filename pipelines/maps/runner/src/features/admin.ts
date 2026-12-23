// Administrative divisions for game levels 1 to 4 (02 §1.8): per-level rule
// lists over OSM boundary polygons, the country defaults, and the coverage of
// the border by each level. Polygons arrive already clipped to the border.
import type { AdminLevelRule, BBoxDeg } from "@jetlag/maps-protocol";
import {
  areaIcon,
  bboxOfGeometry,
  type Geometry,
  pointInGeometry,
  type Position,
} from "./geometry.ts";

export type GameLevel = 1 | 2 | 3 | 4;
export const GAME_LEVELS: readonly GameLevel[] = [1, 2, 3, 4];

/** One boundary polygon: an OSM relation or closed way, or an author's polygon. */
export type AdminPolygon = {
  /** `osm:r123`, `osm:w123` or `custom:2:0:1`. */
  ref: string;
  /** OSM relation id; only for relations. */
  relationId?: number;
  /** Author polygons: the game level and the index of the `custom` rule. */
  gameLevel?: number;
  ruleIndex?: number;
  /** OSM `admin_level`; absent for author polygons. */
  osmLevel?: number;
  name?: string;
  /** ISO 3166-1 alpha-2 of the country, from the relation's ISO tags. */
  iso?: string;
  geometry: Geometry;
};

type Rules = readonly AdminLevelRule[];

const level = (n: number, within?: number): AdminLevelRule => ({
  kind: "osmLevel",
  level: n,
  ...(within === undefined ? {} : { within }),
});
const NONE: Rules = [{ kind: "none" }];

/**
 * Country defaults (02 §1.8 table). OSM levels differ by country, so every
 * default is shown to the author for review; `OTHER` is always shown.
 */
export const COUNTRY_DEFAULTS: Readonly<
  Record<string, Readonly<Record<GameLevel, Rules>>>
> = {
  // The 4th level is per map: boroughs are level 6 inside NYC (relation 175905).
  US: { 1: [level(4)], 2: [level(6)], 3: [level(8)], 4: NONE },
  CH: { 1: [level(4)], 2: [level(6)], 3: [level(8)], 4: [level(9)] },
  JP: { 1: [level(4)], 2: [level(6)], 3: [level(7)], 4: [level(8)] },
  DE: { 1: [level(4)], 2: [level(6)], 3: [level(8)], 4: [level(9)] },
  FR: { 1: [level(4)], 2: [level(6)], 3: [level(8)], 4: [level(9)] },
  GB: { 1: [level(4)], 2: [level(6)], 3: [level(8)], 4: [level(10)] },
};
export const OTHER_DEFAULTS: Readonly<Record<GameLevel, Rules>> = {
  1: [level(4)],
  2: [level(6)],
  3: [level(8)],
  4: [level(9)],
};

export function defaultsFor(
  country: string | undefined,
): { rules: Readonly<Record<GameLevel, Rules>>; known: boolean } {
  const known = country !== undefined && country in COUNTRY_DEFAULTS;
  return {
    rules: known ? COUNTRY_DEFAULTS[country]! : OTHER_DEFAULTS,
    known,
  };
}

/**
 * The country the border centre lies in. Level 2 boundaries decide; a state
 * extract has none, so then the nearest level that carries an ISO code does
 * (`ISO3166-2` gives the country in its first part).
 */
export function countryOf(
  polygons: readonly AdminPolygon[],
  bbox: BBoxDeg,
): string | undefined {
  const centre: Position = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  const withIso = polygons.filter((p) => p.iso !== undefined).sort((a, b) =>
    (a.osmLevel ?? 99) - (b.osmLevel ?? 99) || (a.ref < b.ref ? -1 : 1)
  );
  const at = withIso.find((p) => pointInGeometry(centre, p.geometry));
  if (at) return at.iso;
  // A centre in the sea or in a hole: the only country there is, if one.
  const countries = withIso.filter((p) => p.osmLevel === 2);
  return countries.length === 1 ? countries[0]!.iso : undefined;
}

export type Division = {
  /** Stable id: the source ref. */
  id: string;
  name: string | undefined;
  geometry: Geometry;
};

/**
 * Evaluates the rule list of one level. Rules run in order; polygons chosen
 * twice count once. `custom` rules use the author polygons of that level.
 */
export function evaluateRules(
  rules: Rules,
  polygons: readonly AdminPolygon[],
  custom: readonly AdminPolygon[],
): { divisions: Division[]; notApplicable: boolean } {
  const out = new Map<string, Division>();
  const add = (p: AdminPolygon) => {
    if (!out.has(p.ref)) {
      out.set(p.ref, {
        id: p.ref,
        name: p.name,
        geometry: p.geometry,
      });
    }
  };
  const icons = new Map<AdminPolygon, Position>();
  const iconOf = (p: AdminPolygon) => {
    let i = icons.get(p);
    if (!i) {
      i = areaIcon(p.geometry);
      icons.set(p, i);
    }
    return i;
  };

  let stopped = false;
  rules.forEach((rule, index) => {
    if (stopped) return;
    switch (rule.kind) {
      case "none":
        stopped = true;
        break;
      case "osmLevel": {
        const inside = rule.within === undefined
          ? undefined
          : polygons.find((p) => p.relationId === rule.within);
        for (const p of polygons) {
          if (p.osmLevel !== rule.level) continue;
          if (rule.within !== undefined) {
            if (!inside || p.relationId === rule.within) continue;
            if (!pointInGeometry(iconOf(p), inside.geometry)) continue;
          }
          add(p);
        }
        break;
      }
      case "osmRelations": {
        const ids = new Set(rule.ids);
        for (const p of polygons) {
          if (p.relationId !== undefined && ids.has(p.relationId)) add(p);
        }
        break;
      }
      case "custom":
        for (const p of custom) if (p.ruleIndex === index) add(p);
        break;
    }
  });

  const divisions = [...out.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  );
  return {
    divisions,
    notApplicable: rules.length === 0 || rules[0]!.kind === "none",
  };
}

/**
 * Share of the border covered by `divisions`, 0 to 100 with one decimal. The
 * border is sampled on a grid weighted by latitude; the result is within
 * about 0.5 points of the exact figure.
 */
export function coveragePct(
  bbox: BBoxDeg,
  divisions: readonly Division[],
  samples = 120,
): number {
  if (divisions.length === 0) return 0;
  const boxes = divisions.map((d) => bboxOfGeometry(d.geometry));
  let covered = 0;
  let total = 0;
  for (let i = 0; i < samples; i++) {
    const lat = bbox[1] + (bbox[3] - bbox[1]) * (i + 0.5) / samples;
    const weight = Math.cos(lat * Math.PI / 180);
    for (let j = 0; j < samples; j++) {
      const lon = bbox[0] + (bbox[2] - bbox[0]) * (j + 0.5) / samples;
      total += weight;
      if (
        divisions.some((d, k) => {
          const b = boxes[k]!;
          return lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3] &&
            pointInGeometry([lon, lat], d.geometry);
        })
      ) {
        covered += weight;
      }
    }
  }
  return Math.round(1000 * covered / total) / 10;
}
