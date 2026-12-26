// A load run: the stack, the shards (in this process or in child processes),
// the watch on the server, and the report.
//
// The shards are child processes when a run is big, because one process
// cannot hold thousands of sockets and keep its timers on time. A child is
// `worker.ts`: it reads its job from stdin as one line
// of JSON, says `ready` on stdout when its games run and its sockets are
// subscribed, waits for the line `go`, and prints its result as one line.
import { buildReport, type Report, type RunInfo } from "./report.ts";
import { watch } from "./probe.ts";
import {
  runShard,
  type SeededAccount,
  type ShardConfig,
  type ShardResult,
} from "./shard.ts";
import type { LoadStack } from "./stacks.ts";

export interface LoadOptions {
  stack: LoadStack;
  stackName: string;
  games: number;
  players: number;
  durationSeconds: number;
  cadenceSeconds: number;
  batchFixes: number;
  uplink: ShardConfig["uplink"];
  /** Child processes. 0 plays in this process. */
  workers: number;
  setupConcurrency: number;
  seed: number;
  log: (line: string) => void;
}

/** Games per child process that keep its event loop on time (measured). */
export const GAMES_PER_WORKER = 150;

export function autoWorkers(games: number): number {
  return games <= 40 ? 0 : Math.ceil(games / GAMES_PER_WORKER);
}

interface Handle {
  ready: Promise<void>;
  go(): void;
  result: Promise<ShardResult>;
}

function inProcess(
  config: ShardConfig,
  accounts: SeededAccount[],
  log: (line: string) => void,
): Handle {
  let signalReady!: () => void;
  let goNow!: () => void;
  let failReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    signalReady = resolve;
    failReady = reject;
  });
  const go = new Promise<void>((resolve) => goNow = resolve);
  const result = runShard(config, accounts, {
    ready: () => {
      signalReady();
      return go;
    },
    log,
  });
  result.catch(failReady);
  return { ready, go: goNow, result };
}

/** The line the parent sends a child, and what it gets back. */
export interface WorkerJob {
  config: ShardConfig;
  accounts: SeededAccount[];
}

function child(
  job: WorkerJob,
  log: (line: string) => void,
): Handle {
  const main = new URL("./worker.ts", import.meta.url).pathname;
  const process = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      // The parent has checked the same modules.
      "--no-check",
      "--allow-net",
      "--allow-read",
      "--allow-write=.local",
      "--allow-env",
      main,
    ],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const writer = process.stdin.getWriter();
  const encoder = new TextEncoder();
  void writer.write(encoder.encode(JSON.stringify(job) + "\n"));
  let signalReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    signalReady = resolve;
    rejectReady = reject;
  });
  let result: ShardResult | undefined;
  const lines = async (
    stream: ReadableStream<Uint8Array>,
    onLine: (line: string) => void,
  ) => {
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let tail = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      tail += value;
      const parts = tail.split("\n");
      tail = parts.pop() ?? "";
      for (const part of parts) onLine(part);
    }
    if (tail !== "") onLine(tail);
  };
  const out = lines(process.stdout, (line) => {
    if (line === "ready") signalReady();
    else if (line.startsWith("{")) result = JSON.parse(line) as ShardResult;
  });
  const err = lines(
    process.stderr,
    (line) => log(`[shard ${job.config.shard}] ${line}`),
  );
  const done = (async () => {
    const status = await process.status;
    await Promise.all([out, err]);
    if (result === undefined) {
      const error = new Error(
        `shard ${job.config.shard} ended without a result (exit ${status.code})`,
      );
      rejectReady(error);
      throw error;
    }
    return result;
  })();
  done.catch(() => {});
  return {
    ready,
    go: () => void writer.write(encoder.encode("go\n")),
    result: done,
  };
}

