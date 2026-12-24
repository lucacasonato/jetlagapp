// The `play` machine on a real game with a correction: the state of RULES-13's
// `CorrectingSimulation` is what the server holds, and the CLI refolds the
// stored events to the same state.
import { assertEquals } from "@std/assert";
import type { AdminEventWire, AdminGameWire } from "@jetlag/api";
import {
  defaultRunSettings,
  type DomainEvent,
  initialGameState,
  initialPlayState,
} from "@jetlag/rules";
import { minutes } from "@jetlag/time";
import {
  B1,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "../../../../packages/rules/src/corrections/scenario.ts";
import {
  fixAt,
  HIDER,
  NEAR,
  roster,
  ZONE,
} from "../../../../packages/rules/src/questions/scenario.ts";
import { decodeJson, encodeJson, type Json } from "./codec.ts";
import { MACHINES } from "./machines.ts";
import { replayGame, toDomainEvent } from "./replay.ts";

function stored(e: DomainEvent): AdminEventWire {
  return {
    seq: e.seq,
    type: e.type,
    schemaVersion: 1,
    at: e.at.toString(),
    payload: encodeJson({
      actor: e.actor,
      visibility: e.visibility,
      ...(e.runId === undefined ? {} : { runId: e.runId }),
      ...(e.publicRedaction === undefined
        ? {}
        : { publicRedaction: e.publicRedaction }),
      payload: e.payload,
    }),
  };
}

function correctedGame(): T {
  const t = toSeeking();
  ok(
    t,
    intent("AskQuestion", {
      catalogId: "radar.r1",
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1,
  );
  const questionId = run(t).questions.at(-1)!.id;
  ok(
    t,
    intent("SendAnswer", {
      questionId,
      how: "asserted",
      answer: { kind: "yes" },
      serverAnchorFix: null,
    } as never),
  );
  ok(
    t,
    intent("ProposeCorrection", {
      change: { kind: "fix_answer", questionId, answer: { kind: "no" } },
      reason: "fix",
    } as never),
    B1,
  );
  t.sim.advance(minutes(5));
  ok(
    t,
    intent("ForceCorrection", {
      correctionId: "correction-1",
      confirmed: true,
    } as never),
    HOST,
  );
  return t;
}

const game = (lastSeq: number): AdminGameWire => ({
  gameId: "game-1",
  rulesVersion: "1.0.0",
  geoEngineVersion: "1.0.0",
  contentVersion: "1.0.0",
  seedCommitment: "abc",
  startedAt: "2026-12-23T10:00:00.000Z",
  endedAt: null,
  lastSeq,
  machine: "play",
  stateSchemaVersion: 1,
  eventSchemaVersion: 1,
  initialState: encodeJson(
    initialPlayState(
      initialGameState({
        roster,
        timeZone: ZONE,
        schedule: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      }),
      defaultRunSettings("S", "metric", {}),
    ),
  ),
});

Deno.test("play machine: the refold equals the state of a server that refolds", () => {
  const t = correctedGame();
  const events = t.sim.events.map(stored);
  const verdict = replayGame({
    game: game(events.length),
    events,
    server: {
      seq: events.length,
      state: encodeJson(t.sim.state),
    },
  });
  assertEquals(verdict.kind, "match");
  assertEquals(verdict.kind === "match" && verdict.corrections, 1);
});

Deno.test("play machine: a server that never refolds is caught", () => {
  const t = correctedGame();
  const events = t.sim.events.map(stored);
  const g = game(events.length);
  // What an actor that only evolves one event at a time would hold.
  let plain = decodeJson(g.initialState as Json);
  for (const e of events) {
    plain = MACHINES.play!.evolve(plain, toDomainEvent(g.gameId, e));
  }
  const verdict = replayGame({
    game: g,
    events,
    server: { seq: events.length, state: encodeJson(plain) },
  });
  assertEquals(verdict.kind, "mismatch");
  assertEquals(verdict.kind === "mismatch" && verdict.matchesPlainFold, true);
});
