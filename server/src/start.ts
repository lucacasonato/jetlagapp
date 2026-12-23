import type { Config } from "./config.ts";
import { createClock, createDrivers, type Drivers } from "./drivers/mod.ts";
import { Logger } from "./log.ts";
import { createApp } from "./server.ts";
import type { App, ReadinessCheck } from "./server.ts";

export interface RunningServer {
  app: App;
  drivers: Drivers;
  logger: Logger;
  port: number;
  /** Starts draining, then stops accepting connections and waits for requests to finish. */
  shutdown(): Promise<void>;
}

/**
 * Wires the drivers, logger and app from a validated config and starts
 * listening. Config problems are caught earlier, in `parseConfig`.
 * TODO(PLAT-03): TLS with the mkcert certificates on port 8443.
 */
export function startServer(
  config: Config,
  options: {
    readiness?: readonly ReadinessCheck[];
    sink?: (line: string) => void;
  } = {},
): RunningServer {
  const clock = createClock(config);
  const logger = new Logger({
    clock,
    level: config.logLevel,
    sink: options.sink,
  });
  logger.info("server.starting", {
    appEnv: config.appEnv,
    drivers: config.drivers,
    otelEnabled: config.otelEnabled,
  });
  const drivers = createDrivers(config, clock);
  const app = createApp({ logger, readiness: options.readiness });

  const server = Deno.serve({
    hostname: config.host,
    port: config.port,
    onListen: (addr) => {
      logger.info("server.listening", { host: addr.hostname, port: addr.port });
    },
  }, app.handler);

  return {
    app,
    drivers,
    logger,
    port: server.addr.port,
    async shutdown() {
      logger.info("server.draining");
      app.startDraining();
      await server.shutdown();
      logger.info("server.stopped");
    },
  };
}
