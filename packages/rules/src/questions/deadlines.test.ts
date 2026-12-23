// Deadlines, reminders, overdue pausing the hider clock and outage grace
// (01 §3.2, §3.4, PLAN R9, R15).
import { minutes, seconds } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import { runHiderClock } from "../run/machine.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import {
  askOk,
  B1,
  code,
  eventsOf,
  fixAt,
  HIDER,
  HOST,
  intent,
  last,
  now,
  ok,
  pause,
  resume,
  run,
  seekStart,
  send,
  sendCode,
  sendComputed,
  sendOk,
  toSeeking,
} from "./scenario.ts";

const offsets = (t: ReturnType<typeof toSeeking>) =>
  eventsOf(t.sim, "DeadlineReminderDue").map((e) => ({
    at: e.at,
    seconds: (e.payload as { offset: Temporal.Duration }).offset.total({
      unit: "second",
    }),
  }));

/** Asks one minute into seeking, so the deadline is 5 minutes later. */
function askedAtOneMinute(catalogId = "radar.r1") {
  const t = toSeeking();
  t.clock.set(seekStart(t).add(minutes(1)));
  askOk(t, catalogId);
  return { t, s: now(t) };
}

describe("deadline reminders (§3.4)", () => {
  test("T-2 min, T-30 s, T+0, then every 2 min while overdue", () => {
    const { t, s } = askedAtOneMinute();
    expect(t.sim.nextDeadline()).toEqual({
      at: s.add(minutes(3)),
      kind: "question_reminder",
    });
    t.sim.advance(minutes(10));
    expect(offsets(t)).toEqual([
      { at: s.add(minutes(3)), seconds: -120 },
      { at: s.add(seconds(270)), seconds: -30 },
      { at: s.add(minutes(5)), seconds: 0 },
      { at: s.add(minutes(7)), seconds: 120 },
      { at: s.add(minutes(9)), seconds: 240 },
    ]);
    const passed = eventsOf(t.sim, "QuestionDeadlinePassed");
    expect(passed.map((e) => e.at)).toEqual([s.add(minutes(5))]);
    expect(last(t.sim)).toMatchObject({
      status: "overdue",
      overdueSince: s.add(minutes(5)),
    });
  });

  test("the T+0 reminder follows the deadline event at the same instant", () => {
    const { t, s } = askedAtOneMinute();
    t.sim.advanceTo(s.add(minutes(5)));
    const types = t.sim.events.slice(-3).map((e) => e.type);
    expect(types).toEqual([
      "DeadlineReminderDue",
      "QuestionDeadlinePassed",
      "DeadlineReminderDue",
    ]);
  });

  test("hider team gets every reminder, seekers only the one at T+0", () => {
    const { t } = askedAtOneMinute();
    t.sim.advance(minutes(8));
    const hider: Viewer = { class: "hider_team" };
    const seeker: Viewer = { class: "seeker_side" };
    const reminders = (viewer: Viewer) =>
      t.sim.events
        .filter((e) => e.type === "DeadlineReminderDue")
        .map((e) => gameVisibility.project(e, viewer, NO_REVEALS))
        .filter((p) => p !== null)
        .map((p) => p!.payload as { offset: Temporal.Duration })
        .map((p) => p.offset.total({ unit: "second" }));
    expect(reminders(hider)).toEqual([-120, -30, 0, 120]);
    expect(reminders(seeker)).toEqual([0]);
    const passed = t.sim.events.find((e) =>
      e.type === "QuestionDeadlinePassed"
    )!;
    expect(gameVisibility.project(passed, seeker, NO_REVEALS)).not.toBeNull();
  });

  test("a pause freezes the deadline and shifts the reminders (E-5)", () => {
    const { t } = askedAtOneMinute();
    t.sim.advance(minutes(2));
    pause(t);
    expect(t.sim.nextDeadline()).toBeUndefined();
    t.sim.advance(minutes(30));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")).toHaveLength(0);
    resume(t);
    const resumed = now(t);
    // 3 minutes were left, so the -2 min reminder comes after 1 minute.
    expect(t.sim.nextDeadline()).toEqual({
      at: resumed.add(minutes(1)),
      kind: "question_reminder",
    });
    t.sim.advance(minutes(3));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")[0]!.at).toEqual(
      resumed.add(minutes(3)),
    );
  });

  test("a Move window freezes the deadline (R8, Q-RULE-9)", () => {
    const { t } = askedAtOneMinute();
    t.sim.advance(minutes(2));
    // TODO(RULES-08): replace the hand-made window with the Move events.
    const window = { start: now(t), end: null };
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) => ({
        ...r,
        exclusions: { ...r.exclusions, moveWindows: [window] },
      })),
    };
    expect(t.sim.nextDeadline()).toBeUndefined();
    t.sim.advance(minutes(10));
    // Answering during the window is in time however long it lasts.
    const closeAt = now(t);
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) => ({
        ...r,
        exclusions: {
          ...r.exclusions,
          moveWindows: [{ start: window.start, end: closeAt }],
        },
      })),
    };
    expect(t.sim.nextDeadline()).toEqual({
      at: closeAt.add(minutes(1)),
      kind: "question_reminder",
    });
    t.sim.advance(minutes(3));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")[0]!.at).toEqual(
      closeAt.add(minutes(3)),
    );
  });

  test("an answer during a Move window is not late", () => {
    const { t } = askedAtOneMinute();
    t.sim.advance(minutes(4));
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) => ({
        ...r,
        exclusions: {
          ...r.exclusions,
          moveWindows: [{ start: now(t), end: null }],
        },
      })),
    };
    t.sim.advance(minutes(30));
    sendOk(sendComputed(t));
    expect(last(t.sim).outcome).toBe("answered");
  });

  test("seekers cannot ask during a Move window", () => {
    const t = toSeeking();
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) => ({
        ...r,
        exclusions: {
          ...r.exclusions,
          moveWindows: [{ start: now(t), end: null }],
        },
      })),
    };
    expect(
      t.sim.submit(
        intent("AskQuestion", {
          catalogId: "radar.r2",
          askFix: fixAt(now(t), HIDER),
          manualPin: false,
          hiderFix: null,
        }),
        B1,
      ),
    ).toMatchObject({ ok: false, error: { code: "error.move_window_active" } });
  });

  test("no timers while the run is not seeking", () => {
    const { t } = askedAtOneMinute();
    ok(t.sim, intent("ClaimFound"), B1);
    expect(t.sim.nextDeadline()?.kind).toBe("claim_auto_confirm");
    t.sim.advance(minutes(1));
    expect(eventsOf(t.sim, "DeadlineReminderDue")).toHaveLength(0);
  });
});

