import { NOTIFICATION_TYPES, notificationRoute } from "@jetlag/api";
import { PushReceived, PushTap } from "@jetlag/bridge";
import { expect, test } from "vitest";
import { buildWebPayload } from "../../../../server/src/drivers/push-web.ts";
import { PUSH_MESSAGES } from "../../../../server/src/push/messages.ts";
import { pushRouting } from "../../../../server/src/push/settings.ts";
import { readData, readPush, tapOf } from "./push.ts";
import { startWorker } from "./worker.ts";
import { FakeClient, FakeScope } from "./testing.ts";

const json = (value: unknown) => ({ json: () => value });
const wire = (value: unknown) => ({
  // What the browser gives the worker: the decrypted body.
  json: () => JSON.parse(JSON.stringify(value)),
});

function started() {
  const scope = new FakeScope();
  startWorker({
    scope: scope.asScope(),
    build: { version: "v1", files: [] },
    storage: undefined,
  });
  return scope;
}

const PAYLOAD = {
  title: "Seekers asked a Radar question",
  body: "4:59 to answer",
  tag: "g1:q1",
  requireInteraction: true,
  data: {
    route: "/games/g1",
    gameId: "g1",
    subject: "q1",
    notification: "question_asked",
  },
};

test("the server's payload is shown as sent", () => {
  const { title, options } = readPush(json(PAYLOAD));
  expect(title).toBe("Seekers asked a Radar question");
  expect(options).toEqual({
    body: "4:59 to answer",
    tag: "g1:q1",
    renotify: true,
    requireInteraction: true,
    data: PAYLOAD.data,
  });
});

test("a payload built by the server's own code is shown as sent", () => {
  const sent = buildWebPayload({
    title: "Game started",
    body: "Open the app to see your role.",
    urgency: "normal",
    collapseId: "g1:start",
    data: { route: "/games/g1", gameId: "g1", subject: "start" },
  });
  const { title, options } = readPush(wire(sent));
  expect(title).toBe("Game started");
  expect(options.body).toBe("Open the app to see your role.");
  expect(options.tag).toBe("g1:start");
  expect(options.requireInteraction).toBe(false);
  expect(options.data["route"]).toBe("/games/g1");
});

test("only the fields the server sends are read", () => {
  const { title, options } = readPush(json({
    ...PAYLOAD,
    // A payload can't put a picture, a link, a sound or a button on a screen.
    image: "https://evil.example/hider.jpg",
    icon: "https://evil.example/icon.png",
    badge: "https://evil.example/badge.png",
    actions: [{ action: "open", title: "Open" }],
    silent: true,
    vibrate: [200],
    data: {
      ...PAYLOAD.data,
      lat: "47.37",
      lon: "8.54",
      station: "Zurich HB",
      hand: "Curse of the Zoologist",
    },
  }));
  expect(title).toBe(PAYLOAD.title);
  expect(Object.keys(options).sort()).toEqual([
    "body",
    "data",
    "renotify",
    "requireInteraction",
    "tag",
  ]);
  expect(Object.keys(options.data).sort()).toEqual([
    "gameId",
    "notification",
    "route",
    "subject",
  ]);
});

test("a payload that is missing, broken or incomplete shows the generic text", () => {
  const broken = () => {
    throw new SyntaxError("not json");
  };
  for (
    const data of [
      null,
      { json: broken },
      json(undefined),
      json("text"),
      json(["a"]),
      json({}),
      json({ title: "Only a title" }),
      json({ body: "Only a body" }),
      json({ title: 5, body: 6 }),
      json({ title: "  ", body: "x" }),
    ]
  ) {
    const shown = readPush(data);
    expect(shown.title).toBe("Check your game");
    expect(shown.options.body).toBe("Open the app for details.");
    expect(shown.options.data).toEqual({});
    expect(shown.options.requireInteraction).toBe(false);
  }
});

test("text is cleaned and cut to a size a notification can show", () => {
  const { title, options } = readPush(json({
    title: `\u0000Title\u001f${"x".repeat(500)}`,
    body: "b".repeat(1000),
    tag: "t".repeat(500),
  }));
  expect(title.startsWith("Title")).toBe(true);
  expect(title).toHaveLength(120);
  expect(options.body).toHaveLength(400);
  expect(options.tag).toHaveLength(128);
});

test("a route outside the app is dropped from the data", () => {
  for (
    const route of [
      "https://evil.example/",
      "//evil.example/x",
      "javascript:alert(1)",
      "/a\\b",
      "/a\nb",
      "games/g1",
      "/_packs/mv_1/file.pmtiles",
    ]
  ) {
    expect(readData({ route, gameId: "g1" }), route).toEqual({ gameId: "g1" });
  }
  expect(readData({ route: "/games/g1/questions/q1" })).toEqual({
    route: "/games/g1/questions/q1",
  });
  expect(readData(undefined)).toEqual({});
  expect(readData("route")).toEqual({});
});

