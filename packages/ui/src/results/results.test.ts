import { SCORE_TERMS } from "@jetlag/rules";
import { expect, test } from "vitest";
import {
  storyCorrected,
  storyKindEvents,
  storyRunEvents,
  storyScore,
  storyStandings,
  storyZeroScore,
} from "../storydata-results.ts";
import {
  boardTime,
  breakdownRows,
  handHidden,
  mayShow,
  scoreBoardModel,
  scoreTotal,
  splitAwards,
  timelineEntries,
  tinyCasts,
  totalChange,
  visibleScore,
} from "./results.ts";

const iso = (d: Temporal.Duration | number | undefined) => String(d);

test("the breakdown shows the terms of the rules' formula, in the same order", () => {
  const { score } = storyScore();
  const all = breakdownRows(score, { showAll: true }).map((r) => r.term);
  expect(all).toEqual(SCORE_TERMS.map((t) => t.term));
});

test("the worked example of 01 §7.1 adds up to 4:41:30", () => {
  const { score } = storyScore();
  const rows = breakdownRows(score);
  expect(rows.map((r) => r.term)).toEqual([
    "hiderClock",
    "seventhSeal",
    "base",
    "handFixed",
    "handPct",
    "duplicate",
    "tinyMultiplier",
    "handBonus",
    "awards",
    "total",
  ]);
  expect(iso(rows.at(-1)?.value)).toBe("PT4H41M30S");
  expect(iso(rows.find((r) => r.term === "tinyMultiplier")?.value)).toBe("1.5");
  expect(tinyCasts(1.5)).toBe(1);
  expect(tinyCasts(2)).toBe(2);
});

test("terms that are zero are left out, unless asked for", () => {
  const { score } = storyZeroScore();
  expect(breakdownRows(score).map((r) => r.term)).toEqual([
    "hiderClock",
    "total",
  ]);
  expect(breakdownRows(score, { showAll: true })).toHaveLength(
    SCORE_TERMS.length,
  );
});

test("a seeker before the reveal has no hand terms and a partial total", () => {
  const { score } = storyScore();
  const seen = visibleScore("seeker", false, score);
  expect(handHidden(seen)).toBe(true);
  expect(Object.keys(seen).sort()).toEqual([
    "awards",
    "base",
    "hiderClock",
    "seventhSeal",
  ]);
  const rows = breakdownRows(seen);
  expect(rows.map((r) => r.term)).toEqual([
    "hiderClock",
    "seventhSeal",
    "base",
    "handBonus",
    "awards",
    "total",
  ]);
  expect(rows.find((r) => r.term === "handBonus")?.value).toBeUndefined();
  const total = rows.at(-1)!;
  expect(total.partial).toBe(true);
  // H + S + A, the public total.
  expect(iso(total.value)).toBe("PT3H22M");
  expect(iso(scoreTotal(seen))).toBe("PT3H22M");
});

test("the hider, and everyone after the reveal, see the whole score", () => {
  const { score } = storyScore();
  expect(visibleScore("hider", false, score)).toBe(score);
  expect(visibleScore("seeker", true, score)).toBe(score);
  expect(visibleScore("spectator", false, score).total).toBeUndefined();
});

test("a correction marks what changed and by how much", () => {
  const { before, after } = storyCorrected();
  const rows = breakdownRows(after.score, { previous: before.score });
  const changed = rows.filter((r) => r.was !== undefined).map((r) => r.term);
  expect(changed).toEqual([
    "hiderClock",
    "base",
    "handPct",
    "duplicate",
    "handBonus",
    "awards",
    "total",
  ]);
  // The withdrawn trap left the awards at zero, but the row stays to show it.
  const awards = rows.find((r) => r.term === "awards")!;
  expect(iso(awards.value)).toBe("PT0S");
  expect(iso(awards.was)).toBe("PT12M");
  const change = totalChange(after.score, before.score);
  expect(change.direction).toBe("up");
  expect(change.delta.sign).toBe(1);
  expect(totalChange(before.score, before.score).direction).toBe("same");
  expect(totalChange(before.score, after.score).direction).toBe("down");
});

test("Seventh Seal awards are listed apart from the other awards", () => {
  const { awards } = storyScore();
  const { seals, other } = splitAwards(awards);
  expect(seals.map((a) => a.source.kind)).toEqual(["seventh_seal"]);
  expect(other.map((a) => a.source.kind)).toEqual(["time_trap"]);
  const revoked = awards.map((a) => ({ ...a, status: "revoked" as const }));
  expect(splitAwards(revoked)).toEqual({ seals: [], other: [] });
});

