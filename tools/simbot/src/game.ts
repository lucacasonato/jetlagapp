// Plays one game with bots over a stack: sign in, make a room, start, then
// take turns every tick of the sim clock until the game is over.
//
// A tick moves the server's sim clock, then every bot in turn reads its view,
// uploads the fixes of its walk since the last tick, and acts if its role has
// something to do. Bots only use what a player sees: their own view of the
// game and the stations of the map.
//
// One bot of each side acts for it (the first of the hider team, the first of
// the seekers); the others walk and send positions, as the rest of a team does.
import { Bot, type Failure, type GameView, instantJson } from "./bot.ts";
import { deckOf, questionsOf } from "./events.ts";
import { CASTABLE, type Lobby, openLobby } from "./lobby.ts";
import { Mover } from "./mover.ts";
import { monacoMissingLayers, monacoStations } from "./places.ts";
import { hashSeed, Rng } from "./rng.ts";
import {
  type LonLat,
  type Place,
  type RouteSpec,
  tourOf,
  WALKING_SPEED_MPS,
} from "./routes.ts";
import type { Stack } from "./stack.ts";
import { askOrder, type Strategy } from "./strategy.ts";
import { Watcher, type WatchReport } from "./watch.ts";

export interface PlayOptions {
  stack: Stack;
  /** Two or more. */
  players: number;
  seed: number;
  strategy?: Strategy;
  /** Questions a seeker team asks in each run. */
  questionsPerRun?: number;
  /** Chance per tick that a hider with a castable curse in hand casts it. */
  curseChance?: number;
  /** Sim seconds per tick (four times that while the hiders hide). */
  tickSeconds?: number;
  /** Give up when the game has not ended after this much sim time. */
  maxSimMinutes?: number;
  log?: (line: string) => void;
}

export interface Report {
  /** The game was completed and no request failed. */
  ok: boolean;
  /** `completed`, or what the game was in when the bots stopped. */
  status: string;
  winner: { teamId: string; time: string } | null;
  runs: { index: number; hiderTeam: string; status: string }[];
  players: number;
  seed: number;
  ticks: number;
  simMinutes: number;
  wallSeconds: number;
  /** Intents the server accepted, by type. */
  accepted: Record<string, number>;
  /** Intents the rules refused, by `type: code`. */
  refused: Record<string, number>;
  questions: string[];
  /** Requests that failed, other than refusals by the rules. */
  failures: Failure[];
  /** Answers with status 500 or higher, or no answer at all. */
  serverErrors: number;
  /** Warnings and errors the server itself logged, when the bots can see them. */
  serverLog: string[];
  /** What each bot's WebSocket received, and whether it kept up. */
  realtime: WatchReport[];
  /**
   * A hash of the bots' scripted choices (who plays which role, what the
   * seekers ask). It is the same for a seed. What depends on the server's own
   * draws (cards) is left out.
   */
  actionHash: string;
}

interface Turn {
  bot: Bot;
  index: number;
  view: GameView;
  now: Temporal.Instant;
}

/** How long a hider takes to answer, in sim seconds. */
const ANSWER_AFTER_SECONDS = 5;
/** Real time the sockets get to answer pings after the sim clock moved. */
const SOCKET_PAUSE_MS = 10;
/** Seconds from the start of the hiding period after which a hider declares anyway. */
const DECLARE_BY_MINUTES = 24;
const SCRIPTED = new Set([
  "StartHidingPeriod",
  "DeclareStation",
  "AskQuestion",
  "ClaimFound",
  "ConfirmFound",
]);

