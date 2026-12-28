// The stack the canary game runs on: the real play machine in a game actor,
// the realtime gateway, the HTTP app with the stream and media routes, the
// location ingest and fan-out (SRV-09), and the push service with a recording
// provider. Only the outside is faked: the
// clock, the object store, the geo engine and the curse condition port.
//
// Every channel that can carry something to a player is read into
// `observations`, with who received it and what the world had committed by
// then. `canary.ts` searches them.
import {
  createPlayMachine,
  type DeckConfig,
  defaultRunSettings,
  type EventVisibility,
  FakeConditions,
  type GameState,
  gameVisibility,
  type GeoPort,
  type Id,
  initialGameState,
  initialPlayState,
  type Machine,
  type MembershipId,
  NO_REVEALS,
  type PlayEvent,
  type PlayIntent,
  type PlayState,
  type QuestionHooks,
  Rng,
  type Viewer,
} from "@jetlag/rules";
import { RecordingPushProvider } from "../drivers/push.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { S3ObjectStorage } from "../drivers/s3.ts";
import type { Authenticator } from "../api/context.ts";
import { AnnotationService } from "../annotations/mod.ts";
import { GameApi } from "../game/api.ts";
import type { GameDefinition } from "../game/definition.ts";
import { GameRuntime } from "../game/runtime.ts";
import { SimScheduler } from "../game/scheduler.ts";
import { SimTime } from "../game/time-source.ts";
import { openTestStorage } from "../game/testing.ts";
import { Logger } from "../log.ts";
import { StreamMediaAudience } from "../feed/read.ts";
import { MediaService } from "../media/service.ts";
import { MediaStore } from "../media/store.ts";
import { PushService } from "../push/service.ts";
import {
  seedDevice,
  seedUser,
  testGameConfig,
  userOf,
} from "../push/testing.ts";
import {
  FakeSocket,
  FakeVerifier,
  membersByName,
  settle,
} from "../realtime/testing.ts";
import { StreamCatchup } from "../realtime/catchup.ts";
import { runtimeDirectory } from "../realtime/directory.ts";
import { RealtimeGateway } from "../realtime/gateway.ts";
import { StreamStore } from "../realtime/streams.ts";
import {
  factsOfPlay,
  LocationService,
  runtimeLocationGames,
} from "../location/mod.ts";
import { revealsOf } from "../game/play.ts";
import { type App, createApp } from "../server.ts";
import { HIDERS_OF_RUN, STATIONS } from "./canaries.ts";

export const GAME = "gam_1";
export const NAMES = ["ada", "bo", "cy", "di", "eve"] as const;
export type Name = (typeof NAMES)[number];
export const member = (name: string) => name as MembershipId;

/** The play state plus what the server derives from the stream for reveals. */
export interface WorldState {
  play: PlayState;
  /** Runs after `RunRevealed` (D6 `end_of_run`). */
  revealed: readonly string[];
}

export type WorldMachine = Machine<WorldState, PlayIntent, PlayEvent>;

/**
 * The geo engine's place. Answers are fixed, and the trace holds the hider's
 * fix on purpose, so a leak of the computation would show.
 */
class CanaryGeo implements GeoPort {
  layerAvailable() {
    return true;
  }
  hasFeature() {
    return true;
  }
  pinsFarEnough() {
    return true;
  }
  seekerSideFacts() {
    return {};
  }
  seekersTransit() {
    return { onMovingTransit: false, routePattern: null };
  }
  computeAnswer(input: Parameters<GeoPort["computeAnswer"]>[0]) {
    if (input.hider === null) {
      return {
        status: "location_unavailable" as const,
        reason: "missing" as const,
      };
    }
    return {
      status: "answer" as const,
      answer: { kind: "yes" as const },
      borderline: true,
      trace: { hiderLat: input.hider.lat, hiderLon: input.hider.lon },
      basis: { fixAt: input.hider.fixAt, accuracyM: input.hider.accuracyM },
    };
  }
}

export interface Observation {
  /** The member who received it. */
  user: Name;
  channel: "ws" | "http" | "media" | "push" | "outbox";
  /**
   * The stream the data came from (`hider_team`, `seeker_side`, `spectator`,
   * `user_private:<m>`), or `none` when it did not come from one.
   */
  stream: string;
  /** What it is, for failure messages. */
  label: string;
  text: string;
  /** For a stream item: how the projection showed it (`full`, `redacted`, `revealed`). */
  view?: string;
  /** For a revealed item: the D6 exception that opened it. */
  revealedBy?: string;
  /** For a stream item: its game log position, when the item carried one. */
  logSeq?: number;
  /** For a stream item: its position in the stream. */
  streamSeq?: number;
  /** The facts the world had recorded when this was read. */
  facts: ReadonlySet<string>;
}

