// Another account on the same page (`UnlockStore`): what the last one had
// unlocked is never drawn, kept or shared with the next one, and an answer that
// was asked for the last one is dropped when it arrives.
import { expect, test } from "vitest";
import { gateOf, type UnlockState, UnlockStore } from "./unlocks.ts";

const known = (base: boolean, exp1 = false): UnlockState => ({
  kind: "known",
  unlocks: { base, exp1 },
});

class Disk {
  data = new Map<string, unknown>();
  get(table: string, key: string) {
    return Promise.resolve(this.data.get(`${table}/${key}`) as never);
  }
  commit(
    ops: readonly { op: string; table: string; key: string; value?: unknown }[],
  ) {
    for (const op of ops) {
      if (op.op === "del") this.data.delete(`${op.table}/${op.key}`);
      else this.data.set(`${op.table}/${op.key}`, op.value);
    }
    return Promise.resolve();
  }
}

const grant = (product: "base" | "exp1") => ({
  product,
  source: "challenge" as const,
  grantedAt: "2026-12-01T10:00:00Z",
});

type Who = { kind: "signed_out" } | { kind: "signed_in"; userId: string };

/** A store whose session and whose answers the test moves by hand. */
function switching(disk = new Disk()) {
  let who: Who = { kind: "signed_in", userId: "usr_a" };
  const answers: {
    resolve: (grants: unknown) => void;
    reject: (error: Error) => void;
  }[] = [];
  const store = new UnlockStore({
    api: {
      me: {
        entitlements: {
          list: () =>
            new Promise((resolve, reject) => answers.push({ resolve, reject })),
        },
      },
    } as never,
    auth: { state: () => Promise.resolve(who) },
    durable: disk as never,
  });
  return {
    store,
    disk,
    answers,
    as(next: Who) {
      who = next;
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the grants of an account that left are not drawn, kept or shared with the next one", async () => {
  const s = switching();
  await s.store.prime();
  const reading = s.store.refresh();
  await settle();
  expect(s.answers).toHaveLength(1);

  // Signed out and in as another account while A's read is on the way.
  s.as({ kind: "signed_out" });
  await s.store.session({ kind: "signed_out" });
  s.as({ kind: "signed_in", userId: "usr_b" });
  await s.store.session({ kind: "signed_in", userId: "usr_b" });
  expect(s.store.state()).toEqual({ kind: "unknown" });

  // B reads for itself: it does not wait for, or take, A's read.
  const own = s.store.refresh();
  await settle();
  expect(s.answers).toHaveLength(2);

  // A's answer arrives late, with everything unlocked.
  s.answers[0]!.resolve({ items: [grant("base"), grant("exp1")] });
  await reading;
  expect(s.store.state()).toEqual({ kind: "unknown" });
  expect([...s.disk.data.values()]).toEqual([]);

  s.answers[1]!.resolve({ items: [] });
  await own;
  expect(s.store.state()).toEqual(known(false));
  expect(gateOf("base", s.store.state())).toEqual({
    kind: "locked",
    need: "base",
  });
});

test("a reset leaves nothing to draw: not known, nothing kept, and a read in flight is dropped", async () => {
  const s = switching();
  await s.store.prime();
  const first = s.store.refresh();
  await settle();
  s.answers[0]!.resolve({ items: [grant("base")] });
  await first;
  expect(s.store.state()).toEqual(known(true));
  expect(s.disk.data.size).toBe(1);

  const late = s.store.refresh();
  await settle();
  const forgotten = s.store.reset();
  // At once, before anything else hears that the account changed.
  expect(s.store.state()).toEqual({ kind: "unknown" });
  expect(gateOf("base", s.store.state())).toEqual({ kind: "loading" });
  await forgotten;
  expect(s.disk.data.size).toBe(0);

  s.answers[1]!.resolve({ items: [grant("base"), grant("exp1")] });
  await late;
  expect(s.store.state()).toEqual({ kind: "unknown" });
  expect(s.disk.data.size).toBe(0);
});

test("another account taking the session with no sign-out in between starts from nothing", async () => {
  const s = switching();
  await s.store.prime();
  const reading = s.store.refresh();
  await settle();
  s.answers[0]!.resolve({ items: [grant("base")] });
  await reading;
  expect(s.store.state()).toEqual(known(true));

  s.as({ kind: "signed_in", userId: "usr_b" });
  await s.store.session({ kind: "signed_in", userId: "usr_b" });
  expect(s.store.state()).toEqual({ kind: "unknown" });
  const own = s.store.refresh();
  await settle();
  s.answers[1]!.resolve({ items: [] });
  await own;
  expect(s.store.state()).toEqual(known(false));
});

test("a failed read of the last account does not turn the next one's state into unavailable", async () => {
  const s = switching();
  await s.store.prime();
  const reading = s.store.refresh();
  await settle();
  s.as({ kind: "signed_in", userId: "usr_b" });
  await s.store.session({ kind: "signed_in", userId: "usr_b" });
  s.answers[0]!.reject(new Error("401"));
  await reading;
  expect(s.store.state()).toEqual({ kind: "unknown" });
});

test("a session that ends while the grants are being read leaves a visitor with nothing", async () => {
  const s = switching();
  await s.store.prime();
  const reading = s.store.refresh();
  await settle();
  s.as({ kind: "signed_out" });
  await s.store.session({ kind: "signed_out" });
  s.answers[0]!.resolve({ items: [grant("base")] });
  await reading;
  expect(s.store.state()).toEqual(known(false));
  expect(s.disk.data.size).toBe(0);
});
