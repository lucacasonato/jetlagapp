import {
  BUCKETS,
  COMPOSE_ENV,
  COMPOSE_FILE,
  CORS_BUCKETS,
  PIPELINE_TOKEN,
  PORT_OFFSET,
  PORTS,
  ROOT,
  S3_CREDENTIALS,
  TLS,
  URLS,
} from "./config.ts";
import { capture, run, waitFor } from "./proc.ts";
import { assertPortsFree } from "./ports.ts";
import { seed } from "./seed.ts";
import { ensureBucket, S3 } from "./s3.ts";
import { createDevices, type DeviceSelection } from "./native.ts";

export interface StackOptions {
  /** Fixture set to load, or `null` to skip seeding. */
  seed: string | null;
  /** Also build and start the map pipeline container (`compose.yaml`, profile `pipeline`). */
  pipeline: boolean;
  /** Simulator and emulator to boot (`--ios`, `--android`, `--all`). */
  devices: DeviceSelection;
}

const compose = (...args: string[]) => ["compose", "-f", COMPOSE_FILE, ...args];

/**
 * Flags of `deno task dev:server`, run directly so the supervisor owns the
 * process. With a simulator or emulator the local push driver needs `xcrun`
 * and `adb` (05 §17.4).
 */
function apiArgs(devices: DeviceSelection): string[] {
  return [
    "run",
    "--watch",
    "--allow-net",
    "--allow-env",
    "--allow-read=.local",
    "--allow-write=.local",
    ...(devices.ios || devices.android ? ["--allow-run=xcrun,adb"] : []),
    "server/src/main.ts",
  ];
}

async function requireFile(path: string, hint: string): Promise<void> {
  try {
    await Deno.stat(path);
  } catch {
    throw new Error(`${path} is missing. ${hint}`);
  }
}

/** Pipes a child's output to ours with a prefix on each line. */
function prefix(
  name: string,
  stream: ReadableStream<Uint8Array>,
  sink: (text: string) => void,
): Promise<void> {
  return stream
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(splitLines())
    .pipeTo(
      new WritableStream({ write: (line) => sink(`[${name}] ${line}\n`) }),
    );
}

function splitLines(): TransformStream<string, string> {
  let rest = "";
  return new TransformStream({
    transform(chunk, controller) {
      rest += chunk;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) controller.enqueue(line);
    },
    flush(controller) {
      if (rest) controller.enqueue(rest);
    },
  });
}

/**
 * `pnpm dev:stack`: starts the containers, waits for them, creates the
 * buckets, starts the api, seeds and then supervises until Ctrl-C (05 §17.2).
 */
