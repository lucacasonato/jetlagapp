// Computed, asserted and human answers, null and cannot-answer, the Trickster
// override and the reward event (01 §4.4, §4.7, §4.8, §8.2).
import { minutes, seconds } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import {
  A2,
  askOk,
  B1,
  code,
  eventsOf,
  fixAt,
  HIDER,
  intent,
  last,
  now,
  send,
  sendCode,
  sendComputed,
  sendOk,
  SPEC,
  toSeeking,
} from "./scenario.ts";

const NOWHERE = { lat: 47.5, lon: 8.5 };

describe("computed answers (§4.7)", () => {
  test("the server recomputes with the answer fix and sends its own value", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(minutes(1));
    expect(sendOk(sendComputed(t, { clientAnswer: { kind: "yes" } }))).toEqual([
      "AnswerComputed",
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionRewardEarned",
    ]);
    expect(last(t.sim)).toMatchObject({
      status: "rewarding",
      outcome: "answered",
      computations: 2,
      answer: {
        answer: { kind: "yes" },
        publicProvenance: "computed",
        provenance: "computed",
        sentBy: "host",
        late: false,
        receivedAt: now(t),
      },
    });
    const provenance = eventsOf(t.sim, "QuestionAnswerProvenance")[0]!.payload;
    expect(provenance).toMatchObject({
      provenance: "computed",
      computationId: "run-1-q1-c2",
      clientAnswerDiffered: false,
    });
  });

  test("a different client value is replaced and logged (version skew)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(sendComputed(t, { clientAnswer: { kind: "no" } }));
    expect(last(t.sim).answer!.answer).toEqual({ kind: "yes" });
    expect(eventsOf(t.sim, "QuestionAnswerProvenance")[0]!.payload)
      .toMatchObject({ clientAnswerDiffered: true });
  });

  test("the answer fix is the hider's position at the tap (E-46)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(minutes(1));
    // Moved 2.3 km away since the preview.
    sendOk(
      send(t, {
        how: "computed",
        answerFix: fixAt(now(t), { lat: 47, lon: 8.03 }),
      }),
    );
    expect(last(t.sim).answer!.answer).toEqual({ kind: "no" });
    expect(last(t.sim).computation!.hiderFix).toMatchObject({ lon: 8.03 });
  });

  test("a stale, blurry or pre-ask fix is refused", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    t.sim.advance(seconds(30));
    const at = now(t);
    const refused = (fix: unknown) =>
      sendCode(send(t, { how: "computed", answerFix: fix }));
    expect(refused(fixAt(at.subtract(minutes(2)), HIDER))).toBe(
      "error.answer_fix_unusable",
    );
    expect(refused(fixAt(at, HIDER, 90))).toBe("error.answer_fix_unusable");
    // Fresh, but captured before the question was asked (30 s ago).
    expect(refused(fixAt(at.subtract(seconds(40)), HIDER))).toBe(
      "error.answer_fix_before_ask",
    );
    expect(last(t.sim).status).toBe("pending");
  });

  test("any hider-team member may send; the first one received wins (E-49)", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    expect(
      sendCode(
        send(t, { how: "computed", answerFix: fixAt(now(t), HIDER) }, B1),
      ),
    )
      .toBe("error.not_hider_team");
    expect(
      sendCode(
        send(t, { how: "computed", answerFix: fixAt(now(t), HIDER) }, SPEC),
      ),
    )
      .toBe("error.not_a_player");
  });

  test("the second answer is rejected as already answered", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(sendComputed(t));
    expect(
      sendCode(
        send(t, { how: "computed", answerFix: fixAt(now(t), HIDER) }, A2),
      ),
    )
      .toBe("error.already_answered");
  });

  test("unknown question, vetoed question", () => {
    const t = toSeeking();
    expect(
      sendCode(
        send(
          t,
          { how: "computed", answerFix: fixAt(now(t), HIDER) },
          undefined,
          "nope" as never,
        ),
      ),
    ).toBe("error.unknown_question");
    askOk(t, "radar.r1");
    t.sim.submit(
      intent("ApplyVeto", { questionId: last(t.sim).id, cardId: null }),
      "system",
    );
    expect(sendCode(sendComputed(t))).toBe("error.question_not_open");
  });

  test("null and not_within_reach are ordinary answers with a reward", () => {
    const t = toSeeking({ size: "M" });
    t.geo.forced.set("matching.museum", { kind: "null" });
    askOk(t, "matching.museum");
    expect(sendOk(sendComputed(t))).toContain("QuestionRewardEarned");
    expect(last(t.sim).answer!.answer).toEqual({ kind: "null" });

    t.sim.advance(minutes(1));
    t.geo.forced.set("tentacle.museums", { kind: "not_within_reach" });
    askOk(t, "tentacle.museums");
    sendOk(sendComputed(t));
    expect(last(t.sim).answer!.answer).toEqual({ kind: "not_within_reach" });
    expect(eventsOf(t.sim, "QuestionRewardEarned").at(-1)!.payload)
      .toMatchObject(
        { steps: [{ draw: 4, keep: 2 }] },
      );

    t.sim.advance(minutes(1));
    askOk(t, "tentacle.libraries");
    sendOk(sendComputed(t));
    expect(last(t.sim).answer!.answer).toEqual({
      kind: "place",
      featureId: "feature-1",
    });
  });

  test("the reward is the category's, repeated, with the modifiers passed on", () => {
    const t = toSeeking({
      hooks: {
        rewardModifiers: () => ({ soothsayerFactor: 3, chaliceBonusDraw: 1 }),
      },
    });
    askOk(t, "measuring.museum");
    sendOk(sendComputed(t));
    expect(eventsOf(t.sim, "QuestionRewardEarned")[0]!.payload).toEqual({
      questionId: "run-1-q1",
      category: "measuring",
      repetition: 1,
      steps: [{ draw: 3, keep: 1 }],
      soothsayerFactor: 3,
      chaliceBonusDraw: 1,
    });
  });

  test("a free question closes without a reward (Gilded, Impressionable Consumer)", () => {
    const t = toSeeking({
      hooks: { rewardModifiers: () => ({ forfeited: true }) },
    });
    askOk(t, "radar.r1");
    expect(sendOk(sendComputed(t))).toEqual([
      "AnswerComputed",
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionClosed",
    ]);
    expect(last(t.sim)).toMatchObject({
      status: "closed",
      outcome: "answered",
    });
  });

  test("the preview refreshes on a new anchor fix, at most every 10 s", () => {
    const t = toSeeking();
    askOk(t, "radar.r1", { hiderFix: fixAt(now(t), NOWHERE) });
    expect(last(t.sim).computation!.answer).toEqual({ kind: "no" });
    const refresh = (actor: "system" | typeof A2) =>
      t.sim.submit(
        intent("RefreshComputation", {
          questionId: last(t.sim).id,
          hiderFix: fixAt(now(t), HIDER),
        }),
        actor,
      );
    expect(
      refresh("system"),
    ).toMatchObject({ error: { code: "error.refresh_throttled" } });
    t.sim.advance(seconds(10));
    const r = refresh("system");
    expect(r.ok && r.events.map((e) => e.type)).toEqual(["AnswerComputed"]);
    expect(last(t.sim).computation!.answer).toEqual({ kind: "yes" });
    // The hider's own "Refresh location" is not throttled.
    const own = refresh(A2);
    expect(own.ok).toBe(true);
    expect(
      code(
        t.sim,
        intent("RefreshComputation", {
          questionId: last(t.sim).id,
          hiderFix: null,
        }),
        B1,
      ),
    ).toBe("error.not_hider_team");
  });
});

