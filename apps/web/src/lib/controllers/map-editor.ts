// The map editor (03 §4.1, M3; 02 §1.2–1.7, §1.12): holds a map's draft, the
// edit lock, the autosave queue and the server's undo history, runs builds
// and publishes versions. The view gets a model and callbacks (V2-17); the
// transient state of the panels (the step, what is selected, what is being
// drawn) stays in the view.
//
// Edits are patches of the draft document, sent one at a time. Edits made
// while one is on its way wait and go out together as the next patch. Station
// decisions go through the curation routes, which write the draft on the
// server, so the draft is read again after each one.
import type { PatchOp } from "@jetlag/api";
import { type Api, ApiProblemError, NetworkError } from "@jetlag/client";
import {
  type BasemapSource,
  buildScene,
  type MapScene,
  TRANSIT_MODES,
} from "@jetlag/map";
import type {
  BorderPartView,
  DraftSaveState,
  ExcludeReason,
  MapAttributionEntry,
  MsgRef,
  PublishState,
  TransitMode,
  ValidationEntry,
} from "@jetlag/ui";
import {
  applyPatch,
  basicsPatch,
  borderPatch,
  type BuildState,
  type DraftDoc,
  type DraftExclusion,
  type EditorMapData,
  exclusionsPatch,
  laterStep,
  modesPatch,
  partsOfDoc,
  placeParts,
  type PlaceResult,
  reasonCode,
  systemPatch,
} from "./map-draft.ts";
import { accessedMaps, type MapSource } from "./stations.ts";

export type MapEditorApi = Pick<Api, "maps" | "mapVersions">;

export interface MapEditorDeps {
  api: MapEditorApi;
  mapId: string;
  apiBase: string;
  now: () => Temporal.Instant;
  /** Where the editor remembers the map's last build. */
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  /** How often a running build is read. */
  pollEvery?: Temporal.Duration;
  fetch?: typeof fetch;
  /** The language of place names in the search. */
  lang?: string | undefined;
}

/** The map the editor draws: the last build's, or the last published version's. */
export interface EditorMap {
  readonly versionId: string;
  readonly data: EditorMapData;
  readonly scene: MapScene;
  readonly basemap: BasemapSource | null;
  readonly attribution: readonly MapAttributionEntry[];
}

export interface MapEditorReady {
  readonly kind: "ready";
  readonly mapId: string;
  readonly title: string;
  readonly description: string;
  readonly doc: DraftDoc;
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly saveState: DraftSaveState;
  readonly savedAt: Temporal.Instant | undefined;
  /** The map's newest published version, when there is one. */
  readonly latestVersion: number | undefined;
  readonly map: EditorMap | undefined;
  readonly mapLoading: boolean;
  readonly build: BuildState | undefined;
  readonly building: boolean;
  /** Why the last build could not start, or a station decision failed. */
  readonly problem: MsgRef | undefined;
  readonly publish: {
    readonly state: PublishState;
    readonly version?: number | undefined;
  };
  /** The border step's place search (02 §1.3). */
  readonly places: PlaceSearchState;
  /** The Geofabrik region the border builds from (picked by the server). */
  readonly region?: DraftRegionView | undefined;
}

/** What `GET /v1/maps/{mapId}/draft/region` answers. */
export interface DraftRegionView {
  readonly path: string;
  readonly name: string;
  readonly parentName?: string | undefined;
  readonly bytes?: number | undefined;
  readonly capBytes: number;
  readonly overCap: boolean;
}

export interface PlaceSearchState {
  readonly query: string;
  readonly state: "idle" | "searching" | "done" | "error";
  readonly results: readonly PlaceResult[];
}

const NO_PLACES: PlaceSearchState = { query: "", state: "idle", results: [] };

export type MapEditorModel =
  | { readonly kind: "loading" }
  | { readonly kind: "notFound" }
  | { readonly kind: "failed" }
  | MapEditorReady;

export interface StationDecision {
  readonly type:
    | "rename"
    | "remove"
    | "restore"
    | "merge"
    | "add";
  readonly ref?: string;
  readonly name?: string;
  readonly reason?: ExcludeReason;
  readonly refs?: readonly string[];
  readonly at?: readonly [number, number];
  readonly modes?: readonly TransitMode[];
}

