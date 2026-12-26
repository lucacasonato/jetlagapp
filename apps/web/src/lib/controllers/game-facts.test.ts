import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { byName, filterStations, type Station } from "../station-list.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";
import { deriveGame, playing, roleOf, thirdTabFor } from "./game-model.ts";

const stations: Station[] = [
  { id: "s1", name: "Gare de Monaco", lat: 43.73, lon: 7.42 },
  { id: "s2", name: "Écluse", lat: 43.74, lon: 7.43 },
  { id: "s3", name: "Larvotto", lat: 43.74, lon: 7.44 },
];

test("stations are searched by every word, ignoring case and accents", () => {
  expect(filterStations(stations, "").length).toBe(3);
  expect(filterStations(stations, "ecluse").map((s) => s.id)).toEqual(["s2"]);
  expect(filterStations(stations, "GARE monaco").map((s) => s.id)).toEqual([
    "s1",
  ]);
  expect(filterStations(stations, "zzz")).toEqual([]);
  expect([...stations].sort(byName).map((s) => s.id)).toEqual([
    "s2",
    "s1",
    "s3",
  ]);
});

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_a",
  teams: [
    { id: "tem_1", name: "Reds", color: "red" },
    { id: "tem_2", name: "Blues", color: "blue" },
    { id: "tem_3", name: "Empty", color: "green" },
  ],
  members: [
    { membershipId: "mbr_a", displayName: "A", teamId: "tem_1", isHost: true },
    { membershipId: "mbr_b", displayName: "B", teamId: "tem_2", isHost: false },
  ],
  hidingOrder: ["tem_2", "tem_1"],
};

test("the first state has the playing teams and members only", () => {
  const state = initialPlayStateOf(facts);
  expect(state.game.status).toBe("lobby");
  expect(state.game.config.roster.teams).toEqual(["tem_1", "tem_2"]);
  expect(state.game.config.roster.members.map((m) => m.id)).toEqual([
    "mbr_a",
    "mbr_b",
  ]);
  expect(state.settings.size).toBe("S");
  expect(state.runs).toEqual([]);
});

test("a game with no run yet shows no run and the Next run tab", () => {
  const state = initialPlayStateOf(facts);
  const model = deriveGame(
    state,
    { membershipId: "mbr_a", role: "seeker" },
    Temporal.Instant.from("2026-12-25T10:00:00Z"),
    { gameId: "g", runCount: 2, zoneConfirmed: () => false },
  );
  expect(model.role).toBe("seeker");
  expect(model.run).toBeUndefined();
  expect(model.third).toBe("nextRun");
  expect(roleOf(state, { membershipId: "nobody" })).toBe("spectator");
  expect(thirdTabFor("hider", undefined)).toBe("nextRun");
});

test("a viewer whose streams start at the run still has a game in progress", () => {
  const state = initialPlayStateOf(facts);
  expect(state.game.status).toBe("lobby");
  expect(playing(state, "in_progress").game.status).toBe("in_progress");
  expect(playing(state, undefined)).toBe(state);
  expect(state.game.status).toBe("lobby");
});
