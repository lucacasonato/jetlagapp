// Test harness for the gateway: a fake session verifier, a fake socket that
// checks every frame against the protocol schema, and a real game actor that
// emits scripted events through the real visibility projection.
import { type ServerFrame, zServerFrame } from "@jetlag/api/realtime";
import {
  accept,
  type EventDraft,
  type GameConfig,
  type GameEvent,
  type GameState,
  gameVisibility,
  initialGameState,
  type Intent,
  type Machine,
  type MembershipId,
  NO_REVEALS,
  type TeamId,
  type Viewer,
} from "@jetlag/rules";
import { assertEquals } from "@std/assert";
import type { Storage } from "../db/mod.ts";
import type { GameDefinition } from "../game/definition.ts";
import { GameRuntime } from "../game/runtime.ts";
import { SimTime } from "../game/time-source.ts";
import { openTestStorage } from "../game/testing.ts";
import { member, T0, TEAM_A, TEAM_B, testGameConfig } from "../push/testing.ts";
import type { Authenticator } from "../api/context.ts";
import { Logger } from "../log.ts";
import { type App, createApp } from "../server.ts";
import { StreamCatchup } from "./catchup.ts";
import { runtimeDirectory } from "./directory.ts";
import {
  type GatewayOptions,
  type GatewaySocket,
  type LocationIngest,
  RealtimeGateway,
  type SocketHandle,
} from "./gateway.ts";
import type { SessionVerifier, VerifiedSession } from "./session.ts";
import { StreamStore } from "./streams.ts";
import type { MembershipLookup } from "./viewers.ts";

export const GAME = "gam_1";
export { member, T0, TEAM_A, TEAM_B };

/** Membership `ada` belongs to user `usr_ada`, and so on. */
export const membersByName: MembershipLookup = {
  membershipOf: (_gameId, userId) =>
    userId.startsWith("usr_") ? userId.slice(4) : undefined,
};

/** Tokens are `tok-<user>`. Revoked or expired ones are not known. */
export class FakeVerifier implements SessionVerifier {
  readonly sessions = new Map<string, VerifiedSession>();
  calls = 0;

  /** A session for `usr_<name>` on device `<name>-dev`, valid for an hour. */
  add(
    name: string,
    over: Partial<VerifiedSession> = {},
    token = `tok-${name}`,
  ): string {
    this.sessions.set(token, {
      userId: `usr_${name}`,
      sessionId: `ses_${name}`,
      deviceId: `${name}-dev`,
      emailVerified: true,
      expiresAt: T0.add({ hours: 1 }),
      ...over,
    });
    return token;
  }

  verify(token: string): Promise<VerifiedSession | null> {
    this.calls++;
    return Promise.resolve(this.sessions.get(token) ?? null);
  }
}

/** A socket that keeps what the gateway sent and parses it against `zServerFrame`. */
export class FakeSocket implements GatewaySocket {
  readonly raw: string[] = [];
  closedWith: { code: number; reason: string | undefined } | null = null;
  bufferedAmount = 0;
  handle: SocketHandle | undefined;

  send(data: string): void {
    this.raw.push(data);
  }

  close(code: number, reason?: string): void {
    this.closedWith = { code, reason };
  }

  /** Every frame so far, each checked against the protocol schema. */
  get frames(): ServerFrame[] {
    return this.raw.map((text) => zServerFrame.parse(JSON.parse(text)));
  }

  /** Returns the frames received since the last call. */
  private taken = 0;
  take(): ServerFrame[] {
    const all = this.frames;
    const out = all.slice(this.taken);
    this.taken = all.length;
    return out;
  }

  /** What a client says. Resolves once the gateway has handled it. */
  async say(frame: unknown): Promise<void> {
    this.handle!.message(
      typeof frame === "string" ? frame : JSON.stringify(frame),
    );
    await settle();
  }
}

/** Lets queued promise work (the gateway's inbox, verifier calls) finish. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export type EmitIntent = Intent<
  "Emit",
  { type: GameEvent["type"]; payload: unknown; runId?: string }
>;

/**
 * A machine that emits whatever event it is told to, so tests can put any
 * event type through the real projection. The lifecycle facts the gateway
 * reads (hider team, who left) are folded from the events.
 */
const emitMachine: Machine<GameState, EmitIntent, GameEvent> = {
  decide(_state, intent) {
    if (intent.type !== "Emit") return accept<GameEvent>();
    const { type, payload, runId } = intent.payload;
    return accept<GameEvent>({
      type,
      payload,
      ...(runId === undefined ? {} : { runId }),
      visibility: gameVisibility.visibilityOf(type, payload as never),
    } as unknown as EventDraft<GameEvent>);
  },
  evolve(state, event) {
    switch (event.type) {
      case "RunPlanningStarted":
        return { ...state, hiderTeamId: event.payload.hiderTeamId };
      case "HiderTeamAssigned":
        return { ...state, hiderTeamId: event.payload.teamId };
      case "MemberLeft":
        return {
          ...state,
          leftMembers: [...state.leftMembers, event.payload.membershipId],
        };
      case "GameStarted":
        return { ...state, status: "in_progress" };
      case "GameEnded":
        return { ...state, status: "completed" };
      default:
        return state;
    }
  },
  nextDeadlines: () => [],
};

