import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createToasts, toastMilliseconds } from "./toasts.ts";

const msg = { key: "x" };
const action = { label: { key: "y" } };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("a toast leaves after four seconds", () => {
  const toasts = createToasts();
  toasts.show({ msg });
  expect(toasts.items).toHaveLength(1);
  vi.advanceTimersByTime(3999);
  expect(toasts.items).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(toasts.items).toHaveLength(0);
});

test("a toast with an action stays at least six seconds", () => {
  const toasts = createToasts();
  toasts.show({
    msg,
    action,
    duration: Temporal.Duration.from({ seconds: 2 }),
  });
  vi.advanceTimersByTime(5999);
  expect(toasts.items).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(toasts.items).toHaveLength(0);
  expect(toastMilliseconds({ msg, action })).toBe(6000);
  expect(
    toastMilliseconds({
      msg,
      action,
      duration: Temporal.Duration.from({ seconds: 10 }),
    }),
  ).toBe(10_000);
});

test("holding stops the timer and releasing restarts it in full", () => {
  const toasts = createToasts();
  const id = toasts.show({ msg });
  vi.advanceTimersByTime(3000);
  toasts.hold(id);
  vi.advanceTimersByTime(60_000);
  expect(toasts.items).toHaveLength(1);
  toasts.release(id);
  vi.advanceTimersByTime(3999);
  expect(toasts.items).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(toasts.items).toHaveLength(0);
});

test("more than the limit drops the oldest", () => {
  const toasts = createToasts({ maxVisible: 2 });
  const first = toasts.show({ msg });
  const second = toasts.show({ msg });
  const third = toasts.show({ msg });
  expect(toasts.items.map((t) => t.id)).toEqual([second, third]);
  expect(toasts.items.map((t) => t.id)).not.toContain(first);
});

test("dismiss and subscribers", () => {
  const toasts = createToasts();
  const seen: number[] = [];
  const off = toasts.subscribe(() => seen.push(toasts.items.length));
  const id = toasts.show({ msg, tone: "danger" });
  toasts.dismiss(id);
  toasts.dismiss(id);
  off();
  toasts.show({ msg });
  expect(seen).toEqual([1, 0]);
});
