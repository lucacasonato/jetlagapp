// What the API shows of a built version (02 §1.11, §1.12): the validation
// report, availability, stats and attribution from its bundle, and the diff
// against the version it replaces. The bundle is read from the object store
// once, when the build ends. The result is kept in the database.
import { readBundle } from "@jetlag/geo";
import {
  canonicalJson,
  type MapBundle,
  type MapManifest,
  parseMapManifest,
  type QuestionAvailability,
  sha256Hex,
  type ValidationReport,
  validationReport,
} from "@jetlag/geo/format";
import type { BuildSummary } from "@jetlag/maps-protocol";
import type { BlobStore } from "../drivers/blob.ts";
import { MapError } from "./errors.ts";

export interface VersionFacts {
  report: ValidationReport;
  questionAvailability: Record<string, QuestionAvailability>;
  stats: MapBundle["stats"];
  gameDataBytes: number;
  attribution: MapBundle["attribution"];
  deckRecommendations: MapBundle["deckRecommendations"];
  sourceSnapshot: MapManifest["sourceSnapshot"];
}

export interface MapDiff {
  previousVersionId: string | null;
  changedInputs: string[];
  stations: {
    added: number;
    removed: number;
    renamed: number;
    moved: number;
    addedIds: string[];
    removedIds: string[];
  };
  featureCountDeltas: Record<string, number>;
  areaDeltaM2: number;
  availabilityChanges: {
    question: string;
    from: QuestionAvailability["state"] | null;
    to: QuestionAvailability["state"] | null;
  }[];
  deckRecommendations: { added: string[]; removed: string[] };
}

/** Ids listed per kind in a diff. The counts are exact. */
const LISTED_IDS = 50;

/** A station that moved by more than this many micro-degrees (about 1 m). */
const MOVED_E6 = 10;

export interface LoadedVersion {
  manifest: MapManifest;
  bundle: MapBundle;
}

/**
 * Reads the manifest and the bundle of a built version, checking their
 * hashes. Throws `map.build_not_ready` when a file is missing or invalid: the
 * pipeline said the build succeeded, so this is a storage problem.
 */
export async function loadVersion(
  store: BlobStore,
  manifestPath: string,
  manifestSha256: string,
): Promise<LoadedVersion> {
  const blob = await store.get(manifestPath);
  if (blob === null || await sha256Hex(blob.bytes) !== manifestSha256) {
    throw new MapError("server.unavailable");
  }
  let manifest: MapManifest;
  try {
    manifest = parseMapManifest(
      JSON.parse(new TextDecoder().decode(blob.bytes)),
    );
  } catch {
    throw new MapError("server.unavailable");
  }
  const entry = manifest.files.find((f) => f.role === "bundle");
  if (entry === undefined || entry.status !== "present") {
    throw new MapError("server.unavailable");
  }
  const file = await store.get(entry.path);
  if (file === null) throw new MapError("server.unavailable");
  try {
    return { manifest, bundle: await readBundle(file.bytes, { manifest }) };
  } catch {
    throw new MapError("server.unavailable");
  }
}

export function factsOf(
  loaded: LoadedVersion,
  summary: BuildSummary,
): VersionFacts {
  const { bundle } = loaded;
  return {
    // The report is derived again from the entries, so counts always agree.
    report: validationReport(bundle.validation),
    questionAvailability: bundle.questionAvailability,
    stats: bundle.stats,
    gameDataBytes: summary.gameDataBytes,
    attribution: bundle.attribution,
    deckRecommendations: bundle.deckRecommendations,
    sourceSnapshot: loaded.manifest.sourceSnapshot,
  };
}

function stationsOf(bundle: MapBundle) {
  const out = new Map<string, { name: string; lonE6: number; latE6: number }>();
  const t = bundle.stations;
  t.id.forEach((id, i) => {
    out.set(id, {
      name: bundle.strings[t.name[i]!] ?? "",
      lonE6: t.lonE6[i]!,
      latE6: t.latE6[i]!,
    });
  });
  return out;
}

/** The changes an author sees before publishing (02 §1.12 item 2 and 3). */
export function diffVersions(
  previous: { id: string; bundle: MapBundle; inputs: unknown } | null,
  next: { bundle: MapBundle; inputs: unknown },
): MapDiff {
  const before = previous === null ? new Map() : stationsOf(previous.bundle);
  const after = stationsOf(next.bundle);
  const addedIds: string[] = [];
  const removedIds: string[] = [];
  let renamed = 0;
  let moved = 0;
  for (const [id, station] of after) {
    const old = before.get(id);
    if (old === undefined) {
      addedIds.push(id);
      continue;
    }
    if (old.name !== station.name) renamed++;
    if (
      Math.abs(old.lonE6 - station.lonE6) > MOVED_E6 ||
      Math.abs(old.latE6 - station.latE6) > MOVED_E6
    ) moved++;
  }
  for (const id of before.keys()) if (!after.has(id)) removedIds.push(id);

  const featureCountDeltas: Record<string, number> = {};
  const oldCounts = previous?.bundle.stats.featureCounts ?? {};
  const newCounts = next.bundle.stats.featureCounts;
  for (
    const key of new Set([...Object.keys(oldCounts), ...Object.keys(newCounts)])
  ) {
    const delta = (newCounts[key as keyof typeof newCounts] ?? 0) -
      (oldCounts[key as keyof typeof oldCounts] ?? 0);
    if (delta !== 0) featureCountDeltas[key] = delta;
  }

  const oldAvail = previous?.bundle.questionAvailability ?? {};
  const newAvail = next.bundle.questionAvailability;
  const availabilityChanges: MapDiff["availabilityChanges"] = [];
  for (
    const question of [
      ...new Set([...Object.keys(oldAvail), ...Object.keys(newAvail)]),
    ].sort()
  ) {
    const from = oldAvail[question]?.state ?? null;
    const to = newAvail[question]?.state ?? null;
    if (from !== to) availabilityChanges.push({ question, from, to });
  }

  const oldDeck = new Set(
    previous?.bundle.deckRecommendations.map((d) => d.card) ?? [],
  );
  const newDeck = new Set(next.bundle.deckRecommendations.map((d) => d.card));

  return {
    previousVersionId: previous?.id ?? null,
    changedInputs: changedKeys(previous?.inputs, next.inputs),
    stations: {
      added: addedIds.length,
      removed: removedIds.length,
      renamed,
      moved,
      addedIds: addedIds.slice(0, LISTED_IDS),
      removedIds: removedIds.slice(0, LISTED_IDS),
    },
    featureCountDeltas,
    areaDeltaM2: next.bundle.stats.areaM2 -
      (previous?.bundle.stats.areaM2 ?? 0),
    availabilityChanges,
    deckRecommendations: {
      added: [...newDeck].filter((c) => !oldDeck.has(c)).sort(),
      removed: [...oldDeck].filter((c) => !newDeck.has(c)).sort(),
    },
  };
}

function changedKeys(before: unknown, after: unknown): string[] {
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter(
    (key) => canonicalJson(a[key] ?? null) !== canonicalJson(b[key] ?? null),
  );
}
