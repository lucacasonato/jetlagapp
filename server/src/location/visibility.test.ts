import { assertEquals } from "@std/assert";
import type { RosterMember } from "@jetlag/rules";
import { T0, testGame } from "../push/testing.ts";
import { SEEKING } from "./testing.ts";
import {
  factsOfGame,
  locationAudience,
  type LocationFacts,
  playerOf,
  type RunLocationFacts,
  sharingAt,
  sharingNow,
} from "./visibility.ts";

const facts = (over: Partial<RunLocationFacts> | null = {}): LocationFacts => ({
  game: testGame(),
  run: over === null ? null : { ...SEEKING, ...over },
});

const member = (f: LocationFacts, id: string): RosterMember => playerOf(f, id)!;
const at = T0.subtract({ seconds: 5 });

Deno.test("who sees which side's position", () => {
  const f = facts();
  assertEquals(locationAudience(f, member(f, "ada"), at, T0), ["hider_team"]);
  assertEquals(locationAudience(f, member(f, "cy"), at, T0), [
    "seeker_side",
    "spectator",
    "hider_team",
  ]);
  const reversed = facts({ trackerReversed: true });
  assertEquals(locationAudience(reversed, member(reversed, "ada"), at, T0), [
    "hider_team",
    "seeker_side",
    "spectator",
  ]);
  assertEquals(locationAudience(reversed, member(reversed, "cy"), at, T0), [
    "seeker_side",
    "spectator",
  ]);
});

Deno.test("nobody sees anything outside a running run", () => {
  for (
    const phase of ["planning", "settlement", "scored", "aborted"] as const
  ) {
    const f = facts({ phase });
    assertEquals(locationAudience(f, member(f, "cy"), at, T0), [], phase);
  }
  const claim = facts({ phase: "found_pending" });
  assertEquals(locationAudience(claim, member(claim, "cy"), at, T0).length, 3);
  const none = facts(null);
  assertEquals(locationAudience(none, member(none, "cy"), at, T0), []);
  assertEquals(sharingNow(factsOfGame(testGame())), false);
});

Deno.test("a pause, a rest period or the Move window silences everyone", () => {
  const moving = facts({
    moveWindows: [{ start: T0.subtract({ seconds: 30 }), end: null }],
  });
  assertEquals(locationAudience(moving, member(moving, "cy"), at, T0), []);
  assertEquals(locationAudience(moving, member(moving, "ada"), at, T0), []);

  const paused: LocationFacts = {
    ...facts(),
    game: {
      ...testGame(),
      pauses: [{
        id: "p" as never,
        reason: "safety",
        pausedBy: "ada" as never,
        pausedAt: T0.subtract({ seconds: 30 }),
        resumedAt: null,
        closedBy: null,
        approvals: [],
        forcedResumeBy: null,
        resumePositions: [],
      }],
    },
  };
  assertEquals(sharingNow(paused), false);
  assertEquals(locationAudience(paused, member(paused, "cy"), at, T0), []);

  const resting: LocationFacts = {
    ...facts(),
    game: {
      ...testGame(),
      dayStart: { dayIndex: 2, opened: false, confirmations: [] },
    },
  };
  assertEquals(sharingNow(resting), false);
});

Deno.test("a fix is judged by when it was taken", () => {
  const f = facts({ hidingPeriodStartedAt: T0.subtract({ minutes: 10 }) });
  assertEquals(sharingAt(f, T0.subtract({ minutes: 11 })), false);
  assertEquals(sharingAt(f, T0.subtract({ minutes: 10 })), true);
  const ended = facts({
    hidingPeriodStartedAt: T0.subtract({ minutes: 10 }),
    endedAt: T0.subtract({ minutes: 2 }),
  });
  assertEquals(sharingAt(ended, T0.subtract({ minutes: 1 })), false);
});

Deno.test("spectators and members who left never share", () => {
  const f = facts();
  assertEquals(playerOf(f, "eve"), undefined);
  assertEquals(playerOf(f, "nobody"), undefined);
  const left: LocationFacts = {
    ...f,
    game: { ...f.game, leftMembers: ["cy" as never] },
  };
  assertEquals(playerOf(left, "cy"), undefined);
});
