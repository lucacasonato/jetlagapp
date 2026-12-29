import { loadTemporal } from "@jetlag/time";
import { expect, test } from "vitest";
import { mapStatusOf } from "./map-status.ts";

await loadTemporal();

const at = Temporal.Instant.from("2026-06-01T10:00:00Z");
const timer = { deadline: at.add({ minutes: 30 }), startedAt: at };
const clock = {
  state: "running" as const,
  elapsed: Temporal.Duration.from({ minutes: 5 }),
};

function game(
  run: Record<string, unknown> | undefined,
  end?: Record<string, unknown>,
  role = "seeker",
) {
  return {
    model: {
      status: "in_progress",
      role,
      run: run === undefined
        ? undefined
        : { phase: "seeking", stationOpen: false, clock, ...run },
    },
    end,
  } as unknown as Parameters<typeof mapStatusOf>[0];
}

test("no run, no chip", () => {
  expect(mapStatusOf(game(undefined), undefined)).toBeUndefined();
});

test("outside the zone comes first", () => {
  expect(mapStatusOf(game({ phase: "seeking" }), 250)).toEqual({
    kind: "outside",
    metres: 250,
  });
});

test("each phase shows its own timer or state", () => {
  expect(
    mapStatusOf(game({ phase: "planning" }, undefined, "hider"), undefined),
  )
    .toEqual({ kind: "planning", hider: true });
  expect(
    mapStatusOf(game({ phase: "hiding_period", hiding: timer }), undefined),
  )
    .toEqual({ kind: "hiding", timer });
  expect(mapStatusOf(game({ move: { timer } }), undefined)).toEqual({
    kind: "move",
    timer,
  });
  expect(mapStatusOf(game({}), undefined)).toEqual({ kind: "clock", clock });
  expect(
    mapStatusOf(
      game({}, { endGameStarted: true, claim: undefined, settling: false }),
      undefined,
    ),
  ).toEqual({ kind: "ending" });
});
