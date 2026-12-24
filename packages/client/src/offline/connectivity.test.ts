import { describe, expect, test } from "vitest";
import { ManualTime, seconds, T0 } from "../testing.ts";
import { Connectivity, type SyncState } from "./connectivity.ts";

function rig() {
  const time = new ManualTime();
  const c = new Connectivity({ local: time, timers: time });
  const seen: SyncState["kind"][] = [];
  c.onChange((s) => seen.push(s.kind));
  return { time, c, seen };
}

describe("connectivity", () => {
  test("starts reconnecting, and is offline after 30 s without contact", () => {
    const { time, c, seen } = rig();
    expect(c.state().kind).toBe("reconnecting");
    expect(c.canReach()).toBe(true);
    time.advance(seconds(29));
    expect(c.state().kind).toBe("reconnecting");
    time.advance(seconds(2));
    expect(c.state()).toEqual({ kind: "offline", since: T0 });
    expect(c.canReach()).toBe(false);
    expect(seen).toEqual(["offline"]);
  });

  test("a live socket is live; losing it starts the 30 s again", () => {
    const { time, c } = rig();
    c.setRealtime({ kind: "live" });
    expect(c.state()).toEqual({ kind: "live" });
    time.advance(seconds(100));
    c.setRealtime({ kind: "waiting", retryAt: T0, attempt: 1 });
    expect(c.state().kind).toBe("reconnecting");
    time.advance(seconds(31));
    expect(c.state()).toMatchObject({
      kind: "offline",
      since: T0.add(seconds(100)),
      lastContact: T0,
    });
  });

  test("HTTP contact keeps a socketless client reachable", () => {
    const { time, c } = rig();
    time.advance(seconds(20));
    c.noteContact();
    time.advance(seconds(20));
    expect(c.canReach()).toBe(true);
    time.advance(seconds(11));
    expect(c.canReach()).toBe(false);
  });

  test("the OS network flag decides at once", () => {
    const { c } = rig();
    c.setRealtime({ kind: "live" });
    c.setNetwork(false);
    expect(c.state().kind).toBe("offline");
    expect(c.networkOn()).toBe(false);
    c.setNetwork(true);
    expect(c.state().kind).toBe("live");
  });

  test("a request without an answer is offline until something answers", () => {
    const { c } = rig();
    c.setRealtime({ kind: "live" });
    c.noteNoAnswer();
    expect(c.canReach()).toBe(false);
    c.noteContact();
    expect(c.state().kind).toBe("live");
  });

  test("catch-up shows while the socket is live and behind", () => {
    const { c } = rig();
    c.setRealtime({ kind: "live" });
    c.setCatchingUp(true);
    expect(c.state()).toEqual({ kind: "catching_up" });
    c.setCatchingUp(false);
    expect(c.state()).toEqual({ kind: "live" });
  });

  test("a deploy is server_unavailable, not offline", () => {
    const { c } = rig();
    const expectedBack = T0.add(seconds(20));
    c.setRealtime({ kind: "unavailable", expectedBack });
    expect(c.state()).toEqual({ kind: "server_unavailable", expectedBack });
    expect(c.canReach()).toBe(true);
  });
});
