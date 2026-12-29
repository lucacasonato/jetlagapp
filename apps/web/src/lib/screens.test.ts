import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  fill,
  gameTabs,
  originOf,
  parentPath,
  questionPath,
  reportRoute,
  screenById,
  screenForRoute,
  SCREENS,
  tabOf,
  thirdTabOf,
} from "./screens.ts";

const routes = fileURLToPath(new URL("../routes/", import.meta.url));
const messages = fileURLToPath(
  new URL("../../../../messages/en/", import.meta.url),
);

/** Every `+page.svelte`, as the route id SvelteKit gives it. */
function pageRoutes(dir = routes, prefix = ""): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      found.push(...pageRoutes(`${path}/`, `${prefix}/${name}`));
    } else if (name === "+page.svelte") found.push(prefix || "/");
  }
  return found;
}

/** The routes of 03 §1.4, plus the screens the shells need. */
const SPEC_PATHS = [
  "/",
  "/join/:inviteToken",
  "/join",
  "/rooms/:roomId",
  "/rooms/:roomId/settings",
  "/games/:gameId",
  "/games/:gameId/feed/:channel?",
  "/games/:gameId/questions/:questionId",
  "/games/:gameId/curses/:curseId",
  "/games/:gameId/draw/:drawId",
  "/games/:gameId/hand",
  "/games/:gameId/runs/:runId",
  "/games/:gameId/score",
  "/games/:gameId/map-rules/:categoryId?",
  "/games/:gameId/outbox",
  // SCR-15: corrections, disputes and the audit log (03 §5.13).
  "/games/:gameId/corrections",
  "/games/:gameId/audit",
  "/maps/:mapId/versions/:version/rules",
  "/maps/:mapId",
  "/maps/:mapId/edit",
  "/rules/:slug",
  "/unlock",
  "/unlock/expansion",
  // AUTH-02: the link in the sign-in email.
  "/auth/link/:token",
  // SCR-01: the sign-in screens of 03 §3.
  "/welcome",
  "/sign-in",
  "/sign-in/email",
  "/sign-in/code",
  "/sign-in/passkey",
  "/sign-in/profile",
  // SCR-02: the unlock questions of 03 §3.3.
  "/sign-in/own",
  "/sign-in/skipped",
  "/auth/social/callback",
];

test("the table covers every route of 03 section 1.4", () => {
  const paths = SCREENS.map((screen) => screen.path);
  for (const path of SPEC_PATHS) expect(paths).toContain(path);
});

test("the table and the route files list the same pages", () => {
  const files = pageRoutes().map((route) =>
    // Route files are `/(app)/rooms/[roomId]`, and the group root is `/(app)`.
    route
  ).sort();
  const table = SCREENS.map((screen) => screen.route).sort();
  expect(files).toEqual(table);
});

test("ids and routes are unique", () => {
  expect(new Set(SCREENS.map((s) => s.id)).size).toBe(SCREENS.length);
  expect(new Set(SCREENS.map((s) => s.route)).size).toBe(SCREENS.length);
  expect(new Set(SCREENS.map((s) => s.path)).size).toBe(SCREENS.length);
});

test("every title is a message in the catalog", () => {
  const keys = new Set<string>();
  for (const name of readdirSync(messages)) {
    if (!name.endsWith(".json") || name.startsWith("_")) continue;
    const text = readFileSync(join(messages, name), "utf8");
    for (const key of Object.keys(JSON.parse(text) as object)) keys.add(key);
  }
  for (const screen of SCREENS) expect(keys).toContain(screen.title.key);
  for (
    const key of [
      "common.app.name",
      "common.title.page",
      "common.placeholder.body",
      "common.placeholder.param",
      "common.action.reload",
      "common.action.goToGames",
      "a11y.nav.game",
      "error.web.boot.title",
      "error.web.boot.body",
      "error.web.notFound.title",
      "error.web.notFound.body",
      "error.web.screen.title",
      "error.web.screen.body",
    ]
  ) expect(keys).toContain(key);
});

test("only sign-in, welcome and the rules are open to everyone", () => {
  const open = SCREENS.filter((screen) => !screen.auth).map((s) => s.id).sort();
  expect(open).toEqual([
    "authLink",
    "ruleArticle",
    "rules",
    "signIn",
    "signInCode",
    "signInEmail",
    "socialCallback",
    "welcome",
  ]);
});

