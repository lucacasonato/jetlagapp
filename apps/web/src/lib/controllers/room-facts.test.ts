import { expect, test } from "vitest";
import { factsOf, hasUnnamed, type RoomWire, withNames } from "./room-facts.ts";

const room = (names: readonly string[]): RoomWire =>
  ({
    id: "room_1",
    settings: {
      size: "S",
      units: "metric",
      timeZone: "Europe/Monaco",
      mapVersionId: "mv_1",
    },
    viewer: { membershipId: "mbr_0" },
    teams: [{ id: "tem_1", name: "Reds", color: "red" }],
    members: names.map((displayName, i) => ({
      membershipId: `mbr_${i}`,
      displayName,
      teamId: "tem_1",
      role: i === 0 ? "owner" : "member",
    })),
    game: { hidingOrder: ["tem_1"], startedAt: "2026-06-01T10:00:00Z" },
  }) as unknown as RoomWire;

const standIn = (n: number) => `Player ${n}`;

test("a player whose profile has no name yet is shown as a numbered stand-in, never blank", () => {
  const facts = factsOf(room(["Ana", "", "  "]), standIn)!;
  expect(facts.members.map((m) => m.displayName)).toEqual([
    "Ana",
    "Player 2",
    "Player 3",
  ]);
  expect(facts.members.map((m) => m.unnamed)).toEqual([
    undefined,
    true,
    true,
  ]);
  expect(hasUnnamed(facts)).toBe(true);
  expect(hasUnnamed(factsOf(room(["Ana", "Leo"]), standIn)!)).toBe(false);
});

test("a name set later replaces the stand-in and nothing else changes", () => {
  const before = factsOf(room(["Ana", ""]), standIn)!;
  const after = withNames(before, factsOf(room(["Ana", "Leo"]), standIn)!);
  expect(after.members.map((m) => m.displayName)).toEqual(["Ana", "Leo"]);
  expect(hasUnnamed(after)).toBe(false);
  expect(after.viewer).toBe(before.viewer);
  // Still nameless: the same facts come back, so nothing is redrawn.
  expect(withNames(before, factsOf(room(["Ana", ""]), standIn)!)).toBe(before);
  // A name that was there is not touched by a later read.
  expect(
    withNames(after, factsOf(room(["Ana", "Renamed"]), standIn)!),
  ).toBe(after);
});
