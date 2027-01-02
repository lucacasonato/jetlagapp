// The controller of the Map tab's map (02 §3, 03 §2.9.1–2.9.2). It reads the
// pinned map version through the room's map access, builds the scene once,
// follows the game for players, zones and questions, and runs the seekers'
// elimination in its Web Worker (CLI-04). Views get the snapshot and
// callbacks, never this.
//
// The elimination input holds only public data (`eliminationInputOf`), and
// the worker refuses anything else. The hider's client runs the same input
// for the read-only "seekers' view" (02 §3.3).
import type { EliminationService, MapPack } from "@jetlag/client";
import type { EliminationInput } from "@jetlag/geo";
import {
  areaShare,
  type BasemapSource,
  boundsAround,
  buildScene,
  type MapScene,
  type MultiPoly,
  possibleArea,
  type StationState,
} from "@jetlag/map";
import { currentRun, type RunRecord } from "@jetlag/rules";
import type { MapAttributionEntry } from "@jetlag/ui";
import {
  crowFlightM,
  followLocation,
  type LocationSource,
} from "./ask-location.ts";
import { historyItemOf, historyOf } from "./questions-model.ts";
import { deriveTraps, trapStationStates } from "./trap-model.ts";
import { mapVersionLabel, placeNameOf } from "./questions.ts";
import type { GameController, GameReady } from "./game.ts";
import {
  availabilityOf,
  eliminationInputOf,
  exclusionOf,
  type OwnFix,
  playersOf,
  questionOverlaysOf,
  shadingOf,
  type ZoneChange,
  zonesOf,
} from "./game-map-model.ts";
import type { ManualConstraint } from "./annotation-model.ts";
import type { MapSource } from "./stations.ts";
import type {
  EliminationView,
  GameMapReady,
  GameMapSnapshot,
  OwnLocation,
} from "../../views/game-map.ts";

export type { GameMapReady, GameMapSnapshot };

export interface GameMapControllerOptions {
  game: GameController;
  maps: MapSource;
  elimination: () => EliminationService;
  /** `undefined`: the device cannot say where it is. */
  location: LocationSource | undefined;
  /**
   * The seekers' manual constraints (02 §4.6): drawn "eliminate" areas and
   * station marks. A hider's client has none.
   */
  manual?: ManualSource | undefined;
}

/** Where the elimination reads the seekers' manual constraints. */
export interface ManualSource {
  constraints(): readonly ManualConstraint[];
  onChange(listener: () => void): () => void;
}

interface Loaded {
  pack: MapPack;
  scene: MapScene;
  basemap: BasemapSource | null;
  attribution: readonly MapAttributionEntry[];
}

type Listener = () => void;

export class GameMapController {
  readonly #o: GameMapControllerOptions;
  readonly #listeners = new Set<Listener>();
  #snapshot: GameMapSnapshot = { kind: "loading" };
  #loaded: Loaded | undefined;
  #failed = false;
  #loading = false;
  #unwatchGame: (() => void) | undefined;
  #unwatchManual: (() => void) | undefined;
  #manualKey = "";
  #stopLocation: (() => void) | undefined;
  #own: OwnLocation = "off";
  #ownFix: OwnFix | undefined;
  #service: EliminationService | undefined;
  #inputKey = "";
  #elimination: EliminationView | undefined;
  /** Counts the engine's answers, so the hatched shape follows the newest. */
  #eliminationSeq = 0;
  #stopped = false;
  #seekersView = false;
  /** The map is on screen: only then is the elimination worth running. */
  #drawn = false;
  /** The game snapshot the map was last worked out from. */
  #lastGame: GameReady | undefined;
  /** Something of this device's changed since then. */
  #dirty = true;
  readonly #kept = new Map<string, { key: string; value: unknown }>();

  constructor(options: GameMapControllerOptions) {
    this.#o = options;
    if (options.location === undefined) this.#own = "none";
  }