const BUILD_KEY = (mapId: string) => `jetlag.mapEditor.build.${mapId}`;

function problemCode(error: unknown): string | undefined {
  return error instanceof ApiProblemError ? error.code : undefined;
}

function storyOf(code: string | undefined): MsgRef {
  switch (code) {
    case "map.draft_incomplete":
      return { key: "maps.editor.problem.incomplete" };
    case "map.build_not_ready":
      return { key: "maps.editor.problem.buildFirst" };
    case "server.unavailable":
      return { key: "maps.editor.problem.unavailable" };
    case undefined:
      return { key: "maps.editor.problem.offline" };
    default:
      return { key: "maps.editor.problem.generic" };
  }
}

/** The stations and lines of a bundle, as the editor reads them. */
export function editorDataOf(bundle: {
  readonly strings: readonly string[];
  readonly stations: {
    readonly id: readonly string[];
    readonly name: readonly number[];
    readonly lonE6: readonly number[];
    readonly latE6: readonly number[];
    readonly modes: readonly number[];
  };
  readonly lines: {
    readonly id: readonly string[];
    readonly name: readonly number[];
    readonly color: readonly number[];
    readonly mode: readonly number[];
  };
  readonly patterns: {
    readonly line: readonly number[];
    readonly station: readonly (readonly number[])[];
    readonly source: readonly ("gtfs" | "osm")[];
  };
}): EditorMapData {
  const s = bundle.stations;
  // Coordinates are delta-encoded: each is the change from the one before.
  let lonE6 = 0;
  let latE6 = 0;
  const stations = s.id.map((id, i) => {
    lonE6 += s.lonE6[i]!;
    latE6 += s.latE6[i]!;
    return {
      id,
      name: bundle.strings[s.name[i]!] ?? id,
      at: [lonE6 / 1e6, latE6 / 1e6] as [number, number],
      modes: TRANSIT_MODES.filter((_, bit) => ((s.modes[i] ?? 0) >> bit) & 1),
    };
  });
  const of = bundle.lines.id.map(() => ({
    stations: new Set<string>(),
    source: "osm" as "gtfs" | "osm",
  }));
  bundle.patterns.line.forEach((line, p) => {
    const entry = of[line];
    if (entry === undefined) return;
    if (bundle.patterns.source[p] === "gtfs") entry.source = "gtfs";
    for (const index of bundle.patterns.station[p] ?? []) {
      const id = s.id[index];
      if (id !== undefined) entry.stations.add(id);
    }
  });
  const lines = bundle.lines.id.map((id, i) => ({
    id,
    name: bundle.strings[bundle.lines.name[i]!] ?? id,
    colour: `#${(bundle.lines.color[i] ?? 0).toString(16).padStart(6, "0")}`,
    mode: TRANSIT_MODES[bundle.lines.mode[i] ?? 0] ?? "bus",
    source: of[i]!.source,
    stations: [...of[i]!.stations],
  }));
  return { stations, lines };
}

export class MapEditorController {
  readonly #deps: MapEditorDeps;
  readonly #listeners = new Set<() => void>();
  #model: MapEditorModel = { kind: "loading" };
  #disposed = false;

  /** Edits not sent yet, and whether a request is on its way. */
  #pending: PatchOp[] = [];
  #labels: string[] = [];
  #sending = false;
  #lockTimer: ReturnType<typeof setTimeout> | undefined;
  #pollTimer: ReturnType<typeof setTimeout> | undefined;
  /** Build ids by the version id their files have. */
  readonly #buildOf = new Map<string, string>();
  readonly #maps: MapSource;

