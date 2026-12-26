// The servers a load run can use.
//
// - `spawn`: the real server (`server/src/main.ts`) as a child process on a
//   loopback port, with a fresh data directory, the system clock and no
//   OTel. Its CPU and memory are the child's alone, so this is the local
//   stand-in for staging.
// - `inproc`: the server in this process, for tests. Its numbers share a
//   process with the generator, so they only show that the tool works.
// - `remote`: a server that is running already (staging, or one started by
//   hand). The accounts come from `jetlag-server load-seed` on that machine.
import { systemClock } from "@jetlag/time";
import { DEV_AUTH, parseConfig } from "../../../../server/src/config.ts";
import { openStorage } from "../../../../server/src/db/mod.ts";
import {
  FsBlobStore,
  MemoryBlobStore,
} from "../../../../server/src/drivers/blob.ts";
import { createTimeSource } from "../../../../server/src/game/time-source.ts";
import {
  type LoadRoom,
  seedLoadAccounts,
  seedLoadRooms,
} from "../../../../server/src/load-seed.ts";
import { Logger } from "../../../../server/src/log.ts";
import { buildStack } from "../../../../server/src/stack.ts";
import { startServer } from "../../../../server/src/start.ts";
import { provision } from "../provision.ts";
import type { SeededAccount } from "./shard.ts";

export interface LoadStack {
  apiUrl: string;
  /** In rooms: the accounts of `rooms[i]` are `i * players` and the next ones. */
  accounts: SeededAccount[];
  rooms: LoadRoom[];
  players: number;
  mapVersionId: string;
  /** The pid of the server, when it runs on this machine. */
  serverPid: number | null;
  /** Warnings and errors the server logged. `null` when they are not visible. */
  serverLog(): readonly string[] | null;
  stop(): Promise<void>;
}

export interface StackOptions {
  games: number;
  players: number;
  run: string;
}

/** Makes Monaco usable by every account (it is `unlisted`, not private). */
async function seedLocal(
  dataDir: string,
  blobs: { put(key: string, bytes: Uint8Array): Promise<unknown> },
  options: StackOptions,
): Promise<
  { accounts: SeededAccount[]; rooms: LoadRoom[]; mapVersionId: string }
> {
  const storage = openStorage(dataDir);
  try {
    const accounts = await seedLoadAccounts({
      main: storage.main,
      count: options.games * options.players,
      run: options.run,
    });
    const { mapVersionId } = await provision({
      db: storage.main,
      maps: blobs,
      userIds: [accounts[0]!.userId],
      now: systemClock.now(),
    });
    storage.main.exec(
      "UPDATE player_maps SET visibility = 'unlisted' WHERE title = 'Monaco'",
    );
    const rooms = await seedLoadRooms({
      main: storage.main,
      userIds: accounts.map((a) => a.userId),
      players: options.players,
      mapVersionId,
    });
    return { accounts, rooms, mapVersionId };
  } finally {
    storage.close();
  }
}

async function freePort(): Promise<number> {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  listener.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return port;
}

