// The controller of one game in the shell (V2-17). It opens the game's local
// copy, follows it on the realtime client, folds this viewer's streams with the
// rules, and hands the views a plain snapshot. It also sends the two intents
// the hiding period needs. Views get the snapshot and callbacks, never this.
import type { LocItem, StreamItem } from "@jetlag/api/realtime";
import {
  ApiProblemError,
  createRulesHost,
  type GameSync,
  type IntentInput,
  type LocalStore,
  type OutboxEvent,
  type OutboxRecord,
  type ProblemInfo,
  type RealtimeClient,
  reviveWire,
  splitCards,
  type Subscription,
  type ViewedPlayEvent,
} from "@jetlag/client";
import {
  activeRun,
  type CardInstance,
  isFinal,
  type PlayState,
  type ProjectedEvent,
  type StationPort,
} from "@jetlag/rules";
import type { ActiveItem } from "@jetlag/ui";
import { ref } from "../screens.ts";
import type { AnnotationFeed } from "./annotations.ts";
import { cardViewOf } from "./cards.ts";
import { waitingFor } from "./correction-model.ts";
import { deriveCurses } from "./curse-model.ts";
import {
  discardStatus,
  HandActions,
  type HandState,
  IDLE_HAND,
  keepStatus,
  playFailure,
  type PlayStatus,
  type RevealView,
} from "./hand-actions.ts";
import { deriveHand, type HandView, type PlayPlan } from "./hand-model.ts";
import { LifecycleActions, type LifecycleState } from "./lifecycle-actions.ts";
import { questionLeftWhileStopped, stoppedSince } from "./multi-day-model.ts";
import { deriveTraps } from "./trap-model.ts";
import {
  deriveGame,
  type GameModel,
  pendingQuestion,
  playing,
} from "./game-model.ts";
import {
  factsOf,
  hasUnnamed,
  initialPlayStateOf,
  type RoomFacts,
  type RoomWire,
  teamName,
  withNames,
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
  /** The hider team's hand. Never set for a seeker. */
  readonly hand: HandView | undefined;
  readonly handState: HandState;
  /** What became of the host's overrides of a pause and of a rest. */
  readonly lifecycle: LifecycleState;
  /** The stations of an open Move window, named. */
  readonly moveNames: {
    readonly original: string | undefined;
    readonly declared: string | undefined;
  };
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
  /** The stand-in for a player with no name, from the catalog. */
  unnamed?: ((position: number) => string) | undefined;
}

/** The fold never decides, so it needs no stations. */
const NO_STATIONS: StationPort = {
  center: () => null,
  distanceMeters: () => Number.NaN,
};

/** How often a missing name makes the shell read the room again. */
const NAME_REFRESH = Temporal.Duration.from({ seconds: 30 });

type Listener = () => void;

export class GameController {
  readonly #o: GameControllerOptions;
  readonly #listeners = new Set<Listener>();
  #facts: RoomFacts | undefined;
  #namesAt: Temporal.Instant | undefined;
  #refreshing = false;
  #sync: GameSync<PlayState, ViewedPlayEvent> | undefined;
  #store: LocalStore | undefined;
  #subscription: Subscription | undefined;
  #unwatch: (() => void)[] = [];
  #snapshot: GameSnapshot = { kind: "loading" };
  #stations: StationsState = { kind: "idle" };
  #stopped = false;
  #sendingStart = false;
  #endKey: string | undefined;
  #actions: HandActions;
  readonly #lifecycle: LifecycleActions;
  #play: PlayStatus = { kind: "idle" };
  /**
   * The cards that counted in each run's score, kept while this device could
   * read them: once it changes sides the next run's stream has not got them.
   */
  readonly #hands = new Map<string, readonly CardInstance[]>();
  /** Stream positions of direct draws that were here before the screen opened. */
  #revealFrom: number | undefined;
  #revealed = new Set<number>();

