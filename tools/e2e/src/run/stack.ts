// Starts and stops the local stack for a suite (05 §17.6). It runs
// `tools/dev-stack` as a child process, the same program as `pnpm dev:stack`,
// with the sim clock and its own data directory. Web suites also get their own
// port set (`JETLAG_PORT_OFFSET`), so they run next to a development stack.
import {
  COMPOSE_FILE,
  composeEnvFor,
  EXTERNAL,
  type ExternalServices,
  managedServices,
  PIPELINE_TOKEN,
  portsFor,
  ROOT,
  TLS,
} from "../../../dev-stack/src/config.ts";
import { RATE_LIMIT_BYPASS } from "../env.ts";
import { seedFixtureMirror, startFixturePipeline } from "./fixture-pipeline.ts";
import { startFixturePlaces } from "./fixture-places.ts";

/** Same flags as the `dev:stack` task in the root `deno.json`. */
const devStackFlags = () => [
  "--allow-run",
  "--allow-net",
  "--allow-env",
  "--allow-read",
  `--allow-write=.local,${Deno.env.get("HOME") ?? ""}/.android/avd`,
];

export interface StackOptions {
  suite: string;
  /** `JETLAG_PORT_OFFSET`. The native shells are built for 0. */
  offset: number;
  ios: boolean;
  android: boolean;
  headless: boolean;
  /** Directory for `stack.log`. */
  artifactsDir: string;
}

export interface Stack {
  apiUrl: string;
  mailpitUrl: string;
  offset: number;
  /** `DATA_DIR` of the api: `main.db` (with the event log) and `ephemeral.db`. */
  dataDir: string;
  /** `BLOB_DIR` of the api: the published map files and media. */
  blobDir: string;
  /** Fetch that trusts the mkcert root. */
  fetch: typeof fetch;
  /** Stops the stack. Safe to call twice. */
  stop(): Promise<void>;
}

/** `external`: services that run outside the stack (`JETLAG_MAILPIT_URL`). */
export function stackUrls(
  offset: number,
  external: ExternalServices = EXTERNAL,
): { api: string; mailpit: string } {
  const ports = portsFor(offset);
  return {
    api: `https://localhost:${ports.api}`,
    mailpit: external.mailpit?.url ?? `http://localhost:${ports.mailpitUi}`,
  };
}

/** Whether the stack starts any container, so Docker has to be there. */
export const usesDocker = (): boolean => managedServices().length > 0;

export async function trustedFetch(): Promise<typeof fetch> {
  const client = Deno.createHttpClient({
    caCerts: [await Deno.readTextFile(TLS.ca)],
  });
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, { ...init, client })) as typeof fetch;
}

export async function startStack(options: StackOptions): Promise<Stack> {
  const urls = stackUrls(options.offset);
  const runDir = `${ROOT}.local/e2e/${options.suite}`;
  const dataDir = `${runDir}/data`;
  await Deno.remove(runDir, { recursive: true }).catch(() => {});
  await Deno.mkdir(`${runDir}/blobs`, { recursive: true });
  await Deno.mkdir(options.artifactsDir, { recursive: true });
  // Map builds answer with the Monaco fixture (`fixture-pipeline.ts`).
  const pipeline = startFixturePipeline({
    port: portsFor(options.offset).pipeline,
    blobDir: `${runDir}/blobs`,
    token: PIPELINE_TOKEN,
  });
  // The api picks a map's region from this mirror's manifest.
  await seedFixtureMirror(`${runDir}/blobs`);
  // The border step's place search asks this, never Nominatim (`fixture-places.ts`).
  const places = startFixturePlaces();

  const args = [
    "run",
    ...devStackFlags(),
    "tools/dev-stack/src/main.ts",
    "stack",
    "--no-seed",
    // Same as CI, whose runners have no ffmpeg or libvips: files stay
    // `uploaded`, whatever this machine has (feed.spec.ts expects that).
    // TODO(SCR-09 follow-up): run the worker here and in CI, and check
    // playback in the specs.
    "--no-media-worker",
    ...(options.ios ? ["--ios"] : []),
    ...(options.android ? ["--android"] : []),
    ...(options.headless ? ["--headless"] : []),
  ];
  const child = new Deno.Command(Deno.execPath(), {
    args,
    cwd: ROOT,
    env: {
      JETLAG_PORT_OFFSET: String(options.offset),
      CLOCK: "sim",
      // The harness's own sign-ins skip the api's rate limits.
      E2E_RATE_LIMIT_BYPASS: RATE_LIMIT_BYPASS.token,
      DATA_DIR: dataDir,
      BLOB_DIR: `${runDir}/blobs`,
      JETLAG_MAP_PIPELINE_URL: pipeline.url,
      JETLAG_PLACE_SEARCH_URL: places.url,
      // Geofabrik's index and extract sizes: only the fallback, which the
      // seeded mirror leaves unused.
      JETLAG_GEOFABRIK_URL: places.url,
      NO_COLOR: "1",
    },
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const log = await Deno.open(`${options.artifactsDir}/stack.log`, {
    create: true,
    write: true,
    truncate: true,
  });
  const encoder = new TextEncoder();
  const tail: string[] = [];
  const up = Promise.withResolvers<void>();
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    let rest = "";
    for await (
      const chunk of stream.pipeThrough(new TextDecoderStream())
    ) {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        await log.write(encoder.encode(line + "\n"));
        console.log(`[stack] ${line}`);
        tail.push(line);
        if (tail.length > 30) tail.shift();
        if (line.includes("stack is up")) up.resolve();
      }
    }
  };
  const pumps = Promise.all([pump(child.stdout), pump(child.stderr)]);
  const exited = child.status.then(async (status) => {
    await pumps;
    log.close();
    up.reject(
      new Error(
        `The stack stopped before it was up (exit ${status.code}):\n${
          tail.join("\n")
        }`,
      ),
    );
    return status;
  });
  exited.catch(() => {});

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      child.kill("SIGINT");
    } catch {
      // Already gone.
    }
    const timeout = setTimeout(async () => {
      console.error("[e2e] the stack didn't stop in time, killing it");
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      // Only this suite's own project: SIGKILL skips the stack's cleanup.
      if (!usesDocker()) return;
      await new Deno.Command("docker", {
        args: ["compose", "-f", COMPOSE_FILE, "--profile", "pipeline", "down"],
        env: composeEnvFor(options.offset),
        stdout: "null",
        stderr: "null",
      }).output().catch(() => {});
    }, 120_000);
    await exited;
    clearTimeout(timeout);
    await pipeline.stop();
    await places.stop();
  };

  const timeoutMs = options.ios || options.android ? 25 * 60_000 : 5 * 60_000;
  const timer = setTimeout(
    () => up.reject(new Error(`The stack wasn't up after ${timeoutMs} ms`)),
    timeoutMs,
  );
  try {
    await up.promise;
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  return {
    apiUrl: urls.api,
    mailpitUrl: urls.mailpit,
    offset: options.offset,
    dataDir,
    blobDir: `${runDir}/blobs`,
    fetch: await trustedFetch(),
    stop,
  };
}
