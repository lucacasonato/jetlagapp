import type { OutboxEvent, OutboxRecord } from "@jetlag/client";
import { expect, test, vi } from "vitest";
import { hapticsFor, playOutcomes } from "./haptics.ts";

function bridge(capabilities: string[]) {
  return {
    capabilities: new Set(capabilities),
    haptics: { impact: vi.fn(), notify: vi.fn(), selection: vi.fn() },
  };
}

test("the shell's generators play in the shells and nowhere else", () => {
  const native = bridge(["haptics.v1"]);
  const haptics = hapticsFor(native, true);
  haptics.impact("light");
  haptics.notify("success");
  haptics.selection();
  haptics.impact("rigid", 0.3);
  expect(native.haptics.impact).toHaveBeenCalledWith("light");
  expect(native.haptics.impact).toHaveBeenCalledWith("rigid", 0.3);
  expect(native.haptics.notify).toHaveBeenCalledWith("success");
  expect(native.haptics.selection).toHaveBeenCalledOnce();

  // A phone browser can vibrate, but that is not the system's feedback.
  const web = bridge(["haptics.v1"]);
  hapticsFor(web, false).selection();
  expect(web.haptics.selection).not.toHaveBeenCalled();
  const old = bridge([]);
  hapticsFor(old, true).selection();
  expect(old.haptics.selection).not.toHaveBeenCalled();
});

test("outcomes play a success for what the player waits on, an error for refusals", () => {
  let emit: (event: OutboxEvent) => void = () => {};
  const stop = vi.fn();
  const outbox = {
    onEvent(listener: (event: OutboxEvent) => void) {
      emit = listener;
      return stop;
    },
  };
  const notify = vi.fn();
  expect(playOutcomes(outbox, { notify })).toBe(stop);
  const record = (type: string) => ({ type }) as OutboxRecord;
  emit({ kind: "delivered", record: record("SendAnswer"), late: false });
  emit({ kind: "delivered", record: record("CastCurse"), late: false });
  emit({ kind: "delivered", record: record("ConfirmFound"), late: false });
  emit({ kind: "delivered", record: record("PostMessage"), late: false });
  expect(notify.mock.calls).toEqual([["success"], ["success"], ["success"]]);
  emit({ kind: "rejected", record: record("AskQuestion") });
  expect(notify).toHaveBeenLastCalledWith("error");
  emit({ kind: "rejected", record: record("MarkChannelRead") });
  emit({ kind: "flushed", delivered: 1, rejected: 0 });
  expect(notify).toHaveBeenCalledTimes(4);
});
