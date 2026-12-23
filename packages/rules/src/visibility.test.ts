// Tests the visibility mechanism with a few example events. The real event
// modules register their own rules (see events.ts).
import { describe, expect, test } from "vitest";
import type { DomainEvent, Id } from "./harness.ts";
import {
  createVisibility,
  defineVisibility,
  mergeRules,
  NO_REVEALS,
  pick,
  type RevealState,
  type Viewer,
} from "./visibility.ts";

type Station = string & { readonly __station: true };
const station = (s: string) => s as Station;
const run = (s: string) => s as Id<"Run">;
const member = (s: string) => s as Id<"Membership">;

type MoveEvent =
  | DomainEvent<"MoveStarted", { original: Station; windowMinutes: number }>
  | DomainEvent<"MoveStationDeclared", { station: Station }>;
type RunEvent =
  | DomainEvent<
    "HidingPeriodEnded",
    { station: Station; zoneFactor: number; spotNote: string }
  >
  | DomainEvent<"QuestionAnswered", { answer: string; trueSource: string }>
  | DomainEvent<"TimeTrapPlaced", { station: Station; minutes: number }>
  | DomainEvent<"LocationSnapshotPinned", { lat: number; lng: number }>
  | DomainEvent<"LongShotGuessed", { guess: Station; correct: boolean }>
  | DomainEvent<"PowerupPlayed", { def: string; silent: boolean }>
  | DomainEvent<
    "GamePaused",
    { reason: string; resume: Record<string, string> }
  >
  | DomainEvent<"DeckShuffled", { order: string[]; commitment: string }>
  | DomainEvent<"CorrectionProposed", { note: string }>;

const moveRules = defineVisibility<MoveEvent>({
  MoveStarted: {
    visibility: "public",
    reveals: [{ kind: "move_original_station", project: "full" }],
  },
  MoveStationDeclared: { visibility: "hider_team", reveals: [] },
});

const runRules = defineVisibility<RunEvent>({
  HidingPeriodEnded: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["zoneFactor"]),
    reveals: [{ kind: "end_of_run", project: "full" }],
  },
  QuestionAnswered: {
    visibility: "hider_team",
    redact: (p) => pick(p, ["answer"]),
    reveals: [],
  },
  TimeTrapPlaced: {
    visibility: "public",
    reveals: [{ kind: "time_trap", project: "full" }],
  },
  LocationSnapshotPinned: {
    visibility: "hider_team",
    reveals: [
      { kind: "untethered_spirit", project: "full" },
      { kind: "end_of_run", project: "full" },
    ],
  },
  LongShotGuessed: {
    visibility: "hider_team",
    redact: (p) => ({ guessed: true, correct: p.correct }),
    reveals: [{
      kind: "long_shot_correct_guess",
      correct: (p) => p.correct,
      project: (p) => pick(p, ["guess"]),
    }],
  },
  PowerupPlayed: {
    visibility: "hider_team",
    visibilityWhen: (p) => (p.silent ? "hider_team" : "public"),
    reveals: [],
  },
  GamePaused: {
    visibility: "actor_only",
    recipients: (p) => Object.keys(p.resume).map(member),
    redact: (p) => pick(p, ["reason"]),
    reveals: [],
  },
  DeckShuffled: {
    visibility: "server_only",
    redact: (p) => pick(p, ["commitment"]),
    reveals: [{ kind: "end_of_game", project: "full" }],
  },
  CorrectionProposed: { visibility: "seeker_side", reveals: [] },
});

type Event = MoveEvent | RunEvent;
const vis = createVisibility<Event>(mergeRules(moveRules, runRules));

const HIDER: Viewer = { class: "hider_team" };
const SEEKER: Viewer = { class: "seeker_side" };
const SPECTATOR: Viewer = { class: "spectator" };
const user = (m: string): Viewer => ({
  class: "user_private",
  membership: member(m),
});

