import {
  BUCKETS,
  COMPOSE_ENV,
  COMPOSE_FILE,
  CORS_BUCKETS,
  EXTERNAL,
  EXTERNAL_PIPELINE,
  GEOFABRIK,
  managedServices,
  PIPELINE_TOKEN,
  PLACE_SEARCH,
  PORT_OFFSET,
  PORTS,
  ROOT,
  S3_CREDENTIALS,
  SMTP,
  TLS,
  URLS,
  WEB_ORIGINS,
} from "./config.ts";
import { capture, run, waitFor } from "./proc.ts";
import { assertPortsFree } from "./ports.ts";
import { seed } from "./seed.ts";
import { ensureBucket, S3 } from "./s3.ts";
import type { Server } from "node:https";
import { startExternalS3Proxy } from "./s3-proxy.ts";
import { createDevices, type DeviceSelection } from "./native.ts";
import {
  checkMediaTools,
  MEDIA_WORKER_TOKEN,
  MEDIA_WORKER_URL,
  mediaToolsMessage,
  mediaWorkerArgs,
  mediaWorkerEnv,
} from "./media-worker.ts";

/** The key the shells built on this machine verify bundles with. */
async function liveUpdatePublicKey(): Promise<string> {
  for (
    const path of [
      `${ROOT}.local/live-update/public.pem`,
      `${ROOT}apps/native/live-update/public.pem`,
    ]
  ) {
    try {
      return await Deno.readTextFile(path);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  throw new Error("no live-update public key");
}

export interface StackOptions {
  /** Fixture set to load, or `null` to skip seeding. */
  seed: string | null;
  /** Also build and start the map pipeline container (`compose.yaml`, profile `pipeline`). */
  pipeline: boolean;
  /**
   * Start the media worker (`workers/media`), if ffmpeg and libvips run here.
   * `--no-media-worker` turns it off: uploads then stay `uploaded`.
   */
  mediaWorker: boolean;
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

/**
 * The dev OIDC issuer (05 §17.4): fixture Apple and Google accounts, offline,
 * and under `/github` tokens for the deploy gate and release tools (SEC-07).
 */
function devIdpArgs(): string[] {
  return [
    "run",
    // `localhost` is the api, whose sim clock dates the tokens (below).
    "--allow-net=127.0.0.1,localhost",
    "--allow-env=APP_ENV,DEV_IDP_URL,DEV_IDP_CLOCK_URL",
    "server/src/dev-issuer.ts",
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
  const managed = managedServices();
  // The worker needs ffmpeg and libvips on the host. Without them the stack
  // still starts, and says how to get them.
  const toolProblems = options.mediaWorker
    ? await checkMediaTools()
    : new Map();
  const withWorker = options.mediaWorker && toolProblems.size === 0;
  if (options.pipeline && EXTERNAL.s3 !== undefined) {
    throw new Error(
      "--pipeline shares the network of the s3 container, so it can't be " +
        "combined with JETLAG_S3_ENDPOINT",
    );
  }
  await assertPortsFree({
    api: PORTS.api,
    // The compose service or the proxy in front of the external bucket server.
    s3: PORTS.s3,
    ...(managed.includes("mailpit")
      ? { "mailpit ui": PORTS.mailpitUi, "mailpit smtp": PORTS.mailpitSmtp }
      : {}),
    ...(options.pipeline ? { pipeline: PORTS.pipeline } : {}),
    ...(withWorker ? { "media worker": PORTS.mediaWorker } : {}),
  });
  // Without Docker (a CI container job) every service comes from outside.
  const usesDocker = managed.length > 0;
  if (usesDocker) {
    try {
      await capture("docker", ["info", "--format", "{{.ServerVersion}}"]);
    } catch {
      throw new Error("Docker isn't running. Start Docker or OrbStack first.");
    }
  }

  const caCert = await Deno.readTextFile(TLS.ca);
  let s3Proxy: Server | undefined;
  const s3 = new S3({ endpoint: URLS.s3, caCert });
  const encoder = new TextEncoder();
  const out = (text: string) => Deno.stdout.writeSync(encoder.encode(text));
  const err = (text: string) => Deno.stderr.writeSync(encoder.encode(text));

  let api: Deno.ChildProcess | undefined;
  let devIdp: Deno.ChildProcess | undefined;
  let mediaWorker: Deno.ChildProcess | undefined;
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
      devIdp?.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    try {
      mediaWorker?.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    try {
      logs?.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    if (usesDocker) {
      await run("docker", [
        "compose",
        "-f",
        COMPOSE_FILE,
        "--profile",
        "pipeline",
        "down",
      ], { env: COMPOSE_ENV }).catch((e) => console.error(String(e)));
    }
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
    s3Proxy?.close();
    s3.close();
  };

  try {
    // Booting and building take longest, so they run next to the containers
    // and the api. The apps start once the api is up.
    prepared = devices.map((d) => d.prepare());
    for (const promise of prepared) promise.catch(() => {});

    if (usesDocker) {
      console.log("starting containers");
      await run(
        "docker",
        options.pipeline
          ? compose("up", "-d", "--build", ...managed, "map-pipeline")
          : compose("up", "-d", ...managed),
        { quiet: true, env: COMPOSE_ENV },
      );
    } else {
      console.log("using the s3 and mailpit services that are already running");
    }
    // The external bucket server is plain http: it gets the stack's https
    // origin (see s3-proxy.ts).
    s3Proxy = await startExternalS3Proxy();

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

    const logged = [
      ...(managed.includes("s3") ? ["s3"] : []),
      ...(options.pipeline ? ["map-pipeline"] : []),
    ];
    if (logged.length > 0) {
      logs = new Deno.Command("docker", {
        args: compose(
          "logs",
          "-f",
          // With two services the compose prefix says which one is talking.
          ...(logged.length > 1 ? [] : ["--no-log-prefix"]),
          "--tail=0",
          ...logged,
        ),
        env: COMPOSE_ENV,
        stdout: "piped",
        stderr: "piped",
      }).spawn();
      const name = logged.length > 1 ? "docker" : logged[0]!;
      prefix(name, logs.stdout, out).catch(() => {});
      prefix(name, logs.stderr, err).catch(() => {});
    }

    devIdp = new Deno.Command("deno", {
      args: devIdpArgs(),
      cwd: ROOT,
      env: {
        APP_ENV: "local",
        DEV_IDP_URL: URLS.devIdp,
        // With the sim clock the api checks tokens against it, and suites move
        // it far from the system time: the issuer dates its tokens by it too.
        // `DENO_CERT` is for the api's mkcert certificate.
        ...(Deno.env.get("CLOCK") === "sim"
          ? { DEV_IDP_CLOCK_URL: URLS.api, DENO_CERT: TLS.ca }
          : {}),
      },
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    prefix("idp", devIdp.stdout, out).catch(() => {});
    prefix("idp", devIdp.stderr, err).catch(() => {});
    await waitFor("dev idp", async () => {
      const response = await fetch(
        `${URLS.devIdp}/google/.well-known/openid-configuration`,
      );
      await response.body?.cancel();
      if (!response.ok) throw new Error(`status ${response.status}`);
    });

    if (withWorker) {
      mediaWorker = new Deno.Command("deno", {
        args: mediaWorkerArgs(),
        cwd: ROOT,
        env: mediaWorkerEnv(),
        stdout: "piped",
        stderr: "piped",
      }).spawn();
      prefix("media", mediaWorker.stdout, out).catch(() => {});
      prefix("media", mediaWorker.stderr, err).catch(() => {});
      await waitFor("media worker", async () => {
        const response = await fetch(`${MEDIA_WORKER_URL}/readyz`);
        await response.body?.cancel();
        if (!response.ok) throw new Error(`status ${response.status}`);
      });
    } else if (options.mediaWorker) {
      err(`${mediaToolsMessage(toolProblems)}\n`);
    }

    api = new Deno.Command("deno", {
      args: apiArgs(options.devices),
      cwd: ROOT,
      env: {
        APP_ENV: "local",
        IDP: "dev",
        DEV_IDP_URL: URLS.devIdp,
        BLOB: "fs",
        MAIL: "mailpit",
        WEB_ORIGINS,
        PORT: String(PORTS.api),
        TLS_CERT_FILE: TLS.cert,
        TLS_KEY_FILE: TLS.key,
        SMTP_HOST: SMTP.host,
        SMTP_PORT: String(SMTP.port),
        S3_ENDPOINT: URLS.s3,
        S3_BUCKET: "media",
        S3_REGION: S3_CREDENTIALS.region,
        S3_ACCESS_KEY_ID: S3_CREDENTIALS.accessKeyId,
        S3_SECRET_ACCESS_KEY: S3_CREDENTIALS.secretAccessKey,
        S3_CA_FILE: TLS.ca,
        // Live updates: bundles in `app-bundles`, signed for the key the
        // shells carry (the dev key if there is one, as in capacitor.config.ts).
        BUNDLES_S3_ENDPOINT: URLS.s3,
        BUNDLES_S3_BUCKET: "app-bundles",
        BUNDLES_S3_ACCESS_KEY_ID: S3_CREDENTIALS.accessKeyId,
        BUNDLES_S3_SECRET_ACCESS_KEY: S3_CREDENTIALS.secretAccessKey,
        LIVE_UPDATE_PUBLIC_KEY: await liveUpdatePublicKey(),
        ...(PLACE_SEARCH === undefined
          ? {}
          : { PLACE_SEARCH_URL: PLACE_SEARCH }),
        ...(GEOFABRIK === undefined ? {} : { GEOFABRIK_URL: GEOFABRIK }),
        // A local stack has no OSM mirror unless `maps-pipeline osm-update`
        // ran against its bucket: until then regions come from Geofabrik.
        MAP_REGIONS_GEOFABRIK_FALLBACK: "1",
        ...(withWorker
          ? {
            MEDIA_WORKER_URL: MEDIA_WORKER_URL,
            MEDIA_WORKER_TOKEN: MEDIA_WORKER_TOKEN,
          }
          : {}),
        ...(options.pipeline
          ? {
            MAP_PIPELINE_URL: URLS.pipeline,
            MAP_PIPELINE_TOKEN: PIPELINE_TOKEN,
          }
          : EXTERNAL_PIPELINE !== undefined
          ? {
            MAP_PIPELINE_URL: EXTERNAL_PIPELINE,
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
        `  dev idp  ${URLS.devIdp}  (fixture Apple and Google accounts)`,
        `  mailpit  ${URLS.mailpit}  (SMTP ${SMTP.host}:${SMTP.port})`,
        withWorker
          ? `  media    ${MEDIA_WORKER_URL}  (ffmpeg and libvips)`
          : options.mediaWorker
          ? "  media    not started: ffmpeg or libvips can't run (see above)"
          : "  media    off (--no-media-worker): uploads stay unprocessed",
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
