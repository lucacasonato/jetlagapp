import { gameMachine, type PlayState } from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { deriveGame } from "./game-model.ts";
import {
  earlySkip,
  pauseDeliveryOf,
  pauseLogOf,
  pauseOf,
  placeOf,
  restOf,
  stoppedKey,
  timersOf,
  zoneNoteOf,
} from "./multi-day-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";

// A game across the night the clocks go forward in Europe (28 March 2027, 02:00
// to 03:00 in Monaco). Day 1 ends at 21:00 CET and day 2 starts at 09:00 CEST,
// so the rest is eleven hours, not twelve, and "09:00" stays 09:00.
const day1 = {
  startsAt: "2027-03-27T10:00:00+01:00[Europe/Monaco]",
  endsAt: "2027-03-27T21:00:00+01:00[Europe/Monaco]",
};
const day2 = {
  startsAt: "2027-03-28T09:00:00+02:00[Europe/Monaco]",
  endsAt: "2027-03-28T17:00:00+02:00[Europe/Monaco]",
};
const hardOut = "2027-03-28T18:00:00+02:00[Europe/Monaco]";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: {
      days: [day1, day2],
      hardOutAt: hardOut,
      hardOutRunPolicy: "score_as_found",
    },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_b",
  teams: [
    { id: "tem_1", name: "Reds", color: "red" },
    { id: "tem_2", name: "Blues", color: "blue" },
  ],
  members: [
    {
      membershipId: "mbr_a",
      displayName: "Ana",
      teamId: "tem_1",
      isHost: true,
    },
    {
      membershipId: "mbr_b",
      displayName: "Ben",
      teamId: "tem_1",
      isHost: false,
    },
    {
      membershipId: "mbr_c",
      displayName: "Cy",
      teamId: "tem_2",
      isHost: false,
    },
    {
      membershipId: "mbr_d",
      displayName: "Di",
      teamId: "tem_2",
      isHost: false,
    },
  ],
  hidingOrder: ["tem_1", "tem_2"],
};

const instant = (text: string) => Temporal.Instant.from(text);

type Draft = { type: string; payload: unknown; at: string; actor: string };

/** The game after these lifecycle events. */
function play(...events: Draft[]): PlayState {
  const state = initialPlayStateOf(facts);
  let game = state.game;
  for (const event of events) {
    game = gameMachine.evolve(
      game,
      {
        ...event,
        at: instant(event.at),
        seq: 1,
        gameId: "g",
      } as never,
    );
  }
  return { ...state, game };
}

const started: Draft = {
  type: "GameStarted",
  payload: {
    hidingOrder: ["tem_1", "tem_2"],
    rngSeedCommitment: "x",
    plannedEndAt: Temporal.ZonedDateTime.from(day1.endsAt),
  },
  at: "2027-03-27T09:30:00Z",
  actor: "system",
};

const dayEnded: Draft = {
  type: "GameDayEnded",
  payload: { dayIndex: 1, trigger: "scheduled" },
  at: "2027-03-27T20:00:00Z",
  actor: "system",
};

function model(state: PlayState, now: string) {
  return deriveGame(state, { membershipId: facts.viewer }, instant(now), {
    gameId: "g",
    runCount: 2,
    zoneConfirmed: () => false,
  });
}

test("the day timer and the hard out show in the room's zone, and their chips in their windows", () => {
  const state = play(started);
  const early = timersOf(state.game, facts, instant("2027-03-27T12:00:00Z"));
  expect(early.header.map((t) => t.kind)).toEqual(["dayEnd", "hardOut"]);
  expect(early.header[0]?.endsAt.timeZoneId).toBe("Europe/Monaco");
  expect(early.header[0]?.endsAt.hour).toBe(21);
  expect(early.chips).toEqual([]);

  // 19:40 UTC is 20:40 in Monaco: twenty minutes before the day ends.
  const late = timersOf(state.game, facts, instant("2027-03-27T19:40:00Z"));
  expect(late.chips.map((t) => t.kind)).toEqual(["dayEnd"]);

  // Two hours before the hard out, on the other side of the clock change.
  const hard = timersOf(state.game, facts, instant("2027-03-28T14:30:00Z"));
  expect(hard.chips.map((t) => t.kind)).toContain("hardOut");
  expect(timersOf(state.game, facts, instant("2027-03-28T13:59:00Z")).chips)
    .toEqual([]);
});