export interface WorldOptions {
  deck: DeckConfig;
  hooks?: QuestionHooks;
}

export class World {
  readonly sim = new SimTime(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  readonly observations: Observation[] = [];
  /** Every run report a member asked for, as the server answered. */
  readonly reports: {
    user: Name;
    label: string;
    runId: string;
    phase: string;
    status: number;
    text: string;
  }[] = [];
  /** Every log line the server parts wrote, searched for canaries too. */
  readonly logs: string[] = [];
  /** `type`, `type#<run>` and `game_ended`, from the committed events. */
  readonly facts = new Set<string>();
  readonly conditions = new FakeConditions();
  readonly push: RecordingPushProvider;
  readonly sockets = new Map<Name, FakeSocket>();
  readonly #taken = new Map<Name, number>();
  readonly #pushSeen = { sent: 0, outbox: 0 };
  #runIndex = -1;
  #intents = 0;

  // Built in `create`.
  declare storage: ReturnType<typeof openTestStorage>;
  declare runtime: GameRuntime<WorldState, PlayIntent, PlayEvent>;
  declare gateway: RealtimeGateway;
  declare catchup: StreamCatchup;
  declare streams: StreamStore;
  declare verifier: FakeVerifier;
  declare pushService: PushService;
  declare locations: LocationService;
  declare media: MediaService;
  declare s3: FakeS3Server;
  declare s3Storage: S3ObjectStorage;
  declare annotations: AnnotationService;
  declare app: App;

  private constructor() {
    this.push = new RecordingPushProvider(() => this.sim.clock.now());
  }

  static async create(options: WorldOptions): Promise<World> {
    const w = new World();
    await w.#build(options);
    return w;
  }

  async #build(options: WorldOptions): Promise<void> {
    const { sim } = this;
    const logger = new Logger({
      clock: sim.clock,
      level: "debug",
      sink: (line) => this.logs.push(line),
    });
    const config = testGameConfig();
    const storage = openTestStorage(":memory:", [GAME]);
    this.storage = storage;
    for (const name of NAMES) {
      seedUser(storage.main, `usr_${name}`);
      seedDevice(storage.main, {
        id: `${name}-dev`,
        userId: `usr_${name}`,
        platform: name === "ada" || name === "cy" ? "ios" : "android",
      });
    }

    const playMachine = createPlayMachine(
      {
        center: (id) => STATIONS[id] ?? null,
        distanceMeters: (a, b) =>
          Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 76_000),
      },
      {
        cards: {
          rng: new Rng(new Uint8Array(32).fill(7)),
          deck: options.deck,
          curseLocked: () => false,
        },
        questions: {
          geo: new CanaryGeo(),
          ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
        },
        curses: {
          conditions: this.conditions,
          rng: new Rng(new Uint8Array(32).fill(9)),
        },
      },
    );
    const machine: WorldMachine = {
      decide: (state, intent, ctx) =>
        playMachine.decide(state.play, intent as never, ctx),
      evolve: (state, event) => ({
        play: playMachine.evolve(state.play, event),
        revealed: event.type === "RunRevealed" && event.runId !== undefined
          ? [...state.revealed, event.runId]
          : state.revealed,
      }),
      nextDeadlines: (state) => playMachine.nextDeadlines(state.play),
    };
    const definition: GameDefinition<WorldState, PlayIntent, PlayEvent> = {
      machine,
      stateSchemaVersion: 1,
      eventSchemaVersion: 1,
      initialState: () => ({
        play: initialPlayState(
          initialGameState(config),
          defaultRunSettings("S", "metric"),
        ),
        revealed: [],
      }),
      visibility: gameVisibility as EventVisibility<PlayEvent>,
      viewers(state) {
        const viewers: Viewer[] = [
          { class: "hider_team" },
          { class: "seeker_side" },
          { class: "spectator" },
        ];
        for (const m of state.play.game.config.roster.members) {
          viewers.push({ class: "user_private", membership: m.id });
        }
        return viewers;
      },
      revealState: (state) => ({
        ...NO_REVEALS,
        revealedRuns: new Set(state.revealed as Id<"Run">[]),
        gameEnded: state.play.game.status === "completed",
      }),
      finished: (state) =>
        state.play.game.status === "completed" ||
        state.play.game.status === "abandoned",
    };

