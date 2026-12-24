import { afterEach, expect, test, vi } from "vitest";

// The layer stack needs a DOM, so the tests stand in for it.
const layer = vi.hoisted(() => ({
  onEscape: undefined as (() => void) | undefined,
}));
vi.mock("../overlays/layers.ts", () => ({
  dismissTopLayer: () => {
    if (layer.onEscape === undefined) return false;
    layer.onEscape();
    return true;
  },
  hasDismissibleLayer: () => layer.onEscape !== undefined,
}));

import {
  backCancel,
  backCommit,
  backProgress,
  handleBack,
  registerBackHandler,
  registerPredictiveTarget,
  runBackHandlers,
} from "./back.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  layer.onEscape = undefined;
});

test("nothing registered: the system default", () => {
  expect(handleBack()).toBe("default");
});

test("the most recent handler is asked first and can veto the ones below", () => {
  const calls: string[] = [];
  cleanups.push(registerBackHandler(() => {
    calls.push("screen");
    return "handled";
  }));
  cleanups.push(registerBackHandler(() => {
    calls.push("form");
    return "handled";
  }));
  expect(runBackHandlers()).toBe("handled");
  expect(calls).toEqual(["form"]);
});

test("a handler that answers default passes the request down", () => {
  const calls: string[] = [];
  cleanups.push(registerBackHandler(() => {
    calls.push("screen");
    return "handled";
  }));
  cleanups.push(registerBackHandler(() => {
    calls.push("form");
    return "default";
  }));
  expect(handleBack()).toBe("handled");
  expect(calls).toEqual(["form", "screen"]);
});

test("a removed handler is not asked", () => {
  const remove = registerBackHandler(() => "handled");
  remove();
  expect(handleBack()).toBe("default");
});

test("an open layer takes the request before any handler", () => {
  let closed = 0;
  let asked = 0;
  cleanups.push(registerBackHandler(() => {
    asked += 1;
    return "handled";
  }));
  layer.onEscape = () => {
    closed += 1;
  };
  expect(handleBack()).toBe("handled");
  expect(closed).toBe(1);
  expect(asked).toBe(0);
});

test("predictive back goes to the top target, and a layer wins", () => {
  const events: string[] = [];
  cleanups.push(registerPredictiveTarget({
    progress: (p, edge) => events.push(`progress ${p} ${edge}`),
    commit: () => {
      events.push("commit");
      return "handled";
    },
    cancel: () => events.push("cancel"),
  }));
  backProgress(2, "left");
  backCancel();
  expect(backCommit()).toBe("handled");
  expect(events).toEqual(["progress 1 left", "cancel", "commit"]);

  events.length = 0;
  layer.onEscape = () => {
    events.push("layer");
  };
  backProgress(0.5, "right");
  expect(backCommit()).toBe("handled");
  expect(events).toEqual(["cancel", "layer"]);
});