test("a day's timer is gone while the game rests and after the hard out", () => {
  const resting = play(started, dayEnded);
  expect(
    timersOf(resting.game, facts, instant("2027-03-27T21:00:00Z")).header.map((
      t,
    ) => t.kind),
  ).toEqual(["hardOut"]);
  expect(
    timersOf(resting.game, facts, instant("2027-03-28T16:01:00Z")).header,
  ).toEqual([]);
});

test("a rest across the clock change lasts eleven hours and the next day keeps 09:00", () => {
  const state = play(started, dayEnded);
  const now = "2027-03-27T20:30:00Z";
  const rest = restOf(state, facts, model(state, now), undefined);
  expect(rest?.day).toBe(1);
  expect(rest?.nextStart?.hour).toBe(9);
  expect(rest?.nextStart?.offset).toBe("+02:00");
  const length = rest!.startedAt.until(rest!.nextStart!.toInstant(), {
    largestUnit: "hour",
  });
  expect(length.hours).toBe(11);
  expect(length.minutes).toBe(0);
  expect(stoppedKey(state.game)).toBe("rest:1");
});

test("the day starts when every team has confirmed, and the lines say who", () => {
  const confirm = (membership: string, team: string, at: string): Draft => ({
    type: "GameDayStartConfirmed",
    payload: { dayIndex: 2, membershipId: membership, teamId: team },
    at,
    actor: membership,
  });
  const opened = play(started, dayEnded, {
    type: "GameDayStartCheckOpened",
    payload: { dayIndex: 2 },
    at: "2027-03-28T07:00:00Z",
    actor: "system",
  });
  const noOne = restOf(
    opened,
    facts,
    model(opened, "2027-03-28T07:00:00Z"),
    undefined,
  )!;
  expect(noOne.canConfirm).toBe(true);
  expect(noOne.inPosition).toBe(false);
  expect(noOne.skipped.length).toBe(2);

  const one = play(
    started,
    dayEnded,
    confirm("mbr_a", "tem_1", "2027-03-28T06:55:00Z"),
  );
  const rest = restOf(
    one,
    facts,
    model(one, "2027-03-28T06:56:00Z"),
    undefined,
  )!;
  // Ana confirmed for the team: Ben, her teammate, need not and cannot.
  expect(rest.lines.map((l) => l.confirmedBy !== undefined)).toEqual([
    true,
    false,
  ]);
  expect(rest.canConfirm).toBe(false);
  expect(rest.inPosition).toBe(false);
  expect(rest.skipped.length).toBe(1);

  const both = play(
    started,
    dayEnded,
    confirm("mbr_a", "tem_1", "2027-03-28T06:55:00Z"),
    confirm("mbr_c", "tem_2", "2027-03-28T06:56:00Z"),
    {
      type: "GameDayStarted",
      payload: {
        dayIndex: 2,
        startedBy: "team_confirmations",
        plannedEndAt: Temporal.ZonedDateTime.from(day2.endsAt),
      },
      at: "2027-03-28T06:56:00Z",
      actor: "system",
    },
  );
  // Started two hours early by the teams: no rest any more.
  expect(restOf(both, facts, model(both, "2027-03-28T06:57:00Z"), undefined))
    .toBeUndefined();
  expect(model(both, "2027-03-28T06:57:00Z").clock).toBe("active");
});

test("a host start before the schedule says how much earlier, in exact time", () => {
  const next = Temporal.ZonedDateTime.from(day2.startsAt);
  const text = earlySkip(next, instant("2027-03-28T05:00:00Z"));
  expect(text).toBeDefined();
  expect(
    (text as unknown as { params: { early: Temporal.Duration } }).params.early
      .total(
        "minutes",
      ),
  ).toBe(120);
  expect(earlySkip(next, instant("2027-03-28T07:00:00Z"))).toBeUndefined();
  expect(earlySkip(undefined, instant("2027-03-28T05:00:00Z"))).toBeUndefined();
});