  snapshot(): GameMapSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    this.#stopped = false;
    this.#unwatchGame = this.#o.game.onChange(() => this.#recompute());
    // The manual constraints change the elimination, not the rest of the map.
    this.#unwatchManual = this.#o.manual?.onChange(() => {
      const key = JSON.stringify(this.#o.manual?.constraints() ?? []);
      if (key === this.#manualKey) return;
      this.#manualKey = key;
      this.#refresh();
    });
    this.#manualKey = JSON.stringify(this.#o.manual?.constraints() ?? []);
    this.#refresh();
  }

  stop(): void {
    this.#stopped = true;
    this.#unwatchGame?.();
    this.#unwatchGame = undefined;
    this.#unwatchManual?.();
    this.#unwatchManual = undefined;
    this.#stopLocation?.();
    this.#stopLocation = undefined;
    this.#service?.dispose();
    this.#service = undefined;
    this.#listeners.clear();
  }

  /** Reads the map again after it could not be read. */
  retry(): void {
    if (!this.#failed) return;
    this.#failed = false;
    this.#refresh();
  }

  /**
   * The Map tab shows the map, or no longer does. The elimination runs only
   * while it does: the game lives with the shell, and the other tabs need
   * the map's data (the newest question, the hider's distance from the zone)
   * but not the worker's work.
   */
  drawn(on: boolean): void {
    if (on === this.#drawn) return;
    this.#drawn = on;
    this.#refresh();
  }

  /** The hider switched the seekers' view (02 §3.3) on or off. */
  seekersView(on: boolean): void {
    if (on === this.#seekersView) return;
    this.#seekersView = on;
    this.#refresh();
  }

  /** Starts or stops following this device's position (the locate button). */
  locate(on: boolean): void {
    const source = this.#o.location;
    if (source === undefined) return;
    if (!on) {
      this.#stopLocation?.();
      this.#stopLocation = undefined;
      this.#own = "off";
      this.#refresh();
      return;
    }
    if (this.#stopLocation !== undefined) return;
    this.#own = "waiting";
    this.#stopLocation = followLocation(source, (event) => {
      if (event.kind === "fix") {
        this.#ownFix = event.fix;
        this.#own = "on";
      } else {
        this.#own = event.kind === "denied" ? "denied" : "waiting";
        if (event.kind === "denied") {
          this.#stopLocation?.();
          this.#stopLocation = undefined;
        }
      }
      this.#refresh();
    });
    this.#refresh();
  }

  // -- internals ---------------------------------------------------------------

  /** Works the map out again after a change of this device's. */
  #refresh(): void {
    this.#dirty = true;
    this.#recompute();
  }

  /** `make()`'s value, made again only when `key` changed. */
  #memo<T>(slot: string, key: string, make: () => T): T {
    const kept = this.#kept.get(slot);
    if (kept !== undefined && kept.key === key) return kept.value as T;
    const value = make();
    this.#kept.set(slot, { key, value });
    return value;
  }

  /** `value`, or the earlier one when it holds the same. */
  #same<T>(slot: string, value: T): T {
    return this.#memo(slot, JSON.stringify(value), () => value);
  }

  #set(snapshot: GameMapSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }

  async #load(game: GameReady): Promise<void> {
    this.#loading = true;
    // The map is not what the screen needs first: the panel and its actions
    // are. Its files are read and decoded once the page has a quiet moment.
    await idle();
    if (this.#stopped) {
      this.#loading = false;
      return;
    }
    const versionId = game.facts.mapVersionId;
    const roomId = this.#o.game.gameId;
    try {
      const pack = await this.#o.maps.pack(versionId, roomId);
      // The game's layers do not need the basemap: without it they still show.
      const file = await this.#o.maps.basemap(versionId, roomId).catch(
        (error: unknown) => {
          console.warn(error);
          return null;
        },
      );
      const index = pack.geoMap.prepared.index;
      this.#loaded = {
        pack,
        scene: buildScene(index, pack.workerMap.layers),
        basemap: file === null
          ? null
          : { url: file.url, maxZoom: file.maxZoom },
        attribution: index.bundle.attribution as readonly MapAttributionEntry[],
      };
    } catch (error) {
      console.error(error);
      this.#failed = true;
    } finally {
      this.#loading = false;
    }
    this.#refresh();
  }

  #recompute(): void {
    if (this.#stopped) return;
    const snapshot = this.#o.game.snapshot();
    if (snapshot.kind !== "ready") {
      this.#set({ kind: "loading" });
      return;
    }
    if (this.#failed) {
      this.#set({ kind: "unavailable" });
      return;
    }
    const loaded = this.#loaded;
    if (loaded === undefined) {
      if (!this.#loading) void this.#load(snapshot);
      if (this.#snapshot.kind !== "loading") this.#set({ kind: "loading" });
      return;
    }
    // Nothing the map shows changed: the game snapshot is the same one and
    // nothing of this device's changed either.
    if (snapshot === this.#lastGame && !this.#dirty) return;
    this.#lastGame = snapshot;
    this.#dirty = false;
    const { facts, model } = snapshot;
    const run = currentRun(snapshot.state);
    const role = model.role;
    const timeline = run === undefined ? [] : this.#o.game.timeline(run.id);
    const revealed = timeline.some((e) => e.type === "RunRevealed");
    const index = loaded.pack.geoMap.prepared.index;
    const stationAt = (id: string) => {
      const i = index.stations.ids.indexOf(id);
      return i < 0
        ? undefined
        : [index.stations.lon[i]!, index.stations.lat[i]!] as const;
    };
    // The map gets the same objects while their content is the same, so it
    // does not send them to the GPU again.
    const zones = this.#same(
      "zones",
      zonesOf(role, run, facts, stationAt, revealed),
    );
    const border = loaded.scene.border.features.flatMap((f) =>
      f.geometry.coordinates as unknown as MultiPoly
    );
    const seeking = run !== undefined && run.phase !== "planning" &&
      run.phase !== "hiding_period";
    // The shapes are clipped to the border, which takes a while: only again
    // when a question was asked, answered or closed.
    const answered = run === undefined || !seeking ? [] : run.questions
      .map((q) => `${q.id}:${q.status}:${q.answer?.answer.kind ?? ""}`);
    const questions = this.#memo(
      "questions",
      `${run?.id}|${answered.join(",")}`,
      () =>
        run === undefined || !seeking
          ? []
          : questionOverlaysOf(run, facts, border),
    );
    this.#eliminate(run, snapshot, loaded, seeking, border, timeline);
    const elimination = seeking ? this.#elimination : undefined;
    // What the answers rule out, joined into one shape with the engine's
    // mask. Clipping takes a while: only again when either changed.
    const exclusion = this.#memo(
      "exclusion",
      `${run?.id}|${answered.join(",")}|${
        elimination === undefined ? "" : this.#eliminationSeq
      }`,
      () => exclusionOf(questions, border, elimination?.eliminated),
    );
    const players = this.#same(
      "players",
      playersOf(
        this.#o.game.locations(),
        facts,
        run?.hiderTeamId,
        this.#ownFix,
      ),
    );
    const self = players.find((p) => p.group === "self");
    const own = zones.find((z) =>
      z.variant === "own" || z.variant === "preview"
    );
    const outside = role === "hider" && own !== undefined && self !== undefined
      ? crowFlightM(
        { lon: own.center[0], lat: own.center[1] },
        { lon: self.position[0], lat: self.position[1] },
      ) - own.radiusM
      : undefined;
    const focus = own === undefined ? undefined : extend(
      boundsAround(own.center, own.radiusM),
      self?.position,
    );
    const now = this.#o.game.now();
    const pack = loaded.pack;
    const latest = run === undefined || !seeking ? undefined : historyOf(
      run,
      snapshot.records,
      {
        state: snapshot.state,
        now,
        nameOf: (id) =>
          facts.members.find((m) => m.membershipId === id)?.displayName ?? "",
        mapVersion: mapVersionLabel(facts.mapVersionId),
        placeName: (def, featureId) => placeNameOf(pack, def, featureId),
      },
    ).at(0);
    this.#set({
      kind: "ready",
      role,
      scene: loaded.scene,
      basemap: loaded.basemap,
      attribution: loaded.attribution,
      availability: this.#same(
        "availability",
        availabilityOf(role, run, {
          revealedZone: zones.some((z) => z.variant === "revealed"),
          questions: questions.length > 0,
        }),
      ),
      players,
      zones,
      questions,
      shading: this.#memo(
        "shading",
        `${run?.id}|${answered.join(",")}`,
        () => shadingOf(questions, border),
      ),
      exclusion,
      elimination: elimination === undefined ? undefined : this.#memo(
        "possible",
        `${this.#eliminationSeq}|${answered.join(",")}`,
        // The edge of what is still possible, where the hatch stops.
        () => ({
          ...elimination,
          candidates: elimination.candidates.length === 0
            ? []
            : possibleArea(border, exclusion.all),
        }),
      ),
      stationStates: this.#stationStates(
        elimination,
        trapStationStates(
          deriveTraps(snapshot.state, now, () => undefined).stations,
        ),
      ),
      own: this.#own,
      focus: focus === undefined ? undefined : this.#same("focus", focus),
      // A fix's accuracy is noise at the edge: only a clear miss counts.
      outsideZoneM: outside !== undefined && outside > (self?.accuracyM ?? 0)
        ? outside
        : undefined,
      latest: latest === undefined ? undefined : historyItemOf(latest, now),
    });
  }

  /** The elimination's marks with the trapped stations on top, the same map while nothing changed. */
  #stationStates(
    elimination: EliminationView | undefined,
    trapped: ReadonlyMap<string, StationState>,
  ): ReadonlyMap<string, StationState> {
    const merged = new Map([...(elimination?.stationStates ?? []), ...trapped]);
    const key = [...merged].map(([id, state]) => `${id}:${state}`).join("|");
    return this.#memo("stationStates", key, () => merged);
  }

  /** Runs the engine when its input changed. The answer comes back later. */
  #eliminate(
    run: RunRecord | undefined,
    game: GameReady,
    loaded: Loaded,
    seeking: boolean,
    border: MultiPoly,
    timeline: ReturnType<GameController["timeline"]>,
  ): void {
    if (run === undefined || !seeking || !this.#drawn) return;
    // The hider's "seekers' view" runs only while one of its layers is on.
    if (game.model.role === "hider" && !this.#seekersView) return;
    const index = loaded.pack.geoMap.prepared.index;
    const changes: ZoneChange[] = timeline
      .filter((e) => e.type === "ZoneChanged")
      .map((e) => {
        const p = e.payload as {
          validFrom?: Temporal.Instant | string;
          radiusFactor?: number;
          cause?: string;
        };
        return {
          validFrom: Temporal.Instant.from(String(p.validFrom ?? e.at)),
          radiusFactor: p.radiusFactor ?? 1,
          cause: p.cause ?? "",
        };
      });
    const input: EliminationInput = eliminationInputOf(
      run,
      game.facts,
      changes,
      (p) => index.stations.index.nearest(p, 1)[0]?.id,
      // Only a seeker has drawn anything; the hider's "seekers' view" is the
      // public inputs alone (02 §3.3).
      game.model.role === "seeker" ? this.#o.manual?.constraints() : undefined,
    );
    const key = JSON.stringify(input);
    if (key === this.#inputKey) return;
    this.#inputKey = key;
    void (async () => {
      try {
        // Starting the worker and handing it the map is work on this
        // thread: it waits for a quiet moment too.
        await idle();
        if (this.#stopped || key !== this.#inputKey) return;
        this.#service ??= this.#o.elimination();
        const service = this.#service;
        await service.load(loaded.pack);
        const { result, mask } = await service.mask(input);
        if (this.#stopped || key !== this.#inputKey) return;
        const states = new Map<string, StationState>();
        for (const e of result.eliminated) states.set(e.station, "eliminated");
        if (result.eliminated.length > 0) {
          for (const id of result.remaining) states.set(id, "candidate");
        }
        this.#eliminationSeq++;
        this.#elimination = {
          eliminated: mask.mask,
          candidates: result.eliminated.length > 0 ? mask.candidates : [],
          stationStates: states,
          remaining: {
            remaining: result.remaining.length,
            total: result.total,
          },
          eliminatedShare: areaShare(mask.mask, border),
          applied: result.applied.length,
        };
      } catch (error) {
        console.error(error);
        this.#elimination = undefined;
      }
      this.#refresh();
    })();
  }
}

/** `box` grown to hold `point`. */
function extend(
  box: readonly [number, number, number, number],
  point: readonly [number, number] | undefined,
): readonly [number, number, number, number] {
  if (point === undefined) return box;
  return [
    Math.min(box[0], point[0]),
    Math.min(box[1], point[1]),
    Math.max(box[2], point[0]),
    Math.max(box[3], point[1]),
  ];
}

/** How long a quiet moment is waited for before the work runs anyway. */
const IDLE_TIMEOUT_MS = 2000;

/**
 * Resolves when the page is idle, or after `IDLE_TIMEOUT_MS`. WebKit has no
 * `requestIdleCallback`: there a short timer lets the next frame go first.
 */
function idle(): Promise<void> {
  return new Promise((resolve) => {
    const request = (globalThis as {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
    }).requestIdleCallback;
    if (request === undefined) setTimeout(resolve, 50);
    else request(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
  });
}