test("the board ranks as the rules do and crowns the winner at the end only", () => {
  const ended = storyStandings("ended");
  const model = scoreBoardModel(ended.standings, ended.teams, {
    viewer: "seeker",
    gameEnded: true,
  });
  expect(model.rows.map((r) => r.rank)).toEqual(
    [...model.rows.map((r) => r.rank)].toSorted(),
  );
  const winners = model.rows.filter((r) => r.winner);
  expect(winners.length).toBe(ended.standings.winners.length);
  const live = storyStandings("midGame");
  const running = scoreBoardModel(live.standings, live.teams, {
    viewer: "seeker",
    gameEnded: false,
  });
  expect(running.rows.some((r) => r.winner)).toBe(false);
});

test("the run in progress shows its public score, and the hand bonus only to the hider", () => {
  const live = storyStandings("midGame");
  const options = { gameEnded: false, inProgress: live.inProgress };
  const seeker = scoreBoardModel(live.standings, live.teams, {
    viewer: "seeker",
    ...options,
  });
  const hider = scoreBoardModel(live.standings, live.teams, {
    viewer: "hider",
    ...options,
  });
  const running = (m: typeof seeker) =>
    m.rows.find((r) => r.inProgress !== undefined);
  expect(running(seeker)?.inProgress?.soFar).toBeDefined();
  expect(running(seeker)?.inProgress?.handBonus).toBeUndefined();
  expect(running(hider)?.inProgress?.handBonus).toBeDefined();
});

test("the board cuts times to its precision without rounding up", () => {
  const d = Temporal.Duration.from("PT4H41M59S");
  expect(iso(boardTime(d, "minute"))).toBe("PT4H41M");
  expect(iso(boardTime(d, "second"))).toBe("PT4H41M59S");
});

test("a seeker timeline never has hider-only events before the reveal", () => {
  const hider = storyRunEvents("hider", false);
  const seeker = storyRunEvents("seeker", false);
  const types = (events: readonly { type: string }[]) =>
    events.map((e) => e.type);
  expect(types(hider.events)).toContain("HiderStationDeclared");
  expect(types(seeker.events)).not.toContain("HiderStationDeclared");
  const entries = timelineEntries(seeker.events, {
    viewer: "seeker",
    startedAt: seeker.startedAt,
  });
  expect(entries.map((e) => e.kind)).not.toContain("stationRevealed");
  expect(entries.map((e) => e.kind)).not.toContain("scored");
  expect(entries.every((e) => !e.revealed)).toBe(true);
});

test("the reveal makes the hider's events public, marked as revealed", () => {
  const seeker = storyRunEvents("seeker", true);
  const entries = timelineEntries(seeker.events, {
    viewer: "seeker",
    startedAt: seeker.startedAt,
  });
  const station = entries.find((e) => e.kind === "stationRevealed");
  expect(station?.revealed).toBe(true);
  expect(entries.at(-1)?.kind).toBe("revealed");
  expect(entries.map((e) => e.kind)).toContain("scored");
});

test("a hider-only event in its full form is dropped for a seeker, even if it was sent", () => {
  const hider = storyRunEvents("hider", false);
  const leaked = hider.events.find((e) => e.type === "HiderStationDeclared")!;
  expect(leaked.view).toBe("full");
  expect(mayShow(leaked, "seeker")).toBe(false);
  expect(mayShow(leaked, "spectator")).toBe(false);
  expect(mayShow(leaked, "hider")).toBe(true);
  const entries = timelineEntries([leaked], { viewer: "seeker" });
  expect(entries).toEqual([]);
});

test("a pause is one entry with its length, and an open one is ongoing", () => {
  const { events, startedAt } = storyKindEvents();
  const entries = timelineEntries(events, { viewer: "seeker", startedAt });
  const pauses = entries.filter((e) => e.kind === "paused");
  expect(pauses).toHaveLength(2);
  expect(iso(pauses[0]?.length)).toBe("PT7M");
  expect(pauses[0]?.ongoing).toBe(false);
  expect(pauses[1]?.ongoing).toBe(true);
  const move = entries.find((e) => e.kind === "move");
  expect(iso(move?.length)).toBe("PT10M");
  expect(entries.map((e) => e.kind)).not.toContain("hider");
});

test("a second score is a correction, and questions carry their category", () => {
  const { events, startedAt } = storyKindEvents();
  const entries = timelineEntries(events, { viewer: "hider", startedAt });
  expect(entries.filter((e) => e.kind === "scored")).toHaveLength(1);
  expect(entries.filter((e) => e.kind === "rescored")).toHaveLength(1);
  expect(
    entries.filter((e) => e.kind === "questionAsked").map((e) => e.category),
  ).toEqual([
    "radar",
    "thermometer",
    "photo",
  ]);
  expect(iso(entries[1]?.offset)).toBe("PT30M");
});
