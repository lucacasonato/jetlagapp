import { expect, test } from "vitest";
import { chapterItems } from "./rules.ts";
import { gateOf, type UnlockState, UnlockStore } from "./unlocks.ts";

const known = (base: boolean, exp1 = false): UnlockState => ({
  kind: "known",
  unlocks: { base, exp1 },
});

test("a lock is drawn only from a known state that lacks the product", () => {
  expect(gateOf("base", known(false))).toEqual({
    kind: "locked",
    need: "base",
  });
  expect(gateOf("exp1", known(true, false))).toEqual({
    kind: "locked",
    need: "exp1",
  });
  expect(gateOf("base", known(true)).kind).toBe("open");
  expect(gateOf("exp1", known(true, true)).kind).toBe("open");
  // What is open to everyone is open whatever is known.
  expect(gateOf(undefined, { kind: "unknown" }).kind).toBe("open");
  expect(gateOf(undefined, { kind: "unavailable" }).kind).toBe("open");
});

test("not known yet is loading, not readable and not kept is offline: never a lock, never open", () => {
  expect(gateOf("base", { kind: "unknown" })).toEqual({ kind: "loading" });
  expect(gateOf("base", { kind: "unavailable" })).toEqual({ kind: "offline" });
  expect(gateOf("exp1", { kind: "unavailable" })).toEqual({ kind: "offline" });
});

test("no chapter is marked while the unlocks are not known", () => {
  expect(chapterItems(undefined).every((item) => item.locked === undefined))
    .toBe(true);
});

// -- the store ---------------------------------------------------------------

type Auth = ConstructorParameters<typeof UnlockStore>[0]["auth"];

class Disk {
  data = new Map<string, unknown>();
  failWrites = false;
  get(table: string, key: string) {
    return Promise.resolve(this.data.get(`${table}/${key}`) as never);
  }
  commit(
    ops: readonly { op: string; table: string; key: string; value?: unknown }[],
  ) {
    if (this.failWrites) return Promise.reject(new Error("full"));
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

function setup(options: {
  user?: string | null;
  grants?: (() => Promise<unknown>) | undefined;
  disk?: Disk;
} = {}) {
  const disk = options.disk ?? new Disk();
  const user = options.user === undefined ? "usr_a" : options.user;
  const auth: Auth = {
    state: () =>
      Promise.resolve(
        user === null
          ? { kind: "signed_out" as const }
          : { kind: "signed_in" as const, userId: user },
      ),
  };
  const calls = { n: 0 };
  const store = new UnlockStore({
    api: {
      me: {
        entitlements: {
          list: () => {
            calls.n += 1;
            return (options.grants ??
              (() => Promise.reject(new Error("off"))))();
          },
        },
      },
    } as never,
    auth,
    durable: disk as never,
  });
  return { store, disk, calls };
}

test("a signed-out visitor has nothing unlocked, known at once and without a request", async () => {
  const { store, calls } = setup({ user: null });
  await store.prime();
  expect(store.state()).toEqual(known(false));
  expect(calls.n).toBe(0);
});

test("a signed-in account with nothing kept is unknown until the api answers", async () => {
  const { store, calls } = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await store.prime();
  expect(store.state()).toEqual({ kind: "unknown" });
  expect(calls.n).toBe(0);
  await store.refresh();
  expect(store.state()).toEqual(known(true));
});

test("the grants are kept with their source and date, and read back at boot before any request", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base"), grant("exp1")] }),
  });
  await first.store.prime();
  await first.store.refresh();
  const kept = [...first.disk.data.values()][0] as {
    user: string;
    grants: unknown[];
  };
  expect(kept.user).toBe("usr_a");
  expect(kept.grants).toEqual([grant("base"), grant("exp1")]);

  // A new page load, offline: the kept grants are there before any request.
  const second = setup({ disk: first.disk });
  await second.store.prime();
  expect(second.store.state()).toEqual(known(true, true));
  expect(second.calls.n).toBe(0);
});

test("offline, the kept grants stand for as long as it lasts", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();

  const offline = setup({ disk: first.disk });
  await offline.store.prime();
  for (let i = 0; i < 3; i++) {
    await offline.store.refresh();
    expect(offline.store.state()).toEqual(known(true));
  }
  expect(offline.calls.n).toBe(3);
});

test("a revoked grant shows on the next successful read", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();

  const next = setup({
    disk: first.disk,
    grants: () => Promise.resolve({ items: [] }),
  });
  await next.store.prime();
  expect(next.store.state()).toEqual(known(true));
  await next.store.refresh();
  expect(next.store.state()).toEqual(known(false));
});

test("nothing kept and the api unreachable is unavailable, not a lock and not open", async () => {
  const { store } = setup();
  await store.prime();
  await store.refresh();
  expect(store.state()).toEqual({ kind: "unavailable" });
  expect(gateOf("base", store.state())).toEqual({ kind: "offline" });
});

test("what another account kept is not used", async () => {
  const first = setup({
    user: "usr_a",
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();

  const other = setup({ user: "usr_b", disk: first.disk });
  await other.store.prime();
  expect(other.store.state()).toEqual({ kind: "unknown" });
});

test("signing out forgets the account's grants, and a token refresh keeps them", async () => {
  const { store } = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await store.prime();
  await store.refresh();
  await store.session({ kind: "signed_in", userId: "usr_a" });
  expect(store.state()).toEqual(known(true));
  await store.session({ kind: "signed_out" });
  expect(store.state()).toEqual(known(false));
});

test("a failed write to the device does not lose the answer", async () => {
  const disk = new Disk();
  disk.failWrites = true;
  const { store } = setup({
    disk,
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await store.prime();
  await store.refresh();
  expect(store.state()).toEqual(known(true));
});

test("listeners hear of a change once", async () => {
  const { store } = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  let heard = 0;
  store.onChange(() => (heard += 1));
  await store.prime();
  await store.refresh();
  await store.refresh();
  expect(heard).toBe(1);
});

test("a signed-out boot that could not reach the api uses what the device kept", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();

  // Offline reload on the web: the cookie cannot be traded, so no session.
  const offline = setup({ user: null, disk: first.disk });
  await offline.store.prime({ unreachable: true });
  expect(offline.store.state()).toEqual(known(true));
  await offline.store.refresh();
  expect(offline.store.state()).toEqual(known(true));
  expect(offline.calls.n).toBe(0);
});

test("a signed-out boot that could not reach the api, with nothing kept, is not a visitor and not unlocked", async () => {
  const { store } = setup({ user: null });
  await store.prime({ unreachable: true });
  expect(store.state()).toEqual({ kind: "unavailable" });
  expect(gateOf("base", store.state())).toEqual({ kind: "offline" });
  await store.refresh();
  expect(store.state()).toEqual({ kind: "unavailable" });
});

test("a signed-out boot that the api answered is a visitor, whatever the device kept", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();
  const visitor = setup({ user: null, disk: first.disk });
  await visitor.store.prime();
  expect(visitor.store.state()).toEqual(known(false));
});

test("signing out deletes the kept grants", async () => {
  const first = setup({
    grants: () => Promise.resolve({ items: [grant("base")] }),
  });
  await first.store.prime();
  await first.store.refresh();
  await first.store.session({ kind: "signed_out" });
  expect(first.disk.data.size).toBe(0);
});
