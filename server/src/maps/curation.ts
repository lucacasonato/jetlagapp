// Curation of a map draft (02 §1.9, §1.10): the review queues of a build,
// decisions in bulk, manual features, category definitions and provenance.
//
// The queues are read from the candidates file of a finished build. A
// decision is written into the draft (`curation.decisions` for features,
// `transit.overrides` for stations) as one undoable edit. It is keyed by
// source refs, so every later build applies it again. Until then the lists
// show it as pending. Coastline stretches and bodies of water the rules leave
// to the author are review items of the same kind: they take accept, reject
// and restore, and nothing else.
import type { DatabaseSync } from "node:sqlite";
import { ClipArea, type ClipShape } from "@jetlag/geo";
import { e6ToDeg, POINT_CATEGORY_KEYS, sha256Hex } from "@jetlag/geo/format";
import {
  AREA_CATEGORY_KEYS,
  type BuildSummary,
  type CandidateRecord,
  CandidatesFile,
  computeInputHash,
  type CurationDecision,
  FEATURE_CATEGORY_KEYS,
  type StationRecord,
} from "@jetlag/maps-protocol";
import type {
  AreaItemView,
  CategoryDefinitionView,
  CurationActionInput,
  CurationChange,
  CurationSummaryView,
  FeatureProvenanceView,
  OrphansView,
  PatchOp,
  StationProvenanceView,
  StationQuestionView,
} from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { BlobStore } from "../drivers/blob.ts";
import { buildInputsOf, withBuildRegion } from "./draft-doc.ts";
import type { DraftStore, Editor } from "./drafts.ts";
import { MapError } from "./errors.ts";
import type { MapLibrary, Page } from "./library.ts";
import { applyPatch, type Json, pointerOf } from "./patch.ts";

/** Categories with candidates: the point categories and the high-speed lines. */
export const CURATION_CATEGORIES: readonly string[] = FEATURE_CATEGORY_KEYS;
/** Categories of the review items of the physical layers. */
const AREA_CATEGORIES: readonly string[] = AREA_CATEGORY_KEYS;
const POINT_CATEGORIES: readonly string[] = POINT_CATEGORY_KEYS;

/** The answer to a category that the request may not name here. */
function categoryUnknown(category: string, pointer?: string): MapError {
  return new MapError(
    "map.category_unknown",
    { category },
    pointer === undefined ? undefined : [{
      pointer,
      code: "validation.invalid_value",
      params: { reason: "category" },
    }],
  );
}

/** Accept, reject and restore also take the review items of the physical layers. */
function verdictCategory(category: string, pointer?: string): void {
  if (
    !CURATION_CATEGORIES.includes(category) &&
    !AREA_CATEGORIES.includes(category)
  ) throw categoryUnknown(category, pointer);
}

function featureCategory(category: string, pointer?: string): void {
  if (!CURATION_CATEGORIES.includes(category)) {
    throw categoryUnknown(category, pointer);
  }
}

function pointCategory(category: string, pointer?: string): void {
  if (!POINT_CATEGORIES.includes(category)) {
    throw categoryUnknown(category, pointer);
  }
}

/** Features and stations with a decision may be at most this many in one request. */
const MAX_TARGETS = 5_000;
/** A result names at most this many stations. */
const MAX_CURATION_PREVIEW = 200;
/** Parsed candidates files kept in memory. They are content-addressed, so they never go stale. */
const CACHE_SIZE = 4;

type Status = CandidateRecord["status"];

/** `ruleStatus` guess for a `restore` the build has not seen yet. */
const RULE_STATUS: Record<CandidateRecord["confidence"], Status> = {
  high: "included",
  medium: "queue",
  low: "suggestion",
};

interface BuildRow {
  id: string;
  input_hash: string;
  inputs_json: string;
  summary_json: string | null;
}

interface Loaded {
  buildId: string;
  matchesDraft: boolean;
  file: CandidatesFile;
  inputs: {
    border?: {
      bbox?: number[];
      /** The shapes the author drew; absent in builds from before the editor kept them. */
      shapes?: ClipShape[];
    };
    transit?: { overrides?: Record<string, unknown[]> };
  };
  /** Station by id, anchor and member ref. */
  stationOf: Map<string, StationRecord>;
}

export interface FeatureItem {
  id: string;
  category: string;
  name: string | null;
  lon: number;
  lat: number;
  confidence: CandidateRecord["confidence"];
  signals: string[];
  suggestReject: boolean;
  status: Status;
  builtStatus: Status;
  sources: { kind: CandidateRecord["sources"][number]["kind"]; ref: string }[];
  openingHours: string | null;
  areaHa: number | null;
  mergeWith: string[];
  osmTag: string | null;
  impact: number | null;
  line: boolean;
  decision: DecisionView | null;
  pending: boolean;
}

export interface NewFeatureItem extends FeatureItem {
  change: "new" | "changed";
  changes: CurationChange[];
}

export interface NewQuery {
  buildId?: string | undefined;
  since: number;
  category?: string | undefined;
  status?: Status | undefined;
  sort: FeatureQuery["sort"];
  cursor?: string | undefined;
  limit: number;
}

export interface DecisionView {
  id: string;
  action: string;
  by: string;
  at: Temporal.Instant;
  reason?: string;
  note?: string;
}

export interface FeatureQuery {
  buildId?: string | undefined;
  category: string;
  status: Status;
  q?: string | undefined;
  signal?: string | undefined;
  source?: string | undefined;
  sort: "impact" | "name" | "id";
  cursor?: string | undefined;
  limit: number;
}

export interface DecideRequest {
  baseRevision: number;
  buildId?: string | undefined;
  actions: readonly CurationActionInput[];
  dryRun: boolean;
  label?: string | undefined;
}

export interface DecideResult {
  revision: number;
  dryRun: boolean;
  decisions: number;
  byCategory: Record<string, number>;
  bySignal: Record<string, number>;
  added: { category: string; ref: string }[];
  stations: { id: string; name: string }[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface CategoryView {
  key: string;
  enabled: boolean;
  definitionKey: string;
  authorDefinition: string | null;
  reviewPolicy: "strict" | "balanced" | "inclusive";
  options: Record<string, boolean | number>;
  counts: Record<Status, number> | null;
}

export interface CategoryUpdate {
  baseRevision: number;
  enabled?: boolean | undefined;
  reviewPolicy?: "strict" | "balanced" | "inclusive" | undefined;
  authorDefinition?: string | null | undefined;
  options?: Record<string, boolean | number | null> | undefined;
}

export interface CurationOptions {
  db: DatabaseSync;
  clock: Clock;
  library: MapLibrary;
  drafts: DraftStore;
  /** The `maps` bucket. Without it the queues answer 503, deciding on drafts still works. */
  store?: BlobStore;
  newId?: () => string;
  /** A build's region is picked from the border (`RegionFinder`). */
  regionFromBorder?: boolean;
}

const keyOf = (category: string, id: string) => `${category}\0${id}`;

/** Builds the patch of one edit and knows what the document will hold after each op. */
class PatchBuilder {
  readonly ops: PatchOp[] = [];
  #doc: Json;

  constructor(doc: Json) {
    this.#doc = structuredClone(doc);
  }

  #get(path: readonly string[]): Json | undefined {
    let node: Json | undefined = this.#doc;
    for (const key of path) {
      if (node === null || typeof node !== "object") return undefined;
      node = Array.isArray(node)
        ? node[Number(key)]
        : Object.hasOwn(node, key)
        ? node[key]
        : undefined;
    }
    return node;
  }

  #push(op: PatchOp): void {
    this.#doc = applyPatch(this.#doc, [op]).doc;
    this.ops.push(op);
  }