/** Plays the run. The caller stops the stack. */
export async function runLoad(options: LoadOptions): Promise<Report> {
  const { stack, log } = options;
  const workers = options.workers;
  const shards = Math.max(1, workers);
  const perShard = Array.from(
    { length: shards },
    (_, i) =>
      Math.floor(options.games / shards) +
      (i < options.games % shards ? 1 : 0),
  );
  if (
    stack.players !== options.players ||
    stack.rooms.length < options.games ||
    stack.accounts.length < options.games * options.players
  ) {
    throw new Error(
      `the stack has ${stack.rooms.length} rooms of ${stack.players}, ` +
        `the run needs ${options.games} of ${options.players}`,
    );
  }
  // Seeded access tokens live 15 minutes. A run that outlasts them makes
  // every socket refresh at once, and the refresh route allows 30 a minute.
  const expires = Temporal.Instant.from(stack.accounts[0]!.accessExpiresAt);
  const left = Temporal.Now.instant().until(expires).total("second");
  if (left < 120) {
    throw new Error(
      "the seeded sessions have expired or are about to: seed again",
    );
  }
  if (left < options.durationSeconds + 180) {
    console.error(
      `warning: the seeded sessions expire in ${Math.round(left)} s, before ` +
        "the run is over. Sockets will refresh, and refreshing is rate limited.",
    );
  }
  const started = Temporal.Now.instant().toString();
  const handles: Handle[] = [];
  let offset = 0;
  for (const [i, games] of perShard.entries()) {
    if (games === 0) continue;
    const accounts = stack.accounts.slice(
      offset * options.players,
      (offset + games) * options.players,
    );
    const rooms = stack.rooms.slice(offset, offset + games).map((r) => r.id);
    offset += games;
    const config: ShardConfig = {
      rooms,
      apiUrl: stack.apiUrl,
      mapVersionId: stack.mapVersionId,
      games,
      players: options.players,
      durationSeconds: options.durationSeconds,
      cadenceSeconds: options.cadenceSeconds,
      batchFixes: options.batchFixes,
      uplink: options.uplink,
      setupConcurrency: options.setupConcurrency,
      seed: options.seed,
      shard: i,
    };
    handles.push(
      workers === 0
        ? inProcess(config, accounts, log)
        : child({ config, accounts }, log),
    );
  }
  log(`setting up ${options.games} games in ${handles.length} shard(s)`);
  try {
    await Promise.all(handles.map((h) => h.ready));
  } catch (error) {
    // A shard that cannot set up must not leave the others waiting.
    for (const h of handles) h.result.catch(() => {});
    throw error;
  }
  log("all shards ready: steady phase");
  const watching = watch({ url: stack.apiUrl, pid: stack.serverPid });
  for (const h of handles) h.go();
  const results = await Promise.all(handles.map((h) => h.result));
  const watched = await watching.stop();
  const info: RunInfo = {
    stack: options.stackName,
    apiHost: new URL(stack.apiUrl).host,
    games: options.games,
    players: options.players,
    durationSeconds: options.durationSeconds,
    cadenceSeconds: options.cadenceSeconds,
    batchFixes: options.batchFixes,
    uplink: options.uplink,
    workers: shards,
    seed: options.seed,
    startedAt: started,
  };
  return buildReport(info, results, watched, stack.serverLog());
}

/** The child side. */
export async function workerMain(): Promise<void> {
  const reader = Deno.stdin.readable
    .pipeThrough(new TextDecoderStream())
    .getReader();
  let buffered = "";
  const readLine = async (): Promise<string> => {
    for (;;) {
      const at = buffered.indexOf("\n");
      if (at >= 0) {
        const line = buffered.slice(0, at);
        buffered = buffered.slice(at + 1);
        return line;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("the parent closed the pipe");
      buffered += value;
    }
  };
  const job = JSON.parse(await readLine()) as WorkerJob;
  const result = await runShard(job.config, job.accounts, {
    ready: async () => {
      console.log("ready");
      if ((await readLine()) !== "go") throw new Error("expected go");
    },
    log: (line) => console.error(line),
  });
  console.log(JSON.stringify(result));
}