test("the tap payload is what the bridge expects", () => {
  const tap = tapOf(PAYLOAD.data);
  expect(PushTap.safeParse(tap).success).toBe(true);
  expect(PushReceived.safeParse(tap).success).toBe(true);
  expect(tap).toEqual({
    id: "question_asked",
    category: null,
    threadId: "g1",
    data: PAYLOAD.data,
  });
});

test("a push shows a notification and tells open pages", async () => {
  const scope = started();
  const open = new FakeClient();
  scope.clients.windows = [open];
  await scope.dispatch("push", { data: json(PAYLOAD) });
  expect(scope.shown).toHaveLength(1);
  expect(scope.shown[0]!.title).toBe(PAYLOAD.title);
  expect(open.messages).toEqual([
    { type: "jetlag.push", event: "received", payload: tapOf(PAYLOAD.data) },
  ]);
  // Always a notification, even without a payload.
  await scope.dispatch("push", { data: null });
  expect(scope.shown.map((s) => s.title)).toEqual([
    PAYLOAD.title,
    "Check your game",
  ]);
});

test("a tap with no window open opens one at the route", async () => {
  const scope = started();
  let closed = 0;
  await scope.dispatch("notificationclick", {
    notification: { data: PAYLOAD.data, close: () => closed++ },
  });
  expect(closed).toBe(1);
  expect(scope.clients.opened).toEqual(["/games/g1"]);
});

test("a tap with a window open focuses it and sends the route, not a reload", async () => {
  const scope = started();
  const background = new FakeClient(
    `${"https://app.example"}/profile`,
    "hidden",
  );
  const front = new FakeClient("https://app.example/games/g2", "visible");
  scope.clients.windows = [background, front];
  await scope.dispatch("notificationclick", {
    notification: { data: PAYLOAD.data, close: () => {} },
  });
  expect(scope.clients.opened).toEqual([]);
  expect(front.focused).toBe(1);
  expect(background.focused).toBe(0);
  expect(front.messages).toEqual([
    { type: "jetlag.push", event: "tap", payload: tapOf(PAYLOAD.data) },
  ]);
  expect(background.messages).toEqual([]);
});

test("a tap whose data has no safe route opens the app's start", async () => {
  const scope = started();
  await scope.dispatch("notificationclick", {
    notification: {
      data: { route: "https://evil.example/", gameId: "g1" },
      close: () => {},
    },
  });
  expect(scope.clients.opened).toEqual(["/"]);
  await scope.dispatch("notificationclick", {
    notification: { data: undefined, close: () => {} },
  });
  expect(scope.clients.opened).toEqual(["/", "/"]);
});

// SCR-16: every notification of 03 §7.2 deep-links to its target. The route is
// built once in `@jetlag/api`, written into the push by the server and opened
// by the worker on `notificationclick`, with a window open or not.
const IDS = {
  gameId: "g1",
  questionId: "q1",
  curseId: "c1",
  drawId: "d1",
  runId: "r1",
  channel: "seekers",
} as const;

test("a tap on any notification of 03 section 7.2 opens its route", async () => {
  for (const [id, type] of Object.entries(NOTIFICATION_TYPES)) {
    const route = notificationRoute(id, IDS);
    const data = { route, gameId: "g1", subject: "s", notification: id };

    const cold = started();
    await cold.dispatch("notificationclick", {
      notification: { data, close: () => {} },
    });
    expect(cold.clients.opened, type.key).toEqual([route]);

    const warm = started();
    const open = new FakeClient("https://app.example/games/g1", "visible");
    warm.clients.windows = [open];
    await warm.dispatch("notificationclick", {
      notification: { data, close: () => {} },
    });
    expect(warm.clients.opened, type.key).toEqual([]);
    expect(open.messages, type.key).toEqual([
      { type: "jetlag.push", event: "tap", payload: tapOf(data) },
    ]);
  }
});

test("a push the server builds opens the route it wrote", async () => {
  for (
    const id of Object.keys(PUSH_MESSAGES) as (keyof typeof PUSH_MESSAGES)[]
  ) {
    const { route } = pushRouting(id, { gameId: "g1" });
    const data = { route, gameId: "g1", subject: "s", notification: id };
    const scope = started();
    await scope.dispatch("push", {
      data: wire(buildWebPayload({
        title: "t",
        body: "b",
        urgency: "normal",
        data,
      })),
    });
    expect(scope.shown[0]!.options.data, id).toMatchObject({ route });
    await scope.dispatch("notificationclick", {
      notification: { data: scope.shown[0]!.options.data, close: () => {} },
    });
    expect(scope.clients.opened, id).toEqual([route]);
  }
});
