// What the screens show of the Time Traps of a run (01 §3.6, 03 §5.8). A trap's
// station, rule and placement are public, so every viewer's state has them and
// the value is worked out here from the hider clock, which everyone can read.
// Pure: a state and a time go in, plain view data comes out.
import {
  activeRun,
  exclusionsOf,
  hiderClock,
  type PlayState,
  type RunRecord,
  timeTrapValue,
  withRun,
} from "@jetlag/rules";
import type { OutboxRecord } from "@jetlag/client";
import type { StationState } from "@jetlag/map";
import type { ActiveItem, TimeTrapView, TrapStatus } from "@jetlag/ui";
import { ref } from "../screens.ts";

const ZERO = Temporal.Duration.from({ seconds: 0 });

/** The run's hider clock at `now`, zero before seeking starts. */
function clockOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): Temporal.Duration {
  if (run.seekingStartedAt === null) return ZERO;
  return hiderClock(
    run,
    now,
    withRun(exclusionsOf(state.game), run.exclusions),
  );
}

export interface TrapsModel {
  /** Live traps first, oldest first, then the ones that were triggered. */
  readonly traps: readonly TimeTrapView[];
  readonly live: number;
  /** The live traps by station, for the map. */
  readonly stations: ReadonlyMap<string, TimeTrapView>;
  /** The strip's item, while a trap is live. */
  readonly strip: ActiveItem | undefined;
}

export function deriveTraps(
  state: PlayState,
  now: Temporal.Instant,
  nameOf: (stationId: string) => string | undefined,
): TrapsModel {
  const run = activeRun(state);
  if (run === undefined || run.timeTraps.length === 0) {
    return { traps: [], live: 0, stations: new Map(), strip: undefined };
  }
  const clock = clockOf(state, run, now);
  const all = run.timeTraps.map((trap): TimeTrapView => ({
    id: trap.id,
    station: nameOf(trap.stationId) ?? "",
    value: timeTrapValue(trap, clock),
    step: trap.step,
    interval: trap.interval,
    triggered: trap.triggeredAt !== null,
  }));
  const live = all.filter((trap) => !trap.triggered);
  const stations = new Map<string, TimeTrapView>();
  run.timeTraps.forEach((trap, index) => {
    if (trap.triggeredAt === null) stations.set(trap.stationId, all[index]!);
  });
  return {
    traps: [...live, ...all.filter((trap) => trap.triggered)],
    live: live.length,
    stations,
    strip: live.length === 0 ? undefined : {
      id: "time-traps",
      kind: "timeTraps",
      label: ref("game.trap.title"),
      count: live.length,
    },
  };
}

/** What a trigger on its way is doing, from this device's outbox. */
export function trapStatusOf(records: readonly OutboxRecord[]): TrapStatus {
  const mine = records.filter((r) => r.type === "TriggerTimeTrap");
  const pending = mine.filter((r) =>
    r.status === "queued" || r.status === "sending" || r.status === "courier"
  ).map((r) => r.subject).filter((id): id is string => id !== undefined);
  const last = mine.at(-1);
  if (last?.status !== "rejected") return { pending };
  const rule = last.problem?.params["rule"];
  return {
    pending,
    refused: ref("error.game.rule_violation", {
      rule: typeof rule === "string" ? rule : (last.problem?.code ?? "unknown"),
    }),
  };
}

/** The stations the map marks as trapped. */
export function trapStationStates(
  stations: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, StationState> {
  return new Map([...stations.keys()].map((id) => [id, "timeTrap" as const]));
}
