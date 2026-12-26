// `deno task load`: load test of the location fan-out and the WebSocket
// gateway (05 §11.5). See docs/load-testing.md.
//
//   deno task load --games 100                       the real server, as a child process
//   deno task load --stack inproc --games 4 --duration 10
//   deno task load --stack remote --api-url https://... --accounts accounts.json \
//     --confirm-host <host> --games 2000 --duration 600
//
// Exit code 0 for pass or partial, 1 for fail or inconclusive, 2 for bad use.
import { parseArgs } from "node:util";
import { autoWorkers, runLoad } from "./run.ts";
import { TARGETS, textReport } from "./report.ts";
import {
  inProcStack,
  type LoadStack,
  remoteStack,
  spawnStack,
} from "./stacks.ts";

const USAGE = `usage: deno task load [options]

size
  --games <n>           concurrent games (default 20; the target is ${TARGETS.games})
  --players <n>         players per game, at least 2 (default ${TARGETS.playersPerGame})
  --duration <s>        seconds of the steady phase (default 120)
  --cadence <s>         seconds between two fixes of a player (default ${TARGETS.cadenceSeconds})
  --batch <n>           fixes per upload (default 1; 2 uploads every 10 s)
  --uplink <mode>       ws | http | mixed (default mixed)
  --workers <n>         generator processes (default: from --games; 0 is this process)
  --setup-concurrency <n>  rooms and sockets set up at once per process (default 16)
  --seed <n>            seed of the movements (default 1)
  --out <file>          write the JSON report here, under .local (default: print the text only)

stack
  --stack <name>        spawn | inproc | remote (default spawn)
  --run <name>          name of the run, for the accounts (default: from the time)

for --stack remote (staging; see docs/load-testing.md)
  --api-url <url>       the server
  --accounts <file>     the output of \`jetlag-server load-seed seed\`
  --confirm-host <host> the host of --api-url again, so that a typo cannot hit another server
  --server-pid <pid>    sample CPU and memory of a server on this machine`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: Deno.args,
    options: {
      games: { type: "string" },
      players: { type: "string" },
      duration: { type: "string" },
      cadence: { type: "string" },
      batch: { type: "string" },
      uplink: { type: "string" },
      workers: { type: "string" },
      "setup-concurrency": { type: "string" },
      seed: { type: "string" },
      out: { type: "string" },
      stack: { type: "string" },
      run: { type: "string" },
      "api-url": { type: "string" },
      accounts: { type: "string" },
      "confirm-host": { type: "string" },
      "server-pid": { type: "string" },
      verbose: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const number = (name: keyof typeof values, fallback: number, min = 0) => {
    const text = values[name];
    if (text === undefined) return fallback;
    const n = Number(text);
    if (!Number.isInteger(n) || n < min) {
      throw new Error(`--${name} must be a whole number of at least ${min}`);
    }
    return n;
  };
  const games = number("games", 20, 1);
  const players = number("players", TARGETS.playersPerGame, 2);
  const duration = number("duration", 120, 5);
  const cadence = number("cadence", TARGETS.cadenceSeconds, 1);
  const batch = number("batch", 1, 1);
  const uplink = values.uplink ?? "mixed";
  if (uplink !== "ws" && uplink !== "http" && uplink !== "mixed") {
    throw new Error("--uplink must be ws, http or mixed");
  }
  const workers = values.workers === undefined
    ? autoWorkers(games)
    : number("workers", 0);
  const which = values.stack ?? "spawn";
  const run = values.run ??
    `r${Temporal.Now.instant().toString().replace(/\D/g, "").slice(0, 12)}`;
  const log = (line: string) => console.error(line);

  let stack: LoadStack;
  const stackStart = performance.now();
  if (which === "spawn") {
    stack = await spawnStack({ games, players, run });
  } else if (which === "inproc") {
    stack = await inProcStack({ games, players, run });
  } else if (which === "remote") {
    const apiUrl = values["api-url"];
    const accounts = values.accounts;
    if (apiUrl === undefined || accounts === undefined) {
      throw new Error("--stack remote needs --api-url and --accounts");
    }
    const host = new URL(apiUrl).host;
    if (values["confirm-host"] !== host) {
      throw new Error(
        `--confirm-host must be ${host}: say again which server gets the load`,
      );
    }
    stack = await remoteStack({
      apiUrl,
      accountsFile: accounts,
      serverPid: values["server-pid"] === undefined
        ? null
        : number("server-pid", 0, 1),
      games,
      players,
    });
  } else {
    throw new Error("--stack must be spawn, inproc or remote");
  }
  log(
    `stack ready in ${((performance.now() - stackStart) / 1000).toFixed(1)} s`,
  );
  try {
    const report = await runLoad({
      stack,
      stackName: which,
      games,
      players,
      durationSeconds: duration,
      cadenceSeconds: cadence,
      batchFixes: batch,
      uplink,
      workers,
      setupConcurrency: number("setup-concurrency", 16, 1),
      seed: number("seed", 1),
      log: values.verbose ? log : () => {},
    });
    for (const line of textReport(report)) console.log(line);
    if (values.out !== undefined) {
      await Deno.writeTextFile(values.out, JSON.stringify(report, null, 2));
    }
    return report.verdict === "pass" || report.verdict === "partial" ? 0 : 1;
  } finally {
    await stack.stop();
  }
}

if (import.meta.main) {
  try {
    Deno.exit(await main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    Deno.exit(2);
  }
}
