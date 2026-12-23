// Drain on SIGTERM (05 §10.4 step 3). Railway sends SIGTERM when it tears the
// old deployment down and SIGKILL `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` later
// (30 s here). The whole sequence has to fit in that, with room left for
// Litestream's last sync after this process exits (start-api.sh).
//
//   1. refuse writes (`server.restarting`, `Retry-After`), `/readyz` 503
//   2. let in-flight actor messages finish, stop timers, write the last
//      heartbeat: the outage window starts here
//   3. send `drain` on every socket, give it a moment to arrive, close them
//   4. stop the HTTP server, checkpoint and close the databases
import type { Logger } from "../log.ts";
import type { App } from "../server.ts";
import type { RealtimeGateway } from "../realtime/mod.ts";
import type { DeployState } from "./state.ts";

export interface DrainHooks {
  /**
   * Step 2: finish the message each actor is on, stop arming timers and write
   * the last heartbeat. Must not take new work after it resolves.
   */
  quiesce?(): Promise<void>;
  /** Step 4: checkpoint and close the databases. Runs after the HTTP server stopped. */
  finish?(): Promise<void> | void;
}

export interface DrainOptions {
  /** How long step 2 may take. Past it the sequence goes on. Default 8 s. */
  quiesceTimeout?: Temporal.Duration;
  /** Time between the `drain` frame and closing sockets. Default 1 s. */
  linger?: Temporal.Duration;
  /** How long stopping the HTTP server may take. Default 5 s. */
  httpTimeout?: Temporal.Duration;
  /** The client's reconnect delay in the `drain` frame. Default 2 s. */
  reconnectAfter?: Temporal.Duration;
}

const DEFAULTS = {
  quiesceTimeout: Temporal.Duration.from({ seconds: 8 }),
  linger: Temporal.Duration.from({ seconds: 1 }),
  httpTimeout: Temporal.Duration.from({ seconds: 5 }),
  reconnectAfter: Temporal.Duration.from({ seconds: 2 }),
};

const ms = (d: Temporal.Duration) => d.total("milliseconds");

/** Resolves `true` if `work` finished, `false` if the timeout came first. */
async function within(
  work: Promise<unknown>,
  timeout: Temporal.Duration,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms(timeout));
  });
  try {
    return await Promise.race([work.then(() => true as const), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export async function drainServer(deps: {
  app: App;
  gateway?: RealtimeGateway | undefined;
  state: DeployState;
  logger: Logger;
  hooks?: DrainHooks | undefined;
  /** Stops accepting connections and waits for requests (`Deno.HttpServer.shutdown`). */
  stopHttp(): Promise<void>;
  options?: DrainOptions | undefined;
}): Promise<void> {
  const { app, gateway, state, logger, hooks } = deps;
  const o = { ...DEFAULTS, ...deps.options };
  const started = performance.now();
  let timedOut = false;

  const expectedDowntime = state.expectedDowntime();
  logger.info("server.draining", {
    expectedDowntime: expectedDowntime.toString(),
    reconnectAfter: o.reconnectAfter.toString(),
    sockets: gateway?.connections ?? 0,
  });
  app.startDraining({ announce: false });

  if (hooks?.quiesce !== undefined) {
    timedOut = !(await within(hooks.quiesce(), o.quiesceTimeout)) || timedOut;
  }

  if (gateway !== undefined) {
    gateway.drain({ expectedDowntime, reconnectAfter: o.reconnectAfter });
    const sockets = gateway.connections;
    if (ms(o.linger) > 0 && sockets > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, ms(o.linger)));
    }
    gateway.shutdown();
  }

  timedOut = !(await within(deps.stopHttp(), o.httpTimeout)) || timedOut;
  await hooks?.finish?.();

  logger.info("server.drained", {
    duration: Temporal.Duration.from({
      milliseconds: Math.round(performance.now() - started),
    }).toString(),
    timedOut,
  });
}