  constructor(deps: MapEditorDeps) {
    this.#deps = deps;
    this.#maps = accessedMaps({
      access: async (input) => {
        const buildId = this.#buildOf.get(input.versionId);
        if (buildId !== undefined) {
          return await deps.api.maps.builds.access({
            mapId: deps.mapId,
            buildId,
          });
        }
        return await deps.api.mapVersions.access({
          versionId: input.versionId,
        });
      },
      apiBase: deps.apiBase,
      now: deps.now,
      ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    });
  }

  get model(): MapEditorModel {
    return this.#model;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#lockTimer);
    clearTimeout(this.#pollTimer);
    this.#listeners.clear();
  }

  #emit(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #set(model: MapEditorModel): void {
    if (this.#disposed) return;
    this.#model = model;
    this.#emit();
  }

  #ready(): MapEditorReady | undefined {
    return this.#model.kind === "ready" ? this.#model : undefined;
  }

  #patch(change: Partial<MapEditorReady>): void {
    const ready = this.#ready();
    if (ready !== undefined) this.#set({ ...ready, ...change });
  }

  // ---- Loading ----

  async start(): Promise<void> {
    const { api, mapId } = this.#deps;
    try {
      const [map, draft] = await Promise.all([
        api.maps.get({ mapId }),
        api.maps.draft.get({ mapId }),
      ]);
      if (!map.mine) {
        this.#set({ kind: "notFound" });
        return;
      }
      this.#set({
        kind: "ready",
        mapId,
        title: map.title,
        description: map.description ?? "",
        doc: draft.document as DraftDoc,
        revision: draft.revision,
        canUndo: draft.canUndo,
        canRedo: draft.canRedo,
        saveState: "saved",
        savedAt: Temporal.Instant.from(String(draft.updatedAt)),
        latestVersion: map.latestVersion?.number,
        map: undefined,
        mapLoading: false,
        build: undefined,
        building: false,
        problem: undefined,
        publish: { state: "idle" },
        places: NO_PLACES,
      });
      await this.#lock(false);
      if (draft.document["border"] !== undefined) void this.#refreshRegion();
      const remembered = this.#remembered();
      if (remembered !== undefined) {
        await this.#follow(remembered);
      } else if (map.latestVersion !== null) {
        await this.#loadMap(String(map.latestVersion.id));
      }
    } catch (error) {
      const code = problemCode(error);
      this.#set({
        kind: code === "map.not_found" || code === "auth.forbidden"
          ? "notFound"
          : "failed",
      });
    }
  }

  #remembered(): string | undefined {
    try {
      return this.#deps.storage?.getItem(BUILD_KEY(this.#deps.mapId)) ??
        undefined;
    } catch {
      return undefined;
    }
  }

  #remember(buildId: string): void {
    try {
      this.#deps.storage?.setItem(BUILD_KEY(this.#deps.mapId), buildId);
    } catch {
      // A private window: the editor builds again next time.
    }
  }

  /** Takes or renews the edit lock, and renews it before it runs out. */
  async #lock(takeOver: boolean): Promise<void> {
    clearTimeout(this.#lockTimer);
    try {
      const lock = await this.#deps.api.maps.draft.lock({
        mapId: this.#deps.mapId,
        takeOver,
      });
      this.#onLock(lock);
    } catch (error) {
      if (problemCode(error) === "map.draft_locked") {
        this.#patch({ saveState: "readOnly" });
      }
    }
  }

  #onLock(lock: { heldBySelf: boolean; expiresAt: unknown }): void {
    if (!lock.heldBySelf) {
      this.#patch({ saveState: "readOnly" });
      return;
    }
    const ready = this.#ready();
    if (ready?.saveState === "readOnly") this.#patch({ saveState: "saved" });
    const until = Temporal.Instant.from(String(lock.expiresAt));
    const ms = Math.max(
      5_000,
      until.since(this.#deps.now()).total("milliseconds") / 2,
    );
    clearTimeout(this.#lockTimer);
    this.#lockTimer = setTimeout(() => void this.#lock(false), ms);
  }

  async takeOver(): Promise<void> {
    await this.#lock(true);
    await this.reload();
  }

  /** Reads the draft again (after a conflict, or a decision made on the server). */
  async reload(): Promise<void> {
    try {
      const draft = await this.#deps.api.maps.draft.get({
        mapId: this.#deps.mapId,
      });
      this.#pending = [];
      this.#labels = [];
      const ready = this.#ready();
      this.#patch({
        doc: draft.document as DraftDoc,
        revision: draft.revision,
        canUndo: draft.canUndo,
        canRedo: draft.canRedo,
        savedAt: Temporal.Instant.from(String(draft.updatedAt)),
        saveState: ready?.saveState === "readOnly" ? "readOnly" : "saved",
      });
      // Whether the build is of the draft as the server has it: it knows.
      const build = this.#ready()?.build;
      if (build !== undefined) await this.#follow(build.id);
    } catch {
      this.#patch({ saveState: "offline" });
    }
  }

  // ---- Edits ----

  /** Changes the document here at once, and queues the patch. */
  #edit(ops: readonly PatchOp[], label: string): void {
    const ready = this.#ready();
    if (ready === undefined || ops.length === 0) return;
    if (ready.saveState === "readOnly" || ready.saveState === "conflict") {
      return;
    }
    const doc = applyPatch(ready.doc, ops) as DraftDoc;
    this.#pending.push(...ops);
    this.#labels.push(label);
    this.#patch({ doc, saveState: "saving", ...this.#staled() });
    void this.#flush();
  }

  /** A change of the draft makes a matching build stale until it is read again. */
  #staled(): Partial<MapEditorReady> {
    const build = this.#ready()?.build;
    if (build === undefined || !build.matchesDraft) return {};
    return { build: { ...build, matchesDraft: false } };
  }

  async #flush(): Promise<void> {
    if (this.#sending) return;
    while (this.#pending.length > 0) {
      const ready = this.#ready();
      if (ready === undefined) return;
      const patch = this.#pending;
      const label = this.#labels.length === 1 ? this.#labels[0] : undefined;
      this.#pending = [];
      this.#labels = [];
      this.#sending = true;
      try {
        const result = await this.#deps.api.maps.draft.edit({
          mapId: this.#deps.mapId,
          baseRevision: ready.revision,
          patch,
          ...(label === undefined ? {} : { label }),
        });
        this.#onLock(result.lock);
        this.#patch({
          revision: result.revision,
          canUndo: result.canUndo,
          canRedo: result.canRedo,
          savedAt: Temporal.Instant.from(String(result.updatedAt)),
          saveState: this.#pending.length > 0 ? "saving" : "saved",
        });
      } catch (error) {
        const code = problemCode(error);
        if (error instanceof NetworkError) {
          // The edits wait here and go with the next one.
          this.#pending = [...patch, ...this.#pending];
          this.#patch({ saveState: "offline" });
        } else if (code === "map.draft_locked") {
          this.#patch({ saveState: "readOnly" });
        } else {
          // A conflict, or a patch the server refused: the draft here is
          // not the server's any more. Load it again.
          this.#patch({ saveState: "conflict" });
        }
        return;
      } finally {
        this.#sending = false;
      }
    }
  }

  /** Sends what waits, for example after coming back online. */
  retry(): void {
    const ready = this.#ready();
    if (ready?.saveState !== "offline") return;
    this.#patch({ saveState: "saving" });
    void this.#flush();
  }

  async #step(kind: "undo" | "redo"): Promise<void> {
    const ready = this.#ready();
    if (ready === undefined || this.#sending || this.#pending.length > 0) {
      return;
    }
    if (ready.saveState === "readOnly" || ready.saveState === "conflict") {
      return;
    }
    this.#sending = true;
    this.#patch({ saveState: "saving" });
    try {
      const result = await this.#deps.api.maps.draft[kind]({
        mapId: this.#deps.mapId,
        baseRevision: ready.revision,
      });
      const now = this.#ready();
      if (now === undefined) return;
      const doc = applyPatch(now.doc, result.applied) as DraftDoc;
      this.#onLock(result.lock);
      this.#patch({
        doc,
        revision: result.revision,
        canUndo: result.canUndo,
        canRedo: result.canRedo,
        savedAt: Temporal.Instant.from(String(result.updatedAt)),
        saveState: "saved",
        ...this.#staled(),
      });
    } catch (error) {
      const code = problemCode(error);
      this.#patch({
        saveState: error instanceof NetworkError
          ? "offline"
          : code === "map.draft_locked"
          ? "readOnly"
          : code === "map.nothing_to_undo" || code === "map.nothing_to_redo"
          ? "saved"
          : "conflict",
      });
    } finally {
      this.#sending = false;
    }
  }

  undo(): Promise<void> {
    return this.#step("undo");
  }

  redo(): Promise<void> {
    return this.#step("redo");
  }

  // ---- Steps ----

  async setTitle(title: string): Promise<void> {
    const ready = this.#ready();
    const trimmed = title.trim();
    if (ready === undefined || trimmed === "" || trimmed === ready.title) {
      return;
    }
    this.#patch({ title: trimmed });
    try {
      await this.#deps.api.maps.update({ mapId: ready.mapId, title: trimmed });
    } catch {
      this.#patch({ title: ready.title, problem: storyOf(undefined) });
    }
  }

  async setDescription(description: string): Promise<void> {
    const ready = this.#ready();
    if (ready === undefined || description === ready.description) return;
    this.#patch({ description });
    try {
      await this.#deps.api.maps.update({
        mapId: ready.mapId,
        description: description.trim() === "" ? null : description,
      });
    } catch {
      this.#patch({
        description: ready.description,
        problem: storyOf(undefined),
      });
    }
  }

  setRegion(region: string): void {
    const ready = this.#ready();
    if (ready === undefined || ready.doc.region === region) return;
    this.#edit(basicsPatch({ region }), "region");
  }

  setTimeZone(zone: string): void {
    const ready = this.#ready();
    if (ready === undefined || ready.doc.primaryTimeZone === zone) return;
    this.#edit(basicsPatch({ primaryTimeZone: zone }), "timeZone");
  }

  setBorder(parts: readonly BorderPartView[]): void {
    const ready = this.#ready();
    if (ready === undefined) return;
    this.#edit(borderPatch(ready.doc, parts), "border");
    void this.#refreshRegion();
    if (ready.doc.primaryTimeZone === undefined) void this.#defaultZone();
  }

  /**
   * A map with no time zone yet takes the zone where its border is (Turin:
   * Europe/Rome). The author can change it in Basics; one they picked is
   * never replaced.
   */
  async #defaultZone(): Promise<void> {
    await this.#settled();
    const bbox = this.#ready()?.doc.border?.bbox;
    if (bbox === undefined) return;
    try {
      const { zone } = await this.#deps.api.maps.placeZone({
        lon: (bbox[0] + bbox[2]) / 2,
        lat: (bbox[1] + bbox[3]) / 2,
      });
      if (zone !== null && this.#ready()?.doc.primaryTimeZone === undefined) {
        this.setTimeZone(zone);
      }
    } catch (error) {
      // No default: the author picks the zone in Basics.
      console.error(error);
    }
  }

  // ---- The region ----

  #regionAsk = 0;

  /**
   * The Geofabrik region the server would build the border from, once the
   * border is saved: shown in Review, with a warning over the extract cap.
   */
  async #refreshRegion(): Promise<void> {
    const mine = ++this.#regionAsk;
    await this.#settled();
    if (mine !== this.#regionAsk || this.#ready() === undefined) return;
    try {
      const { region } = await this.#deps.api.maps.draft.region({
        mapId: this.#deps.mapId,
      });
      if (mine === this.#regionAsk) {
        this.#patch({ region: region ?? undefined });
      }
    } catch (error) {
      console.error(error);
      if (mine === this.#regionAsk) this.#patch({ region: undefined });
    }
  }

  setExclusions(zones: readonly DraftExclusion[]): void {
    this.#edit(exclusionsPatch(zones), "exclusions");
  }

  setMode(mode: TransitMode, on: boolean): void {
    const ready = this.#ready();
    if (ready === undefined) return;
    this.#edit(modesPatch(ready.doc, mode, on), "modes");
  }

  setSystem(systemId: string, included: boolean): void {
    const ready = this.#ready();
    if (ready === undefined) return;
    this.#edit(systemPatch(ready.doc, systemId, included), "transit");
  }

  /** A station decision (02 §1.6), written into the draft by the curation route. */
  async decide(decision: StationDecision): Promise<boolean> {
    const ready = this.#ready();
    if (ready === undefined || ready.saveState === "readOnly") return false;
    await this.#settled();
    const now = this.#ready();
    if (now === undefined) return false;
    const action = actionOf(decision);
    if (action === undefined) return false;
    this.#patch({ saveState: "saving", problem: undefined });
    try {
      const result = await this.#deps.api.maps.curation.decide({
        mapId: now.mapId,
        baseRevision: now.revision,
        ...(now.build?.state === "succeeded" ? { buildId: now.build.id } : {}),
        actions: [action],
      });
      this.#patch({ canUndo: result.canUndo, canRedo: result.canRedo });
      await this.reload();
      return true;
    } catch (error) {
      const code = problemCode(error);
      this.#patch({
        saveState: code === "map.draft_conflict"
          ? "conflict"
          : code === "map.draft_locked"
          ? "readOnly"
          : "saved",
        problem: storyOf(error instanceof NetworkError ? undefined : code),
      });
      return false;
    }
  }

  /** Waits for the queue to be sent. */
  async #settled(): Promise<void> {
    while (this.#sending || this.#pending.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.#disposed) return;
      const state = this.#ready()?.saveState;
      if (state === "offline" || state === "conflict") return;
    }
  }

  dismissProblem(): void {
    this.#patch({ problem: undefined });
  }

  // ---- Builds ----

  /** Builds the draft as it is now (02 §2.4). The same inputs reuse a build. */
  async build(): Promise<void> {
    const ready = this.#ready();
    if (ready === undefined || ready.building) return;
    this.#patch({ building: true, problem: undefined });
    await this.#settled();
    try {
      const build = await this.#deps.api.maps.builds.start({
        mapId: ready.mapId,
      });
      this.#remember(build.id);
      this.#onBuild(build);
    } catch (error) {
      this.#patch({
        building: false,
        problem: storyOf(
          error instanceof NetworkError ? undefined : problemCode(error),
        ),
      });
    }
  }

  async #follow(buildId: string): Promise<void> {
    try {
      const build = await this.#deps.api.maps.builds.get({
        mapId: this.#deps.mapId,
        buildId,
      });
      this.#onBuild(build);
    } catch {
      // The build is gone (an api restart forgets running builds' events).
    }
  }

  #onBuild(
    build: Awaited<ReturnType<MapEditorApi["maps"]["builds"]["get"]>>,
  ): void {
    const ready = this.#ready();
    if (ready === undefined) return;
    const started = build.events.findLast((e) => e.type === "step.started");
    const previous = ready.build?.id === build.id ? ready.build : undefined;
    const state: BuildState = {
      id: build.id,
      state: build.state,
      // The server answers `running` from the moment it is queued; no step
      // has started until a builder takes it.
      queued: build.state === "running" && started === undefined &&
        previous?.step === undefined,
      matchesDraft: build.matchesDraft && this.#pending.length === 0,
      // A step never goes back while the same build runs (a reload that
      // caught a replay must not show an older step).
      step: laterStep(previous?.step, started?.step),
      failure: build.failure?.code,
      ...(build.finishedAt === null || build.finishedAt === undefined
        ? {}
        : { finishedAt: Temporal.Instant.from(String(build.finishedAt)) }),
      versionId: build.result?.versionId,
      entries: (build.result?.report.entries ?? []) as ValidationEntry[],
    };
    this.#patch({
      build: state,
      building: build.state === "running",
    });
    clearTimeout(this.#pollTimer);
    if (build.state === "running") {
      const every = this.#deps.pollEvery ??
        Temporal.Duration.from({ seconds: 1 });
      this.#pollTimer = setTimeout(
        () => void this.#follow(build.id),
        every.total("milliseconds"),
      );
      return;
    }
    if (build.state === "succeeded" && build.result !== null) {
      this.#buildOf.set(build.result.versionId, build.id);
      if (ready.map?.versionId !== build.result.versionId) {
        void this.#loadMap(build.result.versionId);
      }
    }
  }

  async #loadMap(versionId: string): Promise<void> {
    this.#patch({ mapLoading: true });
    try {
      const pack = await this.#maps.pack(versionId);
      const file = await this.#maps.basemap(versionId).catch(() => null);
      const index = pack.geoMap.prepared.index;
      this.#patch({
        mapLoading: false,
        map: {
          versionId,
          data: editorDataOf(index.bundle),
          scene: buildScene(index, pack.workerMap.layers),
          basemap: file === null
            ? null
            : { url: file.url, maxZoom: file.maxZoom },
          attribution: index.bundle
            .attribution as readonly MapAttributionEntry[],
        },
      });
    } catch (error) {
      console.error(error);
      this.#patch({ mapLoading: false });
    }
  }

  // ---- The place search ----

  #placeSearch = 0;

  /**
   * Searches places with an outline (the server asks OpenStreetMap). An empty
   * query clears the results. Only the newest search's answer is kept.
   */
  async searchPlaces(query: string): Promise<void> {
    const q = query.trim();
    const mine = ++this.#placeSearch;
    if (q.length < 2) {
      this.#patch({ places: { query, state: "idle", results: [] } });
      return;
    }
    this.#patch({ places: { query, state: "searching", results: [] } });
    try {
      const answer = await this.#deps.api.maps.places({
        q,
        ...(this.#deps.lang === undefined ? {} : { lang: this.#deps.lang }),
      });
      if (mine !== this.#placeSearch) return;
      this.#patch({
        places: {
          query,
          state: "done",
          results: answer.items as readonly PlaceResult[],
        },
      });
    } catch (error) {
      if (mine !== this.#placeSearch) return;
      console.error(error);
      this.#patch({ places: { query, state: "error", results: [] } });
    }
  }

  /**
   * Adds a found place to the border, or cuts it out of it. The search is
   * done with: its results clear.
   */
  addPlace(id: string, mode: "add" | "subtract"): void {
    const ready = this.#ready();
    const place = ready?.places.results.find((p) => p.id === id);
    if (ready === undefined || place === undefined) return;
    const stamp = this.#deps.now().epochMilliseconds.toString(36);
    const added = placeParts(place, mode, (i) => `place-${id}-${stamp}-${i}`);
    if (added.length === 0) return;
    this.setBorder([...partsOfDoc(ready.doc), ...added]);
    this.#patch({ places: NO_PLACES });
  }

  // ---- Publishing ----

  async publish(
    changelog: string,
    acknowledged: ReadonlySet<number>,
  ): Promise<void> {
    const ready = this.#ready();
    const build = ready?.build;
    if (ready === undefined || build === undefined) return;
    this.#patch({ publish: { state: "publishing" } });
    try {
      const version = await this.#deps.api.maps.publish({
        mapId: ready.mapId,
        buildId: build.id,
        changelog,
        acknowledgedWarnings: [...acknowledged],
      });
      this.#patch({
        publish: { state: "published", version: version.number },
        latestVersion: version.number,
      });
    } catch (error) {
      console.error(error);
      this.#patch({ publish: { state: "failed" } });
    }
  }
}

function actionOf(decision: StationDecision) {
  switch (decision.type) {
    case "rename":
      return decision.ref === undefined || decision.name === undefined
        ? undefined
        : {
          type: "station.rename" as const,
          ref: decision.ref,
          name: decision.name,
        };
    case "remove":
      return decision.ref === undefined ? undefined : {
        type: "station.remove" as const,
        ref: decision.ref,
        reason: reasonCode(decision.reason ?? "other"),
      };
    case "restore":
      return decision.ref === undefined
        ? undefined
        : { type: "station.restore" as const, ref: decision.ref };
    case "merge":
      return decision.refs === undefined || decision.refs.length < 2
        ? undefined
        : { type: "station.merge" as const, refs: [...decision.refs] };
    case "add":
      return decision.name === undefined || decision.at === undefined ||
          decision.modes === undefined || decision.modes.length === 0
        ? undefined
        : {
          type: "station.add" as const,
          name: decision.name,
          lon: decision.at[0],
          lat: decision.at[1],
          modes: [...decision.modes],
        };
  }
}
