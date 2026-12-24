// Corrections of hider-team facts and of curse clears, and who sees them
// (01 §8.3, §9, RULES-13).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { gameVisibility } from "../events.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import type { CardId } from "../deck/state.ts";
import type { CorrectionChange, CorrectionId } from "./state.ts";
import {
  A2,
  B1,
  B2,
  code,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "./scenario.ts";

const ID = "correction-1" as CorrectionId;
const SEEKERS: Viewer = { class: "seeker_side" };
const HIDERS: Viewer = { class: "hider_team" };

const propose = (t: T, change: CorrectionChange, actor: string) =>
  ok(
    t,
    intent("ProposeCorrection", { change, reason: "SECRET reason" } as never),
    actor,
  );
const proposeCode = (t: T, change: CorrectionChange, actor: string) =>
  code(
    t,
    intent("ProposeCorrection", { change, reason: "SECRET reason" } as never),
    actor,
  );
const approve = (t: T, actor: string) =>
  ok(t, intent("ApproveCorrection", { correctionId: ID } as never), actor);

const seen = (t: T, viewer: Viewer, type: string) =>
  t.sim.events.filter((e) => e.type === type).map((e) =>
    gameVisibility.project(e, viewer, NO_REVEALS)
  );

function discardOne(t: T): CardId {
  ok(
    t,
    intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
    "system",
  );
  ok(
    t,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" },
      draw: 3,
      keep: "all",
    } as never),
    "system",
  );
  const id = run(t).deck.hand[0]!.id;
  ok(t, intent("DiscardCards", { cardIds: [id] }), HOST);
  return id;
}

describe("restoring a discarded card", () => {
  test("the hider team and one seeker approve; the card is back in the hand", () => {
    const t = toSeeking();
    const id = discardOne(t);
    const handSize = run(t).deck.hand.length;
    expect(run(t).deck.hand.some((c) => c.id === id)).toBe(false);

    expect(
      propose(t, { kind: "restore_card", runId: run(t).id, cardId: id }, HOST),
    )
      .toEqual(["CorrectionProposed"]);
    expect(t.sim.state.corrections.corrections[0]).toMatchObject({
      approvalPolicy: "hider_team",
      scope: "hider_team",
    });
    approve(t, B1);
    // The hider team needs a majority: A2 as well.
    expect(t.sim.state.corrections.corrections[0]!.status).toBe("proposed");
    expect(approve(t, A2)).toEqual(["CorrectionApproved", "CorrectionApplied"]);
    expect(run(t).deck.hand).toHaveLength(handSize + 1);
    expect(run(t).deck.hand.some((c) => c.id === id)).toBe(true);
    expect(run(t).deck.discardPile.some((c) => c.id === id)).toBe(false);
    // The discard is still in the log.
    expect(eventsOf(t, "CardsDiscarded")).toHaveLength(1);
  });

  test("seekers cannot propose it and see only a bare notice", () => {
    const t = toSeeking();
    const id = discardOne(t);
    const change: CorrectionChange = {
      kind: "restore_card",
      runId: run(t).id,
      cardId: id,
    };
    expect(proposeCode(t, change, B1)).toBe("error.not_hider_team");
    propose(t, change, HOST);

    const [forSeekers] = seen(t, SEEKERS, "CorrectionProposed");
    expect(forSeekers!.view).toBe("redacted");
    expect(forSeekers!.payload).toEqual({
      correctionId: ID,
      scope: "hider_team",
      approvalPolicy: "hider_team",
      disputeId: null,
    });
    const text = JSON.stringify(forSeekers);
    for (const secret of [id, "restore_card", "SECRET"]) {
      expect(text).not.toContain(secret);
    }
    const [forHiders] = seen(t, HIDERS, "CorrectionProposed");
    expect(forHiders!.view).toBe("full");
    expect(JSON.stringify(forHiders)).toContain("restore_card");

    approve(t, B1);
    approve(t, A2);
    const [applied] = seen(t, SEEKERS, "CorrectionApplied");
    expect(Object.keys(applied!.payload as object).sort()).toEqual([
      "correctionId",
      "disputeId",
      "scope",
      "via",
    ]);
  });

  test("a card that was not discarded has nothing to restore", () => {
    const t = toSeeking();
    discardOne(t);
    expect(
      proposeCode(
        t,
        {
          kind: "restore_card",
          runId: run(t).id,
          cardId: run(t).deck.hand[0]!.id,
        },
        HOST,
      ),
    ).toBe("error.correction_no_target");
  });
});

