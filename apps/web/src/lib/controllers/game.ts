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
  reviveWire,
  type Subscription,
  type ViewedPlayEvent,
} from "@jetlag/client";
import {
  isFinal,
  type PlayState,
  type ProjectedEvent,
  type StationPort,
} from "@jetlag/rules";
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
import {
  type BoardModel,
  boardOf,
  type EndView,
  endViewOf,
  gameOverOf,
  type GameOverView,
  hasEnded,
  nextRunOf,
  type NextRunView,
  type RunSummaryModel,
  summariesOf,
} from "./game-end-model.ts";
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

/** What happened to the last send of an action of the end of a run. */
export type ActionState =
  | { kind: "idle" }
  /** Sent, or waiting for a connection. */
  | { kind: "pending" }
  | { kind: "rejected"; code: string };

/** The actions the end of a run sends, by name. */
export interface EndActions {
  readonly endGame: ActionState;
  readonly claim: ActionState;
  readonly confirm: ActionState;
  readonly dispute: ActionState;
}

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
  /** The end game and the found claim of the run in progress. */
  readonly end: EndView | undefined;
  readonly actions: EndActions;
  /** The planning break before the next run. */
  readonly nextRun: NextRunView | undefined;
  /** The runs that have a result, oldest first. */
  readonly summaries: readonly RunSummaryModel[];
  readonly board: BoardModel;
  /** Set once the game has ended with a result. */
  readonly over: GameOverView | undefined;
  /** The game has ended, with a result or not. */
  readonly ended: boolean;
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
  #endKey: string | undefined;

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

  /** The hider starts the end game by hand (03 §5.11). */
  async declareEndGame(): Promise<void> {
    // The spot comes from the server's pinned fix once the map has a pin.
    await this.#sendRun("DeclareEndGame", { hidingSpot: null }, "seeking");
  }

  /** Either side says the hider was found. */
  async claimFound(): Promise<void> {
    await this.#sendRun("ClaimFound", {}, "seeking");
  }

  /** The other side agrees. */
  async confirmFound(): Promise<void> {
    await this.#sendRun("ConfirmFound", {}, "found_pending");
  }

  /** The other side says not yet. */
  async disputeFound(): Promise<void> {
    await this.#sendRun("DisputeFound", {}, "found_pending");
  }

  async #sendRun(
    type: string,
    payload: IntentInput["payload"],
    phase: "seeking" | "found_pending",
  ): Promise<void> {
    const snapshot = this.#snapshot;
    if (snapshot.kind !== "ready" || this.#store === undefined) return;
    const run = snapshot.model.run;
    if (run === undefined || run.phase !== phase) return;
    try {
      await this.#store.outbox.submit({
        game: this.#o.gameId,
        type,
        payload,
        subject: run.id,
      });
    } catch (error) {
      console.error(error);
    }
    this.#recompute();
  }

  /**
   * The events of a run as this viewer was sent them, for the timeline. A
   * stream's position is not the game's, so the events are put in time order
   * and numbered again; an event that arrived redacted and again as revealed
   * is listed once, as revealed.
   */
  timeline(runId: string): ProjectedEvent[] {
    const items = (this.#sync?.items() ?? []).filter((item) =>
      item.runId === runId
    );
    const key = (item: (typeof items)[number]) => `${item.type}|${item.at}`;
    const full = new Set(
      items.filter((item) => item.view !== "redacted").map(key),
    );
    // Scoring and the reveal are bookkeeping. A found claim that was confirmed
    // at the same moment is one "Found".
    const confirmedAt = new Set(
      items.filter((item) => item.type === "HiderFoundConfirmed").map((item) =>
        item.at
      ),
    );
    return items
      .filter((item) => item.view !== "redacted" || !full.has(key(item)))
      .filter((item) =>
        item.type !== "RunScored" && item.type !== "RunRevealed" &&
        !(item.type === "HiderFoundClaimed" && confirmedAt.has(item.at))
      )
      .toSorted((a, b) => a.at.localeCompare(b.at))
      .map((item, index) => ({
        seq: index + 1,
        gameId: this.#o.gameId as ProjectedEvent["gameId"],
        runId: runId as NonNullable<ProjectedEvent["runId"]>,
        type: item.type,
        at: Temporal.Instant.from(item.at),
        view: item.view,
        ...(item.revealedBy === undefined ? {} : {
          revealedBy: item.revealedBy as NonNullable<
            ProjectedEvent["revealedBy"]
          >,
        }),
        payload: reviveWire(item.data),
      }));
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
    const runCount = facts.hidingOrder.length * facts.settings.rotations;
    const derived = deriveGame(
      state,
      {
        membershipId: facts.viewer,
        role: summary?.role,
      },
      now,
      {
        gameId: this.#o.gameId,
        runCount,
        zoneConfirmed: (runId) =>
          sync.items().some((item) =>
            item.type === "ZoneChanged" && item.runId === runId
          ),
        endGameAnnounced: (runId) =>
          sync.items().some((item) =>
            item.type === "EndGameAnnounced" && item.runId === runId
          ),
      },
    );
    const records = this.#store?.outbox.records(this.#o.gameId) ?? [];
    const ended = hasEnded(state, summary?.status);
    // After the game there is no planning break: the third tab is the role's.
    const model: GameModel = ended
      ? { ...derived, third: derived.role === "hider" ? "hand" : "questions" }
      : derived;
    const run = model.run;
    const summaries = summariesOf(state, facts, runCount, summary?.runs, now);
    const board = boardOf(facts, summaries);
    this.#refreshWhenRunEnds(sync, state);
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
      end: endViewOf(
        state,
        model.role,
        now,
        (runId) =>
          sync.items().some((item) =>
            item.type === "EndGameAnnounced" && item.runId === runId
          ),
      ),
      actions: {
        endGame: actionState(records, "DeclareEndGame", run?.id),
        claim: actionState(records, "ClaimFound", run?.id),
        confirm: actionState(records, "ConfirmFound", run?.id),
        dispute: actionState(records, "DisputeFound", run?.id),
      },
      nextRun: nextRunOf(state, facts, runCount, now, summaries),
      summaries,
      board,
      over: gameOverOf(state, facts, board, summary?.status),
      ended,
    });
  }

  /**
   * The server's list of runs and results is only as new as the last load, and
   * a viewer who changes side no longer has the earlier runs' events. It is
   * loaded again when the last run changes, ends, or the game does.
   */
  #refreshWhenRunEnds(
    sync: GameSync<PlayState, ViewedPlayEvent>,
    state: PlayState,
  ): void {
    const last = state.runs.at(-1);
    const key = `${last?.id}|${
      last !== undefined && isFinal(last)
    }|${state.game.status}`;
    const first = this.#endKey === undefined;
    const changed = key !== this.#endKey;
    this.#endKey = key;
    if (first || !changed) return;
    void sync.refreshFromView().catch((error: unknown) => {
      console.error(error);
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

function actionState(
  records: readonly OutboxRecord[],
  type: string,
  runId: string | undefined,
): ActionState {
  const last = records.filter((r) => r.type === type && r.subject === runId)
    .at(-1);
  if (last === undefined || last.status === "delivered") {
    return { kind: "idle" };
  }
  if (last.status === "rejected") {
    const problem: ProblemInfo | undefined = last.problem;
    const rule = problem?.params["rule"];
    return {
      kind: "rejected",
      code: typeof rule === "string" ? rule : (problem?.code ?? "unknown"),
    };
  }
  return { kind: "pending" };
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
