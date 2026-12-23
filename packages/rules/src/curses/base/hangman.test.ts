// Curse of the Hidden Hangman: logged outcomes, cooldowns and the final wait
// (01 §3.5, §5.5 #4).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import {
  A2,
  B1,
  B2,
  card,
  code,
  curses,
  drawAll,
  HOST,
  intent,
  ok,
  type T,
  toSeeking,
} from "../scenario.ts";
import { fixAt, HIDER, NEAR } from "../../questions/scenario.ts";

const PHOTO = [{ kind: "photo", ref: "media-1" }];
const instance = (t: T) => curses(t)[0]!;

function castHangman(size: "S" | "M" | "L" = "S") {
  const t = toSeeking({ curse_hidden_hangman: 1, tb_2_3_5: 4 }, { size });
  drawAll(t);
  ok(
    t,
    intent("CastCurse", {
      cardId: card(t, "curse_hidden_hangman"),
      discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
    } as never),
  );
  return t;
}

const log = (t: T, result: string, actor = B1) =>
  t.sim.submit(
    intent("LogHangmanResult", { curseId: instance(t).id, result } as never),
    actor as never,
  );
const logOk = (t: T, result: string, actor = B1) => {
  const r = log(t, result, actor);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
};
const logCode = (t: T, result: string, actor = B1) => {
  const r = log(t, result, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
};
const askCode = (t: T) => {
  const r = t.sim.submit(
    intent("AskQuestion", {
      catalogId: "radar.r1",
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1 as never,
  );
  return r.ok ? "ok" : r.error.code;
};

describe("Hidden Hangman", () => {
  test("the cast gates questions and transit, with the losses from the catalog", () => {
    for (const [size, limit] of [["S", 1], ["M", 2], ["L", 3]] as const) {
      const t = castHangman(size);
      expect(instance(t)).toMatchObject({
        status: "active",
        gate: {
          blocks: ["questions", "transit"],
          by: "subgame",
          attemptCooldown: minutes(10),
        },
        subgame: { kind: "hangman", losses: 0, limit, finalWait: minutes(10) },
      });
      expect(askCode(t)).toBe("error.curse_gate_open");
    }
  });

  test("a won game is claimed like any clear and the hider confirms", () => {
    const t = castHangman("M");
    const id = instance(t).id;
    expect(
      code(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: [] } as never),
        HOST,
      ),
    ).toBe("error.not_a_seeker");
    expect(
      ok(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: [] } as never),
        B1,
      ),
    ).toEqual(["CurseClearClaimed"]);
    expect(
      ok(t, intent("ConfirmCurseClear", { curseId: id } as never), A2),
    ).toEqual(["CurseClearConfirmed", "CurseEnded"]);
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
    });
    expect(askCode(t)).toBe("ok");
  });

  test("a lost game starts the 10 minute cooldown between challenges", () => {
    const t = castHangman("M");
    const id = instance(t).id;
    expect(logOk(t, "seekers_lost")).toEqual([
      "CurseHangmanLossLogged",
      "CurseCooldownStarted",
    ]);
    expect(instance(t).subgame).toMatchObject({ losses: 1, limit: 2 });
    expect(instance(t).cooldowns.map((k) => k.key)).toEqual(["attempt"]);
    // No challenge, claim or second loss while the cooldown runs.
    expect(logCode(t, "seekers_lost", HOST)).toBe(
      "error.curse_cooldown_active",
    );
    expect(
      code(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: [] } as never),
        B2,
      ),
    ).toBe("error.curse_cooldown_active");
    t.sim.advance(minutes(9));
    expect(logCode(t, "seekers_lost")).toBe("error.curse_cooldown_active");
    t.sim.advance(minutes(1));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: [] } as never),
      B2,
    );
    expect(instance(t).gate!.status).toBe("claimed");
  });

  test("the last allowed loss starts the final wait, then the curse clears", () => {
    const t = castHangman("M");
    logOk(t, "seekers_lost");
    t.sim.advance(minutes(10));
    expect(logOk(t, "seekers_lost", HOST)).toEqual([
      "CurseHangmanLossLogged",
      "CurseCooldownStarted",
    ]);
    expect(instance(t).subgame).toMatchObject({ losses: 2 });
    expect(instance(t).cooldowns.map((k) => k.key)).toEqual([
      "attempt",
      "final_wait",
    ]);
    // The seekers can no longer challenge; the questions stay shut.
    expect(logCode(t, "seekers_lost")).toBe("error.curse_hangman_final_wait");
    expect(
      code(
        t,
        intent(
          "ClaimCurseClear",
          { curseId: instance(t).id, evidence: [] } as never,
        ),
        B1,
      ),
    ).toBe("error.curse_hangman_final_wait");
    t.sim.advance(minutes(9));
    expect(askCode(t)).toBe("error.curse_gate_open");
    t.sim.advance(minutes(1));
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
      gate: { status: "cleared", clearedVia: "timeout" },
    });
    expect(askCode(t)).toBe("ok");
  });

  test("a pause stops the final wait", () => {
    const t = castHangman("S");
    logOk(t, "seekers_lost");
    t.sim.advance(minutes(4));
    ok(
      t,
      { type: "Pause", payload: { reason: "safety" }, intentId: "pause" },
      B1,
    );
    t.sim.advance(minutes(30));
    ok(t, intent("ApproveResume"), B1);
    ok(t, intent("ApproveResume"), HOST);
    t.sim.advance(minutes(5));
    expect(instance(t).status).toBe("active");
    t.sim.advance(minutes(1));
    expect(instance(t).status).toBe("ended");
  });

  test("a hider who misses the reply window clears the curse at once", () => {
    const t = castHangman("L");
    expect(logCode(t, "hider_missed_reply", B1)).toBe("error.not_hider_team");
    expect(logOk(t, "hider_missed_reply", A2)).toEqual([
      "CurseClearConfirmed",
      "CurseEnded",
    ]);
    expect(instance(t)).toMatchObject({
      status: "ended",
      gate: { status: "cleared", clearedVia: "hider" },
    });
    expect(askCode(t)).toBe("ok");
  });

  test("results are refused while a claim is open or on other curses", () => {
    const t = castHangman("L");
    ok(
      t,
      intent(
        "ClaimCurseClear",
        { curseId: instance(t).id, evidence: [] } as never,
      ),
      B1,
    );
    expect(logCode(t, "seekers_lost")).toBe("error.curse_claim_open");
    // A dispute reopens the gate with the attempt cooldown.
    ok(
      t,
      intent("DisputeCurseClear", { curseId: instance(t).id } as never),
      HOST,
    );
    expect(logCode(t, "seekers_lost")).toBe("error.curse_cooldown_active");

    const u = toSeeking({ curse_zoologist: 1 });
    drawAll(u);
    ok(
      u,
      intent("CastCurse", {
        cardId: card(u, "curse_zoologist"),
        evidence: PHOTO,
        record: "bird",
      } as never),
    );
    expect(logCode(u, "seekers_lost")).toBe("error.curse_not_hangman");
  });
});
