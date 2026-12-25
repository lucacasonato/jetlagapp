// `deno task simbot`: bots play a game over the api (05 §17.4).
//
//   deno task simbot --players 3 --seed 7 --stack local
//   deno task simbot --stack inproc            (the server in this process)
//
// `--stack local` plays on a stack that is running with `CLOCK=sim`
// (`CLOCK=sim pnpm dev:stack`, or the stack of `pnpm e2e:*`). Exit code 0 when
// the game was played to its end without a failed request, else 1.
import { parseArgs } from "node:util";
import { LOCAL_DIR, TLS, URLS } from "../../dev-stack/src/config.ts";
import { playGame } from "./game.ts";
import { summary } from "./report.ts";
import { connectLocal, type Stack, startInProc, trusting } from "./stack.ts";
import { STRATEGIES, type Strategy } from "./strategy.ts";

const USAGE = `usage: deno task simbot [options]

  --players <n>       players, at least 2 (default 3)
  --seed <n>          seed of the bots' choices (default 1)
  --stack <name>      local | inproc (default local)
  --strategy <name>   ${STRATEGIES.join(" | ")} (default spread)
  --questions <n>     questions a seeker team asks per run (default 3)
  --tick <seconds>    sim seconds per turn (default 30)
  --json              print the whole report as JSON
  --verbose           say what is happening

for --stack local:
  --api-url <url>     default ${URLS.api}
  --mailpit-url <url> default ${URLS.mailpit}
  --data-dir <path>   DATA_DIR of the api (default .local/data)
  --blob-dir <path>   BLOB_DIR of the api (default .local/blobs)
  --ca-file <path>    CA of the api's certificate (default .local/tls/rootCA.pem)

The stack must run with CLOCK=sim.`;

async function localStack(
  values: Record<string, string | boolean | undefined>,
): Promise<Stack> {
  const caFile = String(values["ca-file"] ?? TLS.ca);
  return connectLocal({
    apiUrl: String(values["api-url"] ?? URLS.api),
    mailpitUrl: String(values["mailpit-url"] ?? URLS.mailpit),
    dataDir: String(values["data-dir"] ?? `${LOCAL_DIR}/data`),
    blobDir: String(values["blob-dir"] ?? `${LOCAL_DIR}/blobs`),
    transport: trusting(await Deno.readTextFile(caFile)),
  });
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: Deno.args,
    options: {
      players: { type: "string" },
      seed: { type: "string" },
      stack: { type: "string" },
      strategy: { type: "string" },
      questions: { type: "string" },
      tick: { type: "string" },
      json: { type: "boolean" },
      verbose: { type: "boolean" },
      help: { type: "boolean" },
      "api-url": { type: "string" },
      "mailpit-url": { type: "string" },
      "data-dir": { type: "string" },
      "blob-dir": { type: "string" },
      "ca-file": { type: "string" },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const number = (name: string, fallback: number): number => {
    const text = (values as Record<string, unknown>)[name];
    if (text === undefined) return fallback;
    const n = Number(text);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`--${name} must be a whole number`);
    }
    return n;
  };
  const strategy = (values.strategy ?? "spread") as Strategy;
  if (!STRATEGIES.includes(strategy)) {
    throw new Error(`--strategy must be one of ${STRATEGIES.join(", ")}`);
  }
  const which = values.stack ?? "local";
  if (which !== "local" && which !== "inproc") {
    throw new Error("--stack must be local or inproc");
  }
  const stack = which === "inproc"
    ? await startInProc()
    : await localStack(values);
  try {
    const report = await playGame({
      stack,
      players: number("players", 3),
      seed: number("seed", 1),
      strategy,
      questionsPerRun: number("questions", 3),
      tickSeconds: Math.max(1, number("tick", 30)),
      log: values.verbose ? (line) => console.error(line) : () => {},
    });
    if (values.json) console.log(JSON.stringify(report, null, 2));
    else for (const line of summary(report)) console.log(line);
    return report.ok ? 0 : 1;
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