describe("answers are judged by receipt (R9)", () => {
  test("in time at the deadline, late a moment after", () => {
    const a = askedAtOneMinute();
    a.t.clock.set(a.s.add(minutes(5)));
    sendOk(sendComputed(a.t));
    expect(last(a.t.sim)).toMatchObject({
      outcome: "answered",
      status: "rewarding",
    });

    const b = askedAtOneMinute();
    b.t.clock.set(b.s.add(minutes(5)).add({ milliseconds: 1 }));
    // The deadline tick has not run yet, but the answer is late already.
    sendOk(sendComputed(b.t));
    expect(last(b.t.sim)).toMatchObject({
      outcome: "answered_late",
      status: "closed",
    });
    expect(eventsOf(b.t.sim, "QuestionRewardEarned")).toHaveLength(0);
    expect(b.t.sim.events.find((e) => e.type === "QuestionAnswered")!.payload)
      .toMatchObject({ late: true, overdueSince: b.s.add(minutes(5)) });
    expect(b.t.sim.nextDeadline()).toBeUndefined();
  });

  test("an answer after the deadline tick is late and pauses the hider clock", () => {
    const { t, s } = askedAtOneMinute();
    const start = seekStart(t);
    // Deadline at start+6m. The hider clock stops there.
    t.sim.advance(minutes(8));
    expect(last(t.sim).status).toBe("overdue");
    expect(t.sim.state.runs[0]!.exclusions.overdueQuestions).toEqual([
      { start: s.add(minutes(5)), end: null },
    ]);
    sendOk(sendComputed(t));
    expect(last(t.sim)).toMatchObject({
      outcome: "answered_late",
      status: "closed",
      answer: { late: true, receivedAt: now(t) },
    });
    expect(t.sim.state.runs[0]!.exclusions.overdueQuestions).toEqual([
      { start: s.add(minutes(5)), end: s.add(minutes(8)) },
    ]);
    const at = start.add(minutes(10));
    t.clock.set(at);
    expect(hiderClockMinutes(t, at)).toBe(7);
    // The reminders stopped.
    t.sim.advance(minutes(10));
    expect(offsets(t).map((o) => o.seconds)).toEqual([-120, -30, 0, 120]);
  });

  test("the hider clock is paused only while overdue", () => {
    const { t } = askedAtOneMinute();
    const start = seekStart(t);
    t.sim.advance(minutes(8));
    // start+9m: 9 minutes of seeking, 3 overdue so far.
    expect(hiderClockMinutes(t, start.add(minutes(7)))).toBe(6);
    expect(hiderClockMinutes(t, start.add(minutes(6)))).toBe(6);
    expect(hiderClockMinutes(t, start.add(minutes(5)))).toBe(5);
  });

  test("a veto or randomize after the deadline is refused (E-12)", () => {
    const a = askedAtOneMinute();
    a.t.sim.advance(minutes(6));
    expect(
      code(
        a.t.sim,
        intent("ApplyVeto", { questionId: last(a.t.sim).id, cardId: "c" }),
        "system",
      ),
    ).toBe("error.response_window_closed");
    const b = askedAtOneMinute();
    b.t.clock.set(b.s.add(minutes(6)));
    expect(
      code(
        b.t.sim,
        intent("ApplyVeto", { questionId: last(b.t.sim).id, cardId: "c" }),
        "system",
      ),
    ).toBe("error.response_window_closed");
  });

  test("a question cancels with the run and ends the overdue interval", () => {
    const { t, s } = askedAtOneMinute();
    t.sim.advance(minutes(6));
    expect(last(t.sim).status).toBe("overdue");
    ok(t.sim, intent("ClaimFound"), B1);
    ok(t.sim, intent("ConfirmFound"), HOST);
    expect(last(t.sim)).toMatchObject({
      status: "closed",
      outcome: "cancelled",
    });
    expect(run(t.sim).exclusions.overdueQuestions).toEqual([
      { start: s.add(minutes(5)), end: now(t) },
    ]);
    expect(run(t.sim).thermometer).toBeNull();
    expect(
      sendCode(send(t, { how: "computed", answerFix: fixAt(now(t), HIDER) })),
    ).toBe("error.run_not_seeking");
  });

  test("property: the hider clock loses exactly the time past the deadline", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1500 }), (delay) => {
        const { t, s } = askedAtOneMinute();
        t.sim.advance(seconds(delay));
        sendOk(sendComputed(t));
        const at = s.add(minutes(25));
        t.clock.set(at);
        const lost = Math.max(0, delay - 300);
        const clock = run(t.sim).seekingStartedAt!.until(at).total({
          unit: "second",
        });
        expect(hiderClockSeconds(t, at)).toBe(clock - lost);
      }),
      { numRuns: 60 },
    );
  });
});