  /** Creates the objects on the way, and an empty array at the end. */
  #ensure(path: readonly string[], leaf: Json): void {
    for (let i = 1; i <= path.length; i++) {
      const prefix = path.slice(0, i);
      if (this.#get(prefix) !== undefined) continue;
      this.#push({
        op: "add",
        path: pointerOf(prefix),
        value: i === path.length ? structuredClone(leaf) : {},
      });
    }
  }

  array(path: readonly string[]): Json[] {
    const node = this.#get(path);
    return Array.isArray(node) ? node : [];
  }

  append(path: readonly string[], value: Json): void {
    this.#ensure(path, []);
    this.#push({ op: "add", path: pointerOf([...path, "-"]), value });
  }

  /** Sets a member of an object, creating the objects above it. */
  set(path: readonly string[], value: Json): void {
    this.#ensure(path.slice(0, -1), {});
    this.#push({ op: "add", path: pointerOf(path), value });
  }

  unset(path: readonly string[]): void {
    if (this.#get(path) !== undefined) {
      this.#push({ op: "remove", path: pointerOf(path) });
    }
  }

  /** Removes the items of an array that match, last to first so the indexes hold. */
  removeWhere(path: readonly string[], match: (item: Json) => boolean): void {
    const list = this.array(path);
    for (let i = list.length - 1; i >= 0; i--) {
      if (match(list[i]!)) {
        this.#push({ op: "remove", path: pointerOf([...path, String(i)]) });
      }
    }
  }
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(
    new DecompressionStream("gzip"),
  );
  return await new Response(stream).text();
}

