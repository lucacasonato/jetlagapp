import { expect, test } from "vitest";
import {
  CLOSE,
  LIMITS,
  PROTO,
  PROTO_MIN,
  zClientFrame,
  zServerFrame,
} from "./realtime.ts";

const fix = {
  at: "2026-12-22T18:11:00.123Z",
  lat: 47.4,
  lng: 8.5,
  acc: 6,
  src: "fg",
};

test("client frames of the spec parse", () => {
  const frames = [
    { t: "hello", id: 1, proto: 2, client: "ios/2026.12.3", token: "abc" },
    { t: "auth", token: "abc" },
    {
      t: "sub",
      id: 2,
      game: "gam_1",
      from: [{ stream: "seeker_side", seq: 9 }],
    },
    { t: "sub", id: 3, game: "gam_1" },
    { t: "unsub", id: 4, game: "gam_1" },
    { t: "pong" },
    { t: "state", fg: true },
    { t: "state", fg: false, low: true },
    { t: "loc", game: "gam_1", batchSeq: 4, fixes: [fix] },
  ];
  for (const frame of frames) {
    expect(zClientFrame.safeParse(frame).success, JSON.stringify(frame)).toBe(
      true,
    );
  }
});

test("bad client frames are refused", () => {
  const bad = [
    { t: "nope" },
    { t: "hello", id: 1, proto: 2, client: "x" },
    { t: "sub", id: 1 },
    { t: "sub", id: 1, game: "g", from: [{ stream: "s", seq: -1 }] },
    { t: "loc", game: "g", batchSeq: 1, fixes: [] },
    {
      t: "loc",
      game: "g",
      batchSeq: 1,
      fixes: Array(LIMITS.maxFixesPerBatch + 1).fill(fix),
    },
    // Times are Instant strings, not epoch numbers.
    {
      t: "loc",
      game: "g",
      batchSeq: 1,
      fixes: [{ ...fix, at: 1766427060123 }],
    },
    { t: "loc", game: "g", batchSeq: 1, fixes: [{ ...fix, lat: 91 }] },
  ];
  for (const frame of bad) {
    expect(zClientFrame.safeParse(frame).success, JSON.stringify(frame)).toBe(
      false,
    );
  }
});

test("server frames of the spec parse", () => {
  const item = {
    seq: 4183,
    at: "2026-12-22T18:11:00.123Z",
    type: "GamePaused",
    view: "full",
    data: { reason: "safety" },
  };
  const frames = [
    {
      t: "welcome",
      id: 1,
      sessionId: "ses_1",
      serverNow: "2026-12-22T18:11:00.123Z",
      minClient: "0",
      heartbeat: "PT20S",
    },
    {
      t: "subOk",
      id: 2,
      game: "gam_1",
      view: "seeker_side",
      streams: [{ stream: "seeker_side", head: 4190 }],
    },
    { t: "evs", game: "gam_1", s: "seeker_side", from: 4183, items: [item] },
    { t: "ev", game: "gam_1", s: "seeker_side", ...item },
    { t: "catchup", game: "gam_1", s: "seeker_side", from: 10, url: "/v1/x" },
    { t: "resync", game: "gam_1", s: "seeker_side", reason: "cursor_ahead" },
    {
      t: "rebind",
      game: "gam_1",
      stream: "hider_team",
      seq: 0,
      view: "hider_team",
    },
    { t: "subEnd", game: "gam_1", reason: "left" },
    { t: "ping", serverNow: "2026-12-22T18:11:20.123Z" },
    {
      t: "locs",
      game: "gam_1",
      items: [{
        subject: "cy",
        at: "2026-12-22T18:11:00.123Z",
        lat: 47.4,
        lng: 8.5,
        acc: 6,
      }],
    },
    { t: "drain", expectedDowntime: "PT45S", reconnectAfter: "PT2S" },
    { t: "reauth" },
    { t: "ack", id: 3 },
    {
      t: "mapBuild",
      mapId: "map_1",
      buildId: "mbd_1",
      seq: 4,
      at: "2026-12-22T18:11:00.123Z",
      event: { type: "step.started", step: "clip", index: 3, count: 8 },
    },
    { t: "err", id: 3, code: "auth.forbidden" },
  ];
  for (const frame of frames) {
    expect(zServerFrame.safeParse(frame).success, JSON.stringify(frame)).toBe(
      true,
    );
  }
});

test("the protocol constants match the spec", () => {
  expect([PROTO, PROTO_MIN]).toEqual([2, 2]);
  expect(CLOSE).toMatchObject({
    unauthenticated: 4401,
    forbidden: 4403,
    backpressure: 4008,
  });
  expect(LIMITS).toMatchObject({
    maxWsCatchup: 200,
    maxHttpCatchup: 5000,
    maxFixesPerBatch: 120,
    queueBytes: 2_000_000,
    queueFrames: 2000,
  });
});
