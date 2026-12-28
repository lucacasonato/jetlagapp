// The media-worker service (05 §2.3, §10.2). A stateless process that reads
// and writes the media bucket and nothing else: no database, no game state.
// Run `media-worker doctor` to check that the tools in the image work.
import { S3ObjectStorage } from "../../../server/src/drivers/s3.ts";
import { Logger } from "../../../server/src/log.ts";
import { systemClock } from "@jetlag/time";
import { ConfigError, parseConfig } from "./config.ts";
import { createHandler } from "./http.ts";
import { MediaTools, toolsAvailable } from "./tools.ts";

async function serve(): Promise<void> {
  const config = parseConfig(Deno.env.toObject());
  const logger = new Logger({ clock: systemClock, level: config.logLevel });
  // Every job would fail. The worker still starts, so `/readyz` answers and
  // the reason is in the log rather than in a crash loop.
  if (!await toolsAvailable()) {
    logger.error("media.worker.tools_missing", {
      hint:
        "ffmpeg, ffprobe or libvips are missing: brew install ffmpeg vips " +
        "(macOS) or apt-get install ffmpeg libvips-tools (Debian, Ubuntu)",
    });
  }
  const storage = new S3ObjectStorage(config.s3, systemClock);
  const handler = createHandler({
    deps: { storage, tools: new MediaTools(), workDir: config.workDir },
    token: config.token,
    logger,
    concurrency: config.concurrency,
  });
  const server = Deno.serve({
    hostname: config.host,
    port: config.port,
    onListen: (addr) =>
      logger.info("media.worker.listening", {
        host: addr.hostname,
        port: addr.port,
      }),
  }, (request) => handler.handle(request));

  const stop = async () => {
    logger.info("server.draining");
    // New jobs get 503, running ones finish, then the connections close.
    await handler.drain();
    await server.shutdown();
    storage.close();
    Deno.exit(0);
  };
  Deno.addSignalListener("SIGTERM", stop);
  Deno.addSignalListener("SIGINT", stop);
  await server.finished;
}

async function main(): Promise<void> {
  const [command = "serve"] = Deno.args;
  try {
    switch (command) {
      case "serve":
        return await serve();
      case "doctor":
        if (!await toolsAvailable()) {
          throw new Error("ffmpeg, ffprobe or libvips are missing or broken");
        }
        console.log("ok");
        return;
      default:
        throw new Error("usage: media-worker [serve|doctor]");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    if (error instanceof ConfigError) Deno.exit(2);
    Deno.exit(1);
  }
}

if (import.meta.main) await main();
