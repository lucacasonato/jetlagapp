// Who sees which question event (01 §9, R12), and that replaying the events
// gives the same state.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import { replay } from "../harness.ts";
import type { Viewer } from "../visibility.ts";
import { questionVisibility } from "./state.ts";
import {
  askOk,
  eventsOf,
  fixAt,
  intent,
  last,
  now,
  ok,
  project,
  send,
  sendComputed,
  sendOk,
  type T,
  toSeeking,
} from "./scenario.ts";

const hider: Viewer = { class: "hider_team" };
const seeker: Viewer = { class: "seeker_side" };
const spectator: Viewer = { class: "spectator" };

/** A value no seeker may ever see in a projected event. */
const SECRET_LAT = 46.98765;
const SECRET = { lat: SECRET_LAT, lon: 8.0 };

const hooks = {
  tricksterAllowance: () => "curse-1",
  onAsked: ({ replacedQuestionId }: { replacedQuestionId: string | null }) =>
    replacedQuestionId === null ? { tricksterWindow: "curse-1" } : {},
};

function answered(lie: boolean): T {
  const t = toSeeking({ hooks });
  askOk(t, "radar.r1", { hiderFix: fixAt(now(t), SECRET) });
  t.sim.advance(minutes(1));
  const answerFix = fixAt(now(t), SECRET);
  sendOk(
    lie
      ? send(t, { how: "override", answer: { kind: "yes" }, answerFix })
      : send(t, { how: "computed", answerFix }),
  );
  return t;
}

const types = (t: T, viewer: Viewer) =>
  project(t.sim, viewer).map((p) => p.type);