  constructor(options: GameControllerOptions) {
    this.#o = options;
    this.#lifecycle = new LifecycleActions({
      submit: (input) => this.submit(input),
      changed: () => this.#recompute(),
    });
    this.#actions = new HandActions({
      gameId: options.gameId,
      outbox: () => this.#store?.outbox,
      runId: () => {
        const snapshot = this.#snapshot;
        return snapshot.kind === "ready" ? snapshot.model.run?.id : undefined;
      },
    });
  }

  /** The game's id, which is also its room's. */
  get gameId(): string {
    return this.#o.gameId;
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
      void game.refreshFromView().then(() => {
        // Draws that came in before this moment are history, not news.
        this.#revealFrom = Math.max(
          0,
          ...game.items().filter((item) => item.type === "CardsDrawnDirect")
            .map((item) => item.seq),
        );
        this.#recompute();
      }, (error: unknown) => {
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

  /** Pause, resume and game day start (03 §8.3, §8.4). */
  get lifecycle(): LifecycleActions {
    return this.#lifecycle;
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

  /**
   * The seekers' annotation frames and connections of this game, once it is
   * open (02 §4.6). Only a seeker's store listens to them; the server sends
   * no annotation to anyone else.
   */
  annotationFeed(): AnnotationFeed | undefined {
    const sync = this.#sync;
    if (sync === undefined) return undefined;
    return {
      onItems: (listener) => sync.onAnnotations(listener),
      onSubscribed: (listener) => sync.onSubscribed(listener),
    };
  }

  /** The outbox record of a request, as it is now. */
  record(requestId: string): OutboxRecord | undefined {
    return this.#store?.outbox.get(requestId);
  }

  /** "Retry now": sends what waits in the outbox without waiting for the backoff. */
  retryNow(): void {
    this.#store?.outbox.flush();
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

  /**
   * A member of a hider team of several makes themself the team's location
   * anchor (01 E-17): the computed answers use their fix from then on.
   */
  async takeLocationAnchor(): Promise<void> {
    const snapshot = this.#snapshot;
    if (snapshot.kind !== "ready") return;
    await this.#sendRun(
      "SetLocationAnchor",
      { membershipId: snapshot.facts.viewer },
      ["hiding_period", "seeking"],
    );
  }

  async #sendRun(
    type: string,
    payload: IntentInput["payload"],
    phase: "seeking" | "found_pending" | readonly string[],
  ): Promise<void> {
    const snapshot = this.#snapshot;
    if (snapshot.kind !== "ready" || this.#store === undefined) return;
    const run = snapshot.model.run;
    const phases: readonly string[] = typeof phase === "string"
      ? [phase]
      : phase;
    if (run === undefined || !phases.includes(run.phase)) return;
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

  // -- the hand --------------------------------------------------------------

  /** Keeps the chosen cards of the open draw offer (G9). */
  async keepCards(offerId: string, cardIds: readonly string[]): Promise<void> {
    try {
      await this.#actions.keep(offerId, cardIds);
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

  /**
   * The newest position of each player this viewer is sent (02 §6.3). The
   * server decides who that is (D6): seekers never get the hider's.
   */
  locations(): readonly LocItem[] {
    return this.#sync?.locationItems() ?? [];
  }

  /** Tries a refused keep again. */
  async retryKeep(offerId: string): Promise<void> {
    try {
      await this.#actions.retryKeep(offerId);
    } catch (error) {
      console.error(error);
    }
    this.#recompute();
  }

  /** Discards cards from the hand, on purpose or to get under the limit. */
  async discardCards(cardIds: readonly string[]): Promise<void> {
    try {
      await this.#actions.discard(cardIds);
    } catch (error) {
      console.error(error);
    }
    this.#recompute();
  }

  #rememberHands(state: PlayState): void {
    for (const run of state.runs) {
      // Until the run is scored the hand can still change.
      if (run.scoring.score !== null) continue;
      const { known } = splitCards(run.deck.hand);
      if (known.length > 0) this.#hands.set(run.id, known.map((k) => k.card));
    }
  }

  /** Says that the seekers passed through a trapped station (either side). */
  async triggerTrap(trapId: string): Promise<void> {
    try {
      await this.#actions.triggerTrap(trapId);
    } catch (error) {
      console.error(error);
    }
    this.#recompute();
  }

  /** The plan to play a card from the hand, if it can be played now. */
  playPlan(cardId: string): PlayPlan | undefined {
    const snapshot = this.#snapshot;
    return snapshot.kind === "ready" ? snapshot.hand?.plans[cardId] : undefined;
  }

  /**
   * Plays a card. `chosen` is what the play sheet collected; a copy whose
   * original needs discards adds them in `discardIds`. The result says whether
   * the server took it; a refusal is also in the snapshot until `dismissPlay`.
   */
  async playCard(
    cardId: string,
    chosen: readonly string[],
    discardIds: readonly string[] = [],
  ): Promise<boolean> {
    const plan = this.playPlan(cardId);
    if (plan === undefined) return false;
    this.#play = { kind: "sending" };
    this.#recompute();
    try {
      await this.#actions.play(plan, chosen, discardIds);
      this.#play = { kind: "idle" };
      this.#recompute();
      return true;
    } catch (error) {
      this.#play = { kind: "failed", reason: playFailure(error) };
      this.#recompute();
      return false;
    }
  }

  /** Forgets a refused play so the sheet can be used again. */
  dismissPlay(): void {
    if (this.#play.kind === "idle") return;
    this.#play = { kind: "idle" };
    this.#recompute();
  }

  /** The hider has seen the cards a powerup drew. */
  acknowledgeReveal(id: string): void {
    const seq = Number(id);
    if (!Number.isFinite(seq)) return;
    this.#revealed.add(seq);
    this.#recompute();
  }

  /** Every stream item the device holds for this game, oldest first. */
  items(): StreamItem[] {
    return this.#sync?.items() ?? [];
  }

  /** Reports the outbox records that were rejected, once each (`dismiss` ends it). */
  onOutboxEvent(listener: (event: OutboxEvent) => void): () => void {
    return this.#store?.outbox.onEvent(listener) ?? (() => {});
  }

  /** Forgets a record of this game that is settled. */
  async dismiss(requestId: string): Promise<void> {
    await this.#store?.outbox.dismiss(requestId);
  }

  /** Loads the station list once. */
  loadStations(): void {
    if (this.#stations.kind !== "idle" || this.#facts === undefined) return;
    this.#stations = { kind: "loading" };
    this.#recompute();
    void this.#o.stations.stations(this.#facts.mapVersionId, this.#o.gameId)
      .then(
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
      const facts = factsOf(await this.#o.loadRoom(), this.#o.unnamed);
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

  /**
   * A player who sets their name after this device read the room keeps the
   * stand-in until the room is read again. While one is missing, the next
   * change reads it, at most once in `NAME_REFRESH`.
   */
  #refreshNames(): void {
    const facts = this.#facts;
    if (facts === undefined || this.#refreshing || !hasUnnamed(facts)) return;
    const now = this.#o.now();
    if (
      this.#namesAt !== undefined &&
      Temporal.Duration.compare(now.since(this.#namesAt), NAME_REFRESH) < 0
    ) return;
    this.#namesAt = now;
    this.#refreshing = true;
    void this.#o.loadRoom().then((room) => {
      const fresh = factsOf(room, this.#o.unnamed);
      const current = this.#facts;
      if (this.#stopped || fresh === undefined || current === undefined) return;
      const next = withNames(current, fresh);
      if (next === current) return;
      this.#facts = next;
      void this.#o.cache.write(next).catch(() => undefined);
      this.#recompute();
    }).catch(() => undefined).finally(() => {
      this.#refreshing = false;
    });
  }

  #recompute(): void {
    const sync = this.#sync;
    const facts = this.#facts;
    if (sync === undefined || facts === undefined || this.#stopped) return;
    this.#refreshNames();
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
    this.#rememberHands(state);
    const summaries = summariesOf(
      state,
      facts,
      runCount,
      summary?.runs,
      now,
      this.#hands,
    );
    const board = boardOf(facts, summaries);
    this.#refreshWhenRunEnds(sync, state);
    const stationName = run?.station == null
      ? undefined
      : this.#stationName(run.station);
    const { stations } = this;
    // The hider names the declared station and picks from the list. A Move
    // window names the station the hider left, for both sides.
    if (
      stations.kind === "idle" &&
      ((model.role === "hider" &&
        (run?.phase === "hiding_period" || run?.phase === "seeking")) ||
        run?.move !== undefined ||
        // Both sides name the stations of the Time Traps and the Long Shot.
        needsStationNames(state))
    ) queueMicrotask(() => this.loadStations());
    const hand = model.role === "hider"
      ? deriveHand(state, { size: facts.settings.size, clock: model.clock })
      : undefined;
    const offerId = hand?.offer?.id;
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
      strip: stripOf(
        state,
        model,
        now,
        records,
        facts.settings.size,
        waitingFor(state, facts, facts.viewer),
      ),
      teams: facts.teams.map((t) => ({ id: t.id, name: t.name })),
      hand,
      lifecycle: this.#lifecycle.state,
      handState: hand === undefined ? IDLE_HAND : {
        keep: keepStatus(records, offerId),
        discard: discardStatus(records),
        play: this.#play,
        reveal: this.#reveal(sync.items(), run?.id, facts.settings.size, hand),
      },
      moveNames: {
        original: run?.move === undefined
          ? undefined
          : this.#stationName(run.move.originalStation),
        declared: run?.move?.declared == null
          ? undefined
          : this.#stationName(run.move.declared),
      },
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

  /** The newest direct draw the hider has not seen, as cards. */
  #reveal(
    items: readonly StreamItem[],
    runId: string | undefined,
    size: RoomFacts["settings"]["size"],
    hand: HandView,
  ): RevealView | undefined {
    const from = this.#revealFrom;
    if (from === undefined || runId === undefined) return undefined;
    const item = items.findLast((candidate) =>
      candidate.type === "CardsDrawnDirect" && candidate.runId === runId &&
      candidate.view === "full" && candidate.seq > from &&
      !this.#revealed.has(candidate.seq)
    );
    if (item === undefined) return undefined;
    const data = item.data as { cards?: { id: string; defId: string }[] };
    const cards = (data.cards ?? []).flatMap((card) => {
      const view = cardViewOf(
        { id: card.id, defId: card.defId } as Parameters<typeof cardViewOf>[0],
        size,
      );
      return view === undefined ? [] : [view];
    });
    return cards.length === 0 ? undefined : {
      id: String(item.seq),
      cards,
      handCount: hand.cards.length,
    };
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

/** A Time Trap or a Long Shot guess is on: its station is named from the map's list. */
function needsStationNames(state: PlayState): boolean {
  const run = activeRun(state);
  return run !== undefined && (run.timeTraps.length > 0 ||
    run.curses.instances.some((c) =>
      c.status === "active" && c.special?.kind === "long_shot"
    ));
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
  size: RoomFacts["settings"]["size"],
  corrections: number,
): readonly ActiveItem[] {
  const items: ActiveItem[] = [];
  // A request for a correction that waits for this player to agree.
  if (corrections > 0) {
    items.push({
      id: "corrections",
      kind: "correction",
      label: ref("game.strip.corrections", { count: corrections }),
    });
  }
  const run = model.run;
  if (model.clock === "paused" || model.clock === "resting") {
    // The full-screen overlay says what happened. The strip keeps a quiet
    // handle to open it again: no timer and no promise about what clears it.
    const since = stoppedSince(state.game);
    items.push({
      id: "pause",
      kind: "freeze",
      label: model.clock === "resting" || since === undefined
        ? ref("game.countdown.pauseReason.rest")
        : ref("game.strip.pausedAt", { at: since }),
    });
  }
  const question = pendingQuestion(state);
  const frozen = questionLeftWhileStopped(state, now);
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
      ...(question.deadline !== null
        ? { timer: { kind: "answer" as const, deadline: question.deadline } }
        : frozen === undefined
        ? {}
        : {
          // The deadline is kept while the game clock is stopped (03 §8.1).
          timer: {
            kind: "answer" as const,
            deadline: now.add(frozen.left),
            pausedAt: frozen.since,
            remainingAtPause: frozen.left,
            pausedReason: model.clock === "resting"
              ? "rest" as const
              : "game" as const,
          },
        }),
      ...(undelivered ? { notDelivered: true } : {}),
    });
  }
  // The live curses: the ones that block first (03 §5.10).
  if (run?.phase === "seeking") {
    items.push(...deriveCurses(state, { size, now }).strip);
    // Traps are public: both sides count the ones still waiting.
    const traps = deriveTraps(state, now, () => undefined).strip;
    if (traps !== undefined) items.push(traps);
  }
  return items;
}

export type { GameModel, HandState, HandView, PlayPlan };
