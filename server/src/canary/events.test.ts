// The canary for every event type, found from the event union. For each type,
// every field of a sample payload is changed on its own, and the projection
// for a seeker, a spectator and another member's private stream is compared
// before and after. The fields that make a difference must be the ones in
// `OUTSIDE_VIEW`, which people have read and agreed are not hider secrets.
//
// A new event type has no sample (it does not compile), no row in
// `OUTSIDE_VIEW` (it does not compile), and no rule (it does not compile).
// A new field on an old type, or a redaction that lets one through, shows up
// here as a field nobody has agreed to show.
import { assert, assertEquals } from "@std/assert";
import {
  type GameEvent,
  gameVisibility,
  type RevealState,
} from "@jetlag/rules";
import { SAMPLES } from "../realtime/sentinels.ts";
import {
  REVEAL_STATES,
  type RevealName,
  VIEWERS,
  visibleLeaves,
} from "./leaves.ts";
import { OUTSIDE_VIEW } from "./visible.ts";

const TYPES = Object.keys(gameVisibility.rules) as GameEvent["type"][];

Deno.test("canary: every event type has a sample and a reviewed row", () => {
  // The types already force this at compile time. This catches a cast.
  assertEquals(Object.keys(SAMPLES).sort(), [...TYPES].sort());
  assertEquals(Object.keys(OUTSIDE_VIEW).sort(), [...TYPES].sort());
});

Deno.test("canary: every state-based reveal in the rules has a state here", () => {
  // Reveals that the event itself triggers need no state. The others do, or a
  // reveal could open fields that this suite never looks at.
  const byEvent = new Set([
    "move_original_station",
    "time_trap",
    "long_shot_correct_guess",
  ]);
  for (const type of TYPES) {
    for (const reveal of gameVisibility.rules[type].reveals) {
      if (byEvent.has(reveal.kind)) continue;
      assert(
        reveal.kind in REVEAL_STATES,
        `${type} has the reveal ${reveal.kind}, which the canary suite does not set`,
      );
    }
  }
});

Deno.test("canary: seekers and spectators read exactly the reviewed fields of every event", () => {
  const problems: string[] = [];
  for (const type of TYPES) {
    const reviewed = OUTSIDE_VIEW[type];
    for (
      const [name, state] of Object.entries(REVEAL_STATES) as [
        RevealName,
        RevealState,
      ][]
    ) {
      const expectedBy = {
        seeker: new Set<string>([
          ...reviewed.base,
          ...(reviewed.seeker_only ?? []),
        ]),
        spectator: new Set<string>(reviewed.base),
      };
      if (name !== "base") {
        for (const f of reviewed[name] ?? []) {
          expectedBy.seeker.add(f);
          expectedBy.spectator.add(f);
        }
      }
      for (const viewer of ["seeker", "spectator"] as const) {
        const { visible, skipped } = visibleLeaves(
          type,
          SAMPLES[type],
          VIEWERS[viewer],
          state,
        );
        const expected = expectedBy[viewer];
        for (const field of skipped) {
          problems.push(`${type}.${field} cannot be changed by the suite`);
        }
        for (const field of visible) {
          if (!expected.has(field)) {
            problems.push(
              `${type}.${field} is now readable by a ${viewer} (${name}); ` +
                `if that is meant, add it to OUTSIDE_VIEW`,
            );
          }
        }
        for (const field of expected) {
          if (!visible.includes(field)) {
            problems.push(
              `${type}.${field} is in OUTSIDE_VIEW but a ${viewer} can no ` +
                `longer read it (${name}); remove it`,
            );
          }
        }
      }
    }
  }
  assertEquals(problems, []);
});

Deno.test("canary: another member's private stream gets nothing of any event", () => {
  // `actor_only` events go to one member's `user_private` stream. Anyone else's
  // stream must stay empty, whatever the payload.
  for (const type of TYPES) {
    for (const state of Object.values(REVEAL_STATES)) {
      const { visible } = visibleLeaves(
        type,
        SAMPLES[type],
        VIEWERS.other,
        state,
      );
      assertEquals(visible, [], type);
    }
  }
});
