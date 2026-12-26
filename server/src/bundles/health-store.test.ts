import { assertEquals } from "@std/assert";
import { openStorage } from "../db/open.ts";
import {
  type HealthStore,
  MemoryHealthStore,
  SqliteHealthStore,
} from "./health-store.ts";

const T0 = Temporal.Instant.from("2026-12-24T10:00:00.400Z");
const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

/** Both stores must answer the same. */
const stores: [string, () => { store: HealthStore; close(): void }][] = [
  ["memory", () => ({ store: new MemoryHealthStore(), close() {} })],
  ["sqlite", () => {
    const storage = openStorage(":memory:");
    return {
      store: new SqliteHealthStore(storage.ephemeral),
      close: () => storage.close(),
    };
  }],
];

for (const [name, make] of stores) {
  Deno.test(`${name} health store: fingerprints, first window and counts`, () => {
    const { store, close } = make();
    try {
      assertEquals(store.hasFingerprint("b1", "f1"), false);
      store.addFingerprint("b1", "f1");
      store.addFingerprint("b1", "f1");
      store.addFingerprint("b1", "f2");
      assertEquals(store.hasFingerprint("b1", "f1"), true);
      assertEquals(store.hasFingerprint("b2", "f1"), false);
      assertEquals(store.fingerprintCount("b1"), 2);

      assertEquals(store.first("b1"), null);
      store.setFirst("b1", T0);
      // The first report stays the first.
      store.setFirst("b1", T0.add(minutes(5)));
      store.addFirstWindow("b1", 4);
      store.addFirstWindow("b1", 3);
      assertEquals(store.first("b1"), { at: T0, window: 7 });

      // Reports are summed per second and fingerprint.
      store.addEvent("b1", "f1", T0, 2);
      store.addEvent("b1", "f1", T0.add({ milliseconds: 300 }), 3);
      store.addEvent("b1", "f2", T0.add(minutes(30)), 4);
      store.addEvent("b2", "f1", T0, 9);
      const since = (at: Temporal.Instant) =>
        store.eventsSince("b1", at).toSorted((a, b) =>
          a.fingerprint.localeCompare(b.fingerprint)
        );
      assertEquals(since(T0), [
        { fingerprint: "f1", count: 5 },
        { fingerprint: "f2", count: 4 },
      ]);
      assertEquals(since(T0.add(minutes(1))), [
        { fingerprint: "f2", count: 4 },
      ]);
      assertEquals(since(T0.add(minutes(31))), []);

      store.addSessions("b1", T0, 1);
      store.addSessions("b1", T0.add({ milliseconds: 100 }), 1);
      store.addSessions("b1", T0.add(minutes(30)), 1);
      assertEquals(store.sessionsSince("b1", T0), 3);
      assertEquals(store.sessionsSince("b1", T0.add(minutes(1))), 1);
      assertEquals(store.sessionsSince("b2", T0), 0);

      // Old counts go, the first window and the fingerprints stay.
      assertEquals(store.purgeCounts(T0.add(minutes(10))), 3);
      assertEquals(store.sessionsSince("b1", T0), 1);
      assertEquals(since(T0), [{ fingerprint: "f2", count: 4 }]);
      assertEquals(store.first("b1"), { at: T0, window: 7 });
      assertEquals(store.fingerprintCount("b1"), 2);
      // Fingerprints go with a bundle that was first seen long ago.
      assertEquals(store.purgeBundles(T0.subtract(minutes(1))), 0);
      assertEquals(store.purgeBundles(T0.add(minutes(1))), 2);
      assertEquals(store.fingerprintCount("b1"), 0);
      assertEquals(store.first("b1"), { at: T0, window: 7 });
    } finally {
      close();
    }
  });
}
