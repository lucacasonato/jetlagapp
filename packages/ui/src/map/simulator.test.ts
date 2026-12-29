import { expect, test } from "vitest";
import {
  simulatorAction,
  type SimulatorKeyEvent,
  type SimulatorMode,
} from "./simulator.ts";

const key = (init: Partial<SimulatorKeyEvent>): SimulatorKeyEvent => ({
  code: "",
  key: "",
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...init,
});
const altL = key({ code: "KeyL", key: "¬", altKey: true });
const stop = key({ code: "KeyL", key: "Ò", altKey: true, shiftKey: true });
const escape = key({ code: "Escape", key: "Escape" });

test("Alt/Option+L arms, and cancels when armed", () => {
  expect(simulatorAction(altL, "off")).toBe("arm");
  expect(simulatorAction(altL, "on")).toBe("arm");
  expect(simulatorAction(altL, "armed")).toBe("cancel");
});

test("the key is the physical L, whatever character Option types", () => {
  expect(simulatorAction(key({ code: "KeyL", key: "l", altKey: true }), "off"))
    .toBe("arm");
  expect(simulatorAction(key({ code: "KeyK", key: "l", altKey: true }), "off"))
    .toBeUndefined();
});

test("Shift+Alt/Option+L goes back to the real position", () => {
  expect(simulatorAction(stop, "on")).toBe("stop");
  expect(simulatorAction(stop, "armed")).toBe("stop");
  // Nothing to stop.
  expect(simulatorAction(stop, "off")).toBeUndefined();
});

test("Escape cancels only while armed", () => {
  const modes: SimulatorMode[] = ["off", "armed", "on"];
  expect(modes.map((mode) => simulatorAction(escape, mode))).toEqual([
    undefined,
    "cancel",
    undefined,
  ]);
});

test("L without Alt, or with Ctrl or Cmd, is left to the browser", () => {
  expect(simulatorAction(key({ code: "KeyL", key: "l" }), "off"))
    .toBeUndefined();
  expect(simulatorAction({ ...altL, ctrlKey: true }, "off")).toBeUndefined();
  expect(simulatorAction({ ...altL, metaKey: true }, "off")).toBeUndefined();
});

test("a held key does not toggle again", () => {
  expect(simulatorAction({ ...altL, repeat: true }, "off")).toBeUndefined();
});
