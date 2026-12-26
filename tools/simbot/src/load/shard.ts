// One shard of a load run: some games, all their players, in this process.
//
// For each game it makes a room over the API, starts it, lets the hider team
// start the hiding period (positions are shared from then on), and connects a
// WebSocket for every player. Once every shard is ready, each player uploads
// a position at the real cadence, and every socket records what arrives.
//
// What it measures, per position that a player sends:
//   - the time until each allowed viewer's socket receives it,
//   - whether every allowed viewer receives it,
//   - that nobody who may not see it receives it (hider positions on seeker
//     sockets, positions of another game).
import type { LocBatch, LocItem } from "@jetlag/api/realtime";
import { Bot, BOT_CLIENT, type Failure } from "../bot.ts";
import { DECK, finishLobby } from "../lobby.ts";
import { Rng } from "../rng.ts";
import { Histogram } from "./histogram.ts";
import { LoadSocket, type SocketStats } from "./socket.ts";

export { DECK };

/** What a seed run keeps per account. Secret. */
export interface SeededAccount {
  userId: string;
  deviceId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export type UplinkMode = "ws" | "http" | "mixed";

export interface ShardConfig {
  apiUrl: string;
  mapVersionId: string;
  /** The lobbies this shard plays. It has `players` accounts for each, in order. */
  rooms: string[];
  /** Games this shard plays: `rooms.length`. */
  games: number;
  players: number;
  /** Seconds of the steady phase. */
  durationSeconds: number;
  /** Seconds between two fixes of a player. */
  cadenceSeconds: number;
  /** Fixes per upload, so an upload goes every `cadenceSeconds * batchFixes`. */
  batchFixes: number;
  uplink: UplinkMode;
  /** Rooms and sockets that are set up at the same time. */
  setupConcurrency: number;
  seed: number;
  shard: number;
}

/** The latitude bands of the two sides. A seeker socket never sees the hider's. */
export const SEEKER_LAT = 43.73;
export const HIDER_LAT = 43.75;
/** Latitudes at or above this belong to hiders. */
const HIDER_LAT_FLOOR = 43.74;
const WALK_BOX_DEG = 0.002;

/**
 * Whether a socket of `viewer` may hold a position from a player of `sender`
 * at `lat`. Seekers never see the hider team's positions (D6, no reversed
 * tracker in a load run). The latitude is a second check: it catches an item
 * that carries the wrong player.
 */
export function mayHold(
  viewer: "hider" | "seeker",
  sender: "hider" | "seeker",
  lat: number,
): boolean {
  if (viewer === "hider") return true;
  return sender === "seeker" && lat < HIDER_LAT_FLOOR;
}

/** How long after a send a position may still be on its way, in ms. */
const IN_FLIGHT_MS = 8_000;
const COALESCE_MS = 1_000;

export interface ShardResult {
  shard: number;
  gamesRequested: number;
  gamesStarted: number;
  setupFailures: number;
  socketsExpected: number;
  socketsSubscribed: number;
  setupSeconds: number;
  steadySeconds: number;
  /** Request failures during setup, by `call status code`. */
  failures: Record<string, number>;
  uplink: {
    sentWs: number;
    sentHttp: number;
    okWs: number;
    okHttp: number;
    /** Fixes the server kept, and the ones it dropped. */
    accepted: number;
    dropped: number;
    /** Errors by kind: `ws:error`, `http:429`, `http:network`, ... */
    errors: Record<string, number>;
    /** Time to the answer, in ms. */
    ackWs: ReturnType<Histogram["toJSON"]>;
    ackHttp: ReturnType<Histogram["toJSON"]>;
  };
  downlink: {
    /** Sends that the server should have delivered, and what arrived. */
    expected: number;
    delivered: number;
    frames: number;
    items: number;
    /** From send to receipt, in ms. */
    latency: ReturnType<Histogram["toJSON"]>;
    /** The part of it beyond the 1 s coalescing window. */
    excess: ReturnType<Histogram["toJSON"]>;
    /** Time between two updates of one player on one socket. */
    gap: ReturnType<Histogram["toJSON"]>;
  };
  privacy: {
    /** Items received on seeker sockets that were the hider team's. */
    hiderOnSeeker: number;
    /** Items whose player is not in the game of the socket. */
    foreign: number;
    /** Items checked. */
    checked: number;
    /** What went wrong, without coordinates. */
    samples: string[];
  };
  sockets: SocketStats & { sockets: number };
  /** Event loop lag of this process, in ms. */
  generatorLag: ReturnType<Histogram["toJSON"]>;
}

export interface ShardHooks {
  /** Called when this shard is ready. Resolves when the steady phase may begin. */
  ready(): Promise<void>;
  log(line: string): void;
}

interface SendRec {
  at: string;
  t0: number;
  expected: number;
  got: number;
}

interface Player {
  index: number;
  bot: Bot;
  membership: string;
  side: "hider" | "seeker";
  socket: LoadSocket;
  transport: "ws" | "http";
  ring: SendRec[];
  /** The newest frame that reached this player's socket, and the newest update per player. */
  lastFrame: number;
  lastUpdate: Float64Array;
  /** Where the walk is. */
  lat: number;
  lng: number;
  batch: number;
}

interface Game {
  id: string;
  players: Player[];
  byMembership: Map<string, number>;
}

async function adopt(bot: Bot, account: SeededAccount): Promise<void> {
  await bot.http.auth.adopt(account);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runShard(
  config: ShardConfig,
  accounts: readonly SeededAccount[],
  hooks: ShardHooks,
): Promise<ShardResult> {
  const { players: perGame } = config;
  if (accounts.length < config.games * perGame) {
    throw new RangeError("not enough accounts for the games");
  }
  const rng = new Rng(config.seed).fork(`shard${config.shard}`);
  const failures: Record<string, number> = {};
  const onFailure = (f: Failure) => {
    const key = `${f.call} ${f.status} ${f.code}`;
    failures[key] = (failures[key] ?? 0) + 1;
  };
  const noInbox = {
    codeFor: () => Promise.reject(new Error("no sign-in by mail in load runs")),
    known: () => Promise.resolve(new Set<string>()),
  };
  const fetchFn = (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, init);
  const wsUrl = `${config.apiUrl.replace(/^http/, "ws")}/v1/ws`;
  const openSocket = (url: string) => new WebSocket(url);
  const bots = accounts.slice(0, config.games * perGame).map((account, i) => {
    const bot = new Bot({
      name: `s${config.shard}b${i}`,
      email: "",
      apiUrl: config.apiUrl,
      fetch: fetchFn,
      inbox: noInbox,
      onFailure,
    });
    bot.userId = account.userId;
    return { bot, account };
  });

  const measuring = { on: false };
  const latency = new Histogram();
  const excess = new Histogram();
  const gap = new Histogram();
  const ackWs = new Histogram();
  const ackHttp = new Histogram();
  const lag = new Histogram();
  const uplink = {
    sentWs: 0,
    sentHttp: 0,
    okWs: 0,
    okHttp: 0,
    accepted: 0,
    dropped: 0,
    errors: {} as Record<string, number>,
  };
  const down = { expected: 0, delivered: 0 };
  const privacy = {
    hiderOnSeeker: 0,
    foreign: 0,
    checked: 0,
    samples: [] as string[],
  };
  const games: Game[] = [];
  let setupFailures = 0;

  const note = (kind: string) => {
    uplink.errors[kind] = (uplink.errors[kind] ?? 0) + 1;
  };

  // The event loop of this process. If it is late, the times above are too.
  let lagStopped = false;
  void (async () => {
    let last = performance.now();
    while (!lagStopped) {
      await sleep(100);
      const now = performance.now();
      lag.add(Math.max(0, now - last - 100));
      last = now;
    }
  })();

  const setupStart = performance.now();
  // The server's clock, for the `at` of fixes.
  const first = bots[0]!.bot;
  await adopt(first, bots[0]!.account);
  await first.http.syncClock();
  const serverNow = () => first.http.serverClock.now();

  // -- rooms ------------------------------------------------------------------
  const queue = Array.from({ length: config.games }, (_, g) => g);
  const worker = async () => {
    for (;;) {
      const g = queue.shift();
      if (g === undefined) return;
      try {
        const game = await setupGame(g);
        games.push(game);
      } catch (error) {
        setupFailures++;
        const message = error instanceof Error ? error.message : String(error);
        hooks.log(`game ${g}: setup failed: ${message.slice(0, 120)}`);
      }
    }
  };

  async function setupGame(g: number): Promise<Game> {
    const slice = bots.slice(g * perGame, (g + 1) * perGame);
    for (const { bot, account } of slice) await adopt(bot, account);
    const members = slice.map((s) => s.bot);
    const lobby = await finishLobby(
      members,
      config.rooms[g]!,
      config.mapVersionId,
    );
    const room = await members[0]!.call(
      "rooms.get",
      () => members[0]!.api.rooms.get({ roomId: lobby.gameId }),
    );
    const hiderTeam = lobby.hidingOrder[0]!;
    const membershipOf = new Map(
      room.members.map((m) => [m.userId, m.membershipId]),
    );
    const roster: Player[] = members.map((bot, i) => {
      const side = lobby.teamOf[i] === hiderTeam ? "hider" : "seeker";
      return {
        index: i,
        bot,
        membership: membershipOf.get(bot.userId)!,
        side,
        socket: undefined as unknown as LoadSocket,
        transport: config.uplink === "mixed"
          ? (i % 2 === 0 ? "ws" : "http")
          : config.uplink,
        ring: [],
        lastFrame: 0,
        lastUpdate: new Float64Array(perGame),
        lat: (side === "hider" ? HIDER_LAT : SEEKER_LAT) +
          (rng.next() - 0.5) * WALK_BOX_DEG,
        lng: 7.42 + (rng.next() - 0.5) * WALK_BOX_DEG,
        batch: 0,
      };
    });
    const hider = roster.find((p) => p.side === "hider")!;
    const started = await hider.bot.intent(lobby.gameId, "StartHidingPeriod");
    if (!started.ok) throw new Error(`StartHidingPeriod: ${started.code}`);
    const game: Game = {
      id: lobby.gameId,
      players: roster,
      byMembership: new Map(roster.map((p) => [p.membership, p.index])),
    };
    for (const p of roster) {
      p.socket = new LoadSocket({
        url: wsUrl,
        game: game.id,
        token: () => p.bot.http.auth.accessToken(),
        openSocket,
        onLocs: (items, at) => received(game, p, items, at),
      });
      p.socket.start();
    }
    return game;
  }

  // -- what arrives -----------------------------------------------------------
  function received(
    game: Game,
    viewer: Player,
    items: readonly LocItem[],
    arrivedAt: number,
  ): void {
    if (!measuring.on) return;
    const frameBefore = viewer.lastFrame;
    viewer.lastFrame = arrivedAt;
    for (const item of items) {
      privacy.checked++;
      const index = game.byMembership.get(item.subject);
      if (index === undefined) {
        privacy.foreign++;
        if (privacy.samples.length < 5) {
          privacy.samples.push(`game ${game.id}: unknown subject`);
        }
        continue;
      }
      const sender = game.players[index]!;
      if (!mayHold(viewer.side, sender.side, item.lat)) {
        privacy.hiderOnSeeker++;
        if (privacy.samples.length < 5) {
          privacy.samples.push(
            `game ${game.id}: a hider position reached a seeker socket`,
          );
        }
        continue;
      }
      for (const rec of sender.ring) {
        if (rec.at !== item.at) continue;
        rec.got++;
        const raw = arrivedAt - rec.t0;
        latency.add(raw);
        excess.add(
          Math.max(0, arrivedAt - Math.max(rec.t0, frameBefore + COALESCE_MS)),
        );
        break;
      }
      const lastUpdate = viewer.lastUpdate[index]!;
      if (lastUpdate > 0) gap.add(arrivedAt - lastUpdate);
      viewer.lastUpdate[index] = arrivedAt;
    }
  }

  function settle(rec: SendRec): void {
    down.expected += rec.expected;
    down.delivered += rec.got;
  }

  // -- uploads ----------------------------------------------------------------
  function step(p: Player): void {
    const band = p.side === "hider" ? HIDER_LAT : SEEKER_LAT;
    p.lat += rng.gauss(0.00004);
    p.lng += rng.gauss(0.00005);
    p.lat = Math.min(band + WALK_BOX_DEG, Math.max(band - WALK_BOX_DEG, p.lat));
    p.lng = Math.min(7.42 + WALK_BOX_DEG, Math.max(7.42 - WALK_BOX_DEG, p.lng));
  }

  async function upload(game: Game, p: Player): Promise<void> {
    const now = serverNow();
    const fixes = [];
    for (let j = 0; j < config.batchFixes; j++) {
      step(p);
      const age = (config.batchFixes - 1 - j) * config.cadenceSeconds;
      fixes.push({
        at: now.subtract({ seconds: age }).toString({
          fractionalSecondDigits: 3,
        }),
        lat: Math.round(p.lat * 1e7) / 1e7,
        lng: Math.round(p.lng * 1e7) / 1e7,
        acc: 8,
        spd: 1.4,
        src: "fg" as const,
      });
    }
    const newest = fixes[fixes.length - 1]!;
    const viewers =
      game.players.filter((v) =>
        (p.side === "seeker" || v.side === "hider") && v.socket.subscribed
      ).length;
    const rec: SendRec = {
      at: newest.at,
      t0: performance.now(),
      expected: viewers,
      got: 0,
    };
    p.ring.push(rec);
    if (p.ring.length > 4) settle(p.ring.shift()!);
    const batch: LocBatch = { game: game.id, batchSeq: p.batch++, fixes };
    if (p.transport === "ws") {
      uplink.sentWs++;
      const outcome = await p.socket.sendLoc(batch);
      ackWs.add(performance.now() - rec.t0);
      if (outcome === "ok") {
        uplink.okWs++;
        uplink.accepted += fixes.length;
      } else note(`ws:${outcome}`);
      return;
    }
    uplink.sentHttp++;
    try {
      const token = await p.bot.http.auth.accessToken();
      const response = await fetchFn(
        `${config.apiUrl}/v1/games/${game.id}/locations`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-client": BOT_CLIENT,
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ batchSeq: batch.batchSeq, fixes }),
        },
      );
      ackHttp.add(performance.now() - rec.t0);
      if (response.ok) {
        const ack = await response.json() as {
          accepted: number;
          dropped: number;
        };
        uplink.okHttp++;
        uplink.accepted += ack.accepted;
        uplink.dropped += ack.dropped;
      } else {
        await response.body?.cancel();
        note(`http:${response.status}`);
      }
    } catch {
      note("http:network");
    }
  }

  async function playerLoop(game: Game, p: Player, until: number) {
    const period = config.cadenceSeconds * config.batchFixes * 1000;
    let next = performance.now() + rng.next() * period;
    while (next < until) {
      await sleep(Math.max(0, next - performance.now()));
      await upload(game, p);
      next += period;
    }
  }

  // -- run --------------------------------------------------------------------
  await Promise.all(
    Array.from({ length: config.setupConcurrency }, () => worker()),
  );
  const every = games.flatMap((g) => g.players);
  let subscribed = 0;
  for (let i = 0; i < every.length; i += config.setupConcurrency * 4) {
    const results = await Promise.all(
      every.slice(i, i + config.setupConcurrency * 4).map((p) =>
        p.socket.whenSubscribed(15_000)
      ),
    );
    subscribed += results.filter(Boolean).length;
  }
  const setupSeconds = (performance.now() - setupStart) / 1000;
  hooks.log(
    `ready: ${games.length}/${config.games} games, ${subscribed}/${every.length} sockets, ${
      setupSeconds.toFixed(1)
    } s`,
  );
  await hooks.ready();

  measuring.on = true;
  const steadyStart = performance.now();
  const until = steadyStart + config.durationSeconds * 1000;
  await Promise.all(
    games.flatMap((game) =>
      game.players.map((p) => playerLoop(game, p, until))
    ),
  );
  const steadySeconds = (performance.now() - steadyStart) / 1000;
  // Let the last positions arrive.
  await sleep(IN_FLIGHT_MS / 2);
  measuring.on = false;
  for (const p of every) {
    for (const rec of p.ring) settle(rec);
  }

  const sockets: SocketStats & { sockets: number } = {
    sockets: every.length,
    opened: 0,
    lost: 0,
    resumed: 0,
    connectFailures: 0,
    downMs: 0,
    longestDownMs: 0,
    errorFrames: 0,
    drains: 0,
    frames: 0,
    locFrames: 0,
    locItems: 0,
    closes: {},
  };
  for (const p of every) {
    const s = p.socket.stats;
    sockets.opened += s.opened;
    sockets.lost += s.lost;
    sockets.resumed += s.resumed;
    sockets.connectFailures += s.connectFailures;
    sockets.downMs += s.downMs;
    sockets.longestDownMs = Math.max(sockets.longestDownMs, s.longestDownMs);
    sockets.errorFrames += s.errorFrames;
    sockets.drains += s.drains;
    sockets.frames += s.frames;
    sockets.locFrames += s.locFrames;
    sockets.locItems += s.locItems;
    for (const [code, n] of Object.entries(s.closes)) {
      sockets.closes[Number(code)] = (sockets.closes[Number(code)] ?? 0) + n;
    }
    p.socket.stop();
  }
  lagStopped = true;

  return {
    shard: config.shard,
    gamesRequested: config.games,
    gamesStarted: games.length,
    setupFailures,
    socketsExpected: every.length,
    socketsSubscribed: subscribed,
    setupSeconds,
    steadySeconds,
    failures,
    uplink: {
      ...uplink,
      ackWs: ackWs.toJSON(),
      ackHttp: ackHttp.toJSON(),
    },
    downlink: {
      expected: down.expected,
      delivered: down.delivered,
      frames: sockets.locFrames,
      items: sockets.locItems,
      latency: latency.toJSON(),
      excess: excess.toJSON(),
      gap: gap.toJSON(),
    },
    privacy,
    sockets,
    generatorLag: lag.toJSON(),
  };
}
