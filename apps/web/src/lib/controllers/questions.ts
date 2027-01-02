// The controller of the Questions tab (03 §5.3–5.5, §6.5). It asks the rules
// which questions can be asked and why one cannot, reads the pinned map for
// the "This question uses" block, follows the asker's position, and sends the
// three intents of asking through the outbox: StartThermometer,
// CancelThermometer and AskQuestion. The server decides and computes the
// answer from the hider's position; seekers get it when the hider sends it.
// Views get the snapshot and callbacks, never this.
import { intentPayload, type MapPack, type OutboxRecord } from "@jetlag/client";
import {
  activeRun,
  composer,
  curseHooks,
  type GeoPort,
  getQuestion,
  isFixUsable,
  type Length,
  type MapLayerId,
  openMoveWindow,
  openQuestion,
  type QuestionDef,
  questionGate,
  type QuestionPorts,
  type RunRecord,
  type UnitSystem,
} from "@jetlag/rules";
import type { TextContent } from "@jetlag/ui";
import type {
  CatalogView,
  DraftView,
  HistoryItem,
  LocationView,
  MapState,
  ThermometerView,
  WhatCountsView,
} from "../../views/questions.ts";
import { ref } from "../screens.ts";
import {
  crowFlightM,
  type DeviceFix,
  followLocation,
  type LocationEvent,
  type LocationSource,
  metresOf,
} from "./ask-location.ts";
import type { GameController, GameReady } from "./game.ts";
import {
  catalogOf,
  costOf,
  distanceOf,
  historyItemOf,
  historyOf,
  reasonRef,
  refOf,
  usesOf,
} from "./questions-model.ts";
import type { MapSource } from "./stations.ts";
import {
  awaitScene,
  type LoadedScene,
  outcomesOf,
  questionShapeOf,
  type SceneSource,
} from "./question-preview.ts";

export interface QuestionsReady {
  readonly kind: "ready";
  /** Seekers ask. Spectators read. */
  readonly canAsk: boolean;
  readonly catalog: CatalogView;
  /** This run's questions, newest first. */
  readonly history: readonly HistoryItem[];
  /** The server's time as of this snapshot, for "8 minutes ago". */
  readonly now: Temporal.Instant;
  readonly draft: DraftView | undefined;
  readonly thermometer: ThermometerView | undefined;
  readonly whatCounts: WhatCountsView | undefined;
  readonly map: MapState;
}

export type QuestionsSnapshot = { readonly kind: "loading" } | QuestionsReady;

export interface QuestionsControllerOptions {
  game: GameController;
  maps: MapSource;
  /** `undefined`: the device has no way to ask where it is. */
  location: LocationSource | undefined;
  /** The game's map, for the preview of a question. */
  scene?: SceneSource | undefined;
}

/** The questions a thermometer sheet or a draft holds open. */
interface Draft {
  defId: string;
  mode: "ask" | "start";
  /** Custom radar distance, in the game's unit. */
  distance: number;
  sending: { requestId: string | undefined } | undefined;
  notice: TextContent | undefined;
}

const DISTANCE_UNIT = {
  metric: { unit: "km", initial: 5, min: 1, max: 200, step: 1 },
  imperial: { unit: "mi", initial: 3, min: 1, max: 125, step: 1 },
} as const;

/** How long the sheet waits for the server before it calls the question queued. */
const QUEUED_AFTER_MS = 2500;

/** The map is not there yet, or cannot be read: every layer counts. */
const OPEN_GEO: GeoPort = {
  layerAvailable: () => true,
  hasFeature: () => false,
  pinsFarEnough: (start, end, distance) =>
    crowFlightM(start, end) >= metresOf(distance),
  seekerSideFacts: () => ({}),
  seekersTransit: () => ({ onMovingTransit: false, routePattern: null }),
  computeAnswer: () => ({ status: "location_unavailable", reason: "missing" }),
};

export const mapVersionLabel = (id: string): string =>
  id.replace(/^mv_/, "").slice(-6);

type Listener = () => void;