describe("asserted answers when location is unavailable (§4.7, E-47)", () => {
  test("accepted when the server has no fresh fix either", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    const r = send(t, {
      how: "asserted",
      answer: { kind: "no" },
      serverAnchorFix: fixAt(now(t).subtract(minutes(5)), HIDER),
    });
    expect(sendOk(r)).toEqual([
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionRewardEarned",
    ]);
    expect(last(t.sim).answer).toMatchObject({
      answer: { kind: "no" },
      publicProvenance: "asserted_location_unavailable",
      provenance: "asserted_location_unavailable",
    });
  });

  test("refused when the server holds a fresh anchor fix", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    expect(
      sendCode(
        send(t, {
          how: "asserted",
          answer: { kind: "no" },
          serverAnchorFix: fixAt(now(t), HIDER),
        }),
      ),
    ).toBe("error.fresh_location_available");
    expect(last(t.sim).status).toBe("pending");
  });

  test("the answer kind must be valid for the question", () => {
    const t = toSeeking({ size: "M" });
    askOk(t, "radar.r1");
    const asserted = (answer: unknown) =>
      sendCode(send(t, { how: "asserted", answer, serverAnchorFix: null }));
    expect(asserted({ kind: "closer" })).toBe("error.answer_kind_invalid");
    expect(asserted({ kind: "cannot_answer", reason: "subject_not_in_zone" }))
      .toBe("error.answer_kind_invalid");
    expect(asserted({ kind: "photo", mediaIds: ["m"] })).toBe(
      "error.answer_kind_invalid",
    );
  });

  test("a tentacle place must be a feature of the layer", () => {
    const t = toSeeking({ size: "M" });
    t.geo.features.set("museum", new Set(["m1"]));
    askOk(t, "tentacle.museums");
    const asserted = (featureId: string) =>
      send(t, {
        how: "asserted",
        answer: { kind: "place", featureId },
        serverAnchorFix: null,
      });
    expect(sendCode(asserted("m2"))).toBe("error.unknown_feature");
    sendOk(asserted("m1"));
    expect(last(t.sim).answer!.answer).toEqual({
      kind: "place",
      featureId: "m1",
    });
  });

  test("the next fresh fix checks it within 10 minutes and logs a mismatch", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(
      send(t, {
        how: "asserted",
        answer: { kind: "no" },
        serverAnchorFix: null,
      }),
    );
    t.sim.advance(minutes(3));
    const check = (actor: "system" | typeof B1 = "system") =>
      t.sim.submit(
        intent("CheckAssertedAnswer", {
          questionId: last(t.sim).id,
          hiderFix: fixAt(now(t), HIDER),
        }),
        actor,
      );
    expect(check(B1)).toMatchObject({
      error: { code: "error.system_only" },
    });
    const r = check();
    expect(r.ok && r.events.map((e) => [e.type, e.visibility])).toEqual([
      ["AssertedAnswerChecked", "server_only"],
    ]);
    expect(eventsOf(t.sim, "AssertedAnswerChecked")[0]!.payload).toMatchObject({
      asserted: { kind: "no" },
      computed: { kind: "yes" },
      matches: false,
    });
    expect(check()).toMatchObject({
      error: { code: "error.not_an_asserted_answer" },
    });
  });

  test("the check window closes after 10 minutes; computed answers are not checked", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(
      send(t, {
        how: "asserted",
        answer: { kind: "yes" },
        serverAnchorFix: null,
      }),
    );
    t.sim.advance(minutes(11));
    const r = t.sim.submit(
      intent("CheckAssertedAnswer", {
        questionId: last(t.sim).id,
        hiderFix: fixAt(now(t), HIDER),
      }),
      "system",
    );
    expect(!r.ok && r.error.code).toBe("error.check_window_closed");

    const c = toSeeking();
    askOk(c, "radar.r1");
    sendOk(sendComputed(c));
    const r2 = c.sim.submit(
      intent("CheckAssertedAnswer", {
        questionId: last(c.sim).id,
        hiderFix: fixAt(now(c), HIDER),
      }),
      "system",
    );
    expect(!r2.ok && r2.error.code).toBe("error.not_an_asserted_answer");
  });
});