    this.runtime = new GameRuntime({
      storage,
      clock: sim.clock,
      scheduler: sim.scheduler,
      definition,
      logger,
    });
    await this.runtime.start();

    this.verifier = new FakeVerifier();
    // The game runs for hours of sim time. Nobody answers pings here, so
    // neither the heartbeat nor the token may end a socket.
    const forever = sim.clock.now().add({ hours: 24 * 365 });
    for (const name of NAMES) {
      this.verifier.add(name, { expiresAt: forever });
    }
    this.streams = new StreamStore(storage.main);
    this.locations = new LocationService({
      clock: sim.clock,
      scheduler: sim.scheduler,
      db: storage.ephemeral,
      games: runtimeLocationGames(
        { actor: (id) => this.runtime.actor(id) },
        (state) => factsOfPlay(state.play, revealsOf(state.play)),
      ),
      sink: {
        publishLocations: (gameId, byView) =>
          this.gateway.publishLocations(gameId, byView),
        clearLocations: (gameId) => this.gateway.clearLocations(gameId),
      },
      // The resume push after a silent tracker is a lock screen too.
      notify: (gameId, game, membership, notification) =>
        this.pushService.notifyMember(gameId, game, membership, notification),
      logger,
    });
    const games = runtimeDirectory(this.runtime, (s) => s.play.game);
    this.gateway = new RealtimeGateway({
      clock: sim.clock,
      scheduler: sim.scheduler,
      sessions: this.verifier,
      games,
      members: membersByName,
      streams: this.streams,
      logger,
      heartbeat: Temporal.Duration.from({ hours: 24 * 365 }),
      // The real ingest and fan-out: positions reach sockets as live `loc`
      // frames, which are searched like every other frame.
      locations: this.locations,
    });
    this.catchup = new StreamCatchup({
      games,
      members: membersByName,
      streams: this.streams,
    });

    // The fact tracker subscribes first, so a socket never gets a frame that
    // the world has not yet counted as revealed.
    const actor = (await this.runtime.actor(GAME))!;
    actor.subscribe((commit) => {
      for (const event of commit.events) {
        if (event.type === "RunPlanningStarted") this.#runIndex++;
        this.facts.add(event.type);
        this.facts.add(`${event.type}#${Math.max(this.#runIndex, 0)}`);
        if (event.type === "GameEnded") this.facts.add("game_ended");
      }
    });
    this.pushService = new PushService({
      main: storage.main,
      ephemeral: storage.ephemeral,
      provider: this.push,
      clock: sim.clock,
      scheduler: new SimScheduler(sim.clock),
      userOf,
      logger,
    });
    this.pushService.attach(actor, (s) => s.play.game);

