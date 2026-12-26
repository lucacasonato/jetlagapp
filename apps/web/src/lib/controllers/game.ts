// The controller of one game in the shell (V2-17). It opens the game's local
// copy, follows it on the realtime client, folds this viewer's streams with the
// rules, and hands the views a plain snapshot. It also sends the two intents
// the hiding period needs. Views get the snapshot and callbacks, never this.
import {
  ApiProblemError,
  createRulesHost,
  type GameSync,
  type IntentInput,
  type LocalStore,
  type OutboxRecord,
  type ProblemInfo,
  type RealtimeClient,
  type Subscription,
  type ViewedPlayEvent,
} from "@jetlag/client";
import type { PlayState, StationPort } from "@jetlag/rules";
import type { ActiveItem } from "@jetlag/ui";
import { ref } from "../screens.ts";
import {
  deriveGame,
  type GameModel,
  pendingQuestion,
  playing,
} from "./game-model.ts";
import {
  factsOf,
  initialPlayStateOf,
  type RoomFacts,
  type RoomWire,
  teamName,
} from "./room-facts.ts";
import type { Station } from "../station-list.ts";
import type { StationSource } from "./stations.ts";

/** What a view may know about the stations. */
export type StationsState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; list: readonly Station[] }
  | { kind: "unavailable" };

/** What happened to the hider's last station choice. */
export type DeclareState =
  | { kind: "idle" }
  /** Sent, or waiting for a connection. */
  | { kind: "pending"; stationId: string; delivered: boolean }
  | { kind: "rejected"; stationId: string; code: string };

export interface GameReady {
  readonly kind: "ready";
  readonly model: GameModel;
  /** The viewer's folded state, for the screens that ask the rules about it. */
  readonly state: PlayState;
  /** This device's outbox records of the game. */
  readonly records: readonly OutboxRecord[];
  readonly facts: RoomFacts;
  readonly hiderTeam: string;
  readonly stations: StationsState;
  readonly declare: DeclareState;
  /** The hider's declared station, named. */
  readonly stationName: string | undefined;
  /** "Start hiding period" is on its way. */
  readonly starting: boolean;
  readonly strip: readonly ActiveItem[];
  readonly teams: readonly { id: string; name: string }[];
}

export type GameSnapshot =
  | { readonly kind: "loading" }
  | {
    readonly kind: "failed";
    readonly reason: "network" | "not_member" | "not_started";
  }
  | GameReady;

export interface GameControllerOptions {
  gameId: string;
  loadRoom(): Promise<RoomWire>;
  /** Room facts kept for offline starts. */
  cache: {
    read(): Promise<RoomFacts | undefined>;
    write(facts: RoomFacts): Promise<void>;
  };
  store(): Promise<LocalStore>;
  realtime(): RealtimeClient;
  stations: StationSource;
  now(): Temporal.Instant;
}

/** The fold never decides, so it needs no stations. */
const NO_STATIONS: StationPort = {
  center: () => null,
  distanceMeters: () => Number.NaN,
};

type Listener = () => void;

export class GameController {
  readonly #o: GameControllerOptions;
  readonly #listeners = new Set<Listener>();
  #facts: RoomFacts | undefined;
  #sync: GameSync<PlayState, ViewedPlayEvent> | undefined;
  #store: LocalStore | undefined;
  #subscription: Subscription | undefined;
  #unwatch: (() => void)[] = [];
  #snapshot: GameSnapshot = { kind: "loading" };
  #stations: StationsState = { kind: "idle" };
  #stopped = false;
  #sendingStart = false;

  constructor(options: GameControllerOptions) {
    this.#o = options;
  }

