// `followLocation`: a screen that starts its watch from its own listener must
// start one, whatever the source does. A source that answered from inside
// `watch` once made each start a new one, until the stack ran out, and the
// leaked watches kept the page busy (tab switches took seconds).
import { describe, expect, it } from "vitest";
import {
  followLocation,
  type LocationEvent,
  type LocationSource,
} from "./ask-location.ts";

const FIX: LocationEvent = {
  kind: "fix",
  fix: {
    lat: 1,
    lon: 2,
    accuracyM: 5,
    fixAt: Temporal.Instant.from("2026-12-29T10:00:00Z"),
  },
};

/** A source that answers from inside `watch`, against its contract. */
function eager() {
  let watching = 0;
  let started = 0;
  const source: LocationSource = {
    watch(listener) {
      started++;
      watching++;
      listener(FIX);
      return () => void watching--;
    },
    current: () => Promise.resolve(FIX),
  };
  return { source, watching: () => watching, started: () => started };
}

describe("followLocation", () => {
  it("starts one watch for a caller that starts it from its own listener", async () => {
    const { source, watching, started } = eager();
    let stop: (() => void) | undefined;
    const heard: LocationEvent[] = [];
    const ensure = () => {
      if (stop !== undefined) return;
      stop = followLocation(source, (event) => {
        heard.push(event);
        ensure();
      });
    };
    ensure();
    expect(heard).toEqual([]);
    await Promise.resolve();
    expect(heard).toEqual([FIX]);
    expect(started()).toBe(1);
    stop!();
    expect(watching()).toBe(0);
  });

  it("drops what came early once the watch has ended", async () => {
    const { source } = eager();
    const heard: LocationEvent[] = [];
    followLocation(source, (event) => heard.push(event))();
    await Promise.resolve();
    expect(heard).toEqual([]);
  });

  it("passes later events on at once", () => {
    let emit: ((event: LocationEvent) => void) | undefined;
    const source: LocationSource = {
      watch(listener) {
        emit = listener;
        return () => {};
      },
      current: () => Promise.resolve(FIX),
    };
    const heard: LocationEvent[] = [];
    followLocation(source, (event) => heard.push(event));
    emit!(FIX);
    expect(heard).toEqual([FIX]);
  });
});