describe("photo answers (§4.4.5)", () => {
  const photo = { kind: "photo", mediaIds: ["media-1"] };

  test("a photo earns the reward and is public as human", () => {
    const t = toSeeking();
    askOk(t, "photo.tree");
    expect(sendOk(send(t, { how: "human", answer: photo }))).toEqual([
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionRewardEarned",
    ]);
    expect(last(t.sim)).toMatchObject({
      outcome: "answered",
      answer: { publicProvenance: "human", provenance: "human" },
    });
    expect(eventsOf(t.sim, "QuestionRewardEarned")[0]!.payload).toMatchObject({
      steps: [{ draw: 1, keep: 1 }],
    });
  });

  test("cannot answer is a valid in-time answer with the reward", () => {
    const t = toSeeking();
    askOk(t, "photo.tree");
    sendOk(
      send(t, {
        how: "human",
        answer: { kind: "cannot_answer", reason: "subject_not_in_zone" },
      }),
    );
    expect(last(t.sim)).toMatchObject({ outcome: "cannot_answer" });
    expect(eventsOf(t.sim, "QuestionRewardEarned")).toHaveLength(1);
  });

  test("a late cannot-answer earns nothing", () => {
    const t = toSeeking();
    askOk(t, "photo.tree");
    t.sim.advance(minutes(11));
    sendOk(
      send(t, {
        how: "human",
        answer: {
          kind: "cannot_answer",
          reason: "end_game_vantage_unreachable",
        },
      }),
    );
    expect(last(t.sim).outcome).toBe("answered_late");
    expect(eventsOf(t.sim, "QuestionRewardEarned")).toHaveLength(0);
  });

  test("an empty photo, or the wrong route, is refused", () => {
    const t = toSeeking();
    askOk(t, "photo.tree");
    expect(
      sendCode(
        send(t, { how: "human", answer: { kind: "photo", mediaIds: [] } }),
      ),
    ).toBe("error.answer_kind_invalid");
    expect(sendCode(sendComputed(t))).toBe("error.answer_not_computable");
    expect(
      sendCode(
        send(t, { how: "asserted", answer: photo, serverAnchorFix: null }),
      ),
    ).toBe("error.answer_not_computable");

    const r = toSeeking();
    askOk(r, "radar.r1");
    expect(sendCode(send(r, { how: "human", answer: photo }))).toBe(
      "error.answer_not_human",
    );
  });
});