describe("changing the station", () => {
  test("replaces the declared station and the zone, and keeps the old events", () => {
    const t = toSeeking();
    const zone = eventsOf(t, "ZoneChanged")[0]!;
    propose(t, {
      kind: "change_station",
      runId: run(t).id,
      stationId: "s2" as never,
    }, A2);
    expect(t.sim.state.corrections.corrections[0]!.targetSeqs).toHaveLength(2);
    approve(t, HOST);
    approve(t, B2);
    expect(run(t).station).toBe("s2");
    expect(run(t).zones).toHaveLength(1);
    expect(run(t).zones[0]).toMatchObject({
      stationId: "s2",
      cause: "correction",
      center: { lat: 47.01, lon: 8.0 },
      validFrom: zone.payload.validFrom,
    });
    expect(eventsOf(t, "ZoneChanged")).toEqual([zone]);
    // Seekers learn nothing: not the kind, not the station.
    const text = JSON.stringify([
      ...seen(t, SEEKERS, "CorrectionProposed"),
      ...seen(t, SEEKERS, "CorrectionApplied"),
    ]);
    expect(text).not.toContain("s2");
    expect(text).not.toContain("change_station");
  });

  test("only an official station is accepted", () => {
    const t = toSeeking();
    expect(
      proposeCode(
        t,
        {
          kind: "change_station",
          runId: run(t).id,
          stationId: "nope" as never,
        },
        A2,
      ),
    ).toBe("error.unknown_station");
  });
});

describe("reverting a curse clear", () => {
  const DEST = { lat: 47.001, lon: 8.001 };
  const PHOTO = [{ kind: "photo", ref: "media-1" }];

  function cleared() {
    const t = toSeeking({ curse_mediocre_travel_agent: 1 });
    ok(
      t,
      intent("ChangeHandLimit", { unlimited: true, cause: "test" }),
      "system",
    );
    ok(
      t,
      intent("GrantDraw", {
        source: { kind: "powerup", cardId: "x" },
        draw: 1,
        keep: "all",
      } as never),
      "system",
    );
    ok(
      t,
      intent("CastCurse", {
        cardId: run(t).deck.hand[0]!.id,
        params: { destination: DEST },
      } as never),
    );
    const curseId = run(t).curses.instances[0]!.id;
    ok(t, intent("StartCurseDwell", { curseId } as never), B2);
    t.sim.advance(minutes(5));
    ok(t, intent("ClaimCurseClear", { curseId, evidence: PHOTO } as never), B1);
    ok(t, intent("ConfirmCurseClear", { curseId } as never), A2);
    return { t, curseId };
  }

  test("seekers and one hider approve; the claim is disputed instead", () => {
    const { t, curseId } = cleared();
    expect(run(t).curses.instances[0]!.gate).toMatchObject({
      status: "cleared",
    });
    expect(run(t).scoring.watches).toHaveLength(1);
    const confirmed = eventsOf(t, "CurseClearConfirmed")[0]!;

    propose(t, { kind: "revert_curse_clear", curseId }, A2);
    // The confirm and the watch it registered go together.
    expect(t.sim.state.corrections.corrections[0]).toMatchObject({
      approvalPolicy: "seeker_side",
      targetSeqs: [confirmed.seq, confirmed.seq + 1],
      scope: "public",
    });
    // The seekers see what is proposed.
    expect(seen(t, SEEKERS, "CorrectionProposed")[0]!.payload).toMatchObject({
      kind: "revert_curse_clear",
    });
    approve(t, B1);
    expect(t.sim.state.corrections.corrections[0]!.status).toBe("proposed");
    approve(t, B2);
    expect(t.sim.state.corrections.corrections[0]!.status).toBe("applied");

    const c = run(t).curses.instances[0]!;
    expect(c.gate).toMatchObject({ status: "open", claim: null });
    expect(c.attempts.map((a) => a.outcome)).toEqual(["fail"]);
    expect(run(t).scoring.watches).toEqual([]);
    expect(eventsOf(t, "CurseClearConfirmed")).toEqual([confirmed]);
  });
});
