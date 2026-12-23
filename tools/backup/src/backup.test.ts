import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertThrows,
} from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { decrypt, encrypt, newKeyPair } from "./age.ts";
import { parseOffsiteConfig } from "./config.ts";
import { offsiteDrill, restoreDrill, verifyDatabase } from "./drill.ts";
import type { Restorer } from "./drill.ts";
import {
  keyInstant,
  latestManifest,
  objectKey,
  offsiteBackup,
  prune,
  stamp,
} from "./offsite.ts";
import { snapshotDatabase } from "./snapshot.ts";
import { stateHash } from "./state-hash.ts";
import { MemoryStore } from "./store.ts";
import { appendEvents, createMainDb } from "./testing.ts";

async function withTemp<T>(run: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = await Deno.makeTempDir({ prefix: "jetlag-backup-test-" });
  try {
    return await run(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const at = (s: string) => Temporal.Instant.from(s);

/** Restores by copying a live file, as a stand-in for `litestream restore`. */
class CopyRestorer implements Restorer {
  constructor(readonly liveDir: string) {}

  restore(name: string, output: string): Promise<void> {
    return snapshotDatabase(`${this.liveDir}/${name}.db`, output).then(
      () => {},
    );
  }
}

Deno.test("state hash ignores physical layout and sees content changes", async () => {
  await withTemp(async (dir) => {
    const db = createMainDb(`${dir}/a.db`, 20);
    db.close();
    const before = stateHash(`${dir}/a.db`);

    // A copy has other pages and rowids but the same content.
    await snapshotDatabase(`${dir}/a.db`, `${dir}/b.db`);
    assertEquals(stateHash(`${dir}/b.db`).hash, before.hash);
    assertEquals(before.tables.game_events, 20);

    const changed = new DatabaseSync(`${dir}/b.db`);
    appendEvents(changed, "gam_1", 1);
    changed.close();
    assertNotEquals(stateHash(`${dir}/b.db`).hash, before.hash);

    const edited = new DatabaseSync(`${dir}/a.db`);
    edited.exec("UPDATE users SET display_name = 'Grace'");
    edited.close();
    assertNotEquals(stateHash(`${dir}/a.db`).hash, before.hash);
  });
});

Deno.test("age round trip needs the matching identity", async () => {
  const { identity, recipient } = await newKeyPair();
  const other = await newKeyPair();
  const plain = new TextEncoder().encode("sqlite");
  const cipher = await encrypt(plain, [recipient]);
  assertEquals(await decrypt(cipher, identity), plain);
  await assertRejects(() => decrypt(cipher, other.identity));
  await assertRejects(() => encrypt(plain, []));
});

Deno.test("off-site backup is encrypted, restorable and matches its manifest", async () => {
  await withTemp(async (dir) => {
    createMainDb(`${dir}/main.db`, 12).close();
    const { identity, recipient } = await newKeyPair();
    const store = new MemoryStore();
    const now = at("2026-12-23T02:00:00Z");

    const result = await offsiteBackup({
      source: `${dir}/main.db`,
      name: "main",
      store,
      prefix: "staging/",
      recipients: [recipient],
      now,
      retention: Temporal.Duration.from({ hours: 30 * 24 }),
      scratchDir: `${dir}/scratch`,
    });
    assertEquals(result.key, "staging/main-20261223T020000Z.db.age");
    assertEquals(result.manifest.stateHash, stateHash(`${dir}/main.db`).hash);

    // Nothing readable is stored: no SQLite header, no plaintext.
    const stored = await store.get(result.key);
    assertEquals(
      new TextDecoder("latin1").decode(stored.slice(0, 15)).startsWith(
        "SQLite format",
      ),
      false,
    );
    assertEquals(
      (await store.list("staging/")).length,
      2,
    );
    // The plaintext snapshot is gone from the scratch directory.
    for await (const entry of Deno.readDir(`${dir}/scratch`)) {
      throw new Error(`left behind: ${entry.name}`);
    }

    const report = await offsiteDrill({
      scratchDir: `${dir}/restore`,
      store,
      prefix: "staging/",
      name: "main",
      identity,
    });
    assertEquals(report.failures, []);
    assertEquals(report.databases[0].hash, result.manifest.stateHash);

    // A tampered object fails to decrypt, not silently.
    const key = result.key;
    const bad = stored.slice();
    bad[bad.length - 5] ^= 0xff;
    await store.put(key, bad);
    await assertRejects(() =>
      offsiteDrill({
        scratchDir: `${dir}/restore2`,
        store,
        prefix: "staging/",
        name: "main",
        identity,
      })
    );
  });
});

Deno.test("pruning drops old copies but always keeps the newest few", async () => {
  const store = new MemoryStore();
  const retention = Temporal.Duration.from({ hours: 30 * 24 });
  const days = [1, 2, 3, 40, 41, 42];
  for (const day of days) {
    const when = at("2026-01-01T02:00:00Z").add({ hours: day * 24 });
    for (const suffix of ["db.age", "json"] as const) {
      await store.put(objectKey("p/", "main", when, suffix), new Uint8Array(1));
    }
  }
  await store.put("p/other.txt", new Uint8Array(1));
  const now = at("2026-01-01T02:00:00Z").add({ hours: 42 * 24 });
  const removed = await prune(store, "p/", "main", now, retention);
  // Days 1..3 are over 30 days old, 40..42 are the newest.
  assertEquals(removed.length, 6);
  assertEquals((await store.list("p/")).length, 7);

  // Far in the future everything is old, but three copies stay.
  const later = now.add({ hours: 365 * 24 });
  await prune(store, "p/", "main", later, retention);
  assertEquals((await store.list("p/main-")).length, 6);
});

Deno.test("key times round trip and unrelated keys are ignored", () => {
  const instant = at("2026-12-23T02:00:05Z");
  assertEquals(stamp(instant), "20261223T020005Z");
  const key = objectKey("x/", "main", instant, "db.age");
  assertEquals(keyInstant(key)?.toString(), instant.toString());
  assertEquals(keyInstant("x/notes.txt"), null);
});

Deno.test("latest manifest is the newest one", async () => {
  const store = new MemoryStore();
  assertEquals(await latestManifest(store, "p/", "main"), null);
  for (const day of ["01", "03", "02"]) {
    const key = objectKey("p/", "main", at(`2026-12-${day}T02:00:00Z`), "json");
    await store.put(key, new TextEncoder().encode(JSON.stringify({ day })));
  }
  const latest = await latestManifest(store, "p/", "main");
  assert(latest?.key.includes("20261203"));
});

Deno.test("restore drill passes when the restored hash matches the live one", async () => {
  await withTemp(async (dir) => {
    await Deno.mkdir(`${dir}/live`);
    createMainDb(`${dir}/live/main.db`, 30).close();
    new DatabaseSync(`${dir}/live/ephemeral.db`).close();
    // `ephemeral.db` has to be migrated like the server's.
    const { ephemeralMigrations, openMigrated } = await import(
      "@jetlag/server/db"
    );
    openMigrated(`${dir}/live/ephemeral.db`, ephemeralMigrations).db.close();

    const report = await restoreDrill({
      scratchDir: `${dir}/restore`,
      names: ["main", "ephemeral"],
      restorer: new CopyRestorer(`${dir}/live`),
      liveDir: `${dir}/live`,
    });
    assertEquals(report.failures, []);
    assertEquals(report.databases.length, 2);
    assertEquals(report.databases[0].tables.game_events, 30);
    assertEquals(report.databases[0].migrationsApplied, []);
  });
});

Deno.test("restore drill reports a mismatch, and waits out replication lag", async () => {
  await withTemp(async (dir) => {
    await Deno.mkdir(`${dir}/live`);
    createMainDb(`${dir}/live/main.db`, 3).close();
    const expected = stateHash(`${dir}/live/main.db`).hash;

    // The replica is behind at first, then catches up.
    createMainDb(`${dir}/behind.db`, 2).close();
    const inner = new CopyRestorer(`${dir}/live`);
    let calls = 0;
    const lagging: Restorer = {
      restore: (name, output) => {
        calls++;
        if (calls === 1) return Deno.copyFile(`${dir}/behind.db`, output);
        return inner.restore(name, output);
      },
    };

    const sleeps: number[] = [];
    const ok = await restoreDrill({
      scratchDir: `${dir}/r1`,
      names: ["main"],
      restorer: lagging,
      expected: { main: expected },
      wait: Temporal.Duration.from({ seconds: 30 }),
      sleep: (d) => {
        sleeps.push(d.total({ unit: "seconds" }));
        return Promise.resolve();
      },
    });
    assertEquals(ok.failures, []);
    assertEquals(sleeps.length, 1);

    const failed = await restoreDrill({
      scratchDir: `${dir}/r2`,
      names: ["main"],
      restorer: new CopyRestorer(`${dir}/live`),
      expected: { main: "0".repeat(64) },
    });
    assertEquals(failed.failures.length, 1);
  });
});

Deno.test("verifying a database catches a broken event log", async () => {
  await withTemp((dir) => {
    const db = createMainDb(`${dir}/main.db`, 4);
    // The triggers forbid gaps, so make one by dropping them first.
    db.exec("DROP TRIGGER game_events_no_delete");
    db.exec("DELETE FROM game_events WHERE seq = 2");
    db.close();
    assertEquals(verifyDatabase("main", `${dir}/main.db`).brokenGames, [
      "gam_1",
    ]);
  });
});

Deno.test("off-site config: unset, complete and half-set", () => {
  assertEquals(parseOffsiteConfig({}), { configured: false });
  const full = {
    APP_ENV: "staging",
    OFFSITE_S3_ENDPOINT: "https://s3.example.eu",
    OFFSITE_S3_BUCKET: "b",
    OFFSITE_S3_REGION: "eu",
    OFFSITE_S3_ACCESS_KEY_ID: "k",
    OFFSITE_S3_SECRET_ACCESS_KEY: "s",
    OFFSITE_AGE_RECIPIENTS: "age1abc, age1def",
  };
  const parsed = parseOffsiteConfig(full);
  assert(parsed.configured);
  assertEquals(parsed.config.prefix, "staging/");
  assertEquals(parsed.config.recipients, ["age1abc", "age1def"]);
  assertEquals(parsed.config.retentionDays, 30);
  assertThrows(
    () => parseOffsiteConfig({ ...full, OFFSITE_S3_BUCKET: "" }),
    Error,
    "OFFSITE_S3_BUCKET",
  );
  assertThrows(
    () => parseOffsiteConfig({ ...full, OFFSITE_AGE_RECIPIENTS: "nope" }),
    Error,
    "age1",
  );
});
