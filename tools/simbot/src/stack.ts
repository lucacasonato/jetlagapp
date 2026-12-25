// The stacks bots can play on. Either one gives the bots a URL; everything
// they do with it goes over HTTP and WebSocket.
//
// - `startInProc`: the real server (`buildStack`, `startServer`) in this
//   process, listening on a loopback port, with a sim clock, in-memory
//   databases and mail. It needs no containers, so tests and CI run it.
// - `connectLocal`: a stack that is running already (`pnpm dev:stack` with
//   `CLOCK=sim`, or the one the e2e runner starts).
import { SimClockClient } from "../../e2e/src/clock.ts";
import { type Inbox, mailpitInbox, memoryInbox } from "./inbox.ts";
import { provision, type Provisioned } from "./provision.ts";
import { DEV_AUTH, parseConfig } from "../../../server/src/config.ts";
import { openStorage } from "../../../server/src/db/mod.ts";
import {
  FsBlobStore,
  MemoryBlobStore,
} from "../../../server/src/drivers/blob.ts";
import type { MemoryMailer } from "../../../server/src/drivers/mailer.ts";
import { SimTime } from "../../../server/src/game/time-source.ts";
import { Logger } from "../../../server/src/log.ts";
import { buildStack } from "../../../server/src/stack.ts";
import { startServer } from "../../../server/src/start.ts";
import { DatabaseSync } from "node:sqlite";

export interface Stack {
  apiUrl: string;
  fetch: typeof fetch;
  /** Opens the WebSocket of the realtime protocol. */
  openSocket: (url: string) => WebSocket;
  /** Moves the server's sim clock. */
  clock: SimClockClient;
  inbox: Inbox;
  /** Gives the users the base game and puts Monaco in place. */
  provision(userIds: readonly string[]): Promise<Provisioned>;
  /** Warnings and errors the server logged (in-process only). */
  serverLog(): readonly string[];
  stop(): Promise<void>;
}

/** The instant the in-process sim clock starts at. */
export const IN_PROC_START = Temporal.Instant.from("2026-12-24T10:00:00Z");

export async function startInProc(): Promise<Stack> {
  const sim = new SimTime(IN_PROC_START);
  const notes: string[] = [];
  const sink = (line: string) => {
    try {
      const entry = JSON.parse(line) as { level?: string };
      if (entry.level === "warn" || entry.level === "error") notes.push(line);
    } catch {
      notes.push(line);
    }
  };
  const logger = new Logger({ clock: sim.clock, level: "warn", sink });
  const storage = openStorage(":memory:");
  const config = {
    ...parseConfig({
      APP_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
      CLOCK: "sim",
    }),
    auth: DEV_AUTH,
  };
  const maps = new MemoryBlobStore();
  const stack = await buildStack({
    config,
    storage,
    time: { clock: sim.clock, scheduler: sim.scheduler, sim },
    logger,
    mapsStore: maps,
  });
  const server = startServer(config, {
    clock: sim.clock,
    storage,
    sim,
    sink,
    ...stack.server,
  });
  const mailer = stack.drivers.mailer as MemoryMailer;
  const apiUrl = `http://127.0.0.1:${server.port}`;
  return {
    apiUrl,
    fetch,
    openSocket: (url) => new WebSocket(url),
    clock: new SimClockClient(apiUrl),
    inbox: memoryInbox(() => mailer.sent),
    provision: (userIds) =>
      provision({
        db: storage.main,
        maps,
        userIds,
        now: sim.clock.now(),
      }),
    serverLog: () => notes,
    async stop() {
      stack.push.stop();
      stack.stop();
      await server.shutdown();
    },
  };
}

export interface LocalOptions {
  apiUrl: string;
  mailpitUrl: string;
  /** The stack's `DATA_DIR`, to give users the base game. */
  dataDir: string;
  /** The stack's `BLOB_DIR`, to put Monaco where the api reads maps. */
  blobDir: string;
  /** Trust the stack's certificate (see `trusting`). */
  transport?: Transport;
}

/** `fetch` and WebSockets that trust a certificate authority. */
export interface Transport {
  fetch: typeof fetch;
  openSocket: (url: string) => WebSocket;
}

/** For the mkcert certificate of a local stack. */
export function trusting(caCert: string): Transport {
  const client = Deno.createHttpClient({ caCerts: [caCert] });
  return {
    fetch:
      ((input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, { ...init, client })) as typeof fetch,
    openSocket: (url) => new WebSocket(url, { client }),
  };
}

export function connectLocal(options: LocalOptions): Stack {
  const fetchFn = options.transport?.fetch ?? fetch;
  return {
    apiUrl: options.apiUrl.replace(/\/$/, ""),
    fetch: fetchFn,
    openSocket: options.transport?.openSocket ?? ((url) => new WebSocket(url)),
    clock: new SimClockClient(options.apiUrl, fetchFn),
    inbox: mailpitInbox(options.mailpitUrl),
    async provision(userIds) {
      const db = new DatabaseSync(`${options.dataDir}/main.db`);
      try {
        db.exec("PRAGMA busy_timeout = 10000");
        const reading = await new SimClockClient(options.apiUrl, fetchFn)
          .now();
        return await provision({
          db,
          maps: new FsBlobStore(options.blobDir),
          userIds,
          now: Temporal.Instant.from(reading.now),
        });
      } finally {
        db.close();
      }
    },
    serverLog: () => [],
    stop: () => Promise.resolve(),
  };
}