describe("what seekers see of a question", () => {
  test("the ask, the answer and the public provenance only", () => {
    const t = answered(false);
    const seen = types(t, seeker);
    expect(seen).toContain("QuestionAsked");
    expect(seen).toContain("QuestionAnswered");
    expect(seen).not.toContain("AnswerComputed");
    expect(seen).not.toContain("QuestionAnswerProvenance");
    expect(types(t, spectator)).toEqual(seen);
    const reward = project(t.sim, seeker).find((p) =>
      p.type === "QuestionRewardEarned"
    )!;
    expect(reward.view).toBe("redacted");
    expect(reward.payload).toEqual({ questionId: "run-1-q1" });
  });

  test("nothing derived from the hider's location reaches them", () => {
    const t = answered(true);
    for (const viewer of [seeker, spectator]) {
      const json = JSON.stringify(project(t.sim, viewer));
      expect(json).not.toContain(String(SECRET_LAT));
      for (
        const word of [
          "hiderLat",
          "distanceM",
          "borderline",
          "answerFix",
          "hiderFix",
          "trickster_override",
          "tricksterInstance",
          "computedAnswer",
          "computationId",
        ]
      ) {
        expect(json).not.toContain(word);
      }
    }
    // The hider team sees all of it.
    const full = JSON.stringify(project(t.sim, hider));
    expect(full).toContain(String(SECRET_LAT));
    expect(full).toContain("trickster_override");
  });

  test("a lie looks exactly like a truth in the window (R12)", () => {
    const shape = (t: T) =>
      project(t.sim, seeker).map((p) => ({
        type: p.type,
        view: p.view,
        keys: Object.keys(p.payload as object).sort(),
        provenance: (p.payload as { publicProvenance?: string })
          .publicProvenance,
        window: (p.payload as { tricksterWindow?: string }).tricksterWindow,
      }));
    expect(shape(answered(true))).toEqual(shape(answered(false)));
    expect(
      project(answered(true).sim, seeker).find((p) =>
        p.type === "QuestionAsked"
      )!
        .payload,
    ).toMatchObject({ tricksterWindow: "curse-1" });
  });

  test("the true provenance opens at the end of the run", () => {
    const t = answered(true);
    const after = project(t.sim, seeker, true);
    const provenance = after.find((p) =>
      p.type === "QuestionAnswerProvenance"
    )!;
    expect(provenance.view).toBe("revealed");
    expect(provenance.payload).toMatchObject({
      provenance: "trickster_override",
      computedAnswer: { kind: "no" },
    });
    expect(after.some((p) => p.type === "AnswerComputed")).toBe(true);
  });

  test("the card behind a veto stays with the hider team", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    ok(
      t.sim,
      intent("ApplyVeto", { questionId: last(t.sim).id, cardId: "veto-card" }),
      "system",
    );
    const asSeen = project(t.sim, seeker).find((p) =>
      p.type === "QuestionVetoed"
    )!;
    expect(asSeen.view).toBe("redacted");
    expect(asSeen.payload).toEqual({ questionId: "run-1-q1" });
    const forHider = project(t.sim, hider).find((p) =>
      p.type === "QuestionVetoed"
    )!;
    expect(forHider.payload).toMatchObject({ cardId: "veto-card" });
  });

  test("the asserted-answer check is for the server, then for everyone after the run", () => {
    const t = toSeeking();
    askOk(t, "radar.r1");
    sendOk(
      send(t, {
        how: "asserted",
        answer: { kind: "no" },
        serverAnchorFix: null,
      }),
    );
    ok(
      t.sim,
      intent("CheckAssertedAnswer", {
        questionId: last(t.sim).id,
        hiderFix: fixAt(now(t), { lat: 47, lon: 8 }),
      }),
      "system",
    );
    for (const viewer of [hider, seeker, spectator]) {
      expect(types(t, viewer)).not.toContain("AssertedAnswerChecked");
    }
    expect(
      project(t.sim, seeker, true).some((p) =>
        p.type === "AssertedAnswerChecked"
      ),
    ).toBe(true);
    // The public badge is visible to seekers.
    expect(
      project(t.sim, seeker).find((p) => p.type === "QuestionAnswered")!
        .payload,
    ).toMatchObject({ publicProvenance: "asserted_location_unavailable" });
  });

  test("every question event type has a rule", () => {
    const table = gameVisibility.table();
    for (const type of Object.keys(questionVisibility)) {
      expect(table).toHaveProperty(type);
    }
    expect(Object.keys(questionVisibility).sort()).toEqual([
      "AnswerComputed",
      "AssertedAnswerChecked",
      "DeadlineReminderDue",
      "QuestionAnswerProvenance",
      "QuestionAnswered",
      "QuestionAsked",
      "QuestionAutoResolved",
      "QuestionClosed",
      "QuestionDeadlinePassed",
      "QuestionDeadlinesExtended",
      "QuestionRandomized",
      "QuestionRewardEarned",
      "QuestionVetoed",
      "ThermometerCancelled",
      "ThermometerStarted",
    ]);
  });
});

describe("replay", () => {
  test("the events rebuild the state", () => {
    const t = toSeeking({
      settings: { randomizeIncludesCustomRadar: true },
      hooks,
    });
    // A late answer, a randomize, a thermometer and a veto.
    askOk(t, "radar.r1");
    t.sim.advance(minutes(8));
    sendOk(sendComputed(t));
    askOk(t, "matching.zoo");
    ok(
      t.sim,
      intent("ApplyRandomize", {
        questionId: last(t.sim).id,
        via: "card",
        cardId: "c",
        pick: "matching.museum",
        hiderFix: fixAt(now(t), { lat: 47, lon: 8 }),
      }),
      "system",
    );
    sendOk(sendComputed(t));
    t.sim.advance(minutes(1));
    ok(
      t.sim,
      intent("StartThermometer", {
        catalogId: "thermometer.t1",
        startFix: fixAt(now(t), { lat: 47, lon: 7.99 }),
        manualPin: false,
      }),
      "b1" as never,
    );
    askOk(t, "photo.tree");
    t.sim.advance(minutes(12));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed").length).toBeGreaterThan(1);
    const rebuilt = replay(t.machine, t.initial, t.sim.events);
    expect(rebuilt).toEqual(t.sim.state);
  });
});