export async function playGame(options: PlayOptions): Promise<Report> {
  const { stack, seed } = options;
  const log = options.log ?? (() => {});
  const rng = new Rng(seed);
  const started = performance.now();
  const failures: Failure[] = [];
  const actions: string[] = [];
  const accepted: Record<string, number> = {};
  const refused: Record<string, number> = {};
  const questionLog: string[] = [];
  const tick = options.tickSeconds ?? 30;
  const perRun = options.questionsPerRun ?? 3;
  const curseChance = options.curseChance ?? 0.5;
  const places = await monacoStations();
  const missing = await monacoMissingLayers();

  // -- bots and lobby -------------------------------------------------------
  const bots = Array.from({ length: options.players }, (_, i) =>
    new Bot({
      name: `bot${i + 1}`,
      email: `bot${i + 1}-${seed}@simbot.test`,
      apiUrl: stack.apiUrl,
      fetch: stack.fetch,
      inbox: stack.inbox,
      onFailure: (f) => failures.push(f),
    }));
  for (const bot of bots) {
    await bot.signIn();
    await bot.call(
      "me.update",
      () => bot.api.me.update({ displayName: `Bot ${bot.name.slice(3)}` }),
    );
  }
  const { mapVersionId } = await stack.provision(bots.map((b) => b.userId));
  const lobby: Lobby = await openLobby(bots, mapVersionId);
  const gameId = lobby.gameId;
  log(`room ${gameId} started with ${bots.length} players`);
  const watchers = bots.map((bot) =>
    new Watcher(bot, stack.apiUrl, stack.openSocket)
  );
  for (const watcher of watchers) watcher.start(gameId);

  // -- what the bots keep between turns -----------------------------------
  const movers: (Mover | null)[] = bots.map(() => null);
  const moverKey: string[] = bots.map(() => "");
  /** The station each hider walks to. */
  const stationOf = new Map<number, Place>();
  const hidingSince = new Map<string, Temporal.Instant>();
  /** Per run. */
  const declared = new Set<string>();
  const claimed = new Set<string>();
  const confirmed = new Set<string>();
  const cast = new Set<string>();
  const asked = new Map<string, number>();
  const nextAsk = new Map<string, Temporal.Instant>();
  const tried = new Map<string, Set<string>>();

  const send = async (
    turn: Turn,
    type: string,
    payload: Record<string, unknown> = {},
  ): Promise<boolean> => {
    const result = await turn.bot.intent(gameId, type, payload);
    if (!result.ok) {
      const key = `${type}: ${result.code}`;
      refused[key] = (refused[key] ?? 0) + 1;
      return false;
    }
    accepted[type] = (accepted[type] ?? 0) + 1;
    if (SCRIPTED.has(type)) {
      const detail = typeof payload["catalogId"] === "string"
        ? payload["catalogId"]
        : "";
      actions.push(`${turn.view.role} ${type} ${detail}`.trim());
    }
    return true;
  };

  /** The bot's own latest fix as a game fix. */
  const fixOf = (turn: Turn) => {
    const fix = movers[turn.index]?.last;
    if (fix == null) return null;
    return {
      lat: fix.lat,
      lon: fix.lon,
      accuracyM: fix.accuracyM,
      fixAt: instantJson(turn.now),
    };
  };

  const routeFor = (turn: Turn): Mover => {
    const own = rng.fork(`${turn.bot.name}:${turn.view.run!.runId}`);
    const start = own.pick(places);
    if (turn.view.role === "hider") {
      // To one of the stations nearby, by way of a stop or two.
      const target = own.pick(nearest(places, start.position, 6, start.id));
      stationOf.set(turn.index, target);
      const way = tourOf(places, start, 3, own.fork("way"));
      return new Mover(
        spec([...way.map((p) => p.position), target.position], "stop"),
        own,
        turn.now,
      );
    }
    const tour = tourOf(places, start, 6, own.fork("tour"));
    return new Mover(
      spec(tour.map((p) => p.position), "pingpong"),
      own,
      turn.now,
    );
  };

  // -- the hider team -------------------------------------------------------
  const hiderTurn = async (turn: Turn) => {
    const run = turn.view.run!;
    const mover = movers[turn.index]!;
    if (run.phase === "planning") {
      if (mover.last === null) return;
      if (await send(turn, "StartHidingPeriod")) {
        hidingSince.set(run.runId, turn.now);
      }
    } else if (run.phase === "hiding_period") {
      const since = hidingSince.get(run.runId) ?? turn.now;
      hidingSince.set(run.runId, since);
      const waited = since.until(turn.now, { largestUnit: "second" })
        .total("minute");
      // Declare on arrival, and in any case before the period ends.
      if (
        !declared.has(run.runId) &&
        (mover.walker.arrived || waited >= DECLARE_BY_MINUTES) &&
        await send(turn, "DeclareStation", {
          stationId: stationOf.get(turn.index)!.id,
        })
      ) declared.add(run.runId);
    } else if (run.phase === "seeking") {
      for (const q of questionsOf(turn.view, run.runId)) {
        if (q.closed || q.answerSource !== "computed") continue;
        // A hider takes a moment, and the position it answers with must be
        // newer than the question.
        const waited = q.askedAt.until(turn.now, { largestUnit: "second" });
        if (waited.total("second") < ANSWER_AFTER_SECONDS) continue;
        const fix = fixOf(turn);
        if (fix === null) continue;
        // The server computes the answer from the hider's position.
        await send(turn, "SendAnswer", {
          questionId: q.questionId,
          how: "computed",
          answerFix: fix,
        });
      }
      await cards(turn);
    } else if (run.phase === "found_pending" && !confirmed.has(run.runId)) {
      if (await send(turn, "ConfirmFound")) confirmed.add(run.runId);
    }
  };

  /** Picks from an open draw offer, and now and then casts a curse. */
  const cards = async (turn: Turn) => {
    const runId = turn.view.run!.runId;
    const { hand, offer } = deckOf(turn.view, runId);
    const castable = (c: { defId: string }) => CASTABLE.includes(c.defId);
    if (offer !== null) {
      const keep = [...offer.revealed]
        .sort((a, b) => Number(castable(b)) - Number(castable(a)))
        .slice(0, offer.keep);
      await send(turn, "ResolveDrawOffer", {
        offerId: offer.offerId,
        keep: keep.map((c) => c.id),
      });
      return;
    }
    const curse = hand.find(castable);
    const other = hand.find((c) => c.id !== curse?.id);
    if (curse === undefined || other === undefined || cast.has(runId)) return;
    const roll = rng.fork(`curse:${runId}:${turn.now.toString()}`);
    if (!roll.chance(curseChance)) return;
    const done = await send(turn, "CastCurse", {
      cardId: curse.id,
      // The cost of these curses is one other card.
      discard: { cardIds: [other.id] },
    });
    if (done) cast.add(runId);
  };

  // -- the seekers ------------------------------------------------------------
  const seekerTurn = async (turn: Turn) => {
    const run = turn.view.run!;
    if (run.phase !== "seeking") return;
    const questions = questionsOf(turn.view, run.runId);
    if (questions.some((q) => !q.closed) || run.badges.pendingQuestion) return;
    const count = asked.get(run.runId) ?? 0;
    const skip = tried.get(run.runId) ?? new Set<string>();
    tried.set(run.runId, skip);
    const order = askOrder(
      options.strategy ?? "spread",
      rng.fork(`ask:${run.runId}`),
      missing,
    ).filter((id) =>
      !skip.has(id) && !questions.some((q) => q.catalogId === id)
    );
    const due = nextAsk.get(run.runId);
    const wait = due !== undefined &&
      Temporal.Instant.compare(turn.now, due) < 0;
    // Having nothing left to try counts as having asked enough. The seekers
    // look around a little before they claim, which gives the hider time to
    // play a card.
    if (count >= perRun || order.length === 0) {
      if (wait || claimed.has(run.runId)) return;
      if (await send(turn, "ClaimFound")) claimed.add(run.runId);
      return;
    }
    if (wait) return;
    const fix = fixOf(turn);
    if (fix === null) return;
    for (const catalogId of order.slice(0, 4)) {
      skip.add(catalogId);
      const done = await send(turn, "AskQuestion", {
        catalogId,
        askFix: fix,
        manualPin: false,
      });
      if (done) {
        asked.set(run.runId, count + 1);
        questionLog.push(catalogId);
        nextAsk.set(run.runId, turn.now.add({ seconds: tick * 4 }));
        return;
      }
    }
  };

  // -- one bot's turn -------------------------------------------------------
  const takeTurn = async (index: number, now: Temporal.Instant) => {
    const bot = bots[index]!;
    const view = await bot.view(gameId);
    const turn: Turn = { bot, index, view, now };
    const run = view.run;
    if (run === null || view.status !== "in_progress") return view;
    // Every run gives a bot a new walk for its role.
    const key = `${run.runId}:${view.role}`;
    if (moverKey[index] !== key) {
      moverKey[index] = key;
      movers[index] = routeFor(turn);
    }
    const mover = movers[index]!;
    const fixes = mover.until(now);
    if (fixes.length > 0) await bot.upload(gameId, fixes, mover.start);
    const team = lobby.teamOf;
    if (view.role === "hider") {
      if (index === team.indexOf(run.hiderTeamId)) await hiderTurn(turn);
    } else if (view.role === "seeker") {
      const firstSeeker = team.findIndex((t) => t !== run.hiderTeamId);
      if (index === firstSeeker) await seekerTurn(turn);
    }
    return view;
  };

  // -- the clock --------------------------------------------------------------
  const reading = await stack.clock.now();
  if (reading.driver !== "sim") {
    throw new Error(
      "the stack runs on the system clock, but the hiding period needs " +
        "CLOCK=sim to pass in seconds",
    );
  }
  let now = Temporal.Instant.from(reading.now);
  const begun = now;
  const minutesSince = (from: Temporal.Instant, to: Temporal.Instant) =>
    from.until(to, { largestUnit: "second" }).total("minute");
  const limit = options.maxSimMinutes ?? 360;
  let ticks = 0;
  for (;;) {
    let view: GameView | undefined;
    for (let i = 0; i < bots.length; i++) view = await takeTurn(i, now);
    if (view === undefined || view.status !== "in_progress") break;
    if (minutesSince(begun, now) > limit) {
      log("giving up: the game did not end in time");
      break;
    }
    // Nobody does anything while the hiders walk to their station, so the bots
    // skip ahead. The clock still moves one tick at a time: the server pings
    // by sim time, and a socket must get to answer between two pings.
    const step = view.run?.phase === "hiding_period" ? tick * 4 : tick;
    for (let moved = 0; moved < step; moved += tick) {
      const by = Math.min(tick, step - moved);
      now = Temporal.Instant.from((await stack.clock.advance(`PT${by}S`)).now);
      await new Promise((resolve) => setTimeout(resolve, SOCKET_PAUSE_MS));
    }
    ticks++;
  }

  // -- the end ----------------------------------------------------------------
  const realtime: WatchReport[] = [];
  for (const watcher of watchers) realtime.push(await watcher.finish(gameId));
  const final = await bots[0]!.view(gameId);
  const room = await bots[0]!.call(
    "rooms.get",
    () => bots[0]!.api.rooms.get({ roomId: gameId }),
  );
  log(`game ${final.status}, room ${room.status}`);
  return {
    ok: final.status === "completed" && failures.length === 0 &&
      realtime.every((r) => r.behind.length === 0),
    status: final.status,
    winner: final.winner === null ? null : {
      teamId: final.winner.teamId,
      time: final.winner.time.toString(),
    },
    runs: final.runs.map((r) => ({
      index: r.index,
      hiderTeam: r.teamId,
      status: r.status,
    })),
    players: options.players,
    seed,
    ticks,
    simMinutes: Math.round(minutesSince(begun, now)),
    wallSeconds: Math.round((performance.now() - started) / 100) / 10,
    accepted,
    refused,
    questions: questionLog,
    failures,
    serverErrors: bots.reduce((n, b) => n + b.serverErrors, 0),
    serverLog: [...stack.serverLog()],
    realtime,
    actionHash: hashSeed(actions.join("\n")).toString(16).padStart(8, "0"),
  };
}

function spec(
  waypoints: readonly LonLat[],
  atEnd: RouteSpec["atEnd"],
): RouteSpec {
  return {
    name: "walk",
    waypoints,
    speedMps: WALKING_SPEED_MPS,
    jitterM: 4,
    atEnd,
  };
}

/** The `count` places nearest to `from`, not counting `except`. */
function nearest(
  places: readonly Place[],
  from: LonLat,
  count: number,
  except: string,
): Place[] {
  const d = (p: Place) =>
    Math.hypot(p.position.lon - from.lon, p.position.lat - from.lat);
  return places.filter((p) => p.id !== except).sort((a, b) => d(a) - d(b))
    .slice(0, count);
}
