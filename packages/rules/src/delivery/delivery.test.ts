// Queued and online-only intents, receipt-time judging and stale-location
// downgrades (01 §8.1, §8.2, §8.6, RULES-13).
import { minutes, seconds } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { CURSE_INTENT_TYPES } from "../curses/state.ts";
import { CARD_INTENT_TYPES } from "../run/cards.ts";
import { RUN_INTENT_TYPES } from "../run/state.ts";
import { CORRECTION_INTENT_TYPES } from "../corrections/state.ts";
import { QUESTION_INTENT_TYPES } from "../questions/state.ts";
import {
  ask,
  askCode,
  askOk,
  B1,
  fixAt,
  HIDER,
  intent,
  last,
  NEAR,
  now,
  ok,
  pause,
  send,
  sendCode,
  sendOk,
  toSeeking,
} from "../questions/scenario.ts";
import {
  CLASS_BEHAVIOR,
  deliveryOf,
  INTENT_CLASSES,
  intentClass,
  mayQueueOffline,
  newerThan,
} from "./classes.ts";
import { FIX_RULES, isFresh, judgeFix } from "./freshness.ts";
import {
  FIX_MAX_ACCURACY_METERS,
  FIX_MAX_AGE,
} from "../questions/constants.ts";
import {
  card,
  code as curseCode,
  curses,
  drawAll,
  intent as curseIntent,
  ok as curseOk,
  toSeeking as cursesSeeking,
} from "../curses/scenario.ts";

describe("which intents may be queued", () => {
  test("the matrix of 01 §8.2", () => {
    const expected: Record<string, "Q" | "R" | "O"> = {
      StartGame: "O",
      Pause: "R",
      ApproveResume: "R",
      ForceResume: "O",
      ConfirmGameDayStart: "R",
      HostStartGameDay: "O",
      StartHidingPeriod: "R",
      DeclareStation: "R",
      DeclareEndGame: "R",
      CorrectHidingSpot: "R",
      ClaimFound: "R",
      ConfirmFound: "R",
      DisputeFound: "R",
      StartThermometer: "R",
      AskQuestion: "R",
      SendAnswer: "R",
      RefreshComputation: "O",
      PlayVeto: "R",
      PlayRandomize: "R",
      ResolveDrawOffer: "R",
      PlayDiscardXDrawY: "O",
      PlayDrawExpand: "O",
      PlayDuplicate: "O",
      PlayMove: "O",
      PlaceTimeTrap: "O",
      TriggerTimeTrap: "Q",
      StartCurseCost: "R",
      CastCurse: "O",
      SubmitCurseAttempt: "Q",
      ConfirmCurseClear: "R",
      DisputeCurseClear: "R",
      ReportWatchFailure: "Q",
      HangmanGuess: "R",
      LongShotGuess: "R",
      SniperPhoto: "R",
      SoothsayerPredict: "R",
      GildedChoose: "O",
      DrainedBrainChoose: "O",
      ProphetReorder: "O",
      EmptyMindPick: "O",
      SpottyMemoryMapping: "R",
      PostMessage: "Q",
      React: "Q",
      LocationBatch: "Q",
    };
    for (const [type, cls] of Object.entries(expected)) {
      expect([type, intentClass(type)]).toEqual([type, cls]);
    }
  });

  test("every intent the play machine knows has a class", () => {
    const known = [
      ...RUN_INTENT_TYPES,
      ...QUESTION_INTENT_TYPES,
      ...CURSE_INTENT_TYPES,
      ...CARD_INTENT_TYPES,
      ...CORRECTION_INTENT_TYPES,
    ];
    for (const type of known) {
      expect(Object.hasOwn(INTENT_CLASSES, type), type).toBe(true);
    }
  });

  test("Q and R queue, O and system intents do not", () => {
    expect(mayQueueOffline("PostMessage")).toBe(true);
    expect(mayQueueOffline("AskQuestion")).toBe(true);
    expect(mayQueueOffline("CastCurse")).toBe(false);
    expect(mayQueueOffline("ForceCorrection")).toBe(false);
    expect(mayQueueOffline("ScoreRun")).toBe(false);
  });

  test("an unknown intent is treated as online only", () => {
    expect(intentClass("SomethingNew")).toBe("O");
    expect(mayQueueOffline("SomethingNew")).toBe(false);
  });

  test("the client reads what each class means for its UI", () => {
    expect(CLASS_BEHAVIOR.Q).toMatchObject({
      queueable: true,
      optimisticUi: true,
    });
    // R: no state change until acknowledged, and "not delivered" shows.
    expect(CLASS_BEHAVIOR.R).toMatchObject({
      queueable: true,
      optimisticUi: false,
      judgedAtReceipt: true,
      showUndelivered: true,
    });
    expect(CLASS_BEHAVIOR.O.queueable).toBe(false);
  });
});