describe("Curse of the Trickster (§4.8, R12)", () => {
  const hooks = {
    tricksterAllowance: () => "curse-1",
    onAsked: ({ replacedQuestionId }: { replacedQuestionId: string | null }) =>
      replacedQuestionId === null ? { tricksterWindow: "curse-1" } : {},
  };

  test("the question is marked in the window", () => {
    const t = toSeeking({ hooks });
    askOk(t, "radar.r1");
    expect(last(t.sim).tricksterWindow).toBe("curse-1");
    expect(eventsOf(t.sim, "QuestionAsked")[0]!.payload).toMatchObject({
      tricksterWindow: "curse-1",
    });
  });

  test("a lie keeps the computed answer alongside and looks computed", () => {
    const t = toSeeking({ hooks });
    askOk(t, "radar.r1");
    expect(
      sendOk(
        send(t, {
          how: "override",
          answer: { kind: "no" },
          answerFix: fixAt(now(t), HIDER),
        }),
      ),
    ).toEqual([
      "AnswerComputed",
      "QuestionAnswered",
      "QuestionAnswerProvenance",
      "QuestionRewardEarned",
    ]);
    expect(eventsOf(t.sim, "QuestionAnswered")[0]!.payload).toMatchObject({
      answer: { kind: "no" },
      publicProvenance: "computed",
    });
    expect(eventsOf(t.sim, "QuestionAnswerProvenance")[0]!.payload)
      .toMatchObject({
        provenance: "trickster_override",
        computedAnswer: { kind: "yes" },
        tricksterInstance: "curse-1",
      });
    expect(last(t.sim).answer!.publicProvenance).toBe("computed");
  });

  test("any answer kind of the category is allowed, including null", () => {
    const t = toSeeking({ size: "M", hooks });
    askOk(t, "matching.museum");
    sendOk(
      send(t, { how: "override", answer: { kind: "null" }, answerFix: null }),
    );
    expect(last(t.sim).answer!.answer).toEqual({ kind: "null" });
    // Nothing was computed without a fix, and the lie still stands.
    expect(eventsOf(t.sim, "QuestionAnswerProvenance")[0]!.payload)
      .toMatchObject({
        computedAnswer: null,
      });
  });

  test("a false photo is public as human", () => {
    const t = toSeeking({ hooks });
    askOk(t, "photo.tree");
    sendOk(
      send(t, {
        how: "override",
        answer: { kind: "photo", mediaIds: ["fake"] },
        answerFix: null,
      }),
    );
    expect(last(t.sim).answer).toMatchObject({
      publicProvenance: "human",
      provenance: "trickster_override",
    });
  });

  test("an invalid lie is refused", () => {
    const t = toSeeking({ hooks });
    askOk(t, "radar.r1");
    expect(
      sendCode(
        send(t, {
          how: "override",
          answer: { kind: "closer" },
          answerFix: null,
        }),
      ),
    ).toBe("error.answer_kind_invalid");
  });

  test("without an allowance, a different answer is rejected", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    expect(
      sendCode(
        send(t, {
          how: "override",
          answer: { kind: "no" },
          answerFix: fixAt(now(t), HIDER),
        }),
      ),
    ).toBe("error.answer_must_match_computation");
    const used = toSeeking({
      hooks: { tricksterAllowance: () => null },
    });
    askOk(used, "radar.r1");
    expect(
      sendCode(
        send(used, {
          how: "override",
          answer: { kind: "no" },
          answerFix: null,
        }),
      ),
    ).toBe("error.answer_must_match_computation");
  });
});
