import { assertEquals, assertThrows } from "@std/assert";
import { migrate } from "./migrate.ts";
import { mainMigrations } from "./migrations.ts";
import { openDatabase } from "./open.ts";
import { putScheduledTime, recomputeScheduledInstants } from "./schedule.ts";
import { seedGame } from "./testing.ts";
import {
  durationFromDb,
  durationToDb,
  instantFromDb,
  instantToDb,
  zonedFromDb,
  zonedToDb,
} from "./time.ts";

Deno.test("instants are stored with exactly three fractional digits", () => {
  assertEquals(
    instantToDb(Temporal.Instant.from("2026-12-22T18:11:00Z")),
    "2026-12-22T18:11:00.000Z",
  );
  assertEquals(
    instantToDb(Temporal.Instant.from("2026-12-22T19:11:00.5+01:00")),
    "2026-12-22T18:11:00.500Z",
  );
  assertEquals(
    instantFromDb("2026-12-22T18:11:00.123Z").toString(),
    "2026-12-22T18:11:00.123Z",
  );
  assertThrows(() => instantFromDb("2026-12-22T18:11:00Z"));
});

Deno.test("durations are balanced ISO strings", () => {
  assertEquals(
    durationToDb(Temporal.Duration.from({ minutes: 130 })),
    "PT2H10M",
  );
  assertEquals(durationFromDb("PT2H10M").total("minutes"), 130);
  assertThrows(() => durationFromDb("P1D"));
});

Deno.test("zoned times keep their zone", () => {
  const text = "2026-12-23T09:00:00+01:00[Europe/Zurich]";
  const value = zonedFromDb(text);
  assertEquals(value.timeZoneId, "Europe/Zurich");
  assertEquals(zonedToDb(value), text);
});

Deno.test("schedule_index keeps the derived instant and recomputes it", () => {
  const db = openDatabase(":memory:");
  migrate(db, mainMigrations);
  seedGame(db);
  putScheduledTime(
    db,
    "gam_1",
    "game_day.start",
    zonedFromDb("2026-12-23T09:00:00+01:00[Europe/Zurich]"),
  );
  const rows = () =>
    db.prepare("SELECT kind, at_instant, source_zoned FROM schedule_index")
      .all();
  assertEquals(rows(), [{
    kind: "game_day.start",
    at_instant: "2026-12-23T08:00:00.000Z",
    source_zoned: "2026-12-23T09:00:00+01:00[Europe/Zurich]",
  }]);

  // Writing the same entry again does not duplicate it.
  putScheduledTime(
    db,
    "gam_1",
    "game_day.start",
    zonedFromDb("2026-12-23T09:00:00+01:00[Europe/Zurich]"),
  );
  assertEquals(rows().length, 1);

  // A stale derived instant (as after a tz database update) is fixed on boot.
  db.exec("UPDATE schedule_index SET at_instant = '2026-12-23T07:00:00.000Z'");
  assertEquals(recomputeScheduledInstants(db), 1);
  assertEquals(rows()[0].at_instant, "2026-12-23T08:00:00.000Z");
  assertEquals(recomputeScheduledInstants(db), 0);
});
