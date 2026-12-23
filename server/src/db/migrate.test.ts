import { assertEquals, assertThrows } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import {
  currentVersion,
  defineMigrations,
  migrate,
  MigrationError,
} from "./migrate.ts";

const migrations = defineMigrations({
  "0002_add_b": "CREATE TABLE b (id INTEGER PRIMARY KEY) STRICT;",
  "0001_add_a": "CREATE TABLE a (id INTEGER PRIMARY KEY) STRICT;",
});

Deno.test("defineMigrations sorts by version", () => {
  assertEquals(migrations.map((m) => m.version), [1, 2]);
});

Deno.test("defineMigrations rejects gaps and bad names", () => {
  assertThrows(
    () => defineMigrations({ "0001_a": "", "0003_c": "" }),
    MigrationError,
    "0003_c",
  );
  assertThrows(() => defineMigrations({ "0002_a": "" }), MigrationError);
  assertThrows(() => defineMigrations({ "init": "" }), MigrationError);
});

Deno.test("migrate applies everything to an empty database, once", () => {
  const db = new DatabaseSync(":memory:");
  assertEquals(migrate(db, migrations), {
    from: 0,
    to: 2,
    applied: ["0001_add_a", "0002_add_b"],
  });
  assertEquals(currentVersion(db), 2);
  assertEquals(migrate(db, migrations), { from: 2, to: 2, applied: [] });
});

Deno.test("migrate applies only the missing migrations", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db, migrations.slice(0, 1));
  assertEquals(migrate(db, migrations).applied, ["0002_add_b"]);
});

Deno.test("migrate refuses a database that is ahead of the code", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db, migrations);
  const error = assertThrows(
    () => migrate(db, migrations.slice(0, 1)),
    MigrationError,
  );
  assertEquals(error.code, "db.ahead_of_code");
});

Deno.test("a failing migration rolls back, including the version", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db, migrations.slice(0, 1));
  const broken = defineMigrations({
    "0001_add_a": migrations[0].sql,
    "0002_broken":
      "CREATE TABLE c (id INTEGER PRIMARY KEY) STRICT; INSERT INTO nope VALUES (1);",
  });
  const error = assertThrows(() => migrate(db, broken), MigrationError);
  assertEquals(error.code, "db.migration_failed");
  assertEquals(currentVersion(db), 1);
  assertEquals(db.isTransaction, false);
  assertEquals(
    db.prepare("SELECT name FROM sqlite_master WHERE name = 'c'").all(),
    [],
  );
});

Deno.test("a migration that breaks a foreign key is rolled back", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const set = defineMigrations({
    "0001_parent": `
      CREATE TABLE p (id INTEGER PRIMARY KEY) STRICT;
      CREATE TABLE c (id INTEGER PRIMARY KEY, p INTEGER REFERENCES p (id)) STRICT;`,
    "0002_orphan":
      "PRAGMA defer_foreign_keys = ON; INSERT INTO c VALUES (1, 99);",
  });
  const error = assertThrows(() => migrate(db, set), MigrationError);
  assertEquals(error.code, "db.migration_failed");
  assertEquals(currentVersion(db), 1);
});
