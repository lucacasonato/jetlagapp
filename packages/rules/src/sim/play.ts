// Plays one random game from a seed, checking invariants after every step.
import { hours, minutes, seconds, ZERO } from "@jetlag/time";
import type { PlayEvent, PlayState } from "../run/state.ts";
import { generate } from "./generate.ts";
import { Checker } from "./invariants.ts";
import {
  createWorld,
  moveConstraints,
  type World,
  type WorldOptions,
} from "./world.ts";

export interface PlayOptions extends WorldOptions {
  /** Intents and clock moves together. Default 2500. */
  maxSteps?: number;
}

export interface GameReport {
  seed: number;
  steps: number;
  /** The game reached `completed` or `abandoned` by itself. */
  ended: boolean;
  events: readonly PlayEvent[];
  state: PlayState;
  violations: readonly string[];
  /** Accepted and rejected intents by generator name. */
  accepted: Readonly<Record<string, number>>;
  rejected: Readonly<Record<string, number>>;
  /** Event counts by type. */
  eventTypes: Readonly<Record<string, number>>;
  /** Curses cast, by card def id. */
  casts: Readonly<Record<string, number>>;
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function clockMove(w: World): Temporal.Duration {
  const r = w.rnd;
  return r.weighted(
    [
      [seconds(r.range(1, 59)), 6],
      [minutes(r.range(1, 12)), 5],
      [minutes(r.range(13, 90)), 2],
      [hours(r.range(2, 8)), 0.4],
    ] as const,
  );
}

export function playGame(seed: number, options: PlayOptions = {}): GameReport {
  const w = createWorld(seed, options);
  const checker = new Checker(w);
  const maxSteps = options.maxSteps ?? 2500;
  const accepted: Record<string, number> = {};
  const rejected: Record<string, number> = {};
  let steps = 0;
  let runKey = "";
  let pressure = 0;

  const guard = (what: string, f: () => void): boolean => {
    try {
      f();
      return true;
    } catch (e) {
      checker.violations.push(
        `step ${steps}: ${what} threw ${(e as Error).stack ?? String(e)}`,
      );
      return false;
    }
  };

  while (steps < maxSteps && checker.violations.length === 0) {
    const state = w.sim.state;
    if (
      state.game.status === "completed" || state.game.status === "abandoned"
    ) {
      break;
    }
    steps++;
    const key = `${state.runs.length}:${state.runs.at(-1)?.phase ?? ""}`;
    if (key !== runKey) {
      runKey = key;
      pressure = Math.max(0, pressure - 10);
    }
    pressure++;

    const before = w.sim.events.length;
    if (state.game.status !== "lobby" && w.rnd.chance(0.3)) {
      const ok = guard("advance", () => w.sim.advance(clockMove(w)));
      if (!ok) break;
    } else {
      const g = generate(w, pressure);
      if (g === null) {
        w.sim.advance(minutes(1));
      } else {
        let ok = true;
        const alive = guard(g.name, () => {
          const r = w.sim.submit(g.pick.intent, g.pick.actor);
          ok = r.ok;
          if (!r.ok) bump(rejected, `${g.name}:${r.error.code}`);
          // The scheduler fires what is due right after the step.
          else w.sim.advance(ZERO);
        });
        if (!alive) break;
        if (ok) {
          bump(accepted, g.name);
          if (g.pick.mustReject === true) {
            checker.violations.push(
              `step ${steps}: ${g.name} (system-only) was accepted from a member`,
            );
          }
        }
      }
    }
    if (w.rnd.chance(0.05)) {
      // The server's view of the ports moves on.
      w.geo.transit = {
        onMovingTransit: w.rnd.chance(0.4),
        routePattern: w.rnd.chance(0.6) ? "route-1" : null,
      };
      moveConstraints(w);
    }
    checker.afterStep(w.sim.events.slice(before));
  }

  const status = w.sim.state.game.status;
  const ended = status === "completed" || status === "abandoned";
  if (ended && checker.violations.length === 0) checker.finish();
  const eventTypes: Record<string, number> = {};
  const casts: Record<string, number> = {};
  for (const e of w.sim.events) {
    bump(eventTypes, e.type);
    if (e.type === "CurseCast") bump(casts, e.payload.defId);
  }
  return {
    seed,
    steps,
    ended,
    events: w.sim.events,
    state: w.sim.state,
    violations: checker.violations,
    accepted,
    rejected,
    eventTypes,
    casts,
  };
}