function offsetOf(cursor: string | undefined): number {
  const n = Number(cursor);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function pageOf<T>(
  all: readonly T[],
  cursor: string | undefined,
  limit: number,
): Page<T> {
  const at = offsetOf(cursor);
  const items = all.slice(at, at + limit);
  return {
    items,
    nextCursor: at + limit < all.length ? String(at + limit) : null,
  };
}

export class MapCuration {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #library: MapLibrary;
  readonly #drafts: DraftStore;
  readonly #store: BlobStore | undefined;
  readonly #newId: () => string;
  readonly #cache = new Map<string, CandidatesFile>();

  constructor(options: CurationOptions) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#library = options.library;
    this.#drafts = options.drafts;
    this.#store = options.store;
    this.#newId = options.newId ?? (() => crypto.randomUUID());
    this.#regionFromBorder = options.regionFromBorder === true;
  }

  /** Builds take their region from the border, not from the draft. */
  readonly #regionFromBorder: boolean;

  // ---- Reading ----

  async summary(
    userId: string,
    mapId: string,
    buildId?: string,
  ): Promise<CurationSummaryView> {
    this.#library.owned(userId, mapId);
    const loaded = await this.#load(mapId, buildId);
    const { file } = loaded;
    const open = (kind: "merge" | "name") =>
      file.review.transit.filter((i) => i.kind === kind).length;
    return {
      buildId: loaded.buildId,
      matchesDraft: loaded.matchesDraft,
      categories: Object.entries(file.categories).map(([key, c]) => ({
        key,
        enabled: c.enabled,
        counts: countsOf(c.counts),
        overCap: c.overCap,
      })),
      stations: { merge: open("merge"), name: open("name") },
      // Items the author has not decided, pending decisions counted.
      coastline: this.#open(mapId, loaded, "coastline"),
      bodyOfWater: this.#open(mapId, loaded, "body_of_water"),
      orphans: {
        features: file.orphans.features.length,
        transit: file.orphans.transit.length,
      },
      decisions: this.#decisions(mapId).length +
        this.#overrideStamps(this.#document(mapId)).length,
    };
  }

  async features(
    userId: string,
    mapId: string,
    query: FeatureQuery,
  ): Promise<Page<FeatureItem>> {
    this.#library.owned(userId, mapId);
    verdictCategory(query.category);
    const loaded = await this.#load(mapId, query.buildId);
    const items = this.#views(mapId, loaded, query.category)
      .filter((v) => matches(v, query));
    items.sort(sorter(query.sort));
    return pageOf(items, query.cursor, query.limit);
  }

  /**
   * The new-since queue (02 §1.10): candidates that the build has and the
   * published version `since` did not, or whose source data changed. What the
   * author's own decisions changed (a rename, a move) does not count.
   */
  async newSince(
    userId: string,
    mapId: string,
    query: NewQuery,
  ): Promise<Page<NewFeatureItem>> {
    this.#library.owned(userId, mapId);
    if (query.category !== undefined) featureCategory(query.category);
    const loaded = await this.#load(mapId, query.buildId);
    const version = this.#library.versionByNumber(mapId, query.since);
    if (version === null) throw new MapError("map.version_not_found");
    if (version.summary?.candidates === undefined) {
      throw new MapError("map.build_not_ready");
    }
    const before = await this.#candidates(version.summary.candidates);
    const categories = query.category !== undefined
      ? [query.category]
      : CURATION_CATEGORIES.filter((k) => k in loaded.file.categories);
    const items: NewFeatureItem[] = [];
    for (const category of categories) {
      const old = new Map(
        (before.categories[category]?.candidates ?? []).map((c) => [c.id, c]),
      );
      const found = new Map<
        string,
        Pick<NewFeatureItem, "change" | "changes">
      >();
      for (const c of loaded.file.categories[category]?.candidates ?? []) {
        // A feature the author added is not new data.
        if (c.sources.every((s) => s.kind === "manual")) continue;
        const was = old.get(c.id);
        if (was === undefined) found.set(c.id, { change: "new", changes: [] });
        else {
          const changes = changedFields(c, was);
          if (changes.length > 0) {
            found.set(c.id, { change: "changed", changes });
          }
        }
      }
      for (const view of this.#views(mapId, loaded, category)) {
        const change = found.get(view.id);
        if (change === undefined) continue;
        if (
          query.status === undefined
            ? view.status === "outside_border"
            : view.status !== query.status
        ) continue;
        items.push({ ...view, ...change });
      }
    }
    items.sort(sorter(query.sort));
    return pageOf(items, query.cursor, query.limit);
  }

  async provenance(
    userId: string,
    mapId: string,
    category: string,
    ref: string,
    buildId?: string,
  ): Promise<FeatureProvenanceView> {
    this.#library.owned(userId, mapId);
    verdictCategory(category);
    const loaded = await this.#load(mapId, buildId);
    const view = this.#views(mapId, loaded, category).find((v) => v.id === ref);
    const record =
      (AREA_CATEGORIES.includes(category)
        ? areaRecords(loaded.file, category)
        : loaded.file.categories[category]?.candidates)?.find((c) =>
          c.id === ref
        );
    if (view === undefined) {
      throw new MapError("map.feature_not_found", { ref });
    }
    const snapshot = loaded.file.sourceSnapshot;
    const decisions = record?.decisions ?? [];
    // Decisions the build has not seen yet come after.
    const seen = new Set(decisions.map((d) => d.id));
    const pending = this.#decisions(mapId).filter((d) =>
      d.category === category && d.target === ref && !seen.has(d.id)
    );
    return {
      id: view.id,
      category,
      name: view.name,
      status: view.status,
      confidence: view.confidence,
      signals: view.signals,
      sources: view.sources.map((s) => ({
        ...s,
        sourceVersion: sourceVersion(s.kind, snapshot),
      })),
      selectedBy: record?.selectedBy ?? null,
      decisions: [...decisions, ...pending].map(decisionView),
      mergedFrom: record?.mergedFrom ?? [],
      manual: view.sources.some((s) => s.kind === "manual"),
    };
  }

  async stations(
    userId: string,
    mapId: string,
    query: {
      buildId?: string | undefined;
      kind?: "merge" | "name" | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<Page<StationQuestionView>> {
    this.#library.owned(userId, mapId);
    const loaded = await this.#load(mapId, query.buildId);
    const overrides = this.#overrides(mapId);
    const same = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((x) => b.includes(x));
    const items = loaded.file.review.transit
      .filter((i) => query.kind === undefined || i.kind === query.kind)
      .map((i) => {
        const stations = [
          ...new Map(
            i.refs.flatMap((r) => {
              const s = loaded.stationOf.get(r);
              return s === undefined ? [] : [[s.id, s] as const];
            }),
          ).values(),
        ];
        const answered = i.kind === "merge"
          ? overrides.merges.some((m) =>
            i.refs.every((r) => m.refs.includes(r))
          ) ||
            overrides.keepSeparate.some((k) => same(k.refs, i.refs))
          : overrides.stations.some((s) =>
            s.rename !== undefined &&
            // A rename may name the station by its id or by any stop of it.
            (i.refs.includes(s.ref) ||
              i.refs.some((r) =>
                loaded.stationOf.get(r) !== undefined &&
                loaded.stationOf.get(r) === loaded.stationOf.get(s.ref)
              ))
          );
        return {
          kind: i.kind,
          refs: i.refs,
          distanceM: i.distanceM ?? null,
          similarity: i.similarity ?? null,
          names: i.names ?? null,
          stations: stations.map((s) => ({
            id: s.id,
            name: s.name,
            lon: e6ToDeg(s.lonE6),
            lat: e6ToDeg(s.latE6),
          })),
          answered,
        };
      });
    return pageOf(items, query.cursor, query.limit);
  }

  async stationProvenance(
    userId: string,
    mapId: string,
    id: string,
    buildId?: string,
  ): Promise<StationProvenanceView> {
    this.#library.owned(userId, mapId);
    const loaded = await this.#load(mapId, buildId);
    const station = loaded.stationOf.get(id);
    if (station === undefined) {
      throw new MapError("map.feature_not_found", { ref: id });
    }
    const refs = new Set([station.id, station.anchor, ...station.members]);
    const snapshot = loaded.file.sourceSnapshot;
    const decisions = this.#overrideStamps(this.#document(mapId)).filter((o) =>
      o.refs.some((r) => refs.has(r))
    ).map((o) => decisionView({ ...o.stamp, action: o.action }));
    return {
      id: station.id,
      name: station.name,
      lon: e6ToDeg(station.lonE6),
      lat: e6ToDeg(station.latE6),
      members: station.members.map((ref) => {
        const kind = ref.startsWith("gtfs:")
          ? "gtfs" as const
          : ref.startsWith("manual:")
          ? "manual" as const
          : "osm" as const;
        return {
          // The format has no GTFS kind: a stop of a feed is listed by its ref.
          kind: kind === "gtfs" ? "osm" as const : kind,
          ref,
          sourceVersion: kind === "osm" ? snapshot.osmReplicationAt : null,
        };
      }),
      decisions,
    };
  }

  async areas(
    userId: string,
    mapId: string,
    query: {
      buildId?: string | undefined;
      kind: "coastline" | "body_of_water";
      status?: Status | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<Page<AreaItemView>> {
    this.#library.owned(userId, mapId);
    const loaded = await this.#load(mapId, query.buildId);
    const { file } = loaded;
    const views = new Map(
      this.#views(mapId, loaded, query.kind).map((v) => [v.id, v]),
    );
    const state = (id: string) => {
      const v = views.get(id)!;
      return { status: v.status, decision: v.decision, pending: v.pending };
    };
    const items: AreaItem[] = query.kind === "coastline"
      ? file.review.coastline.map((c) => {
        const mid = c.geometry.coordinates[
          Math.floor(c.geometry.coordinates.length / 2)
        ];
        return {
          id: c.id,
          ref: c.id,
          kind: "coastline" as const,
          name: null,
          lon: mid?.[0] ?? null,
          lat: mid?.[1] ?? null,
          areaM2: null,
          lengthM: c.lengthM,
          included: c.included,
          signals: [] as string[],
          ...state(c.id),
        };
      })
      : file.review.bodyOfWater.map((w) => ({
        id: w.id,
        ref: w.ref,
        kind: "body_of_water" as const,
        name: w.name ?? null,
        lon: e6ToDeg(w.lonE6),
        lat: e6ToDeg(w.latE6),
        areaM2: w.areaM2,
        lengthM: null,
        included: null,
        signals: w.signals,
        ...state(w.ref),
      }));
    return pageOf(
      query.status === undefined
        ? items
        : items.filter((i) => i.status === query.status),
      query.cursor,
      query.limit,
    );
  }

  async orphans(
    userId: string,
    mapId: string,
    buildId?: string,
  ): Promise<OrphansView> {
    this.#library.owned(userId, mapId);
    const { file } = await this.#load(mapId, buildId);
    return {
      features: file.orphans.features.map((o) => ({
        decisionId: o.decisionId,
        action: o.action,
        category: o.category,
        target: o.target,
        missing: o.missing ?? [],
      })),
      transit: file.orphans.transit,
    };
  }

  // ---- Deciding ----

  async decide(
    editor: Editor,
    mapId: string,
    request: DecideRequest,
  ): Promise<DecideResult> {
    this.#library.owned(editor.userId, mapId);
    const needsBuild = request.actions.some((a) =>
      a.type !== "add" && a.type !== "station.add"
    );
    // The only await comes before the draft is read, so the edit sees what was checked.
    const loaded = needsBuild ? await this.#load(mapId, request.buildId) : null;
    const draft = this.#drafts.document(mapId);
    if (draft === null) throw new MapError("map.not_found");
    if (draft.revision !== request.baseRevision) {
      throw new MapError("map.draft_conflict", { revision: draft.revision });
    }

    const run = new Run(
      this.#views.bind(this, mapId),
      loaded,
      new PatchBuilder(draft.document),
      this.#decisions(mapId),
      this.#manualStations(draft.document),
      this.#pendingRemovals(mapId),
      () => ({
        id: `dec_${this.#newId()}`,
        by: editor.userId,
        at: this.#clock.now().toString(),
      }),
      () => this.#newId().replaceAll("-", "").slice(0, 12),
    );
    for (const [index, action] of request.actions.entries()) {
      run.apply(action, index);
    }

    if (request.dryRun || run.builder.ops.length === 0) {
      const view = this.#drafts.get(mapId, editor.sessionId);
      return {
        ...run.result(draft.revision, true),
        canUndo: view?.canUndo ?? false,
        canRedo: view?.canRedo ?? false,
      };
    }
    const edited = this.#drafts.edit(
      mapId,
      editor,
      request.baseRevision,
      run.builder.ops,
      request.label ?? "curation",
    );
    return {
      ...run.result(edited.revision, false),
      canUndo: edited.canUndo,
      canRedo: edited.canRedo,
    };
  }

  // ---- Category definitions ----

  async categories(
    userId: string,
    mapId: string,
    buildId?: string,
  ): Promise<{ items: CategoryDefinitionView[] }> {
    this.#library.owned(userId, mapId);
    const file = (await this.#tryLoad(mapId, buildId))?.file ?? null;
    const keys = file === null
      ? CURATION_CATEGORIES
      : CURATION_CATEGORIES.filter((k) => k in file.categories);
    return { items: keys.map((key) => this.#category(mapId, key, file)) };
  }

  async updateCategory(
    editor: Editor,
    mapId: string,
    key: string,
    update: CategoryUpdate,
  ): Promise<{ revision: number; category: CategoryDefinitionView }> {
    this.#library.owned(editor.userId, mapId);
    if (!CURATION_CATEGORIES.includes(key)) {
      throw new MapError("map.feature_not_found", { ref: key });
    }
    // The options a category has are the ones its newest build resolved.
    const file = (await this.#tryLoad(mapId))?.file ?? null;
    const known = file?.categories[key]?.options ?? null;
    const draft = this.#drafts.document(mapId);
    if (draft === null) throw new MapError("map.not_found");
    const b = new PatchBuilder(draft.document);
    const base = ["categories", key];
    if (update.enabled !== undefined) {
      b.set([...base, "enabled"], update.enabled);
    }
    if (update.reviewPolicy !== undefined) {
      b.set([...base, "reviewPolicy"], update.reviewPolicy);
    }
    if (update.authorDefinition !== undefined) {
      const text = update.authorDefinition?.trim() ?? "";
      if (text === "") b.unset([...base, "authorDefinition"]);
      else b.set([...base, "authorDefinition"], text);
    }
    for (const [name, value] of Object.entries(update.options ?? {})) {
      if (known !== null) {
        if (!(name in known)) throw invalid("/options/" + name, "unknown");
        if (value !== null && typeof value !== typeof known[name]) {
          throw invalid("/options/" + name, "type");
        }
      }
      if (value === null) b.unset([...base, "options", name]);
      else b.set([...base, "options", name], value);
    }
    const revision = b.ops.length === 0 ? draft.revision : this.#drafts.edit(
      mapId,
      editor,
      update.baseRevision,
      b.ops,
      "category." + key,
    ).revision;
    return { revision, category: this.#category(mapId, key, file) };
  }

  // ---- Internals ----

  #document(mapId: string): { [key: string]: Json } {
    return (this.#drafts.document(mapId)?.document ?? {}) as {
      [key: string]: Json;
    };
  }

  #decisions(mapId: string): CurationDecision[] {
    const curation = this.#document(mapId).curation as
      | { decisions?: CurationDecision[] }
      | undefined;
    return curation?.decisions ?? [];
  }

  #overrides(mapId: string) {
    const overrides = ((this.#document(mapId).transit as
      | { overrides?: Record<string, unknown[]> }
      | undefined)?.overrides ?? {}) as Record<string, unknown[]>;
    return {
      stations: (overrides.stations ?? []) as {
        ref: string;
        rename?: string;
        remove?: unknown;
      }[],
      merges: (overrides.merges ?? []) as { refs: string[] }[],
      keepSeparate: (overrides.keepSeparate ?? []) as { refs: string[] }[],
    };
  }

  /** Station answers that carry a decision stamp. */
  #overrideStamps(doc: { [key: string]: Json }) {
    const overrides = ((doc.transit as { overrides?: Record<string, Json[]> })
      ?.overrides ?? {}) as Record<string, Json[]>;
    const out: {
      action: string;
      refs: string[];
      stamp: StampJson;
    }[] = [];
    const take = (
      list: Json[] | undefined,
      refsOf: (item: Record<string, Json>) => string[],
      actionOf: (item: Record<string, Json>) => string,
    ) => {
      for (const raw of list ?? []) {
        const item = raw as Record<string, Json>;
        const stamp = item.decision as unknown as StampJson | undefined;
        if (stamp === undefined) continue;
        out.push({ action: actionOf(item), refs: refsOf(item), stamp });
      }
    };
    take(
      overrides.stations,
      (i) => [i.ref as string],
      (i) =>
        i.remove !== undefined
          ? "station.remove"
          : i.move !== undefined
          ? "station.move"
          : "station.rename",
    );
    take(overrides.merges, (i) => i.refs as string[], () => "station.merge");
    take(overrides.splits, (i) => [i.ref as string], () => "station.split");
    take(
      overrides.keepSeparate,
      (i) => i.refs as string[],
      () => "station.keep_separate",
    );
    take(
      overrides.added,
      (i) => [`manual:${i.id as string}`],
      () => "station.add",
    );
    return out;
  }

  #open(mapId: string, loaded: Loaded, category: string): number {
    return this.#views(mapId, loaded, category).filter((v) =>
      v.status === "queue"
    ).length;
  }

  /** Refs of the stations the draft already removes. */
  #pendingRemovals(mapId: string): Set<string> {
    return new Set(
      this.#overrides(mapId).stations.filter((s) => s.remove !== undefined)
        .map((s) => s.ref),
    );
  }

  /** `manual:{id}` of the stations the draft adds. */
  #manualStations(doc: Json): Set<string> {
    const added =
      ((doc as { transit?: { overrides?: { added?: { id: string }[] } } })
        .transit?.overrides?.added) ?? [];
    return new Set(added.map((a) => `manual:${a.id}`));
  }

  #category(
    mapId: string,
    key: string,
    file: CandidatesFile | null,
  ): CategoryView {
    const config = ((this.#document(mapId).categories as
      | Record<string, Record<string, unknown>>
      | undefined)?.[key]) ?? {};
    const built = file?.categories[key];
    return {
      key,
      enabled: (config.enabled as boolean | undefined) ?? built?.enabled ??
        true,
      definitionKey: `map.category.${key}.definition`,
      authorDefinition: (config.authorDefinition as string | undefined) ?? null,
      reviewPolicy: (config.reviewPolicy as CategoryView["reviewPolicy"]) ??
        "balanced",
      options: {
        ...(built?.options ?? {}),
        ...((config.options as Record<string, boolean | number>) ?? {}),
      },
      counts: built === undefined ? null : countsOf(built.counts),
    };
  }

  /** The newest build's candidates, or null when there is none to read. */
  async #tryLoad(mapId: string, buildId?: string): Promise<Loaded | null> {
    try {
      return await this.#load(mapId, buildId);
    } catch (error) {
      // Definitions can be edited before the first build.
      if (
        error instanceof MapError &&
        (error.code === "map.build_not_ready" ||
          (error.code === "server.unavailable" && buildId === undefined))
      ) return null;
      throw error;
    }
  }

  #row(mapId: string, buildId?: string): BuildRow | null {
    const row = buildId === undefined
      ? this.#db.prepare(
        `SELECT id, input_hash, inputs_json, summary_json FROM map_builds
         WHERE map_id = ? AND state = 'succeeded'
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      ).get(mapId)
      : this.#db.prepare(
        `SELECT id, input_hash, inputs_json, summary_json FROM map_builds
         WHERE map_id = ? AND id = ?`,
      ).get(mapId, buildId);
    return (row as BuildRow | undefined) ?? null;
  }

  /** The candidates file of a build, read once. */
  async #candidates(
    ref: { path: string; sha256: string },
  ): Promise<CandidatesFile> {
    const { path, sha256 } = ref;
    let file = this.#cache.get(sha256);
    if (file === undefined) {
      if (this.#store === undefined) throw new MapError("server.unavailable");
      const blob = await this.#store.get(path);
      if (blob === null || await sha256Hex(blob.bytes) !== sha256) {
        throw new MapError("server.unavailable");
      }
      const parsed = CandidatesFile.safeParse(
        JSON.parse(await gunzip(blob.bytes)),
      );
      // A file in an older format: the build has to run again.
      if (!parsed.success) throw new MapError("map.build_not_ready");
      file = parsed.data;
      this.#cache.set(sha256, file);
      while (this.#cache.size > CACHE_SIZE) {
        this.#cache.delete(this.#cache.keys().next().value!);
      }
    }
    return file;
  }

  async #load(mapId: string, buildId?: string): Promise<Loaded> {
    const row = this.#row(mapId, buildId);
    if (row === null) {
      throw new MapError(
        buildId === undefined ? "map.build_not_ready" : "map.build_not_found",
      );
    }
    const summary = row.summary_json === null
      ? null
      : JSON.parse(row.summary_json) as BuildSummary;
    if (summary?.candidates === undefined) {
      throw new MapError("map.build_not_ready");
    }
    const file = await this.#candidates(summary.candidates);
    const stationOf = new Map<string, StationRecord>();
    for (const s of file.stations) {
      stationOf.set(s.id, s);
      stationOf.set(s.anchor, s);
      for (const m of s.members) stationOf.set(m, s);
    }
    const draft = this.#drafts.document(mapId);
    const inputs = buildInputsOf(
      this.#regionFromBorder
        ? withBuildRegion(draft?.document ?? {}, row.inputs_json)
        : draft?.document ?? {},
    );
    return {
      buildId: row.id,
      matchesDraft: inputs.ok &&
        await computeInputHash(inputs.inputs) === row.input_hash,
      file,
      inputs: JSON.parse(row.inputs_json),
      stationOf,
    };
  }

  /**
   * The features of a category as the author sees them: the build's
   * candidates with the draft's decisions on top, so a decision shows before
   * the next build, and manual features show at once.
   */
  #views(mapId: string, loaded: Loaded, category: string): FeatureItem[] {
    const byTarget = new Map<string, CurationDecision[]>();
    if (AREA_CATEGORIES.includes(category)) {
      for (const d of this.#decisions(mapId)) {
        if (d.category !== category) continue;
        const k = keyOf(d.category, d.target);
        byTarget.set(k, [...(byTarget.get(k) ?? []), d]);
      }
      return areaRecords(loaded.file, category).map((c) =>
        viewOf(c, byTarget.get(keyOf(c.category, c.id)) ?? [])
      );
    }
    const candidates = loaded.file.categories[category]?.candidates ?? [];
    for (const d of this.#decisions(mapId)) {
      const k = keyOf(d.category, d.target);
      byTarget.set(k, [...(byTarget.get(k) ?? []), d]);
    }
    const have = new Set(candidates.map((c) => c.id));
    const manual: CandidateRecord[] = [];
    for (const d of this.#decisions(mapId)) {
      if (d.action !== "add" || d.category !== category || have.has(d.target)) {
        continue;
      }
      manual.push({
        id: d.target,
        category: d.category,
        name: d.name,
        lonE6: Math.round(d.lon * 1e6),
        latE6: Math.round(d.lat * 1e6),
        confidence: "high",
        signals: [],
        suggestReject: false,
        status: "included",
        sources: [{ kind: "manual", ref: d.target }],
      });
    }
    return [...candidates, ...manual].map((c) =>
      viewOf(c, byTarget.get(keyOf(c.category, c.id)) ?? [])
    );
  }
}

interface AreaItem {
  id: string;
  ref: string;
  kind: "coastline" | "body_of_water";
  name: string | null;
  lon: number | null;
  lat: number | null;
  areaM2: number | null;
  lengthM: number | null;
  included: boolean | null;
  signals: string[];
  status: Status;
  decision: DecisionView | null;
  pending: boolean;
}

interface StampJson {
  id: string;
  by: string;
  at: string;
  reason?: string;
  note?: string;
}

function invalid(pointer: string, reason: string): MapError {
  return new MapError("map.draft_invalid", {}, [{
    pointer,
    code: "validation.invalid_value",
    params: { reason },
  }]);
}

function countsOf(c: Record<string, number>): Record<Status, number> {
  return {
    included: c.included ?? 0,
    queue: c.queue ?? 0,
    suggestion: c.suggestion ?? 0,
    rejected: c.rejected ?? 0,
    outside_border: c.outside_border ?? 0,
  };
}

function decisionView(
  d: {
    id: string;
    action: string;
    by: string;
    at: string;
    reason?: string;
    note?: string;
  },
): DecisionView {
  return {
    id: d.id,
    action: d.action,
    by: d.by,
    at: Temporal.Instant.from(d.at),
    ...(d.reason === undefined ? {} : { reason: d.reason }),
    ...(d.note === undefined ? {} : { note: d.note }),
  };
}

function sourceVersion(
  kind: string,
  snapshot: CandidatesFile["sourceSnapshot"],
): string | null {
  switch (kind) {
    case "osm":
      return snapshot.osmReplicationAt;
    case "overture":
      return snapshot.overtureRelease ?? null;
    case "wikidata":
      return snapshot.wikidataDumpAt ?? null;
    case "ourairports":
      return snapshot.ourAirportsDate ?? null;
    default:
      return null;
  }
}

/** Where the build left a review item: the newest accept or reject it applied. */
function areaStatus(
  decisions: readonly CurationDecision[] | undefined,
): Status {
  const last = decisions?.at(-1)?.action;
  return last === "accept"
    ? "included"
    : last === "reject"
    ? "rejected"
    : "queue";
}

/** The review items of the physical layers as candidates, so queues and decisions treat them alike. */
function areaRecords(
  file: CandidatesFile,
  category: string,
): CandidateRecord[] {
  const selected = (decisions: readonly CurationDecision[] | undefined) => {
    const last = decisions?.at(-1);
    return areaStatus(decisions) === "included" && last !== undefined
      ? { selectedBy: { decisionId: last.id } }
      : {};
  };
  if (category === "coastline") {
    return file.review.coastline.map((c) => {
      const mid = c.geometry.coordinates[
        Math.floor(c.geometry.coordinates.length / 2)
      ];
      return {
        id: c.id,
        category: "coastline" as const,
        lonE6: Math.round((mid?.[0] ?? 0) * 1e6),
        latE6: Math.round((mid?.[1] ?? 0) * 1e6),
        confidence: "medium" as const,
        signals: [],
        suggestReject: false,
        status: areaStatus(c.decisions),
        sources: [],
        ...(c.decisions === undefined ? {} : { decisions: c.decisions }),
        ...selected(c.decisions),
      };
    });
  }
  return file.review.bodyOfWater.map((w) => ({
    id: w.ref,
    category: "body_of_water" as const,
    ...(w.name === undefined ? {} : { name: w.name }),
    lonE6: w.lonE6,
    latE6: w.latE6,
    confidence: w.confidence,
    signals: w.signals,
    suggestReject: false,
    status: areaStatus(w.decisions),
    sources: [{ kind: "osm" as const, ref: w.ref }],
    areaHa: w.areaM2 / 10_000,
    ...(w.decisions === undefined ? {} : { decisions: w.decisions }),
    ...selected(w.decisions),
  }));
}

/** Closer than this, a move of the icon is a change of the source data. */
const MOVED_M = 25;
/** Areas differ by less than this share when the geometry was only redrawn. */
const AREA_TOLERANCE = 0.01;

/**
 * What the source data of a candidate changed since another build. What the
 * author's decisions did (a rename, a move, a merge) is left out.
 */
function changedFields(
  now: CandidateRecord,
  was: CandidateRecord,
): CurationChange[] {
  const has = (c: CandidateRecord, action: string) =>
    c.decisions?.some((d) => d.action === action) ?? false;
  const out: CurationChange[] = [];
  if (now.confidence !== was.confidence) out.push("confidence");
  const sameSet = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x) => b.includes(x));
  if (!sameSet(now.signals, was.signals)) out.push("signals");
  if ((now.osmTag ?? null) !== (was.osmTag ?? null)) out.push("tags");
  if ((now.openingHours ?? null) !== (was.openingHours ?? null)) {
    out.push("opening_hours");
  }
  if (
    now.areaHa !== undefined && was.areaHa !== undefined &&
    Math.abs(now.areaHa - was.areaHa) > AREA_TOLERANCE * was.areaHa
  ) out.push("area");
  if (
    (now.name ?? null) !== (was.name ?? null) &&
    !has(now, "rename") && !has(was, "rename")
  ) out.push("name");
  if (!has(now, "move") && !has(was, "move") && !has(now, "merge")) {
    const dLat = (now.latE6 - was.latE6) / 1e6 * 111_320;
    const dLon = (now.lonE6 - was.lonE6) / 1e6 * 111_320 *
      Math.cos(now.latE6 / 1e6 * Math.PI / 180);
    if (Math.hypot(dLat, dLon) > MOVED_M) out.push("location");
  }
  if (!has(now, "merge") && !has(was, "merge")) {
    const refs = (c: CandidateRecord) =>
      c.sources.filter((s) => s.kind !== "manual").map((s) => s.ref);
    if (!sameSet(refs(now), refs(was))) out.push("sources");
  }
  return out;
}

/** The verdict of the newest accept, reject or restore among the decisions. */
function viewOf(
  c: CandidateRecord,
  decisions: readonly CurationDecision[],
): FeatureItem {
  let status: Status = c.status;
  let name = c.name ?? null;
  let lonE6 = c.lonE6;
  let latE6 = c.latE6;
  for (const d of decisions) {
    if (
      d.action === "accept" || d.action === "reject" || d.action === "restore"
    ) {
      if (c.status === "outside_border") continue;
      status = d.action === "accept"
        ? "included"
        : d.action === "reject"
        ? "rejected"
        : RULE_STATUS[c.confidence];
    } else if (d.action === "rename") name = d.name;
    else if (d.action === "move") {
      lonE6 = Math.round(d.lon * 1e6);
      latE6 = Math.round(d.lat * 1e6);
    }
  }
  const newest = decisions.at(-1);
  const applied = new Set((c.decisions ?? []).map((d) => d.id));
  return {
    id: c.id,
    category: c.category,
    name,
    lon: e6ToDeg(lonE6),
    lat: e6ToDeg(latE6),
    confidence: c.confidence,
    signals: c.signals,
    suggestReject: c.suggestReject,
    status,
    builtStatus: c.status,
    sources: c.sources,
    openingHours: c.openingHours ?? null,
    areaHa: c.areaHa ?? null,
    mergeWith: c.mergeWith ?? [],
    osmTag: c.osmTag ?? null,
    impact: c.impact ?? null,
    line: c.path !== undefined,
    decision: newest === undefined ? null : decisionView(newest),
    pending: newest !== undefined && !applied.has(newest.id),
  };
}

function matches(
  v: FeatureItem,
  q: Pick<FeatureQuery, "status" | "q" | "signal" | "source">,
): boolean {
  if (v.status !== q.status) return false;
  if (q.signal !== undefined && !v.signals.includes(q.signal)) return false;
  if (q.source !== undefined && !v.sources.some((s) => s.kind === q.source)) {
    return false;
  }
  if (
    q.q !== undefined && q.q !== "" &&
    !(v.name ?? "").toLowerCase().includes(q.q.toLowerCase())
  ) return false;
  return true;
}

const byId = (a: FeatureItem, b: FeatureItem) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function sorter(sort: FeatureQuery["sort"]) {
  switch (sort) {
    case "impact":
      return (a: FeatureItem, b: FeatureItem) =>
        (b.impact ?? 0) - (a.impact ?? 0) || byId(a, b);
    case "name":
      return (a: FeatureItem, b: FeatureItem) =>
        (a.name ?? "￿").localeCompare(b.name ?? "￿") || byId(a, b);
    case "id":
      return byId;
  }
}

/** Turns the actions of one request into decisions and station answers in one patch. */
class Run {
  decisions = 0;
  readonly byCategory: Record<string, number> = {};
  readonly bySignal: Record<string, number> = {};
  readonly added: { category: string; ref: string }[] = [];
  /** The stations that bulk actions remove, for the preview. */
  readonly stations: { id: string; name: string }[] = [];
  /** Ids of the stations an action of this request removes. */
  readonly #removed = new Set<string>();
  /** Manual features created in this run, by `manual:{id}`, for later actions. */
  readonly #created = new Set<string>();
  readonly #cache = new Map<string, Map<string, FeatureItem>>();

  constructor(
    readonly views: (loaded: Loaded, category: string) => FeatureItem[],
    readonly loaded: Loaded | null,
    readonly builder: PatchBuilder,
    readonly existing: readonly CurationDecision[],
    readonly manualStations: ReadonlySet<string>,
    readonly pendingRemovals: ReadonlySet<string>,
    readonly stamp: () => { id: string; by: string; at: string },
    readonly shortId: () => string,
  ) {}

  result(revision: number, dryRun: boolean) {
    return {
      revision,
      dryRun,
      decisions: this.decisions,
      byCategory: this.byCategory,
      bySignal: this.bySignal,
      added: this.added,
      stations: this.stations.slice(0, MAX_CURATION_PREVIEW),
    };
  }

  /** The features of a category by id, built once per request. */
  #items(category: string): Map<string, FeatureItem> {
    let items = this.#cache.get(category);
    if (items === undefined) {
      items = new Map(this.views(this.loaded!, category).map((v) => [v.id, v]));
      this.#cache.set(category, items);
    }
    return items;
  }

  #count(view: FeatureItem): void {
    this.byCategory[view.category] = (this.byCategory[view.category] ?? 0) + 1;
    for (const s of view.signals) {
      this.bySignal[s] = (this.bySignal[s] ?? 0) + 1;
    }
  }

  #write(decision: Record<string, Json>): void {
    this.builder.append(["curation", "decisions"], decision);
    this.decisions++;
  }

  #feature(category: string, ref: string): FeatureItem {
    const view = this.#items(category).get(ref);
    if (view === undefined && !this.#pendingTarget(category, ref)) {
      throw new MapError("map.feature_not_found", { ref });
    }
    return view ?? {
      id: ref,
      category,
      name: null,
      lon: 0,
      lat: 0,
      confidence: "high",
      signals: [],
      suggestReject: false,
      status: "included",
      builtStatus: "included",
      sources: [],
      openingHours: null,
      areaHa: null,
      mergeWith: [],
      osmTag: null,
      impact: null,
      line: false,
      decision: null,
      pending: true,
    };
  }

  /** A feature that an earlier decision of the draft adds or moves into the category. */
  #pendingTarget(category: string, ref: string): boolean {
    return this.#created.has(ref) ||
      this.existing.some((d) =>
        d.target === ref &&
        ((d.action === "add" && d.category === category) ||
          (d.action === "recategorize" && d.to === category))
      );
  }

  #station(ref: string): void {
    if (this.manualStations.has(ref)) return;
    if (!this.loaded!.stationOf.has(ref)) {
      throw new MapError("map.feature_not_found", { ref });
    }
  }

  #targets(
    action: {
      targets?: { category: string; ref: string }[] | undefined;
      select?: unknown;
    },
    index: number,
  ): FeatureItem[] {
    if (action.targets !== undefined) {
      return action.targets.map((t, i) => {
        verdictCategory(t.category, `/actions/${index}/targets/${i}/category`);
        return this.#feature(t.category, t.ref);
      });
    }
    const s = action.select as {
      category: string;
      status: Status;
      signals?: string[];
      source?: string;
      q?: string;
      minImpact?: number;
    };
    verdictCategory(s.category, `/actions/${index}/select/category`);
    const found = [...this.#items(s.category).values()].filter((v) =>
      matches(v, {
        status: s.status,
        q: s.q,
        signal: undefined,
        source: s.source,
      }) &&
      (s.signals === undefined || s.signals.length === 0 ||
        s.signals.some((x) => v.signals.includes(x))) &&
      (v.impact ?? 0) >= (s.minImpact ?? 0)
    ).sort(sorter("impact"));
    if (found.length > MAX_TARGETS) {
      throw new MapError("map.patch_invalid", {}, [{
        pointer: "/actions",
        code: "validation.too_big",
        params: { maximum: MAX_TARGETS },
      }]);
    }
    return found;
  }

  apply(action: CurationActionInput, index: number): void {
    const stamp = this.stamp;
    switch (action.type) {
      case "accept":
      case "reject":
      case "restore": {
        const extra = action.type === "restore" ? {} : {
          ...(action.reason === undefined ? {} : { reason: action.reason }),
          ...(action.note === undefined ? {} : { note: action.note }),
        };
        for (const view of this.#targets(action, index)) {
          this.#write({
            ...stamp(),
            ...extra,
            action: action.type,
            category: view.category,
            target: view.id,
          });
          this.#count(view);
        }
        return;
      }
      case "rename": {
        featureCategory(action.category, `/actions/${index}/category`);
        const view = this.#feature(action.category, action.ref);
        this.#write({
          ...stamp(),
          action: "rename",
          category: action.category,
          target: action.ref,
          name: action.name,
        });
        this.#count(view);
        return;
      }
      case "move": {
        featureCategory(action.category, `/actions/${index}/category`);
        const view = this.#feature(action.category, action.ref);
        if (view.line) {
          throw new MapError("map.patch_invalid", {}, [{
            pointer: `/actions/${index}`,
            code: "validation.invalid_value",
            params: { reason: "line" },
          }]);
        }
        this.#write({
          ...stamp(),
          action: "move",
          category: action.category,
          target: action.ref,
          lon: action.lon,
          lat: action.lat,
        });
        this.#count(view);
        return;
      }
      case "recategorize": {
        featureCategory(action.category, `/actions/${index}/category`);
        pointCategory(action.to, `/actions/${index}/to`);
        const view = this.#feature(action.category, action.ref);
        this.#write({
          ...stamp(),
          action: "recategorize",
          category: action.category,
          target: action.ref,
          to: action.to,
        });
        this.#count(view);
        return;
      }
      case "merge": {
        featureCategory(action.category, `/actions/${index}/category`);
        const view = this.#feature(action.category, action.ref);
        for (const member of action.members) {
          this.#feature(action.category, member);
        }
        this.#write({
          ...stamp(),
          action: "merge",
          category: action.category,
          target: action.ref,
          members: action.members,
          ...(action.name === undefined ? {} : { name: action.name }),
          ...(action.point === undefined ? {} : { point: action.point }),
        });
        this.#count(view);
        return;
      }
      case "split": {
        featureCategory(action.category, `/actions/${index}/category`);
        const view = this.#feature(action.category, action.ref);
        this.#write({
          ...stamp(),
          action: "split",
          category: action.category,
          target: action.ref,
        });
        this.#count(view);
        return;
      }
      case "add": {
        pointCategory(action.category, `/actions/${index}/category`);
        const target = `manual:${this.shortId()}`;
        this.#write({
          ...stamp(),
          ...(action.note === undefined ? {} : { note: action.note }),
          action: "add",
          category: action.category,
          target,
          name: action.name,
          lon: action.lon,
          lat: action.lat,
        });
        this.#created.add(target);
        this.added.push({ category: action.category, ref: target });
        this.byCategory[action.category] =
          (this.byCategory[action.category] ?? 0) + 1;
        return;
      }
      case "station.merge":
        for (const ref of action.refs) this.#station(ref);
        this.#answer("merges", { refs: action.refs });
        return;
      case "station.keep_separate":
        for (const ref of action.refs) this.#station(ref);
        this.#answer("keepSeparate", { refs: action.refs });
        return;
      case "station.split":
        this.#station(action.ref);
        this.#answer("splits", { ref: action.ref });
        return;
      case "station.rename":
        this.#station(action.ref);
        this.#answer("stations", { ref: action.ref, rename: action.name });
        return;
      case "station.move":
        this.#station(action.ref);
        this.#answer("stations", {
          ref: action.ref,
          move: { lon: action.lon, lat: action.lat },
        });
        return;
      case "station.remove":
        this.#station(action.ref);
        this.#answer(
          "stations",
          { ref: action.ref, remove: { reason: action.reason } },
          action.reason,
          action.note,
        );
        return;
      case "station.remove_by_route": {
        const stations = this.loaded!.file.stations;
        if (!stations.some((s) => s.lines?.includes(action.route))) {
          throw new MapError("map.feature_not_found", { ref: action.route });
        }
        this.#removeStations(
          action,
          index,
          (s) => s.lines?.includes(action.route) ?? false,
        );
        return;
      }
      case "station.remove_near_border": {
        const border = this.loaded!.inputs.border;
        const bbox = border?.bbox;
        if (bbox === undefined) throw new MapError("map.build_not_ready");
        // The drawn border when the build has one, else its box.
        const area = border?.shapes?.length
          ? new ClipArea({
            bbox: bbox as [number, number, number, number],
            shapes: border.shapes,
          })
          : undefined;
        this.#removeStations(
          action,
          index,
          (s) =>
            (area?.drawn
              ? area.distanceToEdgeM(
                e6ToDeg(s.lonE6),
                e6ToDeg(s.latE6),
                action.maxDistanceM,
              )
              : distanceToBorderM(e6ToDeg(s.lonE6), e6ToDeg(s.latE6), bbox)) <=
              action.maxDistanceM,
        );
        return;
      }
      case "station.remove_by_departures":
        this.#removeStations(
          action,
          index,
          (s) =>
            s.departuresPerDay === undefined
              ? action.unscheduled === "remove"
              : s.departuresPerDay < action.minPerDay,
        );
        return;
      case "station.restore": {
        this.#station(action.ref);
        const station = this.loaded?.stationOf.get(action.ref);
        const refs = new Set([
          action.ref,
          ...(station === undefined
            ? []
            : [station.id, station.anchor, ...station.members]),
        ]);
        // The answers are taken back, not hidden by a later one.
        this.builder.removeWhere(
          ["transit", "overrides", "stations"],
          (item) => refs.has((item as { ref: string }).ref),
        );
        this.decisions++;
        return;
      }
      case "station.add": {
        const id = this.shortId();
        this.#answer("added", {
          id,
          name: action.name,
          lon: action.lon,
          lat: action.lat,
          modes: action.modes,
        });
        this.added.push({ category: "station", ref: `manual:${id}` });
        return;
      }
    }
  }

  /** One removal answer for every station of the build that `pick` takes, except those that are already removed. */
  #removeStations(
    action: { reason: string; note?: string | undefined },
    index: number,
    pick: (station: StationRecord) => boolean,
  ): void {
    const picked = this.loaded!.file.stations.filter((s) =>
      !this.#removed.has(s.id) &&
      ![s.id, s.anchor, ...s.members].some((r) =>
        this.pendingRemovals.has(r)
      ) &&
      pick(s)
    );
    if (picked.length > MAX_TARGETS) {
      throw new MapError("map.patch_invalid", {}, [{
        pointer: `/actions/${index}`,
        code: "validation.too_big",
        params: { maximum: MAX_TARGETS },
      }]);
    }
    for (const s of picked) {
      this.#answer(
        "stations",
        { ref: s.id, remove: { reason: action.reason } },
        action.reason,
        action.note,
      );
      this.#removed.add(s.id);
      this.stations.push({ id: s.id, name: s.name });
      this.byCategory["station"] = (this.byCategory["station"] ?? 0) + 1;
    }
  }

  #answer(
    list: string,
    value: Record<string, Json>,
    reason?: string,
    note?: string,
  ): void {
    const { id, by, at } = this.stamp();
    this.builder.append(["transit", "overrides", list], {
      ...value,
      decision: {
        id,
        by,
        at,
        ...(reason === undefined ? {} : { reason }),
        ...(note === undefined ? {} : { note }),
      },
    });
    this.decisions++;
  }
}

/**
 * Metres from a point to the border line, inside or outside, for a build that
 * has no drawn border (its border is the bounding box).
 */
export function distanceToBorderM(
  lon: number,
  lat: number,
  bbox: readonly number[],
): number {
  const [west, south, east, north] = bbox as [number, number, number, number];
  const perLat = 111_320;
  const perLon = perLat * Math.cos(lat * Math.PI / 180);
  const dx = Math.max(west - lon, 0, lon - east) * perLon;
  const dy = Math.max(south - lat, 0, lat - north) * perLat;
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy);
  return Math.min(
    (lon - west) * perLon,
    (east - lon) * perLon,
    (lat - south) * perLat,
    (north - lat) * perLat,
  );
}
