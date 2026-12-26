// Which items carry their game log position (`logSeq`), and that every path
// that builds an item agrees (SRV-13c).
import { assertEquals } from "@std/assert";
import type { StreamItem } from "@jetlag/api/realtime";
import { carriesLogSeq, itemOfStored } from "./wire.ts";

const VIEWS: StreamItem["view"][] = ["full", "redacted", "revealed"];
const REVEALS = [
  undefined,
  "end_of_run",
  "end_of_game",
  "time_trap",
  "move_original_station",
];

Deno.test("only the hider team stream and end-of-run reveals carry a log position", () => {
  for (const view of VIEWS) {
    for (const revealedBy of REVEALS) {
      // The hider team gets everything but redacted items.
      assertEquals(
        carriesLogSeq("hider_team", view, revealedBy),
        view !== "redacted",
        `hider_team ${view} ${revealedBy}`,
      );
      // Seekers and spectators: the reveal that opens a correction's targets.
      for (const stream of ["seeker_side", "spectator"]) {
        assertEquals(
          carriesLogSeq(stream, view, revealedBy),
          view === "revealed" && revealedBy === "end_of_run",
          `${stream} ${view} ${revealedBy}`,
        );
      }
      // Never on a member's own stream, or on an unknown one.
      for (const stream of ["user_private:mem_ada", "other"]) {
        assertEquals(carriesLogSeq(stream, view, revealedBy), false, stream);
      }
    }
  }
});

Deno.test("itemOfStored sets logSeq from the log position, never from the stream position", () => {
  const body = (view: string, revealedBy?: string) => ({
    at: { $instant: "2026-12-23T10:00:00Z" },
    view,
    ...(revealedBy === undefined ? {} : { revealedBy }),
    payload: {},
  });
  const hider = itemOfStored("hider_team", 3, 11, "GamePaused", body("full"));
  assertEquals(hider.seq, 3);
  assertEquals(hider.logSeq, 11);

  const redacted = itemOfStored(
    "seeker_side",
    3,
    11,
    "ZoneChanged",
    body("redacted"),
  );
  assertEquals("logSeq" in redacted, false);

  const revealed = itemOfStored(
    "spectator",
    4,
    12,
    "CorrectionApplied",
    body("revealed", "end_of_run"),
  );
  assertEquals(revealed.logSeq, 12);

  const own = itemOfStored(
    "user_private:mem_ada",
    1,
    13,
    "ChannelRead",
    body("full"),
  );
  assertEquals("logSeq" in own, false);
});