test("guest screens are open, and onboarding screens need a session", () => {
  for (const screen of SCREENS) {
    if (screen.guest === true) expect(screen.auth).toBe(false);
    if (screen.onboarding === true) expect(screen.auth).toBe(true);
  }
  expect(SCREENS.filter((s) => s.onboarding).map((s) => s.id)).toEqual([
    "signInPasskey",
    "signInProfile",
  ]);
});

test("every pushed screen has a parent that is a screen", () => {
  for (const screen of SCREENS) {
    if (screen.parent === undefined) continue;
    expect(SCREENS.map((s) => s.path)).toContain(screen.parent);
  }
});

test("fill puts params in a path and drops an empty optional one", () => {
  expect(fill("/rooms/:roomId/settings", { roomId: "a b" })).toBe(
    "/rooms/a%20b/settings",
  );
  expect(fill("/games/:gameId/feed/:channel?", { gameId: "g" })).toBe(
    "/games/g/feed",
  );
  expect(
    fill("/games/:gameId/feed/:channel?", { gameId: "g", channel: "team" }),
  )
    .toBe("/games/g/feed/team");
  expect(() => fill("/rooms/:roomId", {})).toThrow();
});

test("back goes to the parent with the params of this screen", () => {
  const settings = screenById("roomSettings");
  expect(parentPath(settings, { roomId: "r1" })).toBe("/rooms/r1");
  expect(parentPath(screenById("games"), {})).toBeUndefined();
});

test("a route id finds its screen", () => {
  expect(screenForRoute("/(app)/rooms/[roomId]")?.id).toBe("lobby");
  expect(screenForRoute("/nope")).toBeUndefined();
  expect(screenForRoute(null)).toBeUndefined();
});

test("reports name the route as a pattern", () => {
  expect(reportRoute(screenById("gameFeed"))).toBe(
    "/games/:gameId/feed/:channel",
  );
  expect(reportRoute(undefined)).toBeUndefined();
});

test("the third in-game tab follows the screen it names", () => {
  expect(gameTabs("hand")[2]?.title.key).toBe("game.hand.title");
  expect(gameTabs("questions")[2]?.path).toBe("/games/:gameId/questions");
  expect(thirdTabOf(screenById("gameDraw"))).toBe("hand");
  expect(thirdTabOf(screenById("gameQuestion"))).toBe("questions");
  expect(thirdTabOf(screenById("gameNextRun"))).toBe("nextRun");
  expect(thirdTabOf(screenById("gameScore"))).toBeUndefined();
});

test("a question stays on the tab it was opened over", () => {
  const question = screenById("gameQuestion");
  const from = (query: string) => new URLSearchParams(query);
  // Opened from the Feed or the Map: that tab stays selected.
  expect(tabOf(question, from("from=feed"))).toBe("feed");
  expect(tabOf(question, from("from=map"))).toBe("map");
  // From the third tab, a link or a push, or an unknown origin: the third.
  expect(tabOf(question, from(""))).toBe("third");
  expect(tabOf(question, from("from=third"))).toBe("third");
  expect(tabOf(question, from("from=nope"))).toBe("third");
  expect(tabOf(question)).toBe("third");
  // Other screens keep their own tab, whatever the query says.
  expect(tabOf(screenById("gameFeed"), from("from=map"))).toBe("feed");
  expect(tabOf(screenById("gameHand"), from("from=feed"))).toBe("third");
  expect(tabOf(screenById("games"))).toBe("games");
  expect(tabOf(undefined)).toBeUndefined();
});

test("a question's URL names its origin, and back without history goes there", () => {
  const params = { gameId: "g1", questionId: "q1" };
  expect(questionPath(params, "q2")).toBe("/games/g1/questions/q2");
  expect(questionPath(params, "q2", "feed")).toBe(
    "/games/g1/questions/q2?from=feed",
  );
  expect(originOf(new URLSearchParams("from=map"))).toBe("map");
  expect(originOf(new URLSearchParams("from=hand"))).toBeUndefined();
  expect(originOf(undefined)).toBeUndefined();

  const question = screenById("gameQuestion");
  expect(parentPath(question, params, new URLSearchParams("from=feed")))
    .toBe("/games/g1/feed");
  expect(parentPath(question, params, new URLSearchParams("from=map")))
    .toBe("/games/g1");
  expect(parentPath(question, params)).toBe("/games/g1/questions");
});