describe("judged at receipt", () => {
  test("an answer tapped in time but received late is late", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const tapped = now(t);
    // The device is offline for 7 minutes; the deadline is 5.
    t.clock.set(tapped.add(minutes(7)));
    const r = send(t, {
      how: "computed",
      clientCreatedAt: tapped,
      answerFix: fixAt(tapped, HIDER),
    });
    expect(sendOk(r)).toContain("QuestionAnswered");
    expect(last(t.sim)).toMatchObject({ outcome: "answered_late" });
    expect(last(t.sim).answer!.late).toBe(true);
  });

  test("the same answer delivered in time is not late", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const tapped = now(t);
    t.clock.set(tapped.add(minutes(4)));
    sendOk(send(t, {
      how: "computed",
      clientCreatedAt: tapped,
      answerFix: fixAt(tapped, HIDER),
    }));
    expect(last(t.sim).outcome).toBe("answered");
  });

  test("a device clock that is far off changes nothing", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    // The device says it is an hour later. The deadline is judged by receipt.
    const tapped = now(t).add(minutes(60));
    sendOk(send(t, {
      how: "computed",
      clientCreatedAt: tapped,
      answerFix: fixAt(tapped, HIDER),
    }));
    expect(last(t.sim).answer!.late).toBe(false);
  });

  test("a veto received after the deadline is refused", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(minutes(6));
    const r = t.sim.submit(
      intent("ApplyVeto", { questionId: last(t.sim).id, cardId: null }),
      "system",
    );
    expect(!r.ok && r.error.code).toBe("error.response_window_closed");
  });

  test("any game intent received while paused is refused", () => {
    const t = toSeeking();
    pause(t);
    expect(askCode(t, "radar.r1")).toBe("error.game_paused");
  });

  test("queued intents are judged one by one; a rejected one blocks no other", () => {
    const t = toSeeking();
    expect(askCode(t, "radar.nope")).toBe("error.unknown_question");
    expect(askOk(t, "radar.r1")).toContain("QuestionAsked");
  });

  test("a rejection can show what changed after the client's last seq", () => {
    const t = cursesSeeking({ curse_mediocre_travel_agent: 1 });
    const basedOnSeq = t.sim.events.length;
    drawAll(t);
    curseOk(
      t,
      curseIntent("CastCurse", {
        cardId: card(t, "curse_mediocre_travel_agent"),
        params: { destination: { lat: 47.001, lon: 8.001 } },
      } as never),
    );
    expect(curses(t)).toHaveLength(1);
    // The seeker was in a tunnel and asks from the old view.
    const rejected = t.sim.submit(
      curseIntent("AskQuestion", {
        catalogId: "radar.r1",
        askFix: fixAt(t.clock.now(), NEAR),
        manualPin: false,
        hiderFix: fixAt(t.clock.now(), HIDER),
      } as never),
      B1,
    );
    expect(!rejected.ok && rejected.error.code).toBe("error.curse_gate_open");
    expect(newerThan(t.sim.events, basedOnSeq).map((e) => e.type)).toContain(
      "CurseCast",
    );
    expect(newerThan(t.sim.events, t.sim.events.length)).toEqual([]);
  });

  test("delivery delay is reported for the audit", () => {
    const sent = Temporal.Instant.from("2026-12-23T14:02:00Z");
    const d = deliveryOf(sent, Temporal.Instant.from("2026-12-23T14:09:00Z"));
    expect(d.delay.total({ unit: "minute" })).toBe(7);
    expect(d.delayed).toBe(true);
    expect(deliveryOf(sent, sent.add(seconds(2))).delayed).toBe(false);
    // A device clock ahead of the server is not a negative delay.
    expect(deliveryOf(sent, sent.subtract(seconds(30))).delay.sign).toBe(0);
  });
});

