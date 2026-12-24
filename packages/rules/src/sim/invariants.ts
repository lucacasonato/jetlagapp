// Invariants the simulator checks after every step (and a few at the end).
// A violation is a string; the runner collects them with the seed and step.
import { type GameEvent, gameVisibility } from "../events.ts";
import { refold } from "../corrections/refold.ts";
import { deckVisibility, handLimit, handOverflow } from "../deck/state.ts";
import { clockStateOf } from "../game/state.ts";
import type { Id } from "../harness.ts";
import { runHiderClock } from "../run/machine.ts";
import {
  currentRun,
  isFinal,
  type PlayEvent,
  type PlayState,
  type RunPhase,
  type RunRecord,
} from "../run/state.ts";
import { NO_REVEALS, type RevealState, type Viewer } from "../visibility.ts";
import { hiderPoint } from "./generate.ts";
import type { World } from "./world.ts";

const cmp = Temporal.Instant.compare;

const NEXT_PHASES: Readonly<Record<RunPhase, readonly RunPhase[]>> = {
  planning: ["planning", "hiding_period", "aborted"],
  hiding_period: ["hiding_period", "seeking", "aborted"],
  seeking: ["seeking", "found_pending", "settlement", "aborted"],
  found_pending: ["found_pending", "seeking", "settlement", "aborted"],
  settlement: ["settlement", "scored"],
  scored: ["scored"],
  aborted: ["aborted"],
};

/** Allowed while the game clock is stopped. Everything else must wait. */
/** One step can fire several ticks, so any later phase is reachable. */
function reachable(
  from: RunPhase,
  to: RunPhase,
  seen = new Set<RunPhase>(),
): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return NEXT_PHASES[from].some((n) => reachable(n, to, seen));
}

const STOPPED_OK: ReadonlySet<string> = new Set([
  "hard_out",
  "game_day_end",
  "game_day_start_check",
  "score_finalize",
]);

const SEEKER_VIEWERS: readonly Viewer[] = [
  { class: "seeker_side" },
  { class: "spectator" },
];

export class Checker {
  readonly violations: string[] = [];
  #lastSeq = 0;
  #lastAt: Temporal.Instant | null = null;
  #phases = new Map<string, RunPhase>();
  #clocks = new Map<string, Temporal.Duration>();
  readonly #revealed = new Set<Id<"Run">>();
  #gameEnded = false;
  /** Per run: strings that must not reach a seeker view before the reveal. */
  readonly #secrets = new Map<string, Set<string>>();
  readonly #publicStations = new Map<string, Set<string>>();
  #step = 0;

  readonly w: World;

  constructor(w: World) {
    this.w = w;
  }