let seq = 0;
function ev<E extends Event>(
  type: E["type"],
  payload: E["payload"],
  extra: { runId?: Id<"Run">; actor?: Id<"Membership"> } = {},
): E {
  return {
    seq: ++seq,
    gameId: "gam_1" as Id<"Game">,
    ...(extra.runId === undefined ? {} : { runId: extra.runId }),
    type,
    at: Temporal.Instant.from("2026-12-22T18:00:00Z"),
    actor: extra.actor ?? "system",
    payload,
    visibility: "public",
  } as unknown as E;
}

const state = (over: Partial<RevealState>): RevealState => ({
  ...NO_REVEALS,
  ...over,
});

describe("exhaustiveness (compile time)", () => {
  test("a module cannot omit a rule or add an unknown one", () => {
    defineVisibility<MoveEvent>(
      // @ts-expect-error MoveStationDeclared has no rule
      { MoveStarted: { visibility: "public", reveals: [] } },
    );
    defineVisibility<MoveEvent>({
      MoveStarted: { visibility: "public", reveals: [] },
      MoveStationDeclared: { visibility: "public", reveals: [] },
      // @ts-expect-error not an event type of this module
      Typo: { visibility: "public", reveals: [] },
    });
    defineVisibility<MoveEvent>({
      // @ts-expect-error `reveals` must be stated
      MoveStarted: { visibility: "public" },
      MoveStationDeclared: { visibility: "public", reveals: [] },
    });
  });

  test("the central registry needs every module", () => {
    // @ts-expect-error runRules is missing
    createVisibility<Event>(mergeRules(moveRules));
  });

  test("redact and reveal functions are typed by the event payload", () => {
    defineVisibility<MoveEvent>({
      MoveStarted: {
        visibility: "public",
        // @ts-expect-error `station` is not on MoveStarted
        redact: (p) => p.station,
        reveals: [],
      },
      MoveStationDeclared: { visibility: "public", reveals: [] },
    });
  });

  test("table is a Record over every event type", () => {
    const table: Record<Event["type"], string> = vis.table();
    expect(Object.keys(table).sort()).toEqual([
      "CorrectionProposed",
      "DeckShuffled",
      "GamePaused",
      "HidingPeriodEnded",
      "LocationSnapshotPinned",
      "LongShotGuessed",
      "MoveStarted",
      "MoveStationDeclared",
      "PowerupPlayed",
      "QuestionAnswered",
      "TimeTrapPlaced",
    ]);
    expect(table.GamePaused).toBe("actor_only");
  });

  test("merging two modules with the same type throws", () => {
    expect(() => mergeRules(moveRules, moveRules)).toThrow(/duplicate/);
  });
});

