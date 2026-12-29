import { expect, test, vi } from "vitest";
import { UserScope } from "./user-scope.ts";

test("leaving an account runs every reset, last registered first, before observe returns", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const order: string[] = [];
  scope.register("one", () => void order.push("one"));
  scope.register("two", () => void order.push("two"));
  scope.register("three", () => void order.push("three"));
  expect(scope.names()).toEqual(["one", "two", "three"]);

  const change = scope.observe("usr_b");
  expect(order).toEqual(["three", "two", "one"]);
  expect(change).toEqual({ from: "usr_a", to: "usr_b", epoch: 1 });
  expect(scope.identity()).toBe("usr_b");
});

test("signing out is leaving: the next identity is nobody", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const reset = vi.fn();
  scope.register("piece", reset);
  expect(scope.observe(null)).toEqual({ from: "usr_a", to: null, epoch: 1 });
  expect(reset).toHaveBeenCalledTimes(1);
  expect(scope.identity()).toBeNull();
});

test("the same account again, a token refresh, resets nothing", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const reset = vi.fn();
  scope.register("piece", reset);
  expect(scope.observe("usr_a")).toBeUndefined();
  expect(reset).not.toHaveBeenCalled();
  expect(scope.epoch()).toBe(0);
});

test("a first sign-in has nothing to let go of", () => {
  const scope = new UserScope();
  const reset = vi.fn();
  scope.register("piece", reset);
  expect(scope.observe("usr_a")).toBeUndefined();
  expect(reset).not.toHaveBeenCalled();
  expect(scope.identity()).toBe("usr_a");
  // The account it left later is that one.
  expect(scope.observe(null)?.from).toBe("usr_a");
  expect(reset).toHaveBeenCalledTimes(1);
});

test("signing out and in as another account resets once, on the way out", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const reset = vi.fn();
  scope.register("piece", reset);
  scope.observe(null);
  scope.observe("usr_b");
  expect(reset).toHaveBeenCalledTimes(1);
  scope.observe(null);
  expect(reset).toHaveBeenCalledTimes(2);
});

test("a reset that throws or rejects is reported and the others still run", async () => {
  const report = vi.fn();
  const scope = new UserScope({ identity: "usr_a", report });
  const ran: string[] = [];
  scope.register("first", () => void ran.push("first"));
  scope.register("throws", () => {
    throw new Error("sync");
  });
  scope.register("rejects", () => Promise.reject(new Error("async")));
  scope.register("last", () => void ran.push("last"));

  scope.observe("usr_b");
  await scope.settled();
  expect(ran).toEqual(["last", "first"]);
  expect(report).toHaveBeenCalledTimes(2);
  expect(report.mock.calls.map(([, name]) => name).sort()).toEqual([
    "rejects",
    "throws",
  ]);
});

test("settled waits for the resets that take time, and not for ones that start later", async () => {
  const scope = new UserScope({ identity: "usr_a" });
  const gates: (() => void)[] = [];
  const done: string[] = [];
  scope.register("slow", () =>
    new Promise<void>((resolve) =>
      gates.push(() => {
        done.push("slow");
        resolve();
      })
    ));

  scope.observe("usr_b");
  let settled = false;
  const waiting = scope.settled().then(() => (settled = true));
  await Promise.resolve();
  expect(settled).toBe(false);

  // Another switch while waiting: this wait is for the first one only.
  scope.observe("usr_c");
  gates[0]!();
  await waiting;
  expect(done).toEqual(["slow"]);
  expect(settled).toBe(true);
  // The second one is still running.
  let second = false;
  void scope.settled().then(() => (second = true));
  await Promise.resolve();
  expect(second).toBe(false);
  gates[1]!();
  await scope.settled();
  expect(done).toEqual(["slow", "slow"]);
});

test("work that began before a switch is stale after it", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const epoch = scope.epoch();
  expect(scope.isCurrent(epoch)).toBe(true);
  scope.observe(null);
  expect(scope.isCurrent(epoch)).toBe(false);
  expect(scope.isCurrent(scope.epoch())).toBe(true);
});

test("a listener hears of the switch after the resets, and a failing one is reported", () => {
  const report = vi.fn();
  const scope = new UserScope({ identity: "usr_a", report });
  const order: string[] = [];
  scope.register("piece", () => void order.push("reset"));
  scope.onSwitch(() => {
    throw new Error("listener");
  });
  const stop = scope.onSwitch((change) =>
    void order.push(`switch ${change.to}`)
  );
  scope.observe("usr_b");
  expect(order).toEqual(["reset", "switch usr_b"]);
  expect(report).toHaveBeenCalledTimes(1);
  stop();
  scope.observe("usr_c");
  expect(order).toEqual(["reset", "switch usr_b", "reset"]);
});

test("a name is registered once, and the unregister takes the piece out", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const reset = vi.fn();
  const stop = scope.register("piece", reset);
  expect(() => scope.register("piece", reset)).toThrow(/twice/);
  stop();
  expect(scope.names()).toEqual([]);
  scope.observe("usr_b");
  expect(reset).not.toHaveBeenCalled();
  // The name is free again.
  scope.register("piece", reset);
});

test("a reset is told who left and who took over", () => {
  const scope = new UserScope({ identity: "usr_a" });
  const heard: unknown[] = [];
  scope.register("piece", (change) => void heard.push(change));
  scope.observe(null);
  scope.observe("usr_b");
  scope.observe("usr_c");
  expect(heard).toEqual([
    { from: "usr_a", to: null, epoch: 1 },
    { from: "usr_b", to: "usr_c", epoch: 2 },
  ]);
});
