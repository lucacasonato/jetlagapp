// Cost of one location fan-out call at the size of the load target (05 §11.5):
// 2,000 games of 6 players, every player on a socket that follows the game.
// `publishLocations` runs once per uploaded batch, 2,400 times a second at the
// target, so what it costs per call decides what the gateway can carry.
//
//   deno bench --allow-env server/src/realtime/gateway.bench.ts
//
// The sockets are real `Connection`s, subscribed through the protocol. Only the
// socket, the clock and the timers are stubs: the timer never fires, so after
// the first frame each socket only collects the latest position, the steady
// state of a busy game.
import type { LocItem, View } from "@jetlag/api/realtime";
import {
  type GameConfig,
  type GameState,
  initialGameState,
  type MembershipId,
  type TeamId,
} from "@jetlag/rules";
import type { Clock } from "@jetlag/time";
import type { Scheduler } from "../game/scheduler.ts";
import {
  type GatewaySocket,
  RealtimeGateway,
  type SocketHandle,
} from "./gateway.ts";
import type { SessionVerifier } from "./session.ts";
import type { StreamStore } from "./streams.ts";
import type { GameDirectory, MembershipLookup } from "./viewers.ts";

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");
const HIDERS = "team_a" as TeamId;
const SEEKERS = "team_b" as TeamId;
const PLAYERS = 6;

const config: GameConfig = {
  roster: {
    teams: [HIDERS, SEEKERS],
    members: Array.from({ length: PLAYERS }, (_, i) => ({
      id: `m${i}` as MembershipId,
      teamId: i < 2 ? HIDERS : SEEKERS,
      role: "player" as const,
      isHost: i === 0,
    })),
  },
  timeZone: "Europe/Zurich",
  schedule: [],
  hardOutAt: null,
  hardOutRunPolicy: "score_as_found",
};

const state: GameState = {
  ...initialGameState(config),
  status: "in_progress",
  hiderTeamId: HIDERS,
};

/** A token is `<game>/<member>`. */
const sessions: SessionVerifier = {
  verify: (token) =>
    Promise.resolve({
      userId: token,
      sessionId: token,
      deviceId: token,
      emailVerified: true,
      expiresAt: NOW.add({ hours: 24 }),
    }),
};
const games: GameDirectory = {
  feed: (gameId) =>
    Promise.resolve({
      gameId,
      game: () => state,
      subscribe: () => () => {},
    }),
};
const members: MembershipLookup = {
  membershipOf: (_gameId, userId) => userId.slice(userId.indexOf("/") + 1),
};
const streams = {
  head: () => 0,
  floor: () => 0,
  after: () => [],
} as unknown as StreamStore;
const clock: Clock = { now: () => NOW };
const scheduler: Scheduler = { at: () => () => {} };

/** Counts the frames that carry positions, so the setup can be checked. */
let locsFrames = 0;

class NullSocket implements GatewaySocket {
  readonly bufferedAmount = 0;
  send(data: string): void {
    if (data.startsWith('{"t":"locs"')) locsFrames++;
  }
  close(): void {}
}

/** A gateway with `count` games, all of their players connected and subscribed. */
async function fill(count: number): Promise<RealtimeGateway> {
  const gateway = new RealtimeGateway({
    clock,
    scheduler,
    sessions,
    games,
    members,
    streams,
    helloTimeout: Temporal.Duration.from({ hours: 1 }),
    heartbeat: Temporal.Duration.from({ hours: 1 }),
  });
  const handles: SocketHandle[] = [];
  for (let g = 0; g < count; g++) {
    for (let n = 0; n < PLAYERS; n++) {
      const handle = gateway.accept(new NullSocket());
      handle.message(JSON.stringify({
        t: "hello",
        id: 1,
        proto: 2,
        client: "bench/1",
        token: `gam_${g}/m${n}`,
      }));
      handle.message(JSON.stringify({ t: "sub", id: 2, game: `gam_${g}` }));
      handles.push(handle);
    }
    // Let the frames through, so memory stays flat while filling.
    if (g % 100 === 99) await new Promise((r) => setTimeout(r, 0));
  }
  await new Promise((r) => setTimeout(r, 100));
  return gateway;
}

const item = (subject: string, n: number): LocItem => ({
  subject,
  at: "2026-12-23T10:00:00.000Z",
  lat: 47 + n / 1_000_000,
  lng: 8,
  acc: 5,
});

interface Batch {
  game: string;
  byView: Partial<Record<View, LocItem[]>>;
}

/** What one uploaded fix becomes: one position for each side that may see it. */
const batches = (count: number): Batch[] =>
  Array.from({ length: count }, (_, g) => ({
    game: `gam_${g}`,
    byView: {
      seeker_side: [item(`m${2 + (g % 4)}`, g)],
      hider_team: [item(`m${2 + (g % 4)}`, g)],
    },
  }));

for (const count of [100, 2_000]) {
  const sockets = count * PLAYERS;
  const gateway = await fill(count);
  if (gateway.connections !== sockets) {
    throw new Error(`expected ${sockets} sockets, have ${gateway.connections}`);
  }
  const all = batches(count);
  // The first position of each socket sends a frame at once: do that here.
  locsFrames = 0;
  for (const b of all) gateway.publishLocations(b.game, b.byView);
  if (locsFrames !== sockets) {
    throw new Error(`expected ${sockets} frames, sent ${locsFrames}`);
  }
  let next = 0;
  Deno.bench({
    name: `publishLocations, ${count.toLocaleString("en")} games, ${
      sockets.toLocaleString("en")
    } sockets`,
    group: "location fan-out",
    baseline: count === 100,
    fn() {
      const b = all[next++ % count]!;
      gateway.publishLocations(b.game, b.byView);
    },
  });
}