  snapshot(): GameSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Loads the room facts and follows the game. Safe to call again after a failure. */
  async start(): Promise<void> {
    this.#set({ kind: "loading" });
    try {
      const loaded = await this.#loadFacts();
      if (this.#stopped) return;
      if (loaded.kind !== "facts") {
        this.#set({ kind: "failed", reason: loaded.kind });
        return;
      }
      this.#facts = loaded.facts;
      const store = await this.#o.store();
      if (this.#stopped) return;
      this.#store = store;
      const host = createRulesHost({ stations: NO_STATIONS });
      const initial = () => initialPlayStateOf(loaded.facts);
      const { game, subscription } = await store.follow(
        this.#o.realtime(),
        this.#o.gameId,
        host.fold({ game: this.#o.gameId, initial }),
      );
      if (this.#stopped) {
        subscription.close();
        return;
      }
      this.#sync = game;
      this.#subscription = subscription;
      this.#unwatch.push(
        game.onChange(() => this.#recompute()),
        store.outbox.onChange(() => this.#recompute()),
      );
      this.#recompute();
      // The server's word for the role and the run, and the streams as of now.
      // Offline, the cached copy above is what there is.
      void game.refreshFromView().catch((error: unknown) => {
        console.error(error);
      });
    } catch (error) {
      if (this.#stopped) return;
      console.error(error);
      this.#set({ kind: "failed", reason: "network" });
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#subscription?.close();
    for (const stop of this.#unwatch) stop();
    this.#unwatch = [];
    this.#listeners.clear();
  }

  // -- intents ---------------------------------------------------------------

  /** The hider starts the hiding period of a run in planning (03 §5.1). */
  async startHiding(): Promise<void> {
    const snapshot = this.#snapshot;
    if (snapshot.kind !== "ready" || this.#store === undefined) return;
    const run = snapshot.model.run;
    if (run === undefined || run.phase !== "planning") return;
    this.#sendingStart = true;
    this.#recompute();
    try {
      await this.#store.outbox.submit({
        game: this.#o.gameId,
        type: "StartHidingPeriod",
        payload: {},
        subject: run.id,
      });
    } catch (error) {
      console.error(error);
    } finally {
      // The state change or the record's own state shows the rest.
      this.#sendingStart = false;
      this.#recompute();
    }
  }

  /** The hider declares a station, or changes the declared one (03 §5.2). */
  async declareStation(stationId: string): Promise<void> {
    const snapshot = this.#snapshot;
    if (snapshot.kind !== "ready" || this.#store === undefined) return;
    const run = snapshot.model.run;
    if (run === undefined || snapshot.model.role !== "hider") return;
    try {
      // The server pins the anchor's fix; `null` asks it to.
      await this.#store.outbox.submit({
        game: this.#o.gameId,
        type: "DeclareStation",
        payload: { stationId, anchorFix: null },
        subject: run.id,
      });
    } catch (error) {
      console.error(error);
    }
    this.#recompute();
  }

  /** The server's time, as this device estimates it. */
  now(): Temporal.Instant {
    return this.#o.now();
  }

  /** Puts an intent of this game in the outbox. Throws when the game is not open. */
  async submit(input: Omit<IntentInput, "game">): Promise<OutboxRecord> {
    if (this.#store === undefined) throw new Error("the game is not open");
    return await this.#store.outbox.submit({ ...input, game: this.#o.gameId });
  }

  /** The outbox record of a request, as it is now. */
  record(requestId: string): OutboxRecord | undefined {
    return this.#store?.outbox.get(requestId);
  }

  /** Cancels an intent that was not delivered, or drops a rejected one. */
  async cancel(requestId: string): Promise<void> {
    const outbox = this.#store?.outbox;
    if (outbox === undefined) return;
    if (!await outbox.cancel(requestId)) await outbox.dismiss(requestId);
  }

  /** Loads the station list once. */
  loadStations(): void {
    if (this.#stations.kind !== "idle" || this.#facts === undefined) return;
    this.#stations = { kind: "loading" };
    this.#recompute();
    void this.#o.stations.stations(this.#facts.mapVersionId).then(
      (list) => {
        this.#stations = { kind: "ready", list };
        this.#recompute();
      },
      (error: unknown) => {
        console.error(error);
        this.#stations = { kind: "unavailable" };
        this.#recompute();
      },
    );
  }

  /** Tries the stations again after they were unavailable. */
  retryStations(): void {
    if (this.#stations.kind !== "unavailable") return;
    this.#stations = { kind: "idle" };
    this.loadStations();
  }

  // -- internals -------------------------------------------------------------

  async #loadFacts(): Promise<
    | { kind: "facts"; facts: RoomFacts }
    | { kind: "network" | "not_member" | "not_started" }
  > {
    try {
      const facts = factsOf(await this.#o.loadRoom());
      if (facts === undefined) return { kind: "not_started" };
      await this.#o.cache.write(facts).catch(() => undefined);
      return { kind: "facts", facts };
    } catch (error) {
      if (
        error instanceof ApiProblemError &&
        (error.status === 403 || error.status === 404)
      ) {
        return { kind: "not_member" };
      }
      // No answer: the copy from the last visit still names the players.
      const cached = await this.#o.cache.read();
      return cached === undefined
        ? { kind: "network" }
        : { kind: "facts", facts: cached };
    }
  }

  #set(snapshot: GameSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }

  #recompute(): void {
    const sync = this.#sync;
    const facts = this.#facts;
    if (sync === undefined || facts === undefined || this.#stopped) return;
    const summary = sync.summary();
    const state = playing(sync.rendered(), summary?.status);
    const now = this.#o.now();
    const model = deriveGame(
      state,
      {
        membershipId: facts.viewer,
        role: summary?.role,
      },
      now,
      {
        gameId: this.#o.gameId,
        runCount: facts.hidingOrder.length * facts.settings.rotations,
        zoneConfirmed: (runId) =>
          sync.items().some((item) =>
            item.type === "ZoneChanged" && item.runId === runId
          ),
      },
    );
    const records = this.#store?.outbox.records(this.#o.gameId) ?? [];
    const run = model.run;
    const stationName = run?.station == null
      ? undefined
      : this.#stationName(run.station);
    const { stations } = this;
    // The hider names the declared station and picks from the list.
    if (
      model.role === "hider" && stations.kind === "idle" &&
      (run?.phase === "hiding_period" || run?.phase === "seeking")
    ) queueMicrotask(() => this.loadStations());
    this.#set({
      kind: "ready",
      model,
      state,
      records,
      facts,
      hiderTeam: teamName(facts, run?.hiderTeamId),
      stations,
      declare: declareState(records, run?.id),
      stationName,
      starting: this.#sendingStart ||
        records.some((r) =>
          r.type === "StartHidingPeriod" &&
          (r.status === "queued" || r.status === "sending") &&
          r.subject === run?.id
        ),
      strip: stripOf(state, model, now, records),
      teams: facts.teams.map((t) => ({ id: t.id, name: t.name })),
    });
  }

  get stations(): StationsState {
    return this.#stations;
  }

  #stationName(id: string): string | undefined {
    return this.#stations.kind === "ready"
      ? this.#stations.list.find((s) => s.id === id)?.name
      : undefined;
  }
}

function declareState(
  records: readonly OutboxRecord[],
  runId: string | undefined,
): DeclareState {
  const mine = records.filter((r) =>
    r.type === "DeclareStation" && r.subject === runId
  );
  const last = mine.at(-1);
  if (last === undefined) return { kind: "idle" };
  const stationId = String(
    (last.payload as { stationId?: unknown }).stationId ?? "",
  );
  if (last.status === "rejected") {
    const problem: ProblemInfo | undefined = last.problem;
    const rule = problem?.params["rule"];
    return {
      kind: "rejected",
      stationId,
      code: typeof rule === "string" ? rule : (problem?.code ?? "unknown"),
    };
  }
  if (last.status === "delivered") {
    // The event will follow, or it already has.
    return { kind: "idle" };
  }
  return { kind: "pending", stationId, delivered: false };
}

/** What waits for attention under the role banner (04 §5.9.10). */
function stripOf(
  state: PlayState,
  model: GameModel,
  now: Temporal.Instant,
  records: readonly OutboxRecord[],
): readonly ActiveItem[] {
  const items: ActiveItem[] = [];
  const run = model.run;
  if (model.clock === "paused" || model.clock === "resting") {
    const resting = model.clock === "resting";
    items.push({
      id: "pause",
      kind: "freeze",
      label: ref(
        resting
          ? "game.countdown.pauseReason.rest"
          : "game.countdown.pauseReason.game",
      ),
      untilCleared: true,
    });
  }
  const question = pendingQuestion(state);
  if (question !== undefined && run?.phase === "seeking") {
    const undelivered = records.some((r) =>
      r.type === "SendAnswer" && r.subject === question.id &&
      (r.status === "queued" || r.status === "sending")
    );
    items.push({
      id: question.id,
      kind: "question",
      category: question.category as NonNullable<ActiveItem["category"]>,
      label: ref("game.returnBar.pendingQuestion"),
      ...(question.deadline === null ? {} : {
        timer: { kind: "answer" as const, deadline: question.deadline },
      }),
      ...(undelivered ? { notDelivered: true } : {}),
    });
  }
  void now;
  return items;
}

export type { GameModel };