export class QuestionsController {
  readonly #o: QuestionsControllerOptions;
  readonly #listeners = new Set<Listener>();
  #unwatchGame: (() => void) | undefined;
  #stopLocation: (() => void) | undefined;
  #snapshot: QuestionsSnapshot = { kind: "loading" };
  #pack: MapPack | undefined;
  #map: MapState = "loading";
  #fix: DeviceFix | undefined;
  #locationFailure: "denied" | "unavailable" | undefined;
  #draft: Draft | undefined;
  #whatCounts: string | undefined;
  /** The thermometer's finish or cancel on its way. */
  #finishing: { requestId: string | undefined } | undefined;
  #thermometerNotice: TextContent | undefined;
  #usesKey = "";
  #usesValue: DraftView["uses"];
  #scene: LoadedScene | undefined;
  #stopScene: (() => void) | undefined;
  #previewKey = "";
  #previewValue: DraftView["preview"];
  #stopped = false;

  constructor(options: QuestionsControllerOptions) {
    this.#o = options;
  }

  snapshot(): QuestionsSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Follows the game and loads the map. */
  start(): void {
    this.#unwatchGame = this.#o.game.onChange(() => this.#recompute());
    this.#stopScene = awaitScene(this.#o.scene, (scene) => {
      this.#scene = scene;
      this.#previewKey = "";
      this.#recompute();
    });
    this.#recompute();
    const game = this.#o.game.snapshot();
    if (game.kind === "ready") void this.#loadMap(game.facts.mapVersionId);
    else {
      const stop = this.#o.game.onChange(() => {
        const next = this.#o.game.snapshot();
        if (next.kind !== "ready") return;
        stop();
        void this.#loadMap(next.facts.mapVersionId);
      });
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#unwatchGame?.();
    this.#stopScene?.();
    this.#stopLocation?.();
    this.#listeners.clear();
  }

  // -- the ask sheet ---------------------------------------------------------

  /** Opens the sheet for a question of the catalog. */
  open(defId: string): void {
    const game = this.#ready();
    if (game === undefined || game.model.role !== "seeker") return;
    let def: QuestionDef;
    try {
      def = getQuestion(defId);
    } catch {
      return;
    }
    const units = DISTANCE_UNIT[game.facts.settings.units];
    this.#draft = {
      defId,
      mode: def.category === "thermometer" ? "start" : "ask",
      distance: units.initial,
      sending: undefined,
      notice: undefined,
    };
    this.#usesKey = "";
    this.#recompute();
  }

  close(): void {
    this.#draft = undefined;
    this.#recompute();
  }

  setDistance(value: number): void {
    if (this.#draft === undefined || !Number.isFinite(value)) return;
    this.#draft.distance = value;
    this.#recompute();
  }

  /** Asks the device for its position again. */
  refreshLocation(): void {
    this.#stopLocation?.();
    this.#stopLocation = undefined;
    this.#locationFailure = undefined;
    this.#fix = undefined;
    this.#recompute();
  }

  /** Shows what counts for a question on this map. */
  showWhatCounts(defId: string): void {
    this.#whatCounts = defId;
    this.#recompute();
  }

  hideWhatCounts(): void {
    this.#whatCounts = undefined;
    this.#recompute();
  }

  /** Sends the question, or starts the thermometer. */
  async send(): Promise<void> {
    const draft = this.#draft;
    const game = this.#ready();
    if (
      draft === undefined || draft.sending !== undefined || game === undefined
    ) {
      return;
    }
    const run = activeRun(game.state);
    if (run === undefined) return;
    draft.sending = { requestId: undefined };
    draft.notice = undefined;
    this.#recompute();
    const fix = await this.#freshFix();
    if (this.#stopped || this.#draft !== draft) return;
    if (fix === undefined) {
      draft.sending = undefined;
      draft.notice = ref("game.questions.reason.fix");
      this.#recompute();
      return;
    }
    const def = getQuestion(draft.defId);
    const units = game.facts.settings.units;
    const now = this.#o.game.now();
    const plain = {
      lat: fix.lat,
      lon: fix.lon,
      accuracyM: fix.accuracyM,
      fixAt: fix.fixAt,
    };
    try {
      const record = draft.mode === "start"
        ? await this.#o.game.submit({
          type: "StartThermometer",
          payload: intentPayload({
            catalogId: def.id,
            startFix: plain,
            manualPin: false,
            clientCreatedAt: now,
          }),
          subject: run.id,
        })
        : await this.#o.game.submit({
          type: "AskQuestion",
          payload: intentPayload({
            catalogId: def.id,
            askFix: plain,
            manualPin: false,
            clientCreatedAt: now,
            hiderFix: null,
            ...(def.id === "radar.choose"
              ? { customRadius: this.#customRadius(draft, units) }
              : {}),
          }),
          subject: run.id,
        });
      draft.sending = { requestId: record.requestId };
      setTimeout(() => this.#settleQueued(record.requestId), QUEUED_AFTER_MS);
    } catch (error) {
      console.error(error);
      draft.sending = undefined;
      draft.notice = ref("game.questions.reason.other");
    }
    this.#recompute();
  }

  // -- the thermometer ---------------------------------------------------------

  /** "Finish & ask": the pin where the seekers stand is the end pin (03 §5.4). */
  async finishThermometer(): Promise<void> {
    const game = this.#ready();
    const run = game === undefined ? undefined : activeRun(game.state);
    const open = run?.thermometer;
    if (
      game === undefined || run === undefined || open == null ||
      this.#finishing !== undefined
    ) return;
    this.#finishing = { requestId: undefined };
    this.#thermometerNotice = undefined;
    this.#recompute();
    const fix = await this.#freshFix();
    if (this.#stopped) return;
    if (fix === undefined) {
      this.#finishing = undefined;
      this.#thermometerNotice = ref("game.questions.reason.fix");
      this.#recompute();
      return;
    }
    try {
      const record = await this.#o.game.submit({
        type: "AskQuestion",
        payload: intentPayload({
          catalogId: open.catalogId,
          askFix: {
            lat: fix.lat,
            lon: fix.lon,
            accuracyM: fix.accuracyM,
            fixAt: fix.fixAt,
          },
          manualPin: false,
          clientCreatedAt: this.#o.game.now(),
          hiderFix: null,
        }),
        subject: run.id,
      });
      this.#finishing = { requestId: record.requestId };
      setTimeout(() => this.#settleQueued(record.requestId), QUEUED_AFTER_MS);
    } catch (error) {
      console.error(error);
      this.#finishing = undefined;
      this.#thermometerNotice = ref("game.questions.reason.other");
    }
    this.#recompute();
  }

  /** Ends a thermometer that has not been asked. It costs nothing (03 §5.4). */
  async cancelThermometer(): Promise<void> {
    const game = this.#ready();
    const run = game === undefined ? undefined : activeRun(game.state);
    if (run === undefined || run.thermometer == null) return;
    try {
      await this.#o.game.submit({
        type: "CancelThermometer",
        payload: {},
        subject: run.id,
      });
    } catch (error) {
      console.error(error);
    }
  }

  /** Takes a question that was not delivered back. */
  async cancelQueued(requestId: string): Promise<void> {
    await this.#o.game.cancel(requestId);
  }

  // -- internals ---------------------------------------------------------------

  #ready(): GameReady | undefined {
    const snapshot = this.#o.game.snapshot();
    return snapshot.kind === "ready" ? snapshot : undefined;
  }

  async #loadMap(versionId: string): Promise<void> {
    try {
      this.#pack = await this.#o.maps.pack(versionId, this.#o.game.gameId);
      this.#map = "ready";
    } catch (error) {
      console.error(error);
      this.#map = "unavailable";
    }
    this.#usesKey = "";
    this.#recompute();
  }

  #geo(): GeoPort {
    const pack = this.#pack;
    if (pack === undefined) return OPEN_GEO;
    const game = this.#o.game;
    return pack.geoPort({
      seekers: () => [],
      now: () => game.now(),
      hiderStation: () => null,
    });
  }

  #customRadius(draft: Draft, units: UnitSystem): Length {
    return { unit: DISTANCE_UNIT[units].unit, value: draft.distance } as Length;
  }

  /** A position taken now, or the held one while it is still good. */
  async #freshFix(): Promise<DeviceFix | undefined> {
    const source = this.#o.location;
    if (source !== undefined) {
      const event = await source.current();
      if (event.kind === "fix" && isFixUsable(event.fix, this.#o.game.now())) {
        this.#fix = event.fix;
        return event.fix;
      }
    }
    const held = this.#fix;
    return held !== undefined && isFixUsable(held, this.#o.game.now())
      ? held
      : undefined;
  }

  /** The server has not answered: the question waits in the outbox. */
  #settleQueued(requestId: string): void {
    if (this.#stopped) return;
    if (this.#draft?.sending?.requestId === requestId) {
      this.#draft = undefined;
    }
    if (this.#finishing?.requestId === requestId) this.#finishing = undefined;
    this.#recompute();
  }

  /** What became of the records the sheet and the card are waiting on. */
  #resolve(): void {
    const settle = (
      waiting: { requestId: string | undefined } | undefined,
    ): "waiting" | "delivered" | TextContent => {
      const id = waiting?.requestId;
      if (id === undefined) return "waiting";
      const record = this.#o.game.record(id);
      if (record === undefined || record.status === "delivered") {
        return "delivered";
      }
      if (record.status === "rejected") {
        void this.#o.game.cancel(id);
        return reasonRef({ code: ruleOf(record) });
      }
      return "waiting";
    };
    if (this.#draft?.sending !== undefined) {
      const outcome = settle(this.#draft.sending);
      if (outcome === "delivered") this.#draft = undefined;
      else if (outcome !== "waiting") {
        this.#draft.sending = undefined;
        this.#draft.notice = outcome;
      }
    }
    if (this.#finishing !== undefined) {
      const outcome = settle(this.#finishing);
      if (outcome === "delivered") this.#finishing = undefined;
      else if (outcome !== "waiting") {
        this.#finishing = undefined;
        this.#thermometerNotice = outcome;
      }
    }
  }

  #onLocation(event: LocationEvent): void {
    if (event.kind === "fix") {
      this.#fix = event.fix;
      this.#locationFailure = undefined;
    } else {
      this.#locationFailure = event.kind;
    }
    this.#recompute();
  }

  #locationView(): LocationView {
    if (this.#locationFailure !== undefined) {
      return { kind: this.#locationFailure };
    }
    const fix = this.#fix;
    if (fix === undefined) return { kind: "finding" };
    return {
      kind: "fix",
      accuracyM: fix.accuracyM,
      usable: isFixUsable(fix, this.#o.game.now()),
    };
  }

  #recompute(): void {
    if (this.#stopped) return;
    const game = this.#ready();
    if (game === undefined) {
      this.#set({ kind: "loading" });
      return;
    }
    this.#resolve();
    const { state, facts } = game;
    const run = activeRun(state);
    const now = this.#o.game.now();
    const mapVersion = mapVersionLabel(facts.mapVersionId);
    const geo = this.#geo();
    const ports: QuestionPorts = { geo, hooks: curseHooks() };
    // A seeker's state has no station, so the rules still wait for one. The
    // server's word that the zone is locked ends the wait.
    const waiting = questionGate(state, now);
    const gate = waiting?.code === "error.declare_station_pending" &&
        game.model.run?.zoneLocked === true
      ? null
      : waiting;
    const list = composer(state, ports, now, gate);
    // What stops every question, in the order the rules look at it.
    const stopped = gate ??
      (run !== undefined && openQuestion(run) !== undefined
        ? { code: "error.question_pending" }
        : run !== undefined && openMoveWindow(run) !== undefined
        ? { code: "error.move_window_active" }
        : null);
    // Asked and not answered: no longer left to ask.
    const inFlight = new Set<string>();
    const open = run === undefined ? undefined : openQuestion(run);
    if (open !== undefined) inFlight.add(open.catalogId);
    for (const record of game.records) {
      const id = (record.payload as { catalogId?: unknown } | null)?.catalogId;
      if (
        record.type === "AskQuestion" && typeof id === "string" &&
        (record.status === "queued" || record.status === "sending")
      ) inFlight.add(id);
    }
    const catalog = catalogOf(list, stopped, inFlight);
    const pack = this.#pack;
    const nameOf = (id: string): string =>
      facts.members.find((m) => m.membershipId === id)?.displayName ?? "";
    const asked = historyOf(run, game.records, {
      state,
      now,
      nameOf,
      mapVersion,
      placeName: (def, featureId) => placeNameOf(pack, def, featureId),
    });
    const history = asked.map((q) => historyItemOf(q, now));
    const thermometer = this.#thermometerView(game, run, geo);
    // The position is followed while something needs it.
    const needsLocation = this.#draft !== undefined ||
      thermometer !== undefined;
    if (needsLocation && this.#stopLocation === undefined) {
      const source = this.#o.location;
      this.#stopLocation = source === undefined
        ? undefined
        : followLocation(source, (e) => this.#onLocation(e));
      if (this.#o.location === undefined) this.#locationFailure = "unavailable";
    } else if (!needsLocation && this.#stopLocation !== undefined) {
      this.#stopLocation();
      this.#stopLocation = undefined;
    }
    const draft = this.#draftView(game, list, geo);
    this.#set({
      kind: "ready",
      canAsk: game.model.role === "seeker",
      catalog,
      history,
      now,
      draft,
      thermometer,
      whatCounts: this.#whatCountsView(mapVersion),
      map: this.#map,
    });
  }

  #draftView(
    game: GameReady,
    list: ReturnType<typeof composer>,
    geo: GeoPort,
  ): DraftView | undefined {
    const draft = this.#draft;
    if (draft === undefined) return undefined;
    const entry = list.find((e) => e.def.id === draft.defId);
    if (entry === undefined) return undefined;
    const { def } = entry;
    const units = game.facts.settings.units;
    const custom = def.id === "radar.choose";
    const location = this.#locationView();
    const blocked = entry.disabled === null
      ? undefined
      : reasonRef(entry.disabled);
    const incomplete: TextContent | undefined =
      location.kind === "fix" && location.usable
        ? undefined
        : location.kind === "denied"
        ? ref("game.questions.location.deniedReason")
        : location.kind === "unavailable"
        ? ref("game.questions.location.unavailableReason")
        : ref("game.questions.location.waitingReason");
    const units_ = DISTANCE_UNIT[units];
    return {
      question: refOf(
        def,
        custom ? this.#customRadius(draft, units) : null,
      ),
      mode: draft.mode,
      state: draft.sending !== undefined
        ? "sending"
        : blocked !== undefined
        ? "blocked"
        : incomplete !== undefined
        ? "draft"
        : "valid",
      incompleteReason: incomplete,
      blockedReason: blocked,
      notice: draft.notice,
      customDistance: custom
        ? {
          value: draft.distance,
          unit: units_.unit,
          min: units_.min,
          max: units_.max,
          step: units_.step,
        }
        : undefined,
      cost: { cost: costOf(def.category), repetition: entry.repetition },
      uses: this.#uses(game, def, geo, custom ? draft : undefined),
      map: this.#map,
      location,
      preview: this.#preview(game, def, draft),
    };
  }

  /** What a yes and a no would keep, around where the seekers stand now. */
  #preview(
    game: GameReady,
    def: QuestionDef,
    draft: Draft,
  ): DraftView["preview"] {
    const scene = this.#scene;
    const fix = this.#fix;
    if (scene === undefined || fix === undefined) return undefined;
    const units = game.facts.settings.units;
    const custom = def.id === "radar.choose";
    // A few metres of drift do not change the picture.
    const key = [
      def.id,
      fix.lat.toFixed(4),
      fix.lon.toFixed(4),
      custom ? draft.distance : "",
      this.#pack === undefined ? "" : "map",
    ].join("|");
    if (key === this.#previewKey) return this.#previewValue;
    this.#previewKey = key;
    const shape = questionShapeOf({
      id: `draft:${def.id}`,
      catalogId: def.id,
      anchor: fix,
      customRadius: custom ? this.#customRadius(draft, units) : undefined,
    }, {
      border: scene.border,
      index: this.#pack?.geoMap.prepared.index,
      units,
    });
    this.#previewValue = shape === undefined ? undefined : {
      scene: scene.scene,
      basemap: scene.basemap,
      ...shape,
      excluded: [],
      outcomes: outcomesOf(shape, scene.border),
    };
    return this.#previewValue;
  }

  #uses(
    game: GameReady,
    def: QuestionDef,
    geo: GeoPort,
    custom: Draft | undefined,
  ): DraftView["uses"] {
    const fix = this.#fix;
    if (this.#pack === undefined || fix === undefined) return undefined;
    const key = `${def.id}|${fix.lat}|${fix.lon}|${custom?.distance ?? ""}`;
    if (key === this.#usesKey) return this.#usesValue;
    this.#usesKey = key;
    this.#usesValue = undefined;
    const units = game.facts.settings.units;
    try {
      const facts = geo.seekerSideFacts({
        question: def.id,
        units,
        anchor: fix,
        ...(custom === undefined
          ? {}
          : { customRadius: this.#customRadius(custom, units) }),
      });
      const pack = this.#pack;
      const uses = usesOf(
        facts,
        (layer) =>
          (pack.geoMap.prepared.index.categories as ReadonlyMap<
            string,
            { count: number }
          >).get(layer)?.count,
      );
      if (uses !== undefined) {
        this.#usesValue = {
          ...uses,
          definition: {
            id: def.id,
            category: def.category,
            name: { key: `question.${def.id}.subject` },
            definition: { key: `question.${def.id}.clarification` },
            count: uses.total,
            mapVersion: mapVersionLabel(game.facts.mapVersionId),
          },
        };
      }
    } catch {
      // A layer the map lacks, or a question that needs more than a position
      // (a transit line): the block is left out and the server decides.
    }
    return this.#usesValue;
  }

  #thermometerView(
    game: GameReady,
    run: RunRecord | undefined,
    geo: GeoPort,
  ): ThermometerView | undefined {
    const open = run?.thermometer;
    if (open == null) return undefined;
    const def = getQuestion(open.catalogId);
    const target = distanceOf(def, game.facts.settings.units);
    if (target === undefined) return undefined;
    const fix = this.#fix;
    const targetM = metresOf(target);
    const travelledM = fix === undefined
      ? undefined
      : crowFlightM(open.startFix, fix);
    return {
      question: refOf(def),
      target,
      targetM,
      travelledM,
      farEnough: fix !== undefined &&
        geo.pinsFarEnough(open.startFix, fix, target),
      sending: this.#finishing !== undefined,
      notice: this.#thermometerNotice,
      location: this.#locationView(),
    };
  }

  #whatCountsView(
    mapVersion: string,
  ): WhatCountsView | undefined {
    const id = this.#whatCounts;
    if (id === undefined) return undefined;
    let def: QuestionDef;
    try {
      def = getQuestion(id);
    } catch {
      return undefined;
    }
    const layer = layerOf(def);
    const count = layer === undefined
      ? undefined
      : (this.#pack?.geoMap.prepared.index.categories as
        | ReadonlyMap<string, { count: number }>
        | undefined)?.get(layer)?.count;
    const text = def.category === "radar"
      ? ref("game.questions.counts.radar")
      : def.category === "thermometer"
      ? ref("game.questions.counts.thermometer")
      : { key: `question.${def.id}.clarification` };
    return {
      question: refOf(def),
      body: text,
      definition: count === undefined ? undefined : {
        id: def.id,
        category: def.category,
        name: { key: `question.${def.id}.subject` },
        definition: text,
        count,
        mapVersion,
      },
    };
  }

  #set(snapshot: QuestionsSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }
}

/** The map layer a question reads, when it reads one. */
function layerOf(def: QuestionDef): MapLayerId | undefined {
  const spec = def.computation;
  return spec !== undefined && "layer" in spec ? spec.layer : undefined;
}

export function placeNameOf(
  pack: MapPack | undefined,
  def: QuestionDef,
  featureId: string,
): string | undefined {
  const layer = layerOf(def);
  if (pack === undefined || layer === undefined) return undefined;
  const set = (pack.geoMap.prepared.index.categories as ReadonlyMap<
    string,
    {
      indexOf(id: string): number;
      names: readonly (string | null)[];
    }
  >).get(layer);
  const index = set?.indexOf(featureId) ?? -1;
  return index < 0 ? undefined : set?.names[index] ?? undefined;
}

/** The rule a refused intent broke, as the rules named it. */
function ruleOf(record: OutboxRecord): string {
  const rule = record.problem?.params["rule"];
  return typeof rule === "string" ? rule : "error.other";
}
