import { assertEquals } from "@std/assert";
import { SimTime } from "../game/time-source.ts";
import { openTestStorage } from "../game/testing.ts";
import { instantToDb } from "../db/mod.ts";
import { HARD_CAP, LocationRetention } from "./retention.ts";
import { LocationStore, type Sample } from "./store.ts";

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
const hours = (n: number) => Temporal.Duration.from({ hours: n });

const sample = (
  gameId: string,
  userId: string,
  at: Temporal.Instant,
  receivedAt = at,
): Sample => ({
  gameId,
  userId,
  at,
  receivedAt,
  lat: 47.1,
  lng: 8.1,
  accM: 10,
  source: "fg",
});

function setup(games: string[]) {
  const storage = openTestStorage(":memory:", games);
  const sim = new SimTime(T0);
  const store = new LocationStore(storage.ephemeral);
  return { storage, sim, store };
}

const end = (
  storage: ReturnType<typeof setup>["storage"],
  game: string,
  at: Temporal.Instant,
) =>
  storage.main.prepare("UPDATE games SET ended_at = ? WHERE id = ?").run(
    instantToDb(at),
    game,
  );

Deno.test("samples go 72 hours after the game ended, not before", () => {
  const { storage, sim, store } = setup(["gam_a", "gam_b"]);
  store.add([sample("gam_a", "u", T0), sample("gam_b", "u", T0)]);
  end(storage, "gam_a", T0);
  const job = new LocationRetention({
    main: storage.main,
    store,
    clock: sim.clock,
    scheduler: sim.scheduler,
  });
  // Game b is still running.
  sim.clock.set(T0.add(hours(71)));
  assertEquals(job.run(), 0);
  sim.clock.set(T0.add(hours(72)));
  assertEquals(job.run(), 1);
  assertEquals(store.latest("gam_a", "u"), undefined);
  assertEquals(store.latest("gam_b", "u")?.userId, "u");
  storage.close();
});

Deno.test("the room can keep samples up to 7 days or drop them at once", () => {
  const { storage, sim, store } = setup(["gam_a", "gam_b"]);
  store.add([sample("gam_a", "u", T0), sample("gam_b", "u", T0)]);
  end(storage, "gam_a", T0);
  end(storage, "gam_b", T0);
  const job = new LocationRetention({
    main: storage.main,
    store,
    clock: sim.clock,
    scheduler: sim.scheduler,
    retentionOf: (id) => id === "gam_a" ? hours(0) : hours(24 * 30),
  });
  assertEquals(job.run(), 1);
  sim.clock.set(T0.add(hours(24 * 7 - 1)));
  assertEquals(job.run(), 0);
  sim.clock.set(T0.add(hours(24 * 7)));
  assertEquals(job.run(), 1);
  storage.close();
});

Deno.test("old samples of a game that never ended go at the hard cap", () => {
  const { storage, sim, store } = setup(["gam_a"]);
  store.add([sample("gam_a", "u", T0)]);
  const job = new LocationRetention({
    main: storage.main,
    store,
    clock: sim.clock,
    scheduler: sim.scheduler,
  });
  sim.clock.set(T0.add(HARD_CAP).subtract({ minutes: 1 }));
  assertEquals(job.run(), 0);
  sim.clock.set(T0.add(HARD_CAP).add({ minutes: 1 }));
  assertEquals(job.run(), 1);
  storage.close();
});

Deno.test("the job runs on a schedule and stops", async () => {
  const { storage, sim, store } = setup(["gam_a"]);
  store.add([sample("gam_a", "u", T0)]);
  end(storage, "gam_a", T0);
  const job = new LocationRetention({
    main: storage.main,
    store,
    clock: sim.clock,
    scheduler: sim.scheduler,
    retentionOf: () => hours(1),
  });
  job.start();
  assertEquals(store.count(), 1);
  await sim.advance(hours(1));
  assertEquals(store.count(), 0);
  job.stop();
  store.add([sample("gam_a", "u", sim.clock.now())]);
  await sim.advance(hours(5));
  assertEquals(store.count(), 1);
  storage.close();
});

Deno.test("a repeated sample is one row and latest keeps the newest capture", () => {
  const { storage, store } = setup(["gam_a"]);
  const a = sample("gam_a", "u", T0);
  const b = sample("gam_a", "u", T0.add({ seconds: 5 }));
  store.add([b, a, a]);
  assertEquals(store.count(), 2);
  assertEquals(store.latest("gam_a", "u")?.at.toString(), b.at.toString());
  assertEquals(
    store.samples("gam_a", "u", T0, T0.add({ seconds: 6 })).length,
    2,
  );
  storage.close();
});