    // The object store and the media service behind the HTTP routes.
    this.s3 = FakeS3Server.start(sim.clock);
    this.s3Storage = new S3ObjectStorage(this.s3.config, sim.clock);
    this.media = new MediaService({
      storage: this.s3Storage,
      store: new MediaStore(storage.main),
      clock: sim.clock,
      partSize: 5 * 1024 * 1024,
      // Files are as visible as the event that names them (SRV-11).
      audience: new StreamMediaAudience(
        storage.main,
        (gameId, userId) => this.catchup.streamsOf(gameId, userId),
      ),
    });
    const authenticator: Authenticator = {
      authenticate: async (request) => {
        const token = request.headers.get("authorization")?.slice(7);
        const session = token === undefined
          ? null
          : await this.verifier.verify(token);
        return session === null ? null : {
          kind: "user",
          userId: session.userId,
          sessionId: `ses_${session.userId}`,
          deviceId: null,
          emailVerified: true,
          entitlements: [],
          adminScopes: [],
          sessionScope: "user",
          strongAuthAt: null,
        };
      },
    };
    // The game routes the canary reads: the world's state is the play state
    // plus its reveals. Actions go through `submit`, not through these.
    const playGames = {
      game: (gameId: string) => {
        const loaded = this.runtime.loaded.get(gameId);
        return Promise.resolve(
          loaded === undefined ? undefined : {
            state: () => this.runtime.loaded.get(gameId)!.state.play,
            submit: () => Promise.reject(new Error("not used here")),
          },
        );
      },
    };
    const gameApi = new GameApi({
      games: playGames,
      members: membersByName,
      streams: this.streams,
      clock: sim.clock,
      logger,
    });
    // The seekers' annotations, written over HTTP like the app does.
    this.annotations = new AnnotationService({
      db: storage.main,
      games: playGames,
      members: membersByName,
      clock: sim.clock,
      sink: this.gateway,
      logger,
    });
    this.app = createApp({
      logger,
      realtime: { gateway: this.gateway, catchup: this.catchup },
      api: {
        clock: sim.clock,
        authenticator,
        media: this.media,
        games: gameApi,
        annotations: this.annotations,
      },
    });
  }

  get game(): GameState {
    return this.runtime.loaded.get(GAME)!.state.play.game;
  }

  get play(): PlayState {
    return this.runtime.loaded.get(GAME)!.state.play;
  }

  // -- driving the game ------------------------------------------------------

  /** Submits an intent as a member. The intent must be accepted. */
  async submit<T extends PlayIntent["type"]>(
    as: Name | "system",
    type: T,
    payload: Extract<PlayIntent, { type: T }>["payload"] = {} as never,
  ): Promise<void> {
    const result = await this.#submit(as, type, payload);
    if (!result.ok) {
      throw new Error(`${as} ${type} rejected: ${result.error.code}`);
    }
    await this.drain();
  }

  /** Submits an intent that must be refused. Returns the code. */
  async refused<T extends PlayIntent["type"]>(
    as: Name | "system",
    type: T,
    payload: Extract<PlayIntent, { type: T }>["payload"] = {} as never,
  ): Promise<string> {
    const result = await this.#submit(as, type, payload);
    if (result.ok) throw new Error(`${as} ${type} was accepted`);
    return result.error.code;
  }

  async #submit(
    as: Name | "system",
    type: string,
    payload: unknown,
  ) {
    const actor = (await this.runtime.actor(GAME))!;
    return actor.submit({
      intent: {
        type,
        payload,
        intentId: `canary-${++this.#intents}`,
      } as PlayIntent,
      userId: as === "system" ? null : `usr_${as}`,
      actor: as === "system" ? "system" : member(as),
    });
  }

  /** Moves the clock and fires what falls due. */
  async advance(duration: Temporal.Duration): Promise<void> {
    await this.sim.advance(duration);
    await this.drain();
  }

  // -- capture ---------------------------------------------------------------

  /** Connects a member's socket (live, from now on) and keeps it for `drain`. */
  async connect(name: Name): Promise<FakeSocket> {
    const socket = new FakeSocket();
    socket.handle = this.gateway.accept(socket);
    await socket.say({
      t: "hello",
      id: 1,
      proto: 2,
      client: "canary/1",
      token: `tok-${name}`,
    });
    await socket.say({ t: "sub", id: 2, game: GAME });
    this.sockets.set(name, socket);
    this.#taken.set(name, 0);
    return socket;
  }

  /** What a socket sends upstream. */
  async say(name: Name, frame: unknown): Promise<void> {
    await this.sockets.get(name)!.say(frame);
  }

  /**
   * Keeps one observation. A frame or page that carries stream items becomes
   * one observation per item (so that a reveal is judged item by item, by the
   * `view` the projection gave it) and one for the rest of the text.
   */
  record(
    user: Name,
    channel: Observation["channel"],
    stream: string,
    label: string,
    text: string,
  ): void {
    const facts = new Set(this.facts);
    const keep = (extra: Partial<Observation>, body: string) =>
      this.observations.push({
        user,
        channel,
        stream,
        label,
        text: body,
        facts,
        ...extra,
      });
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      keep({}, text);
      return;
    }
    const holder = parsed as { items?: unknown; seq?: unknown; view?: unknown };
    if (Array.isArray(holder.items)) {
      const { items, ...rest } = holder;
      keep({}, JSON.stringify(rest));
      for (const item of items) keep(itemFacts(item), JSON.stringify(item));
    } else if (
      typeof holder.seq === "number" && typeof holder.view === "string"
    ) {
      keep(itemFacts(holder), text);
    } else {
      keep({}, text);
    }
  }

  /**
   * Reads everything that went out since the last call: the frames of the
   * live sockets, the pushes and the outbox rows.
   */
  async drain(): Promise<void> {
    await settle();
    await this.pushService.idle();
    for (const [name, socket] of this.sockets) {
      const from = this.#taken.get(name) ?? 0;
      for (const raw of socket.raw.slice(from)) {
        // Positions are not a stream: a `locs` frame goes to the view the
        // socket is bound to, so it is judged as that view.
        const locs = (JSON.parse(raw) as { t?: string }).t === "locs";
        this.record(
          name,
          "ws",
          locs ? this.viewOf(name) : streamOfFrame(raw),
          locs ? "location frame" : "live frame",
          raw,
        );
      }
      this.#taken.set(name, socket.raw.length);
    }
    for (const sent of this.push.sent.slice(this.#pushSeen.sent)) {
      this.record(
        userOfToken(sent.target.token),
        "push",
        "none",
        "push",
        JSON.stringify(sent),
      );
    }
    this.#pushSeen.sent = this.push.sent.length;
    const rows = this.pushService.outbox.all();
    for (const row of rows.slice(this.#pushSeen.outbox)) {
      this.record(
        row.deviceId.replace(/-dev$/, "") as Name,
        "outbox",
        "none",
        "outbox row",
        JSON.stringify(row),
      );
    }
    this.#pushSeen.outbox = rows.length;
  }

  /**
   * The view a member's socket is bound to now: the hider team of the run in
   * progress, the spectator, or the seekers.
   */
  viewOf(name: Name): string {
    if (name === "eve") return "spectator";
    const hiders = HIDERS_OF_RUN[Math.max(this.#runIndex, 0)] ?? [];
    return hiders.includes(name) ? "hider_team" : "seeker_side";
  }

  /** `GET` as a member over HTTP. */
  async get(name: Name, path: string): Promise<Response> {
    return await this.app.handler(
      new Request(`http://localhost${path}`, {
        headers: { authorization: `Bearer tok-${name}` },
      }),
    );
  }

  async post(
    name: Name,
    path: string,
    body: unknown,
    key = crypto.randomUUID(),
  ): Promise<Response> {
    return await this.send(name, "POST", path, body, key);
  }

  /** A write as a member, with an idempotency key made from `key`. */
  async send(
    name: Name,
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    key = crypto.randomUUID(),
  ): Promise<Response> {
    return await this.app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          authorization: `Bearer tok-${name}`,
          "content-type": "application/json",
          // A UUID v7 shape: the policy layer only checks the pattern.
          "idempotency-key": `01924f4e-0000-7000-8000-${
            key.replaceAll("-", "").slice(0, 12)
          }`,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  }

  /** Uploads a file through the media API, as the app does. Returns the media id. */
  async uploadMedia(
    name: Name,
    purpose: "answer_photo" | "evidence",
    bytes: Uint8Array,
  ): Promise<string> {
    const sha = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    const sha256 = [...new Uint8Array(sha)]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    const created = await this.post(name, "/v1/media", {
      purpose,
      gameId: GAME,
      mime: "image/jpeg",
      bytes: bytes.byteLength,
      sha256,
    });
    const body = await created.json();
    if (created.status !== 200) {
      throw new Error(`media create: ${JSON.stringify(body)}`);
    }
    const put = await fetch(body.upload.url, {
      method: "PUT",
      headers: body.upload.headers,
      body: bytes as BodyInit,
    });
    await put.body?.cancel();
    if (put.status !== 200) throw new Error(`media upload: ${put.status}`);
    const done = await this.post(name, `/v1/media/${body.mediaId}/complete`, {
      parts: [],
    });
    await done.body?.cancel();
    if (done.status !== 200) throw new Error(`media complete: ${done.status}`);
    return body.mediaId as string;
  }

  /** The processing worker's result, which does not exist yet: the file is served as it is. */
  markProcessed(mediaId: string): void {
    this.storage.main.prepare(
      "UPDATE media_objects SET status = 'ready', derived_keys_json = ? WHERE id = ?",
    ).run(JSON.stringify({ main: `quarantine/${mediaId}/original` }), mediaId);
  }

  /**
   * Every member asks for a media record, and fetches whatever URLs they get
   * back. The record and the bytes are observations.
   */
  async readMedia(mediaId: string, label: string): Promise<void> {
    for (const name of NAMES) {
      const response = await this.get(name, `/v1/media/${mediaId}`);
      const text = await response.text();
      this.record(
        name,
        "media",
        "none",
        `${label} GET media (${response.status})`,
        text,
      );
      if (response.status !== 200) continue;
      const view = JSON.parse(text) as {
        thumb: { url: string } | null;
        download: { url: string } | null;
      };
      for (const link of [view.thumb, view.download]) {
        if (link === null) continue;
        const file = await fetch(link.url);
        const bytes = new Uint8Array(await file.arrayBuffer());
        this.record(
          name,
          "media",
          "none",
          `${label} bytes`,
          new TextDecoder("latin1").decode(bytes),
        );
      }
    }
  }

  /**
   * Reads every stream page a member could ask for, and what the server says
   * to the ones they may not. Fresh sockets resume from zero as well.
   */
  async readAllStreams(label: string): Promise<void> {
    const streams = [
      "hider_team",
      "seeker_side",
      "spectator",
      ...NAMES.map((n) => `user_private:${n}`),
    ];
    for (const name of NAMES) {
      for (const stream of streams) {
        const from = this.streams.floor(GAME, stream);
        const response = await this.get(
          name,
          `/v1/games/${GAME}/streams/${
            encodeURIComponent(stream)
          }?from=${from}&limit=1000`,
        );
        const text = await response.text();
        // A refusal is searched too, but it is not a stream.
        const served = response.status === 200 ? stream : "none";
        this.record(name, "http", served, `${label} GET ${stream}`, text);
      }
      // The resync view carries the same streams. Only its stream items are
      // observed here; the rest of the view is not part of this search yet.
      const view = await this.get(name, `/v1/games/${GAME}/view`);
      if (view.status === 200) {
        const body = await view.json() as {
          streams: { stream: string; items: unknown[] }[];
        };
        for (const s of body.streams) {
          this.record(
            name,
            "http",
            s.stream,
            `${label} GET view`,
            JSON.stringify({ items: s.items }),
          );
        }
      } else await view.body?.cancel();
      // The report of each run. It is the public stream's items, so it is
      // judged as that stream for every reader, the hider team included.
      for (const run of this.play.runs) {
        const response = await this.get(
          name,
          `/v1/games/${GAME}/runs/${run.id}/report`,
        );
        const text = await response.text();
        this.reports.push({
          user: name,
          label,
          runId: run.id,
          phase: run.phase,
          status: response.status,
          text,
        });
        this.record(
          name,
          "http",
          response.status === 200 ? "spectator" : "none",
          `${label} GET report (${response.status})`,
          text,
        );
      }
      // The seekers' annotations of every run (SRV-22). Only the seeker side
      // of the run being played gets an answer; the rest is searched too.
      for (const run of this.play.runs) {
        const response = await this.get(
          name,
          `/v1/games/${GAME}/runs/${run.id}/annotations`,
        );
        this.record(
          name,
          "http",
          "none",
          `${label} GET annotations ${run.index} (${response.status})`,
          await response.text(),
        );
      }
      // A client that resumes from nothing.
      const socket = new FakeSocket();
      socket.handle = this.gateway.accept(socket);
      await socket.say({
        t: "hello",
        id: 1,
        proto: 2,
        client: "canary/1",
        token: `tok-${name}`,
      });
      await socket.say({
        t: "sub",
        id: 2,
        game: GAME,
        from: streams.map((stream) => ({ stream, seq: 0 })),
      });
      for (const raw of socket.raw) {
        this.record(name, "ws", streamOfFrame(raw), `${label} resume`, raw);
      }
      socket.handle!.closed();
    }
  }

  async stop(): Promise<void> {
    this.locations.stop();
    this.gateway.shutdown();
    await this.runtime.stop();
    this.pushService.stop();
    await this.s3.close();
    this.s3Storage.close();
    this.storage.close();
  }
}

function itemFacts(item: unknown): Partial<Observation> {
  const { view, revealedBy, logSeq, seq } = item as {
    view?: string;
    revealedBy?: string;
    logSeq?: number;
    seq?: number;
  };
  return {
    ...(view === undefined ? {} : { view }),
    ...(revealedBy === undefined ? {} : { revealedBy }),
    ...(logSeq === undefined ? {} : { logSeq }),
    ...(seq === undefined ? {} : { streamSeq: seq }),
  };
}

/** `hider_team`, `seeker_side`, ... of a frame, or `none` for frames without one. */
export function streamOfFrame(raw: string): string {
  const frame = JSON.parse(raw) as { s?: string };
  return typeof frame.s === "string" ? frame.s : "none";
}

function userOfToken(token: string): Name {
  const match = /(?:apns|fcm)-token-(\w+)-dev$/.exec(token);
  if (match === null) throw new Error(`unknown push token ${token}`);
  return match[1] as Name;
}