describe("projection by viewer class", () => {
  const ended = ev<RunEvent>("HidingPeriodEnded", {
    station: station("stn_CANARY1"),
    zoneFactor: 1,
    spotNote: "CANARY note",
  }, { runId: run("run_1") });

  test("hider team gets the full event", () => {
    const p = vis.project(ended, HIDER);
    expect(p?.view).toBe("full");
    expect(p?.payload).toEqual(ended.payload);
    expect(p?.actor).toBe("system");
  });

  test("seekers and spectators get only the redaction", () => {
    for (const v of [SEEKER, SPECTATOR]) {
      const p = vis.project(ended, v);
      expect(p?.view).toBe("redacted");
      expect(p?.payload).toEqual({ zoneFactor: 1 });
      expect(p).not.toHaveProperty("actor");
      expect(JSON.stringify(p)).not.toContain("CANARY");
    }
  });

  test("no redaction means the event does not exist for the viewer", () => {
    const declared = ev<MoveEvent>("MoveStationDeclared", {
      station: station("stn_CANARY2"),
    });
    expect(vis.project(declared, HIDER)?.view).toBe("full");
    expect(vis.project(declared, SEEKER)).toBeNull();
    expect(vis.project(declared, SPECTATOR)).toBeNull();
    expect(vis.project(declared, user("mem_1"))).toBeNull();
  });

  test("public events reach every team viewer but not user streams", () => {
    const placed = ev<RunEvent>("TimeTrapPlaced", {
      station: station("stn_9"),
      minutes: 5,
    });
    for (const v of [HIDER, SEEKER, SPECTATOR]) {
      expect(vis.project(placed, v)?.view).toBe("full");
    }
    expect(vis.project(placed, user("mem_1"))).toBeNull();
  });

  test("seeker-side events are hidden from the hider team and spectators", () => {
    const e = ev<RunEvent>("CorrectionProposed", { note: "x" });
    expect(vis.project(e, SEEKER)?.view).toBe("full");
    expect(vis.project(e, HIDER)).toBeNull();
    expect(vis.project(e, SPECTATOR)).toBeNull();
  });

  test("server-only events show only their redaction", () => {
    const e = ev<RunEvent>("DeckShuffled", {
      order: ["card_CANARY"],
      commitment: "abc",
    });
    for (const v of [HIDER, SEEKER, SPECTATOR]) {
      const p = vis.project(e, v);
      expect(p?.payload).toEqual({ commitment: "abc" });
    }
    expect(vis.project(e, user("mem_1"))).toBeNull();
  });

  test("actor-only events go to the named members' user streams", () => {
    const paused = ev<RunEvent>("GamePaused", {
      reason: "rest",
      resume: { mem_1: "CANARY_POS_1", mem_2: "CANARY_POS_2" },
    });
    expect(vis.project(paused, user("mem_1"))?.view).toBe("full");
    expect(vis.project(paused, user("mem_3"))).toBeNull();
    for (const v of [HIDER, SEEKER, SPECTATOR]) {
      const p = vis.project(paused, v);
      expect(p?.payload).toEqual({ reason: "rest" });
      expect(JSON.stringify(p)).not.toContain("CANARY");
    }
  });

  test("actor_only defaults to the acting member, never system", () => {
    type E = DomainEvent<"Note", { text: string }>;
    const v = createVisibility<E>({
      Note: { visibility: "actor_only", reveals: [] },
    });
    const mk = (actor: E["actor"]): E => ({
      seq: 1,
      gameId: "gam_1" as Id<"Game">,
      type: "Note",
      at: Temporal.Instant.from("2026-12-22T18:00:00Z"),
      actor,
      payload: { text: "t" },
      visibility: "actor_only",
    });
    expect(v.project(mk(member("mem_1")), user("mem_1"))?.view).toBe("full");
    expect(v.project(mk(member("mem_1")), user("mem_2"))).toBeNull();
    expect(v.project(mk("system"), user("system"))).toBeNull();
  });

  test("visibilityWhen overrides the declared default", () => {
    expect(vis.visibilityOf("PowerupPlayed", { def: "a", silent: true }))
      .toBe("hider_team");
    expect(vis.visibilityOf("PowerupPlayed", { def: "a", silent: false }))
      .toBe("public");
    const loud = ev<RunEvent>("PowerupPlayed", { def: "a", silent: false });
    const silent = ev<RunEvent>("PowerupPlayed", { def: "b", silent: true });
    expect(vis.project(loud, SEEKER)?.view).toBe("full");
    expect(vis.project(silent, SEEKER)).toBeNull();
  });

  test("unknown event types and wrong stamps fail closed", () => {
    const unknown = { ...ended, type: "FromTheFuture" } as unknown as Event;
    for (const v of [HIDER, SEEKER, SPECTATOR, user("mem_1")]) {
      expect(vis.project(unknown, v)).toBeNull();
    }
    const stamped = { ...ended, visibility: "public" as const };
    expect(vis.project(stamped, SEEKER)?.view).toBe("redacted");
  });

  test("a redacted view never carries intent ids or stored redactions", () => {
    const e = {
      ...ended,
      intentId: "int_CANARY",
      publicRedaction: { station: "stn_CANARY" },
    };
    const json = JSON.stringify(vis.project(e, SEEKER));
    expect(json).not.toContain("CANARY");
  });
});