function hiderClockMinutes(
  t: ReturnType<typeof toSeeking>,
  at: Temporal.Instant,
) {
  return hiderClockSeconds(t, at) / 60;
}

function hiderClockSeconds(
  t: ReturnType<typeof toSeeking>,
  at: Temporal.Instant,
) {
  return runHiderClock(t.sim.state, run(t.sim), at).total({ unit: "second" });
}

describe("outage grace (R15)", () => {
  const grace = (
    t: ReturnType<typeof toSeeking>,
    from: Temporal.Instant,
    to: Temporal.Instant,
    actor: "system" | typeof B1 = "system",
  ) => t.sim.submit(intent("OutageGrace", { from, to }), actor);

  test("a deadline inside the outage window moves by the window's length", () => {
    const { t, s } = askedAtOneMinute();
    t.sim.advance(minutes(4));
    // The server was down from s+4m to s+6m. The deadline was s+5m.
    t.clock.set(s.add(minutes(6)));
    const r = grace(t, s.add(minutes(4)), s.add(minutes(6)));
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "QuestionDeadlinesExtended",
    ]);
    expect(last(t.sim).deadline.extension).toEqual(minutes(2));
    t.sim.advanceTo(s.add(minutes(7)).subtract(seconds(1)));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")).toHaveLength(0);
    // The -30 s reminder for the new deadline, then the deadline itself.
    expect(offsets(t).map((o) => o.seconds)).toEqual([-120, -30]);
    t.sim.advanceTo(s.add(minutes(7)));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")[0]!.at).toEqual(
      s.add(minutes(7)),
    );
  });

  test("an answer sent during the grace is in time", () => {
    const { t, s } = askedAtOneMinute();
    t.sim.advance(minutes(4));
    t.clock.set(s.add(minutes(6)));
    grace(t, s.add(minutes(4)), s.add(minutes(6)));
    sendOk(sendComputed(t));
    expect(last(t.sim).outcome).toBe("answered");
  });

  test("deadlines outside the window and overdue questions are not touched", () => {
    const early = askedAtOneMinute();
    early.t.sim.advance(minutes(1));
    const none = grace(early.t, early.s, early.s.add(minutes(1)));
    expect(none.ok && none.events).toEqual([]);

    // The photo deadline is 10 minutes out.
    const photo = askedAtOneMinute("photo.tree");
    photo.t.sim.advance(minutes(4));
    photo.t.clock.set(photo.s.add(minutes(6)));
    expect(
      grace(photo.t, photo.s.add(minutes(4)), photo.s.add(minutes(6))),
    ).toMatchObject({ ok: true, events: [] });

    const late = askedAtOneMinute();
    late.t.sim.advance(minutes(8));
    expect(
      grace(late.t, late.s.add(minutes(5)), late.s.add(minutes(8))),
    ).toMatchObject({ ok: true, events: [] });
    expect(last(late.t.sim).status).toBe("overdue");
  });

  test("only the system sends it, and a paused deadline has nothing to extend", () => {
    const { t, s } = askedAtOneMinute();
    expect(grace(t, s, s.add(minutes(10)), B1)).toMatchObject({
      ok: false,
      error: { code: "error.system_only" },
    });
    t.sim.advance(minutes(1));
    pause(t);
    expect(grace(t, s, s.add(minutes(10)))).toMatchObject({
      ok: true,
      events: [],
    });
  });

  test("no run, no question: nothing happens", () => {
    const { t, s } = askedAtOneMinute();
    sendOk(sendComputed(t));
    expect(grace(t, s, s.add(minutes(10)))).toMatchObject({
      ok: true,
      events: [],
    });
  });
});