describe("stale locations", () => {
  const at = Temporal.Instant.from("2026-12-23T08:00:00Z");
  const fix = (ageS: number, accuracyM = 5) =>
    fixAt(at.subtract(seconds(ageS)), HIDER, accuracyM);

  test("a fix is fresh up to PT60S and 50 m, inclusive", () => {
    expect(FIX_MAX_AGE.total({ unit: "second" })).toBe(60);
    expect(FIX_MAX_ACCURACY_METERS).toBe(50);
    expect(isFresh(fix(60, 50), at)).toBe(true);
    expect(isFresh(fix(61), at)).toBe(false);
    expect(isFresh(fix(0, 51), at)).toBe(false);
    expect(isFresh(null, at)).toBe(false);
  });

  test("each use has its instant and its fallback (§8.6)", () => {
    expect(judgeFix("computed_answer", fix(10), at)).toEqual({
      level: "computed",
    });
    expect(judgeFix("computed_answer", fix(90), at)).toEqual({
      level: "asserted",
      how: "asserted_fallback",
      flag: "asserted_location_unavailable",
    });
    expect(judgeFix("ask_location", null, at)).toEqual({
      level: "asserted",
      how: "manual_pin",
      flag: "manual_pin",
    });
    expect(judgeFix("thermometer_pin", fix(90), at)).toMatchObject({
      how: "manual_pin",
    });
    expect(judgeFix("curse_seeker_condition", fix(90), at)).toMatchObject({
      how: "asserted_seeker_part",
      flag: "asserted_inputs_stale",
    });
    // The hider's own location never falls back.
    expect(judgeFix("curse_hider_condition", fix(90), at)).toEqual({
      level: "rejected",
      code: "error.hider_location_required",
    });
    expect(judgeFix("end_game_detection", fix(90), at)).toMatchObject({
      how: "no_auto_detection",
    });
    expect(judgeFix("classifier", null, at)).toMatchObject({ how: "override" });
    expect(FIX_RULES.computed_answer.useInstant).toBe("send_tap");
    expect(FIX_RULES.curse_hider_condition.useInstant).toBe("cast_receipt");
    // No flag names a number the computation needed.
    for (const rule of Object.values(FIX_RULES)) {
      expect(rule.flag ?? "").not.toMatch(/\d/);
    }
  });

  test("answer: a stale fix at the tap cannot be sent as computed", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const tapped = now(t).add(seconds(100));
    t.clock.set(tapped);
    expect(
      sendCode(send(t, {
        how: "computed",
        clientCreatedAt: tapped,
        answerFix: fixAt(tapped.subtract(seconds(90)), HIDER),
      })),
    ).toBe("error.answer_fix_unusable");
    // A fresh fix at the tap is fine, however late the message arrives.
    t.clock.set(tapped.add(seconds(30)));
    sendOk(send(t, {
      how: "computed",
      clientCreatedAt: tapped,
      answerFix: fixAt(tapped.subtract(seconds(10)), HIDER),
    }));
    expect(last(t.sim).answer!.publicProvenance).toBe("computed");
  });

  test("answer: asserted only when the server has no fresh fix either", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const fresh = fixAt(now(t), HIDER);
    expect(
      sendCode(send(t, {
        how: "asserted",
        answer: { kind: "yes" },
        serverAnchorFix: fresh,
      })),
    ).toBe("error.fresh_location_available");
    sendOk(send(t, {
      how: "asserted",
      answer: { kind: "yes" },
      serverAnchorFix: fixAt(now(t).subtract(seconds(90)), HIDER),
    }));
    expect(last(t.sim).answer).toMatchObject({
      publicProvenance: "asserted_location_unavailable",
    });
  });

  test("ask: a stale pin is refused, a manual pin is accepted and flagged", () => {
    const t = toSeeking();
    const stale = fixAt(now(t).subtract(seconds(90)), NEAR);
    const refused = ask(t, "radar.r1", { askFix: stale });
    expect(!refused.ok && refused.error.code).toBe("error.ask_fix_unusable");
    askOk(t, "radar.r1", { askFix: stale, manualPin: true });
    expect(last(t.sim).askLocationManual).toBe(true);
  });

  test("curse cost: the hider's own location never falls back, a seeker's does", () => {
    const t = cursesSeeking({ curse_mediocre_travel_agent: 1 });
    drawAll(t);
    const id = card(t, "curse_mediocre_travel_agent");
    const cast = () =>
      curseIntent("CastCurse", {
        cardId: id,
        params: { destination: { lat: 47.001, lon: 8.001 } },
        assertions: ["destination_farther_than_seekers"],
      } as never);
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "asserted",
      reason: "hider_fix_unusable",
    });
    expect(curseCode(t, cast())).toBe(
      FIX_RULES.curse_hider_condition.rejection,
    );
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "asserted",
      reason: "no_seeker_fix",
    });
    curseOk(t, cast());
    expect(curses(t)[0]!.cost.conditions[0]!.outcome).toBe(
      "asserted_inputs_missing",
    );
  });

  test("a late answer check never re-opens the answer that was sent", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(send(t, {
      how: "asserted",
      answer: { kind: "no" },
      serverAnchorFix: null,
    }));
    const sent = last(t.sim).answer;
    t.clock.set(now(t).add(minutes(2)));
    ok(
      t.sim,
      intent("CheckAssertedAnswer", {
        questionId: last(t.sim).id,
        hiderFix: fixAt(now(t), HIDER),
      }),
      "system",
    );
    // The check is evidence for a dispute, not a change (§4.7).
    expect(last(t.sim).answer).toEqual(sent);
  });
});
