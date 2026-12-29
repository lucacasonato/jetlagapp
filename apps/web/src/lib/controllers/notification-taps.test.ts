import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  NOTIFICATION_TYPES,
  type NotificationIds,
  notificationRoute,
} from "@jetlag/api";
import { describe, expect, test } from "vitest";
import {
  originOf,
  parentPath,
  screenForPath,
  tabOf,
  thirdTabOf,
} from "../screens.ts";
import { tapDestination } from "./notification-taps.ts";

const IDS: Required<NotificationIds> = {
  gameId: "g1",
  questionId: "q1",
  curseId: "c1",
  drawId: "d1",
  runId: "r1",
  channel: "team",
};

/** The message keys of the table in 03 §7.2. */
function keysOfPlan(): string[] {
  const plan = readFileSync(
    fileURLToPath(
      new URL(
        "../../../../../plan/03_app_layout_and_flows.md",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const start = plan.indexOf("### 7.2 Catalog");
  const end = plan.indexOf("### 7.3 Live status");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const keys = new Set<string>();
  for (const line of plan.slice(start, end).split("\n")) {
    // The message key is the third column of a row `| N7 | Name | `notif.x` |`.
    if (!/^\| N\d+[a-z]? \|/.test(line)) continue;
    const column = line.split("|")[3] ?? "";
    for (const key of column.matchAll(/`notif\.([A-Za-z0-9]+)`/g)) {
      keys.add(key[1]!);
    }
  }
  return [...keys].sort();
}

describe("the routing table and 03 §7.2", () => {
  test("have the same notifications, each with a route", () => {
    const planned = keysOfPlan();
    // 41 rows (N1 to N39, N9a and N9b) and 7 more keys for variants.
    expect(planned).toHaveLength(48);
    expect(Object.keys(NOTIFICATION_TYPES).sort()).toEqual(planned);
    for (const id of planned) {
      expect(notificationRoute(id, IDS), id).toMatch(/^\/($|[^/])/);
    }
  });
});

describe("every notification of 03 §7.2 opens a screen of the app", () => {
  for (const [id, type] of Object.entries(NOTIFICATION_TYPES)) {
    test(`${type.n} ${type.key}`, () => {
      const route = notificationRoute(id, IDS);
      const screen = screenForPath(route);
      expect(screen, route).toBeDefined();
      // A signed-in person only: a push goes to people who are in a game.
      expect(screen?.auth, route).toBe(true);
      // The route survives the trip through a tap.
      expect(tapDestination({ data: { route } })).toBe(route);
    });
  }

  test("each target is its own screen", () => {
    const screenOf = (id: string) =>
      screenForPath(notificationRoute(id, IDS))?.id;
    expect(screenOf("gameStarting")).toBe("gameMap");
    expect(screenOf("questionAsked")).toBe("gameQuestion");
    expect(screenOf("answerDeadlineWarning")).toBe("gameQuestion");
    expect(screenOf("answerOverdue")).toBe("gameQuestion");
    expect(screenOf("answerReceived")).toBe("gameQuestion");
    expect(screenOf("curseCast")).toBe("gameCurse");
    expect(screenOf("drawWaiting")).toBe("gameDraw");
    expect(screenOf("runEnded")).toBe("gameRun");
    expect(screenOf("gameOver")).toBe("gameScore");
    expect(screenOf("chatMessage")).toBe("gameFeed");
    expect(screenOf("seekingStarted")).toBe("gameQuestions");
    expect(screenOf("planningEnding")).toBe("gameNextRun");
    expect(screenOf("answerNotDelivered")).toBe("gameOutbox");
    expect(screenOf("playerJoined")).toBe("lobby");
    expect(screenOf("maintenance")).toBe("games");
  });
});

describe("the tab a notification leaves selected (03 §1.4)", () => {
  const open = (id: string) => {
    const route = notificationRoute(id, IDS);
    const screen = screenForPath(route)!;
    const search = new URLSearchParams(route.split("?")[1] ?? "");
    return {
      route,
      screen,
      tab: tabOf(screen, search),
      parent: parentPath(screen, { gameId: "g1" }, search),
    };
  };

  test("a question opens over the third tab, and back goes to its list", () => {
    const question = open("questionAsked");
    // A push names no origin: no `?from=`, so the third tab is selected.
    expect(originOf(new URLSearchParams(question.route.split("?")[1] ?? "")))
      .toBeUndefined();
    expect(question.tab).toBe("third");
    expect(thirdTabOf(question.screen)).toBe("questions");
    expect(question.parent).toBe("/games/g1/questions");
  });

  test("a curse opens over the Map tab, and back goes to the map", () => {
    const curse = open("curseCast");
    expect(curse.tab).toBe("map");
    expect(curse.parent).toBe("/games/g1");
  });

  test("a draw opens over the hand, chat over the feed, the end over the Game tab", () => {
    expect(open("drawWaiting").tab).toBe("third");
    expect(thirdTabOf(open("drawWaiting").screen)).toBe("hand");
    expect(open("chatMessage").tab).toBe("feed");
    expect(open("runEnded").tab).toBe("game");
    expect(open("gameOver").tab).toBe("game");
    expect(open("yourTurnToHide").tab).toBe("map");
  });
});

describe("tapDestination", () => {
  test("opens the route of a push", () => {
    expect(tapDestination({ data: { route: "/games/g1/questions/q1" } }))
      .toBe("/games/g1/questions/q1");
    expect(tapDestination({ data: { route: "/games/g1/feed" } })).toBe(
      "/games/g1/feed",
    );
  });

  test("keeps a query, such as the tab a link names", () => {
    expect(
      tapDestination({ data: { route: "/games/g1/questions/q1?from=map" } }),
    ).toBe("/games/g1/questions/q1?from=map");
  });

  test("does nothing for a route outside the app or none", () => {
    expect(tapDestination({ data: {} })).toBeNull();
    expect(tapDestination({ data: { route: "https://example.invalid/" } }))
      .toBeNull();
    expect(tapDestination({ data: { route: "//example.invalid/x" } }))
      .toBeNull();
  });

  test("opens the start for a screen this version does not have", () => {
    expect(tapDestination({ data: { route: "/games/g1/spectate" } })).toBe("/");
    expect(tapDestination({ data: { route: "/nothing/here" } })).toBe("/");
  });
});
