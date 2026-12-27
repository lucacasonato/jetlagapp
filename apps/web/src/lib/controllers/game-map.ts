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
  type StationState,
} from "@jetlag/map";
import { currentRun, type RunRecord } from "@jetlag/rules";
import type { MapAttributionEntry } from "@jetlag/ui";
import { crowFlightM, type LocationSource } from "./ask-location.ts";
import { historyItemOf, historyOf } from "./questions-model.ts";
import { mapVersionLabel, placeNameOf } from "./questions.ts";
import type { GameController, GameReady } from "./game.ts";
import {
  availabilityOf,
  eliminationInputOf,
  type OwnFix,
  playersOf,
  questionOverlaysOf,
  type ZoneChange,
  zonesOf,
} from "./game-map-model.ts";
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
  #stopLocation: (() => void) | undefined;
  #own: OwnLocation = "off";
  #ownFix: OwnFix | undefined;
  #service: EliminationService | undefined;
  #inputKey = "";
  #elimination: EliminationView | undefined;
  #stopped = false;
  #seekersView = false;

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
    this.#recompute();
  }

  stop(): void {
    this.#stopped = true;
    this.#unwatchGame?.();
    this.#unwatchGame = undefined;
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
    this.#recompute();
  }

  /** The hider switched the seekers' view (02 §3.3) on or off. */
  seekersView(on: boolean): void {
    if (on === this.#seekersView) return;
    this.#seekersView = on;
    this.#recompute();
  }

  /** Starts or stops following this device's position (the locate button). */
  locate(on: boolean): void {
    const source = this.#o.location;
    if (source === undefined) return;
    if (!on) {
      this.#stopLocation?.();
      this.#stopLocation = undefined;
      this.#own = "off";
      this.#recompute();
      return;
    }
    if (this.#stopLocation !== undefined) return;
    this.#own = "waiting";
    this.#stopLocation = source.watch((event) => {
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
      this.#recompute();
    });
    this.#recompute();
  }

  // -- internals ---------------------------------------------------------------

  #set(snapshot: GameMapSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }

  async #load(game: GameReady): Promise<void> {
    this.#loading = true;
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
    this.#recompute();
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
    const { facts, model } = snapshot;
    const run = currentRun(snapshot.state);
    const role = model.role;
    const revealed = run !== undefined &&
      snapshot.state.runs.length > 0 &&
      this.#o.game.timeline(run.id).some((e) => e.type === "RunRevealed");
    const index = loaded.pack.geoMap.prepared.index;
    const stationAt = (id: string) => {
      const i = index.stations.ids.indexOf(id);
      return i < 0
        ? undefined
        : [index.stations.lon[i]!, index.stations.lat[i]!] as const;
    };
    const zones = zonesOf(role, run, facts, stationAt, revealed);
    const border = loaded.scene.border.features.flatMap((f) =>
      f.geometry.coordinates as unknown as MultiPoly
    );
    const seeking = run !== undefined && run.phase !== "planning" &&
      run.phase !== "hiding_period";
    const questions = run === undefined || !seeking
      ? []
      : questionOverlaysOf(run, facts, border);
    this.#eliminate(run, snapshot, loaded, seeking, border);
    const players = playersOf(
      this.#o.game.locations(),
      facts,
      run?.hiderTeamId,
      this.#ownFix,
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
      availability: availabilityOf(role, run, {
        revealedZone: zones.some((z) => z.variant === "revealed"),
        questions: questions.length > 0,
      }),
      players,
      zones,
      questions,
      elimination: seeking ? this.#elimination : undefined,
      own: this.#own,
      focus,
      // A fix's accuracy is noise at the edge: only a clear miss counts.
      outsideZoneM: outside !== undefined && outside > (self?.accuracyM ?? 0)
        ? outside
        : undefined,
      latest: latest === undefined ? undefined : historyItemOf(latest, now),
    });
  }

  /** Runs the engine when its input changed. The answer comes back later. */
  #eliminate(
    run: RunRecord | undefined,
    game: GameReady,
    loaded: Loaded,
    seeking: boolean,
    border: MultiPoly,
  ): void {
    if (run === undefined || !seeking) return;
    // The hider's "seekers' view" runs only while one of its layers is on.
    if (game.model.role === "hider" && !this.#seekersView) return;
    const index = loaded.pack.geoMap.prepared.index;
    const changes: ZoneChange[] = this.#o.game.timeline(run.id)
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
    );
    const key = JSON.stringify(input);
    if (key === this.#inputKey) return;
    this.#inputKey = key;
    this.#service ??= this.#o.elimination();
    const service = this.#service;
    void (async () => {
      try {
        await service.load(loaded.pack);
        const { result, mask } = await service.mask(input);
        if (this.#stopped || key !== this.#inputKey) return;
        const states = new Map<string, StationState>();
        for (const e of result.eliminated) states.set(e.station, "eliminated");
        if (result.eliminated.length > 0) {
          for (const id of result.remaining) states.set(id, "candidate");
        }
        this.#elimination = {
          eliminated: mask.mask,
          candidates: result.eliminated.length > 0 ? mask.candidates : [],
          stationStates: states,
          remaining: {
            remaining: result.remaining.length,
            total: result.total,
          },
          eliminatedShare: areaShare(mask.mask, border),
        };
      } catch (error) {
        console.error(error);
        this.#elimination = undefined;
      }
      this.#recompute();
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