test("a pause needs the one who paused and one of each side", () => {
  const paused: Draft = {
    type: "GamePaused",
    payload: { pauseId: "pause-1", reason: "safety" },
    at: "2027-03-27T12:00:00Z",
    actor: "mbr_c",
  };
  const approve = (membership: string, side: string, at: string): Draft => ({
    type: "GameResumeApproved",
    payload: { pauseId: "pause-1", membershipId: membership, side },
    at,
    actor: membership,
  });
  const state = play(started, paused);
  const view = pauseOf(
    state,
    facts,
    model(state, "2027-03-27T12:01:00Z"),
    undefined,
  )!;
  expect(view.reason).toBe("safety");
  expect(view.requirements.map((r) => r.done)).toEqual([false, false, false]);
  expect(view.canApprove).toBe(true);
  expect(view.host).toBe(false);
  expect(stoppedKey(state.game)).toBe("pause:pause-1");

  const next = play(
    started,
    paused,
    approve("mbr_c", "seeker_side", "2027-03-27T12:02:00Z"),
    approve("mbr_b", "hider_team", "2027-03-27T12:03:00Z"),
  );
  const after = pauseOf(
    next,
    facts,
    model(next, "2027-03-27T12:04:00Z"),
    undefined,
  )!;
  // Ben is on the hiding team and has said so himself.
  expect(after.approved).toBe(true);
  expect(after.canApprove).toBe(false);
  expect(after.requirements.map((r) => r.done)).toEqual([true, true, true]);

  const log = pauseLogOf(next.game, facts);
  expect(log.map((e) => e.length)).toEqual([undefined]);
});

test("a closed pause is in the log with its exact length", () => {
  const state = play(
    started,
    {
      type: "GamePaused",
      payload: { pauseId: "pause-1", reason: "comfort" },
      at: "2027-03-27T12:00:00Z",
      actor: "mbr_a",
    },
    {
      type: "GameResumed",
      payload: { pauseId: "pause-1", via: "forced" },
      at: "2027-03-27T12:07:30Z",
      actor: "system",
    },
  );
  const [entry] = pauseLogOf(state.game, facts);
  expect(entry?.length?.total("seconds")).toBe(450);
  expect(model(state, "2027-03-27T12:08:00Z").clock).toBe("active");
});

test("the zone note shows only when the offsets differ at that instant", () => {
  const now = instant("2027-03-27T12:00:00Z");
  expect(zoneNoteOf("Europe/Monaco", "UTC", now)).toEqual({
    room: "Monaco",
    device: "UTC",
  });
  expect(zoneNoteOf("Europe/Monaco", "Europe/Paris", now)).toBeUndefined();
  // London is on GMT until 01:00 UTC on the 28th, Monaco on CET: they differ,
  // and after the change both are one hour on, still apart.
  expect(
    zoneNoteOf(
      "Europe/Monaco",
      "Europe/London",
      instant("2027-03-28T00:30:00Z"),
    ),
  ).toBeDefined();
  expect(placeOf("America/New_York")).toBe("New York");
});

test("a pause that waits is called not delivered, once it has waited or failed", () => {
  const record = (status: string, attempts = 0) => ({
    type: "Pause",
    status,
    attempts,
    createdAt: "2027-03-27T12:00:00Z",
  });
  const at = (s: number) => instant("2027-03-27T12:00:00Z").add({ seconds: s });
  expect(pauseDeliveryOf([], false, at(0))).toBe("idle");
  expect(pauseDeliveryOf([record("queued")], false, at(2))).toBe("sending");
  expect(pauseDeliveryOf([record("queued")], false, at(9))).toBe(
    "notDelivered",
  );
  expect(pauseDeliveryOf([record("sending", 1)], false, at(2))).toBe(
    "notDelivered",
  );
  expect(pauseDeliveryOf([record("rejected")], false, at(2))).toBe("rejected");
  expect(pauseDeliveryOf([record("delivered")], false, at(2))).toBe("idle");
  // Once the game is paused there is nothing left to deliver.
  expect(pauseDeliveryOf([record("queued")], true, at(60))).toBe("idle");
});