async function waitReady(url: string, child?: Deno.ChildProcess) {
  const deadline = performance.now() + 60_000;
  let exited = false;
  void child?.status.then(() => exited = true);
  while (performance.now() < deadline) {
    if (exited) throw new Error("the server exited before it was ready");
    try {
      const response = await fetch(`${url}/readyz`);
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("the server was not ready in 60 s");
}

export async function spawnStack(options: StackOptions): Promise<LoadStack> {
  const dir = await Deno.makeTempDir({ dir: ".local", prefix: "load-" })
    .catch(async () => {
      await Deno.mkdir(".local", { recursive: true });
      return await Deno.makeTempDir({ dir: ".local", prefix: "load-" });
    });
  const dataDir = `${dir}/data`;
  const blobDir = `${dir}/blobs`;
  await Deno.mkdir(blobDir, { recursive: true });
  const { accounts, rooms, mapVersionId } = await seedLocal(
    dataDir,
    new FsBlobStore(blobDir),
    options,
  );
  const port = await freePort();
  const apiUrl = `http://127.0.0.1:${port}`;
  const entry = new URL("../../../../server/src/main.ts", import.meta.url);
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", entry.pathname],
    env: {
      APP_ENV: "local",
      BLOB: "fs",
      DATA_DIR: dataDir,
      BLOB_DIR: blobDir,
      HOST: "127.0.0.1",
      PORT: String(port),
      LOG_LEVEL: "warn",
    },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  /** Warnings and errors, as the server logs them. */
  const notes: string[] = [];
  /** Everything else it printed, for a start that fails. */
  const raw: string[] = [];
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let tail = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      tail += value;
      const lines = tail.split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const entry = JSON.parse(line) as { level?: string };
          if (entry.level === "warn" || entry.level === "error") {
            if (notes.length < 200) notes.push(line);
            continue;
          }
        } catch {
          // Not a log line.
        }
        if (raw.length < 50) raw.push(line);
      }
    }
  };
  void collect(child.stdout);
  void collect(child.stderr);
  try {
    await waitReady(apiUrl, child);
  } catch (error) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Gone already.
    }
    throw new Error(
      `${error instanceof Error ? error.message : error}\n${raw.join("\n")}`,
    );
  }
  return {
    apiUrl,
    accounts,
    rooms,
    players: options.players,
    mapVersionId,
    serverPid: child.pid,
    serverLog: () => notes,
    async stop() {
      try {
        child.kill("SIGTERM");
      } catch {
        // Gone already.
      }
      await child.status;
      await Deno.remove(dir, { recursive: true }).catch(() => {});
    },
  };
}

export async function inProcStack(options: StackOptions): Promise<LoadStack> {
  const notes: string[] = [];
  const sink = (line: string) => {
    try {
      const entry = JSON.parse(line) as { level?: string };
      if (entry.level === "warn" || entry.level === "error") notes.push(line);
    } catch {
      notes.push(line);
    }
  };
  const config = {
    ...parseConfig({
      APP_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
    }),
    auth: DEV_AUTH,
  };
  const time = createTimeSource(config);
  const logger = new Logger({ clock: time.clock, level: "warn", sink });
  const storage = openStorage(":memory:");
  const maps = new MemoryBlobStore();
  const accounts = await seedLoadAccounts({
    main: storage.main,
    count: options.games * options.players,
    run: options.run,
  });
  const { mapVersionId } = await provision({
    db: storage.main,
    maps,
    userIds: [accounts[0]!.userId],
    now: time.clock.now(),
  });
  storage.main.exec(
    "UPDATE player_maps SET visibility = 'unlisted' WHERE title = 'Monaco'",
  );
  const rooms = await seedLoadRooms({
    main: storage.main,
    userIds: accounts.map((a) => a.userId),
    players: options.players,
    mapVersionId,
  });
  const stack = await buildStack({
    config,
    storage,
    time,
    logger,
    mapsStore: maps,
  });
  const server = startServer(config, {
    clock: time.clock,
    storage,
    sink,
    ...stack.server,
  });
  return {
    apiUrl: `http://127.0.0.1:${server.port}`,
    accounts,
    rooms,
    players: options.players,
    mapVersionId,
    serverPid: null,
    serverLog: () => notes,
    async stop() {
      stack.push.stop();
      stack.stop();
      await server.shutdown();
    },
  };
}

/** The file `jetlag-server load-seed seed` prints. */
export interface AccountsFile {
  run: string;
  mapVersionId: string;
  players: number;
  accounts: SeededAccount[];
  rooms: LoadRoom[];
}

export async function remoteStack(options: {
  apiUrl: string;
  accountsFile: string;
  serverPid: number | null;
  games: number;
  players: number;
}): Promise<LoadStack> {
  const file = JSON.parse(
    await Deno.readTextFile(options.accountsFile),
  ) as AccountsFile;
  if (file.players !== options.players) {
    throw new Error(
      `${options.accountsFile} has rooms of ${file.players} players, ` +
        `the run asks for ${options.players}`,
    );
  }
  if (file.rooms.length < options.games) {
    throw new Error(
      `${options.accountsFile} has ${file.rooms.length} rooms, ` +
        `the run needs ${options.games}`,
    );
  }
  return {
    apiUrl: options.apiUrl.replace(/\/$/, ""),
    accounts: file.accounts,
    rooms: file.rooms,
    players: file.players,
    mapVersionId: file.mapVersionId,
    serverPid: options.serverPid,
    serverLog: () => null,
    stop: () => Promise.resolve(),
  };
}
