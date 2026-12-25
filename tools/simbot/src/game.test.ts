// Bots play whole games against the real server, which runs in this process
// and is reached over loopback HTTP and WebSocket. The server clock is a sim
// clock the bots move through the dev route.
import { assert, assertEquals } from "@std/assert";
import { playGame, type Report } from "./game.ts";
import { startInProc } from "./stack.ts";
import type { Strategy } from "./strategy.ts";

async function play(
  players: number,
  seed: number,
  strategy: Strategy = "spread",
): Promise<Report> {
  const stack = await startInProc();
  try {
    return await playGame({ stack, players, seed, strategy });
  } finally {
    await stack.stop();
  }
}

function assertPlayed(report: Report, players: number) {
  assertEquals(report.failures, []);
  assertEquals(report.serverErrors, 0);
  assertEquals(report.serverLog, []);
  assertEquals(report.status, "completed");
  assert(report.ok);
  assertEquals(report.players, players);
  // Each team hid once.
  assertEquals(report.runs.map((r) => r.status), ["done", "done"]);
  assert(report.winner !== null);
  assertEquals(report.accepted["StartHidingPeriod"], 2);
  assertEquals(report.accepted["DeclareStation"], 2);
  assertEquals(report.accepted["AskQuestion"], 6);
  assertEquals(report.accepted["SendAnswer"], 6);
  assertEquals(report.accepted["ClaimFound"], 2);
  assertEquals(report.accepted["ConfirmFound"], 2);
  assertEquals(report.refused, {});
  // The hiding period of a small game is half an hour.
  assert(report.simMinutes >= 60, `${report.simMinutes} minutes`);
  // The sockets saw every event the views hold. A socket that dropped on a
  // jump of the sim clock resumed from its cursors, so that is not counted.
  assertEquals(report.realtime.length, players);
  for (const r of report.realtime) {
    assertEquals(r.behind, []);
    assert(r.events > 20);
  }
}

Deno.test("three bots play a small game to its end", async () => {
  const report = await play(3, 1);
  assertPlayed(report, 3);
  // Cards were drawn and a curse was played along the way.
  assert((report.accepted["ResolveDrawOffer"] ?? 0) > 0);
  assert((report.accepted["CastCurse"] ?? 0) > 0);
});

Deno.test("the same seed makes the bots choose the same", async () => {
  const first = await play(4, 2, "radar");
  const again = await play(4, 2, "radar");
  assertPlayed(first, 4);
  assertPlayed(again, 4);
  assertEquals(first.actionHash, again.actionHash);
  assertEquals(first.questions, again.questions);
  // The radar strategy starts with the large radars.
  assert(first.questions[0]!.startsWith("radar."));
});
