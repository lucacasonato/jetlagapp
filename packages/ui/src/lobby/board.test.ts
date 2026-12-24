import { expect, test } from "vitest";
import { userText } from "../msg.ts";
import { destinations, inHidingOrder, moveInOrder } from "./board.ts";
import type { BoardTeam } from "./board.ts";

const team = (id: string): BoardTeam => ({
  team: { id, name: userText(id), slot: "team.1" },
  players: [],
});
const teams = [team("a"), team("b"), team("c")];
const ids = (list: readonly BoardTeam[]) => list.map((e) => e.team.id);

test("teams show in the hiding order, unlisted teams last in list order", () => {
  expect(ids(inHidingOrder(teams, ["c", "a"]))).toEqual(["c", "a", "b"]);
  expect(ids(inHidingOrder(teams, undefined))).toEqual(["a", "b", "c"]);
});

test("a team moves one place earlier or later and stops at the ends", () => {
  expect(moveInOrder(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
  expect(moveInOrder(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
  expect(moveInOrder(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
  expect(moveInOrder(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  expect(moveInOrder(["a", "b"], "missing", 1)).toEqual(["a", "b"]);
});

test("a player can go to every other team and to the unassigned list", () => {
  expect(destinations(teams, "a")).toEqual(["b", "c", null]);
  expect(destinations(teams, null)).toEqual(["a", "b", "c"]);
});