export function emitDefinition(
  config: GameConfig,
  hiderTeamId: TeamId | null,
): GameDefinition<GameState, EmitIntent, GameEvent> {
  return {
    machine: emitMachine,
    stateSchemaVersion: 1,
    eventSchemaVersion: 1,
    initialState: () => ({
      ...initialGameState(config),
      status: "in_progress",
      hiderTeamId,
    }),
    visibility: gameVisibility,
    viewers(state) {
      const viewers: Viewer[] = [
        { class: "hider_team" },
        { class: "seeker_side" },
        { class: "spectator" },
      ];
      for (const m of state.config.roster.members) {
        viewers.push({
          class: "user_private",
          membership: m.id as MembershipId,
        });
      }
      return viewers;
    },
    revealState: (state) => ({
      ...NO_REVEALS,
      gameEnded: state.status === "completed",
    }),
  };
}

export interface Harness {
  storage: Storage;
  sim: SimTime;
  runtime: GameRuntime<GameState, EmitIntent, GameEvent>;
  gateway: RealtimeGateway;
  catchup: StreamCatchup;
  streams: StreamStore;
  verifier: FakeVerifier;
  ingested: Parameters<LocationIngest["ingest"]>[0][];
  /** Opens a socket, says hello as `name` and returns it with the handshake done. */
  connect(
    name: string,
    hello?: Partial<{ proto: number }>,
  ): Promise<FakeSocket>;
  /** Opens a socket without saying anything. */
  open(): FakeSocket;
  emit(
    type: GameEvent["type"],
    payload: unknown,
    runId?: string,
  ): Promise<void>;
  /** The HTTP app with this gateway, authenticating `Authorization: Bearer tok-<name>`. */
  app(): App;
  stop(): Promise<void>;
}

let intents = 0;

/**
 * A game `gam_1` with the push test roster: `ada` (host) and `bo` hide as
 * team A; `cy` and `di` seek as team B; `eve` spectates.
 */
export async function harness(
  options: Partial<GatewayOptions> & { hiderTeam?: TeamId | null } = {},
): Promise<Harness> {
  const { hiderTeam = TEAM_A, ...gateway } = options;
  const storage = openTestStorage(":memory:", [GAME]);
  const sim = new SimTime(T0);
  const config = testGameConfig();
  const runtime = new GameRuntime({
    storage,
    clock: sim.clock,
    scheduler: sim.scheduler,
    definition: emitDefinition(config, hiderTeam),
  });
  await runtime.start();
  const verifier = new FakeVerifier();
  for (const name of ["ada", "bo", "cy", "di", "eve"]) verifier.add(name);
  const streams = new StreamStore(storage.main);
  const games = runtimeDirectory(runtime, (state) => state);
  const ingested: Harness["ingested"] = [];
  const gw = new RealtimeGateway({
    clock: sim.clock,
    scheduler: sim.scheduler,
    sessions: verifier,
    games,
    members: membersByName,
    streams,
    locations: {
      ingest: (input) => {
        ingested.push(input);
        return Promise.resolve({ ok: true });
      },
    },
    ...gateway,
  });
  const catchup = new StreamCatchup({ games, members: membersByName, streams });
  const emit = async (
    type: GameEvent["type"],
    payload: unknown,
    runId?: string,
  ) => {
    const actor = (await runtime.actor(GAME))!;
    const result = await actor.submit({
      intent: {
        type: "Emit",
        payload: { type, payload, ...(runId === undefined ? {} : { runId }) },
        intentId: `emit-${++intents}`,
      },
      userId: "usr_ada",
      actor: member("ada"),
    });
    assertEquals(result.ok, true);
  };
  const h: Harness = {
    storage,
    sim,
    runtime,
    gateway: gw,
    catchup,
    streams,
    verifier,
    ingested,
    emit,
    open() {
      const socket = new FakeSocket();
      socket.handle = gw.accept(socket);
      return socket;
    },
    async connect(name, hello = {}) {
      const socket = h.open();
      await socket.say({
        t: "hello",
        id: 1,
        proto: hello.proto ?? 2,
        client: "test/1",
        token: `tok-${name}`,
      });
      socket.take();
      return socket;
    },
    app() {
      const authenticator: Authenticator = {
        async authenticate(request) {
          const token = request.headers.get("authorization")?.slice(7);
          const session = token === undefined
            ? null
            : await verifier.verify(token);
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
      return createApp({
        logger: new Logger({ clock: sim.clock, sink: () => {} }),
        realtime: { gateway: gw, catchup },
        api: { clock: sim.clock, authenticator },
      });
    },
    async stop() {
      gw.shutdown();
      await runtime.stop();
      storage.close();
    },
  };
  return h;
}