  #fail(what: string): void {
    if (this.violations.length < 20) {
      this.violations.push(`step ${this.#step}: ${what}`);
    }
  }

  afterStep(newEvents: readonly PlayEvent[]): void {
    this.#step++;
    const { w } = this;
    const state = w.sim.state;
    const now = w.clock.now();
    this.#events(newEvents, state);
    this.#runs(state, newEvents, now);
    this.#deadlines(state, now);
  }

  #events(events: readonly PlayEvent[], state: PlayState): void {
    const run = currentRun(state);
    if (run !== undefined) {
      const set = this.#secrets.get(run.id) ?? new Set<string>();
      set.add(`"lat":${hiderPoint(this.w, run).lat},`);
      this.#secrets.set(run.id, set);
    }
    for (const e of events) {
      if (e.seq !== this.#lastSeq + 1) {
        this.#fail(`seq ${e.seq} after ${this.#lastSeq}`);
      }
      this.#lastSeq = e.seq;
      if (this.#lastAt !== null && cmp(e.at, this.#lastAt) < 0) {
        this.#fail(`event ${e.seq} ${e.type} goes back in time`);
      }
      this.#lastAt = e.at;
      if (cmp(e.at, this.w.clock.now()) > 0) {
        this.#fail(`event ${e.seq} ${e.type} is in the future`);
      }
      this.#visibility(e);
      if (e.type === "RunRevealed" && e.runId !== undefined) {
        this.#revealed.add(e.runId);
      }
      if (e.type === "GameEnded") this.#gameEnded = true;
    }
  }

  #visibility(e: PlayEvent): void {
    let stamped;
    try {
      stamped = gameVisibility.visibilityOf(
        e.type as GameEvent["type"],
        e.payload as never,
      );
    } catch {
      this.#fail(`no visibility rule for ${e.type}`);
      return;
    }
    if (stamped !== e.visibility) {
      this.#fail(`${e.type} stamped ${e.visibility}, rule says ${stamped}`);
    }
    if (e.type === "MoveStarted" && e.runId !== undefined) {
      const set = this.#publicStations.get(e.runId) ?? new Set<string>();
      set.add((e.payload as { originalStation: string }).originalStation);
      this.#publicStations.set(e.runId, set);
    }
    if (e.type === "HiderStationDeclared" && e.runId !== undefined) {
      const id = (e.payload as { stationId: string }).stationId;
      const set = this.#secrets.get(e.runId) ?? new Set<string>();
      set.add(`"${id}"`);
      this.#secrets.set(e.runId, set);
    }
    const reveals: RevealState = {
      ...NO_REVEALS,
      revealedRuns: new Set(this.#revealed),
      gameEnded: this.#gameEnded,
    };
    const runRevealed = e.runId !== undefined && this.#revealed.has(e.runId);
    for (const viewer of SEEKER_VIEWERS) {
      const p = gameVisibility.project(e as GameEvent, viewer, reveals);
      if (p === null) continue;
      if (stamped !== "public" && p.view === "full") {
        this.#fail(`${e.type} (${stamped}) shown in full to ${viewer.class}`);
      }
      if (p.view === "revealed" && !runRevealed && !this.#gameEnded) {
        // Only the D6 exceptions that need no reveal state.
        if (p.revealedBy === "end_of_run" || p.revealedBy === "end_of_game") {
          this.#fail(`${e.type} revealed before the end`);
        }
        continue;
      }
      if (p.view === "revealed") continue;
      const text = JSON.stringify(p.payload) ?? "";
      if (Object.hasOwn(deckVisibility, e.type) && stamped !== "public") {
        const keys = Object.keys((p.payload ?? {}) as object);
        if (keys.some((k) => k !== "handSize" && k !== "drawPileSize")) {
          this.#fail(`${e.type} leaks ${keys.join(",")} to ${viewer.class}`);
        }
      }
      const secrets = e.runId === undefined
        ? undefined
        : this.#secrets.get(e.runId);
      const open = e.runId === undefined
        ? undefined
        : this.#publicStations.get(e.runId);
      for (const s of secrets ?? []) {
        if (open?.has(s.replaceAll('"', ""))) continue;
        if (text.includes(s) || text.includes(s.replace(/,$/, "}"))) {
          this.#fail(`${e.type} leaks ${s} to ${viewer.class}`);
        }
      }
    }
    if (e.type === "ResumePositionPinned") {
      const owner = (e.payload as { membershipId: Id<"Membership"> })
        .membershipId;
      for (
        const viewer of [
          { class: "hider_team" },
          { class: "seeker_side" },
          { class: "spectator" },
          { class: "user_private", membership: "nobody" as Id<"Membership"> },
        ] as Viewer[]
      ) {
        if (gameVisibility.project(e as GameEvent, viewer) !== null) {
          this.#fail(`resume position of ${owner} shown to ${viewer.class}`);
        }
      }
    }
  }

  #runs(
    state: PlayState,
    events: readonly PlayEvent[],
    now: Temporal.Instant,
  ): void {
    const corrected = events.some((e) =>
      e.type === "CorrectionApplied" || e.type === "ClockAdjusted" ||
      e.type === "RunScored"
    );
    for (const run of state.runs) {
      const before = this.#phases.get(run.id);
      if (before !== undefined && !reachable(before, run.phase)) {
        this.#fail(`${run.id} went ${before} -> ${run.phase}`);
      }
      this.#phases.set(run.id, run.phase);
      this.#deck(run, events);
      if (run.id !== currentRun(state)?.id && isFinal(run)) continue;
      const clock = runHiderClock(state, run, now);
      const last = this.#clocks.get(run.id);
      if (
        last !== undefined && !corrected &&
        Temporal.Duration.compare(clock, last) < 0
      ) {
        this.#fail(
          `hider clock of ${run.id} went back ${last.toString()} -> ${clock.toString()}`,
        );
      }
      this.#clocks.set(run.id, clock);
      if (run.phase === "scored" && handOverflow(run.deck) > 0) {
        this.#fail(`${run.id} scored with a hand over the limit`);
      }
    }
    const open = state.runs.filter((r) => !isFinal(r)).length;
    if (open > 1) this.#fail(`${open} runs are open`);
  }

  #deck(run: RunRecord, events: readonly PlayEvent[]): void {
    const d = run.deck;
    const all = [
      ...d.drawPile,
      ...d.discardPile,
      ...d.removedFromRun,
      ...d.inPlay,
      ...d.hand,
      ...d.castNow,
      ...(d.offer?.revealed ?? []),
    ];
    if (all.length === 0 && run.phase === "planning") return;
    const expected = this.w.deck.entries.reduce((n, e) => n + e.count, 0);
    if (all.length !== expected) {
      this.#fail(`${run.id} holds ${all.length} cards, deck has ${expected}`);
    }
    if (new Set(all.map((c) => c.id)).size !== all.length) {
      this.#fail(`${run.id} has a duplicated card id`);
    }
    // A new offer opens only on a legal hand. A restored card (a correction)
    // may push the hand over the limit while an offer is open; the hider then
    // owes both, and picking or discarding settles it.
    if (
      d.offer !== null && handOverflow(d) > 0 &&
      events.some((e) => e.type === "DrawOfferCreated" && e.runId === run.id)
    ) {
      this.#fail(`${run.id} has an open offer with the hand over the limit`);
    }
    const limit = handLimit(d);
    if (limit !== "unlimited" && limit < 1) this.#fail("hand limit below 1");
  }

  #deadlines(state: PlayState, now: Temporal.Instant): void {
    const stopped = state.game.status === "in_progress" &&
      clockStateOf(state.game) !== "active";
    const deadlines = this.w.machine.nextDeadlines(state);
    for (const d of deadlines) {
      if (cmp(d.at, now) < 0) {
        this.#fail(`deadline ${d.kind} is in the past (${d.at.toString()})`);
      }
      if (stopped && !STOPPED_OK.has(d.kind)) {
        this.#fail(`deadline ${d.kind} runs while the game clock is stopped`);
      }
    }
    if (state.game.status !== "in_progress") {
      const live = deadlines.filter((d) =>
        !STOPPED_OK.has(d.kind) && d.kind !== "settlement_auto"
      );
      if (live.length > 0) {
        this.#fail(`deadline ${live[0]!.kind} after the game ended`);
      }
    }
  }

  /** Checks that need the whole stream. */
  finish(): void {
    const { w } = this;
    const live = w.sim.state;
    const events = w.sim.events;
    const replayed = refold(w.machine, w.initial, events);
    const a = JSON.stringify(live);
    const b = JSON.stringify(replayed);
    if (a !== b) this.#fail(`replay differs at ${firstDiff(live, replayed)}`);

    for (const run of live.runs) {
      const score = run.scoring.score;
      if (run.phase !== "scored") continue;
      if (score === null) {
        this.#fail(`${run.id} is scored without a score`);
        continue;
      }
      const scored = events.filter((e) =>
        e.type === "RunScored" && e.runId === run.id
      ) as Extract<PlayEvent, { type: "RunScored" }>[];
      const last = scored.at(-1);
      const sameScore = last !== undefined &&
        JSON.stringify({ ...last.payload.score, finalizedAt: null }) ===
          JSON.stringify({ ...score, finalizedAt: null });
      if (!sameScore) {
        this.#fail(`${run.id} score differs from its last RunScored`);
      }
      const base = score.hiderClock.add(score.seventhSeal);
      if (Temporal.Duration.compare(base, score.base) !== 0) {
        this.#fail(`${run.id} base is not H + S`);
      }
      const sum = score.base.add(score.handBonus).add(score.awards);
      const gap = Math.abs(
        sum.total("second") - score.total.total("second"),
      );
      if (gap >= 1) this.#fail(`${run.id} total is off by ${gap}s`);
      if (score.total.sign < 0) this.#fail(`${run.id} total is negative`);
      const clock = runHiderClock(live, run, w.clock.now());
      if (Temporal.Duration.compare(clock, score.hiderClock) !== 0) {
        this.#fail(
          `${run.id} scored clock ${score.hiderClock.toString()} differs from ${clock.toString()}`,
        );
      }
    }
    if (
      live.game.status === "completed" &&
      live.game.endReason === "all_runs_complete"
    ) {
      const total = live.game.hidingOrder.length * live.settings.rotations;
      if (live.runs.length !== total || !live.runs.every(isFinal)) {
        this.#fail(`completed with ${live.runs.length}/${total} runs`);
      }
    }
    for (const [seq, id] of Object.entries(live.corrections.superseded)) {
      const target = events.find((e) => e.seq === Number(seq));
      if (target === undefined) this.#fail(`${id} supersedes missing ${seq}`);
    }
  }
}

function firstDiff(a: unknown, b: unknown, path = "$"): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return "";
  if (
    typeof a !== "object" || typeof b !== "object" || a === null || b === null
  ) {
    return path;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = firstDiff(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
      `${path}.${k}`,
    );
    if (d !== "") return d;
  }
  return path;
}