export async function stack(options: StackOptions): Promise<void> {
  await requireFile(TLS.cert, "Run `pnpm dev:setup` first.");
  if (PORT_OFFSET !== 0 && (options.devices.ios || options.devices.android)) {
    throw new Error(
      "The native shells are built for the default ports, so --ios, " +
        "--android and --all can't run with JETLAG_PORT_OFFSET.",
    );
  }
  await assertPortsFree({
    api: PORTS.api,
    s3: PORTS.s3,
    "mailpit ui": PORTS.mailpitUi,
    "mailpit smtp": PORTS.mailpitSmtp,
    ...(options.pipeline ? { pipeline: PORTS.pipeline } : {}),
  });
  try {
    await capture("docker", ["info", "--format", "{{.ServerVersion}}"]);
  } catch {
    throw new Error("Docker isn't running. Start Docker or OrbStack first.");
  }

  const caCert = await Deno.readTextFile(TLS.ca);
  const s3 = new S3({ endpoint: URLS.s3, caCert });
  const encoder = new TextEncoder();
  const out = (text: string) => Deno.stdout.writeSync(encoder.encode(text));
  const err = (text: string) => Deno.stderr.writeSync(encoder.encode(text));

  let api: Deno.ChildProcess | undefined;
  let logs: Deno.ChildProcess | undefined;
  let stopping = false;
  const devices = createDevices(options.devices);
  let prepared: Promise<void>[] = [];

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log("\nstopping");
    // A device that is still booting or building must settle before it can stop.
    await Promise.allSettled(prepared);
    await Promise.all(devices.map((d) => d.stop()));
    try {
      api?.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    try {
      logs?.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    await run("docker", [
      "compose",
      "-f",
      COMPOSE_FILE,
      "--profile",
      "pipeline",
      "down",
    ], { env: COMPOSE_ENV }).catch((e) => console.error(String(e)));
    if (api) {
      // `deno --watch` keeps running after the server has drained.
      const timer = setTimeout(() => {
        try {
          api?.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }, 3000);
      await api.status.catch(() => {});
      clearTimeout(timer);
    }
    s3.close();
  };

  try {
    // Booting and building take longest, so they run next to the containers
    // and the api. The apps start once the api is up.
    prepared = devices.map((d) => d.prepare());
    for (const promise of prepared) promise.catch(() => {});

    console.log("starting containers");
    await run(
      "docker",
      options.pipeline
        ? compose("up", "-d", "--build", "s3", "mailpit", "map-pipeline")
        : compose("up", "-d", "s3", "mailpit"),
      { quiet: true, env: COMPOSE_ENV },
    );

    await waitFor("s3", async () => {
      const response = await s3.fetch(`${URLS.s3}/health`);
      await response.body?.cancel();
      if (!response.ok) throw new Error(`status ${response.status}`);
    });
    await waitFor("mailpit", async () => {
      const response = await fetch(`${URLS.mailpit}/livez`);
      await response.body?.cancel();
      if (!response.ok) throw new Error(`status ${response.status}`);
    });
    if (options.pipeline) {
      await waitFor("map-pipeline", async () => {
        const response = await fetch(`${URLS.pipeline}/readyz`);
        await response.body?.cancel();
        if (!response.ok) throw new Error(`status ${response.status}`);
      });
    }
    for (const bucket of BUCKETS) {
      await ensureBucket(s3, bucket, { cors: CORS_BUCKETS.includes(bucket) });
    }
    console.log(`buckets ready: ${BUCKETS.join(", ")}`);

    logs = new Deno.Command("docker", {
      args: compose(
        "logs",
        "-f",
        // With two services the compose prefix says which one is talking.
        ...(options.pipeline ? [] : ["--no-log-prefix"]),
        "--tail=0",
        "s3",
        ...(options.pipeline ? ["map-pipeline"] : []),
      ),
      env: COMPOSE_ENV,
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    prefix(options.pipeline ? "docker" : "s3", logs.stdout, out).catch(
      () => {},
    );
    prefix(options.pipeline ? "docker" : "s3", logs.stderr, err).catch(
      () => {},
    );

    api = new Deno.Command("deno", {
      args: apiArgs(options.devices),
      cwd: ROOT,
      env: {
        APP_ENV: "local",
        BLOB: "fs",
        MAIL: "mailpit",
        PORT: String(PORTS.api),
        TLS_CERT_FILE: TLS.cert,
        TLS_KEY_FILE: TLS.key,
        SMTP_HOST: "localhost",
        SMTP_PORT: String(PORTS.mailpitSmtp),
        S3_ENDPOINT: URLS.s3,
        S3_BUCKET: "media",
        S3_REGION: S3_CREDENTIALS.region,
        S3_ACCESS_KEY_ID: S3_CREDENTIALS.accessKeyId,
        S3_SECRET_ACCESS_KEY: S3_CREDENTIALS.secretAccessKey,
        S3_CA_FILE: TLS.ca,
        ...(options.pipeline
          ? {
            MAP_PIPELINE_URL: URLS.pipeline,
            MAP_PIPELINE_TOKEN: PIPELINE_TOKEN,
          }
          : {}),
      },
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    prefix("api", api.stdout, out).catch(() => {});
    prefix("api", api.stderr, err).catch(() => {});
    const exited = api.status.then((status) => {
      if (!stopping) {
        throw new Error(`api exited unexpectedly (code ${status.code})`);
      }
    });

    const apiReady = waitFor("api", async () => {
      const response = await s3.fetch(`${URLS.api}/readyz`);
      await response.body?.cancel();
      if (!response.ok) throw new Error(`status ${response.status}`);
    });
    await Promise.race([apiReady, exited]);

    if (options.seed !== null) await seed(options.seed, { urls: URLS });

    await Promise.all(prepared);
    await Promise.all(devices.map((d) => d.launch()));

    console.log(
      [
        "",
        "stack is up",
        `  api      ${URLS.api}`,
        `  s3       ${URLS.s3}  (key jetlag-dev, buckets: ${
          BUCKETS.join(", ")
        })`,
        `  mailpit  ${URLS.mailpit}  (SMTP localhost:${PORTS.mailpitSmtp})`,
        ...(options.pipeline
          ? [`  pipeline ${URLS.pipeline}  (run a build: pnpm dev:maps)`]
          : []),
        ...devices.map((d) => `  ${d.describe()}`),
        ...(devices.length > 0
          ? ["  play a route: pnpm dev:route walking"]
          : []),
        "  Ctrl-C stops everything",
        "",
      ].join("\n"),
    );

    const signal = new Promise<void>((resolve) => {
      for (const name of ["SIGINT", "SIGTERM"] as const) {
        Deno.addSignalListener(name, resolve);
      }
    });
    await Promise.race([signal, exited]);
  } finally {
    await shutdown();
  }
}
