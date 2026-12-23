import type { MapBundle } from "./bundle.ts";
import {
  CATEGORY_KEYS,
  isLayerKey,
  MAX_FEATURES_PER_CATEGORY,
  METRO_LAYER_PREFIX,
  POINT_CATEGORY_KEYS,
  VALIDATION_SEVERITY,
} from "./keys.ts";

export type BundleIssue = { path: (string | number)[]; message: string };

/** Grapheme clusters, as the rules count name length (02 §4.2.1). */
export function graphemeCount(text: string): number {
  let n = 0;
  for (
    const _ of new Intl.Segmenter("und", { granularity: "grapheme" }).segment(
      text,
    )
  ) {
    n++;
  }
  return n;
}

const POINT_KEYS: readonly string[] = POINT_CATEGORY_KEYS;

/**
 * Cross-field rules that the Zod shape alone can't express: column lengths,
 * index ranges, CSR offsets, uniqueness. Returns every problem found.
 */
export function checkBundle(
  bundle: Pick<
    MapBundle,
    | "strings"
    | "stations"
    | "lines"
    | "patterns"
    | "categories"
    | "featureIndex"
    | "divisions"
    | "validation"
    | "exclusions"
    | "stats"
  >,
): BundleIssue[] {
  const issues: BundleIssue[] = [];
  const add = (path: (string | number)[], message: string) =>
    issues.push({ path, message });

  const stringCount = bundle.strings.length;
  const refOk = (v: number, optional: boolean) =>
    Number.isInteger(v) && v < stringCount && (optional ? v >= -1 : v >= 0);

  const checkColumns = (
    path: (string | number)[],
    table: Record<string, readonly unknown[]>,
    expected: number,
  ) => {
    for (const [name, col] of Object.entries(table)) {
      if (col.length !== expected) {
        add([...path, name], `length ${col.length}, expected ${expected}`);
      }
    }
  };
  const checkRefs = (
    path: (string | number)[],
    col: readonly number[],
    optional: boolean,
  ) => {
    for (let i = 0; i < col.length; i++) {
      if (!refOk(col[i]!, optional)) {
        add([...path, i], "string index out of range");
        return;
      }
    }
  };
  const checkUnique = (path: (string | number)[], ids: readonly string[]) => {
    const seen = new Set<string>();
    for (let i = 0; i < ids.length; i++) {
      if (seen.has(ids[i]!)) {
        add([...path, i], `duplicate id ${ids[i]}`);
        return;
      }
      seen.add(ids[i]!);
    }
  };

  // Stations
  const st = bundle.stations;
  const n = st.id.length;
  checkColumns(["stations"], st, n);
  checkUnique(["stations", "id"], st.id);
  checkRefs(["stations", "name"], st.name, false);
  checkRefs(["stations", "tz"], st.tz, false);
  for (let i = 0; i < n; i++) {
    const name = bundle.strings[st.name[i]!];
    if (name !== undefined && st.nameLength[i] !== graphemeCount(name)) {
      add(
        ["stations", "nameLength", i],
        "does not match the grapheme count of the name",
      );
      break;
    }
  }
  for (let i = 0; i < n; i++) {
    const p = st.parent[i]!;
    if (p >= n || p === i) {
      add(["stations", "parent", i], "parent index out of range");
      break;
    }
  }
  if (bundle.stats.stationCount !== n) {
    add(["stats", "stationCount"], "does not match the station table");
  }

  // Lines
  const ln = bundle.lines;
  const lineCount = ln.id.length;
  checkColumns(["lines"], ln, lineCount);
  checkUnique(["lines", "id"], ln.id);
  checkRefs(["lines", "name"], ln.name, false);

  // Patterns
  const pt = bundle.patterns;
  const pc = pt.line.length;
  checkColumns(["patterns"], pt, pc);
  checkRefs(["patterns", "headsign"], pt.headsign, true);
  for (let i = 0; i < pc; i++) {
    if (pt.line[i]! >= lineCount) {
      add(["patterns", "line", i], "line index out of range");
      break;
    }
  }
  for (let i = 0; i < pc; i++) {
    const stations = pt.station[i]!;
    if (stations.some((s) => s >= n)) {
      add(["patterns", "station", i], "station index out of range");
      break;
    }
    if (pt.stops[i]!.length !== stations.length) {
      add(["patterns", "stops", i], "length differs from the station list");
      break;
    }
    if (pt.shape[i]!.length < 4) {
      add(["patterns", "shape", i], "a shape needs at least 2 points");
      break;
    }
  }

  // Categories
  const seen = new Set<string>();
  bundle.categories.forEach((c, i) => {
    if (seen.has(c.key)) {
      add(["categories", i, "key"], `duplicate category ${c.key}`);
    }
    seen.add(c.key);
    const isPoint = POINT_KEYS.includes(c.key);
    if (isPoint !== (c.features !== undefined)) {
      add(
        ["categories", i, "features"],
        isPoint
          ? "point category needs features"
          : "only point categories carry features",
      );
    }
    if (c.features) {
      const f = c.features;
      const count = f.id.length;
      if (count > MAX_FEATURES_PER_CATEGORY) {
        add(["categories", i, "features"], "over the per-category cap");
      }
      checkColumns(["categories", i, "features"], f, count);
      checkUnique(["categories", i, "features", "id"], f.id);
      checkRefs(["categories", i, "features", "name"], f.name, true);
      checkRefs(
        ["categories", i, "features", "openingHours"],
        f.openingHours,
        true,
      );
      checkRefs(["categories", i, "features", "tz"], f.tz, true);
      checkRefs(
        ["categories", i, "features", "provenance"],
        f.provenance,
        false,
      );
    }
    const expected = c.features?.id.length;
    if (
      expected !== undefined && bundle.stats.featureCounts[c.key] !== expected
    ) {
      add(
        ["stats", "featureCounts", c.key],
        "does not match the feature table",
      );
    }
  });
  for (const key of CATEGORY_KEYS) {
    if (!seen.has(key)) add(["categories"], `missing category ${key}`);
  }

  // Divisions
  bundle.divisions.forEach((d, i) => {
    if (d.level !== i + 1) {
      add(["divisions", i, "level"], "levels must be 1..4 in order");
    }
    if (!refOk(d.name, true)) {
      add(["divisions", i, "name"], "string index out of range");
    }
  });
  bundle.validation.forEach((v, i) => {
    if (v.severity !== VALIDATION_SEVERITY[v.code]) {
      add(
        ["validation", i, "severity"],
        `${v.code} has severity ${VALIDATION_SEVERITY[v.code]}`,
      );
    }
  });
  bundle.exclusions.forEach((e, i) => {
    if (!refOk(e.name, true)) {
      add(["exclusions", i, "name"], "string index out of range");
    }
  });
  checkUnique(["exclusions"], bundle.exclusions.map((e) => e.id));

  // Feature index
  const fi = bundle.featureIndex;
  for (const [key, cols] of Object.entries(fi.nearest)) {
    if (!isLayerKey(key)) {
      add(["featureIndex", "nearest", key], "unknown layer key");
      continue;
    }
    if (key.startsWith(METRO_LAYER_PREFIX)) {
      const lineId = key.slice(METRO_LAYER_PREFIX.length);
      if (!ln.id.includes(lineId)) {
        add(["featureIndex", "nearest", key], "no such line");
      }
    }
    checkColumns(["featureIndex", "nearest", key], cols, n);
    checkRefs(["featureIndex", "nearest", key, "feature"], cols.feature, true);
    for (let i = 0; i < n; i++) {
      if ((cols.dCm[i]! < 0) !== (cols.feature[i]! < 0)) {
        add(
          ["featureIndex", "nearest", key, i],
          "dCm and feature must both be -1 when empty",
        );
        break;
      }
    }
  }
  for (const [key, cols] of Object.entries(fi.near)) {
    const path = ["featureIndex", "near", key];
    if (cols.start.length !== n + 1) {
      add([...path, "start"], "length must be stationCount + 1");
    }
    const total = cols.feature.length;
    if (cols.dCm.length !== total) {
      add([...path, "dCm"], "length differs from feature");
    }
    if (cols.start[0] !== 0 || cols.start[cols.start.length - 1] !== total) {
      add([...path, "start"], "offsets must run from 0 to the entry count");
    }
    for (let i = 1; i < cols.start.length; i++) {
      if (cols.start[i]! < cols.start[i - 1]!) {
        add([...path, "start", i], "offsets must not decrease");
        break;
      }
    }
    checkRefs([...path, "feature"], cols.feature, false);
  }
  const el = fi.elev;
  if (el.centerDm.length !== n) {
    add(
      ["featureIndex", "elev", "centerDm"],
      "length differs from the stations",
    );
  }
  for (const name of ["minAbsDm", "maxAbsDm"] as const) {
    if (el[name].length !== el.radiiM.length) {
      add(["featureIndex", "elev", name], "needs one column per radius");
      continue;
    }
    el[name].forEach((col, r) => {
      if (col.length !== n) {
        add(
          ["featureIndex", "elev", name, r],
          "length differs from the stations",
        );
      }
    });
  }

  return issues;
}
