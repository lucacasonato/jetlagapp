import { afterEach, expect, test, vi } from "vitest";

// The layer stack needs a DOM, so the tests stand in for it.
const layer = vi.hoisted(() => ({
  onEscape: undefined as (() => void) | undefined,
  listeners: new Set<() => void>(),
  /** Opens or closes a layer, like `pushLayer` and its remover. */
  set(onEscape: (() => void) | undefined) {
    layer.onEscape = onEscape;
    for (const listener of layer.listeners) listener();
  },
}));
vi.mock("../overlays/layers.ts", () => ({
  dismissTopLayer: () => {
    if (layer.onEscape === undefined) return false;
    layer.onEscape();
    return true;
  },
  hasDismissibleLayer: () => layer.onEscape !== undefined,
  onLayersChange: (listener: () => void) => {
    layer.listeners.add(listener);
    return () => layer.listeners.delete(listener);
  },
}));

import {
  backCancel,
  backCommit,
  backProgress,
  handleBack,
  refreshBackWanted,
  registerBackHandler,
  registerPredictiveTarget,
  runBackHandlers,
  subscribeBackWanted,
  wantsBack,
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

test("wantsBack follows handlers, their wants and open layers", () => {
  const seen: boolean[] = [];
  cleanups.push(subscribeBackWanted((wanted) => seen.push(wanted)));
  expect(wantsBack()).toBe(false);
  expect(seen).toEqual([false]);

  let wants = false;
  cleanups.push(registerBackHandler(() => "handled", () => wants));
  expect(seen).toEqual([false]);
  wants = true;
  refreshBackWanted();
  expect(seen).toEqual([false, true]);
  wants = false;
  refreshBackWanted();
  expect(seen).toEqual([false, true, false]);

  layer.set(() => {});
  expect(wantsBack()).toBe(true);
  expect(seen).toEqual([false, true, false, true]);
  layer.set(undefined);
  expect(seen).toEqual([false, true, false, true, false]);
  expect(layer.listeners.size).toBe(1);
});

test("a fallback handler is asked last, whichever mounted last", () => {
  const calls: string[] = [];
  // A tab bar mounts after the screens it holds, and still comes last.
  cleanups.push(registerBackHandler(() => {
    calls.push("screen");
    return "default";
  }));
  cleanups.push(registerBackHandler(
    () => {
      calls.push("tabs");
      return "handled";
    },
    () => true,
    { fallback: true },
  ));
  cleanups.push(registerBackHandler(() => {
    calls.push("form");
    return "default";
  }));
  expect(runBackHandlers()).toBe("handled");
  expect(calls).toEqual(["form", "screen", "tabs"]);

  calls.length = 0;
  cleanups.push(registerBackHandler(() => {
    calls.push("sheet-form");
    return "handled";
  }));
  expect(runBackHandlers()).toBe("handled");
  expect(calls).toEqual(["sheet-form"]);
});

test("a fallback that does not want back does not make the shell send it", () => {
  const seen: boolean[] = [];
  cleanups.push(subscribeBackWanted((wanted) => seen.push(wanted)));
  let selected = "map";
  cleanups.push(
    registerBackHandler(() => "handled", () => selected !== "map", {
      fallback: true,
    }),
  );
  expect(wantsBack()).toBe(false);
  expect(seen).toEqual([false]);
  selected = "feed";
  refreshBackWanted();
  expect(seen).toEqual([false, true]);
});
