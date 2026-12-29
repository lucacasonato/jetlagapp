import { loadTemporal } from "@jetlag/time";
import { expect, test } from "vitest";
import { playersOf } from "./players-model.ts";

await loadTemporal();

const now = Temporal.Instant.from("2026-06-01T10:00:00Z");
const facts = {
  viewer: "m-ana",
  teams: [
    { id: "t-red", name: "Reds", color: "red" },
    { id: "t-blue", name: "Blues", color: "blue" },
  ],
  members: [
    {
      membershipId: "m-ana",
      displayName: "Ana",
      teamId: "t-red",
      isHost: true,
    },
    {
      membershipId: "m-ben",
      displayName: "Ben",
      teamId: "t-red",
      isHost: false,
    },
    {
      membershipId: "m-cy",
      displayName: "Cy",
      teamId: "t-blue",
      isHost: false,
    },
  ],
};

test("every team with its members, you first, and each team's side", () => {
  const view = playersOf({
    facts,
    run: { hiderTeamId: "t-blue", phase: "seeking", anchor: "m-cy" },
    located: [{ id: "m-ben", fixAt: now.subtract({ seconds: 90 }) }],
    now,
  });
  expect(view.teams.map((t) => [t.name, t.role])).toEqual([
    ["Reds", "seeking"],
    ["Blues", "hiding"],
  ]);
  const reds = view.teams[0]!.members;
  expect(reds.map((m) => [m.name, m.you, m.host])).toEqual([
    ["Ana", true, true],
    ["Ben", false, false],
  ]);
  expect(reds[1]!.location).toEqual({
    kind: "seen",
    age: Temporal.Duration.from({ minutes: 1, seconds: 30 }),
  });
  expect(reds[0]!.location).toEqual({ kind: "none" });
  // A seeker never sees the hider team's locations, nor its anchor.
  const cy = view.teams[1]!.members[0]!;
  expect(cy.location).toEqual({ kind: "private" });
  expect(cy.anchor).toBe(false);
  expect(view.canTakeAnchor).toBe(false);
});

test("a hider of a team of several sees the anchor and can take it", () => {
  const view = playersOf({
    facts,
    run: { hiderTeamId: "t-red", phase: "hiding_period", anchor: "m-ben" },
    located: [],
    now,
  });
  const reds = view.teams[0]!.members;
  expect(reds.find((m) => m.name === "Ben")!.anchor).toBe(true);
  expect(view.canTakeAnchor).toBe(true);
  const taken = playersOf({
    facts,
    run: { hiderTeamId: "t-red", phase: "seeking", anchor: "m-ana" },
    located: [],
    now,
  });
  expect(taken.canTakeAnchor).toBe(false);
});

test("between runs there are no sides and no anchor", () => {
  const view = playersOf({ facts, run: undefined, located: [], now });
  expect(view.teams.every((t) => t.role === undefined)).toBe(true);
  expect(view.canTakeAnchor).toBe(false);
});
