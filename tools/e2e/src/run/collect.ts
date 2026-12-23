// What a failed run leaves behind (05 §17.6): the stack log (written while it
// runs), the containers' logs, every Mailpit message, the probes and the clock,
// the server's database files and a readable dump of the event log, and for
// native runs a screenshot and the device log. CI uploads the directory.
import { DatabaseSync } from "node:sqlite";
import { COMPOSE_FILE, composeEnvFor } from "../../../dev-stack/src/config.ts";
import { MailpitClient } from "../mailpit.ts";
import { ProbeClient } from "../probe.ts";
import { SimClockClient } from "../clock.ts";
import type { NativeDriver } from "./native.ts";
import { type Stack, usesDocker } from "./stack.ts";

/** `node:sqlite` rows hold bigints and byte arrays, which JSON can't write. */
function jsonSafe(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return `<${value.length} bytes>`;
  return value;
}

/** The append-only `game_events` table (05 §2.3) as JSON, oldest first. */
export function dumpEventLog(databaseFile: string): unknown[] {
  const database = new DatabaseSync(databaseFile, { readOnly: true });
  try {
    return database.prepare(
      "SELECT * FROM game_events ORDER BY game_id, seq",
    ).all();
  } finally {
    database.close();
  }
}

export async function collectFailure(
  stack: Stack,
  dir: string,
  drivers: readonly NativeDriver[],
): Promise<void> {
  await Deno.mkdir(dir, { recursive: true });
  const problems: string[] = [];
  const step = async (what: string, action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      problems.push(
        `${what}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const json = (name: string, value: unknown) =>
    Deno.writeTextFile(
      `${dir}/${name}`,
      JSON.stringify(value, jsonSafe, 2) + "\n",
    );

  // Services that run outside the stack (CI service containers) have no
  // compose project; the runner's log has them.
  if (usesDocker()) {
    await step("containers", async () => {
      const result = await new Deno.Command("docker", {
        args: [
          "compose",
          "-f",
          COMPOSE_FILE,
          "--profile",
          "pipeline",
          "logs",
          "--no-color",
          "--timestamps",
        ],
        env: composeEnvFor(stack.offset),
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
      const decoder = new TextDecoder();
      await Deno.writeTextFile(
        `${dir}/containers.log`,
        decoder.decode(result.stdout) + decoder.decode(result.stderr),
      );
    });
  }
  await step("mailpit messages", async () => {
    await json(
      "mailpit-messages.json",
      await new MailpitClient(stack.mailpitUrl, stack.fetch).dump(),
    );
  });
  await step("probes", async () => {
    await json(
      "probes.json",
      await new ProbeClient(stack.apiUrl, stack.fetch).list(),
    );
  });
  await step("clock", async () => {
    await json(
      "clock.json",
      await new SimClockClient(stack.apiUrl, stack.fetch).now(),
    );
  });
  await step("readyz", async () => {
    const response = await stack.fetch(`${stack.apiUrl}/readyz`);
    await Deno.writeTextFile(
      `${dir}/readyz.json`,
      `${response.status}\n${await response.text()}\n`,
    );
  });
  await step("database files", async () => {
    await Deno.mkdir(`${dir}/data`, { recursive: true });
    for await (const entry of Deno.readDir(stack.dataDir)) {
      await Deno.copyFile(
        `${stack.dataDir}/${entry.name}`,
        `${dir}/data/${entry.name}`,
      );
    }
  });
  await step("event log", async () => {
    await json(
      "event-log.json",
      dumpEventLog(`${stack.dataDir}/main.db`),
    );
  });
  for (const driver of drivers) {
    await step(`${driver.platform} device`, () => driver.collect(dir));
  }

  if (problems.length > 0) {
    await Deno.writeTextFile(`${dir}/collect-errors.txt`, problems.join("\n"));
  }
}
