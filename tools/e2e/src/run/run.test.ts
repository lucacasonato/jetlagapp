import { assertEquals, assertThrows } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { parseArgs, shardArgs } from "./cli.ts";
import { dumpEventLog } from "./collect.ts";
import { stackUrls } from "./stack.ts";

Deno.test("parseArgs", () => {
  assertEquals(parseArgs(["web"]), {
    suite: "web",
    headless: false,
    playwrightArgs: [],
  });
  assertEquals(
    parseArgs(["mixed", "--headless", "--", "--project=chromium", "-g", "x"]),
    {
      suite: "mixed",
      headless: true,
      playwrightArgs: ["--project=chromium", "-g", "x"],
    },
  );
  assertThrows(() => parseArgs([]), Error, "usage");
  assertThrows(() => parseArgs(["desktop"]), Error, "usage");
  assertThrows(() => parseArgs(["web", "--wat"]), Error, "unknown argument");
});

Deno.test("stackUrls follow the port offset", () => {
  assertEquals(stackUrls(0), {
    api: "https://localhost:8443",
    mailpit: "http://localhost:8025",
  });
  assertEquals(stackUrls(10_000), {
    api: "https://localhost:18443",
    mailpit: "http://localhost:18025",
  });
});

Deno.test("stackUrls use the external Mailpit", () => {
  assertEquals(
    stackUrls(10_000, {
      mailpit: {
        url: "http://mailpit:8025",
        smtpHost: "mailpit",
        smtpPort: 1025,
      },
    }),
    { api: "https://localhost:18443", mailpit: "http://mailpit:8025" },
  );
});

Deno.test("dumpEventLog reads game_events in order", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  try {
    const database = new DatabaseSync(file);
    database.exec(
      "CREATE TABLE game_events (game_id TEXT, seq INTEGER, type TEXT, payload_json TEXT)",
    );
    const insert = database.prepare(
      "INSERT INTO game_events VALUES (?, ?, ?, ?)",
    );
    insert.run("g1", 2, "b", "{}");
    insert.run("g1", 1, "a", "{}");
    database.close();
    assertEquals(
      dumpEventLog(file).map((row) => (row as { type: string }).type),
      ["a", "b"],
    );
  } finally {
    await Deno.remove(file);
  }
});

Deno.test("shardArgs turns --shard into the files of that shard", () => {
  assertEquals(shardArgs("web", ["--project=webkit"]), ["--project=webkit"]);
  const all = [1, 2, 3].flatMap((i) =>
    shardArgs("web", ["--project=webkit", `--shard=${i}/3`]).slice(1)
  );
  assertEquals(new Set(all).size, all.length);
  assertEquals(
    all.every((f) => /^\/web\/[\w-]+\\\.spec\\\.ts\$$/.test(f)),
    true,
  );
  assertThrows(() => shardArgs("mixed", ["--shard=1/3"]), Error, "web suite");
});