describe("reveal exceptions (D6)", () => {
  const seekers: Viewer[] = [SEEKER, SPECTATOR];

  test("Move shows the original station to seekers", () => {
    const e = ev<MoveEvent>("MoveStarted", {
      original: station("stn_orig"),
      windowMinutes: 30,
    });
    // Public already; the reveal kind documents the exception.
    for (const v of seekers) expect(vis.project(e, v)?.view).toBe("full");
  });

  test("Time Trap stations are public", () => {
    const e = ev<RunEvent>("TimeTrapPlaced", {
      station: station("stn_trap"),
      minutes: 5,
    });
    for (const v of seekers) {
      expect(JSON.stringify(vis.project(e, v)?.payload)).toContain("stn_trap");
    }
  });

  test("Untethered Spirit opens hider fixes while the tracker is reversed", () => {
    const e = ev<RunEvent>("LocationSnapshotPinned", { lat: 1.5, lng: 2.5 }, {
      runId: run("run_1"),
    });
    expect(vis.project(e, SEEKER)).toBeNull();
    const reversed = state({ trackerReversedRuns: new Set([run("run_1")]) });
    const p = vis.project(e, SEEKER, reversed);
    expect(p?.view).toBe("revealed");
    expect(p?.revealedBy).toBe("untethered_spirit");
    expect(p?.payload).toEqual({ lat: 1.5, lng: 2.5 });
    // Another run's reversal does not apply.
    const other = state({ trackerReversedRuns: new Set([run("run_2")]) });
    expect(vis.project(e, SEEKER, other)).toBeNull();
  });

  test("a correct Long Shot guess confirms the station, a wrong one does not", () => {
    const right = ev<RunEvent>("LongShotGuessed", {
      guess: station("stn_hidden"),
      correct: true,
    });
    const wrong = ev<RunEvent>("LongShotGuessed", {
      guess: station("stn_wrong"),
      correct: false,
    });
    const r = vis.project(right, SEEKER);
    expect(r?.view).toBe("revealed");
    expect(r?.revealedBy).toBe("long_shot_correct_guess");
    expect(r?.payload).toEqual({ guess: "stn_hidden" });
    const w = vis.project(wrong, SEEKER);
    expect(w?.view).toBe("redacted");
    expect(w?.payload).toEqual({ guessed: true, correct: false });
  });

  test("end of run reveals hider events of that run only", () => {
    const e = ev<RunEvent>("HidingPeriodEnded", {
      station: station("stn_end"),
      zoneFactor: 1,
      spotNote: "n",
    }, { runId: run("run_1") });
    const after = state({ revealedRuns: new Set([run("run_1")]) });
    for (const v of seekers) {
      const p = vis.project(e, v, after);
      expect(p?.view).toBe("revealed");
      expect(p?.revealedBy).toBe("end_of_run");
      expect((p?.payload as { station: string }).station).toBe("stn_end");
    }
    const elsewhere = state({ revealedRuns: new Set([run("run_2")]) });
    expect(vis.project(e, SEEKER, elsewhere)?.view).toBe("redacted");
  });

  test("a run-scoped reveal never fires for an event without a run", () => {
    const e = ev<RunEvent>("HidingPeriodEnded", {
      station: station("stn_x"),
      zoneFactor: 1,
      spotNote: "n",
    });
    const after = state({ revealedRuns: new Set([run("run_1")]) });
    expect(vis.project(e, SEEKER, after)?.view).toBe("redacted");
  });

  test("end of game reveals server-only data", () => {
    const e = ev<RunEvent>("DeckShuffled", { order: ["c1"], commitment: "h" });
    expect(vis.project(e, SEEKER)?.view).toBe("redacted");
    const over = state({ gameEnded: true });
    expect(vis.project(e, SEEKER, over)?.payload).toEqual({
      order: ["c1"],
      commitment: "h",
    });
  });

  test("reveals never apply to user streams", () => {
    const e = ev<RunEvent>("DeckShuffled", { order: ["c1"], commitment: "h" });
    expect(vis.project(e, user("mem_1"), state({ gameEnded: true })))
      .toBeNull();
  });
});

describe("pick", () => {
  test("copies listed keys only", () => {
    expect(pick({ a: 1, b: 2, c: 3 }, ["a", "c"])).toEqual({ a: 1, c: 3 });
  });
});
