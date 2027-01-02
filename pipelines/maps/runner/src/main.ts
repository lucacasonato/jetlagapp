import { BuildRequest } from "@jetlag/maps-protocol";
import { runBuild } from "./build.ts";
import { ConfigError, parseConfig } from "./config.ts";
import { createHandler } from "./http.ts";
import { JobManager } from "./jobs.ts";
import { createLogger } from "./log.ts";
import { selftest } from "./selftest.ts";
import { FsStore, S3Store } from "./store.ts";
import { ProcessTools } from "./tools.ts";
import { canRunLayersInParallel, resources } from "./resources.ts";
import { syncCatalog } from "./transit/catalog.ts";
import { parseMirrorConfig } from "./mirror/config.ts";
import { ReplicationClient } from "./mirror/replication.ts";
import { ProcessMirrorTools } from "./mirror/tools.ts";
import { runMirrorUpdate } from "./mirror/update.ts";

const USAGE = `usage: maps-pipeline <command>

  serve                 HTTP service for the api (default)
  run <request.json>    run one build request, print its events as NDJSON
  catalog-sync [commit] store the Transitous feed catalog (newest commit, or the one given)
  osm-update            bring our copy of the planet up to date and publish its pieces (cron)
  selftest              build the fixture map offline with the tools in this image
  doctor                print the versions of the tools in this image
`;

const now = () => Temporal.Now.instant();

async function services() {
  const config = parseConfig(Deno.env.toObject());
  const logger = createLogger(now);
  const store = config.storeDir !== undefined
    ? new FsStore(config.storeDir)
    : new S3Store(config.s3!);
  const tools = new ProcessTools();
  const r = await resources();
  // Builds that run at the same time share the container.
  const share = {
    cpus: r.cpus,
    memoryBytes: r.memoryBytes === null
      ? null
      : r.memoryBytes / config.concurrency,
  };
  const deps = {
    store,
    tools,
    config,
    now,
    logger,
    parallelLayers: canRunLayersInParallel(share),
  };
  logger.info("resources", {
    cpus: r.cpus,
    memoryBytes: r.memoryBytes ?? undefined,
    parallelLayers: deps.parallelLayers,
  });
  return { config, logger, deps };
}

async function serve(): Promise<void> {
  const { config, logger, deps } = await services();
  const jobs = new JobManager({
    run: (request, emit) => runBuild(request, deps, emit),
    now,
    logger,
    concurrency: config.concurrency,
  });
  const server = Deno.serve({
    hostname: config.host,
    port: config.port,
    onListen: (addr) => logger.info("server.listening", { port: addr.port }),
  }, createHandler({ jobs, token: config.token }));

  const stop = async () => {
    logger.info("server.draining");
    // New jobs are refused, running ones finish, then the connections close.
    await jobs.drain();
    await server.shutdown();
    Deno.exit(0);
  };
  Deno.addSignalListener("SIGTERM", stop);
  Deno.addSignalListener("SIGINT", stop);
  await server.finished;
}

async function runOne(file: string): Promise<void> {
  const { deps } = await services();
  const request = BuildRequest.parse(JSON.parse(await Deno.readTextFile(file)));
  let seq = 0;
  const summary = await runBuild(request, deps, (body) => {
    console.log(JSON.stringify({ seq: ++seq, at: now().toString(), ...body }));
  });
  console.log(JSON.stringify({ type: "summary", ...summary }));
}

async function catalogSync(commit: string | undefined): Promise<void> {
  const { deps, logger } = await services();
  const snapshot = await syncCatalog(deps.store, now, undefined, commit);
  logger.info("catalog.synced", {
    commit: snapshot.commit,
    regions: Object.keys(snapshot.regions).length,
  });
}

async function osmUpdate(): Promise<void> {
  const config = parseMirrorConfig(Deno.env.toObject());
  const logger = createLogger(now);
  const store = config.storeDir !== undefined
    ? new FsStore(config.storeDir)
    : new S3Store(config.s3!);
  const result = await runMirrorUpdate(config.options, {
    store,
    tools: new ProcessMirrorTools(),
    replication: new ReplicationClient({
      base: config.options.replicationBase,
    }),
    now,
    log: (event, data) => logger.info(event, data),
  });
  logger.info("mirror.done", {
    sequence: result.sequence,
    timestamp: result.timestamp,
    applied: result.applied.length,
    published: result.published,
    pieces: result.pieces,
    piecesBytes: result.piecesBytes,
    filteredBytes: result.filteredBytes,
    pruned: result.pruned,
  });
  console.log(JSON.stringify(result));
}

async function doctor(): Promise<void> {
  const versions = await new ProcessTools().versions();
  console.log(JSON.stringify(versions, null, 2));
  if (Object.values(versions).some((v) => v === "missing" || v === "error")) {
    Deno.exit(1);
  }
}

async function main(): Promise<void> {
  const [command = "serve", ...rest] = Deno.args;
  try {
    switch (command) {
      case "serve":
        return await serve();
      case "run":
        if (!rest[0]) throw new Error(USAGE);
        return await runOne(rest[0]);
      case "catalog-sync":
        return await catalogSync(rest[0]);
      case "osm-update":
        return await osmUpdate();
      case "selftest":
        return await selftest(Deno.env.get("FIXTURES_DIR") ?? "/opt/fixtures");
      case "doctor":
        return await doctor();
      default:
        throw new Error(USAGE);
    }
  } catch (error) {
    console.error(
      error instanceof ConfigError || error instanceof Error
        ? error.message
        : String(error),
    );
    Deno.exit(1);
  }
}

if (import.meta.main) await main();
