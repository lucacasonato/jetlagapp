// The route tree (03 §1.4) as data. The route files in `src/routes/` hold the
// pages; this table holds what the shell needs to know about each one: its
// title key, whether it needs a signed-in user, where "back" goes without
// history, and which tab it belongs to. `screens.test.ts` checks the table
// against the route files and the catalog.
import type { MsgRef } from "@jetlag/i18n";

/** A message reference. The i18n check finds the key by this call. */
export function ref(key: string, params?: MsgRef["params"]): MsgRef {
  return params === undefined ? { key } : { key, params };
}

export type AppTab = "games" | "maps" | "rules" | "profile";
export type GameTab = "map" | "feed" | "third" | "game";
export type Context = "plain" | "app" | "game";

export interface Screen {
  /** Stable name, used by `<Screen id=…>`. */
  readonly id: string;
  /** The route as 03 §1.4 writes it, with `:param` and `:param?`. */
  readonly path: string;
  /** The SvelteKit route id: the folder under `src/routes`. */
  readonly route: string;
  readonly context: Context;
  /** Needs a signed-in user. Others are open to everyone. */
  readonly auth: boolean;
  /** Only for people who are not signed in: a signed-in visitor is sent on. */
  readonly guest?: true;
  /**
   * Part of onboarding: it needs a session but is open before the profile is
   * complete. Other screens send a person with no name to the profile step.
   */
  readonly onboarding?: true;
  /** The screen title. */
  readonly title: MsgRef;
  /** The tab that stays selected while this screen is open. */
  readonly tab?: AppTab | GameTab;
  /** Where back goes when there is no history. Absent: a root screen. */
  readonly parent?: string;
}

const g = "/games/:gameId";

export const SCREENS: readonly Screen[] = [
  // Outside the shells.
  {
    id: "welcome",
    path: "/welcome",
    route: "/(plain)/welcome",
    context: "plain",
    auth: false,
    guest: true,
    title: ref("onboarding.welcome.title"),
  },
  {
    id: "signIn",
    path: "/sign-in",
    route: "/(plain)/sign-in",
    context: "plain",
    auth: false,
    guest: true,
    title: ref("onboarding.signIn.title"),
    parent: "/welcome",
  },
  {
    id: "signInEmail",
    path: "/sign-in/email",
    route: "/(plain)/sign-in/email",
    context: "plain",
    auth: false,
    guest: true,
    title: ref("onboarding.email.title"),
    parent: "/sign-in",
  },
  {
    id: "signInCode",
    path: "/sign-in/code",
    route: "/(plain)/sign-in/code",
    context: "plain",
    auth: false,
    guest: true,
    title: ref("onboarding.code.title"),
    parent: "/sign-in/email",
  },
  {
    id: "signInPasskey",
    path: "/sign-in/passkey",
    route: "/(plain)/sign-in/passkey",
    context: "plain",
    auth: true,
    onboarding: true,
    title: ref("onboarding.passkeyStep.title"),
  },
  {
    id: "signInProfile",
    path: "/sign-in/profile",
    route: "/(plain)/sign-in/profile",
    context: "plain",
    auth: true,
    onboarding: true,
    title: ref("onboarding.profile.title"),
  },
  {
    id: "signInOwn",
    path: "/sign-in/own",
    route: "/(plain)/sign-in/own",
    context: "plain",
    auth: true,
    title: ref("unlock.own.question"),
  },
  {
    id: "signInSkipped",
    path: "/sign-in/skipped",
    route: "/(plain)/sign-in/skipped",
    context: "plain",
    auth: true,
    title: ref("unlock.skipped.title"),
    parent: "/sign-in/own",
  },
  {
    id: "socialCallback",
    path: "/auth/social/callback",
    route: "/(plain)/auth/social/callback",
    context: "plain",
    auth: false,
    title: ref("onboarding.link.title"),
  },
  {
    id: "authLink",
    path: "/auth/link/:token",
    route: "/(plain)/auth/link/[token]",
    context: "plain",
    auth: false,
    title: ref("onboarding.link.title"),
  },
  // App context: four tabs.
  {
    id: "games",
    path: "/",
    route: "/(app)",
    context: "app",
    auth: true,
    title: ref("games.home.title"),
    tab: "games",
  },
  {
    id: "joinCode",
    path: "/join",
    route: "/(app)/join",
    context: "app",
    auth: true,
    title: ref("games.join.title"),
    tab: "games",
    parent: "/",
  },
  {
    id: "joinInvite",
    path: "/join/:inviteToken",
    route: "/(app)/join/[inviteToken]",
    context: "app",
    auth: true,
    title: ref("games.join.title"),
    tab: "games",
    parent: "/",
  },
  {
    id: "roomNew",
    path: "/rooms/new",
    route: "/(app)/rooms/new",
    context: "app",
    auth: true,
    title: ref("rooms.create.title"),
    tab: "games",
    parent: "/",
  },
  {
    id: "lobby",
    path: "/rooms/:roomId",
    route: "/(app)/rooms/[roomId]",
    context: "app",
    auth: true,
    title: ref("lobby.room.title"),
    tab: "games",
    parent: "/",
  },
  {
    id: "roomSettings",
    path: "/rooms/:roomId/settings",
    route: "/(app)/rooms/[roomId]/settings",
    context: "app",
    auth: true,
    title: ref("lobby.settings.title"),
    tab: "games",
    parent: "/rooms/:roomId",
  },
  {
    id: "maps",
    path: "/maps",
    route: "/(app)/maps",
    context: "app",
    auth: true,
    title: ref("maps.home.title"),
    tab: "maps",
  },
  {
    id: "mapDetail",
    path: "/maps/:mapId",
    route: "/(app)/maps/[mapId]",
    context: "app",
    auth: true,
    title: ref("maps.detail.title"),
    tab: "maps",
    parent: "/maps",
  },
  {
    id: "mapEditor",
    path: "/maps/:mapId/edit",
    route: "/(app)/maps/[mapId]/edit",
    context: "app",
    auth: true,
    title: ref("maps.editor.title"),
    tab: "maps",
    parent: "/maps/:mapId",
  },
  {
    id: "mapVersionRules",
    path: "/maps/:mapId/versions/:version/rules",
    route: "/(app)/maps/[mapId]/versions/[version]/rules",
    context: "app",
    auth: true,
    title: ref("maps.rules.title"),
    tab: "maps",
    parent: "/maps/:mapId",
  },
  {
    id: "rules",
    path: "/rules",
    route: "/(app)/rules",
    context: "app",
    auth: false,
    title: ref("rules.home.title"),
    tab: "rules",
  },
  {
    id: "ruleArticle",
    path: "/rules/:slug",
    route: "/(app)/rules/[slug]",
    context: "app",
    auth: false,
    title: ref("rules.article.title"),
    tab: "rules",
    parent: "/rules",
  },
  {
    id: "profile",
    path: "/profile",
    route: "/(app)/profile",
    context: "app",
    auth: true,
    title: ref("profile.home.title"),
    tab: "profile",
  },
  {
    id: "profileAccount",
    path: "/profile/account",
    route: "/(app)/profile/account",
    context: "app",
    auth: true,
    title: ref("profile.account.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "profileUnlocks",
    path: "/profile/unlocks",
    route: "/(app)/profile/unlocks",
    context: "app",
    auth: true,
    title: ref("profile.unlocks.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "profilePreferences",
    path: "/profile/preferences",
    route: "/(app)/profile/preferences",
    context: "app",
    auth: true,
    title: ref("profile.preferences.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "profileNotifications",
    path: "/profile/notifications",
    route: "/(app)/profile/notifications",
    context: "app",
    auth: true,
    title: ref("profile.notifications.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "profileAbout",
    path: "/profile/about",
    route: "/(app)/profile/about",
    context: "app",
    auth: true,
    title: ref("profile.about.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "profileAdmin",
    path: "/profile/admin",
    route: "/(app)/profile/admin",
    context: "app",
    auth: true,
    title: ref("profile.admin.title"),
    tab: "profile",
    parent: "/profile",
  },
  {
    id: "unlock",
    path: "/unlock",
    route: "/(plain)/unlock",
    // Full screen, outside the tabs: nobody tabs away mid-challenge.
    context: "plain",
    auth: true,
    title: ref("unlock.flow.title"),
    parent: "/profile",
  },
  {
    id: "unlockExpansion",
    path: "/unlock/expansion",
    route: "/(plain)/unlock/expansion",
    context: "plain",
    auth: true,
    title: ref("unlock.expansion.title"),
    parent: "/unlock",
  },
  // Game shell: four tabs. The third one depends on the role (03 §1.1).
  {
    id: "gameMap",
    path: g,
    route: "/games/[gameId]",
    context: "game",
    auth: true,
    title: ref("game.map.title"),
    tab: "map",
  },
  {
    id: "gameFeed",
    path: `${g}/feed/:channel?`,
    route: "/games/[gameId]/feed/[[channel]]",
    context: "game",
    auth: true,
    title: ref("game.feed.title"),
    tab: "feed",
  },
  {
    id: "gameHand",
    path: `${g}/hand`,
    route: "/games/[gameId]/hand",
    context: "game",
    auth: true,
    title: ref("game.hand.title"),
    tab: "third",
  },
  {
    id: "gameQuestions",
    path: `${g}/questions`,
    route: "/games/[gameId]/questions",
    context: "game",
    auth: true,
    title: ref("game.questions.title"),
    tab: "third",
  },
  {
    id: "gameNextRun",
    path: `${g}/next-run`,
    route: "/games/[gameId]/next-run",
    context: "game",
    auth: true,
    title: ref("game.nextRun.title"),
    tab: "third",
  },
  {
    id: "gameScore",
    path: `${g}/score`,
    route: "/games/[gameId]/score",
    context: "game",
    auth: true,
    title: ref("game.score.title"),
    tab: "game",
  },
  {
    id: "gameQuestion",
    path: `${g}/questions/:questionId`,
    route: "/games/[gameId]/questions/[questionId]",
    context: "game",
    auth: true,
    title: ref("game.question.title"),
    tab: "third",
    parent: `${g}/questions`,
  },
  {
    id: "gameCurse",
    path: `${g}/curses/:curseId`,
    route: "/games/[gameId]/curses/[curseId]",
    context: "game",
    auth: true,
    title: ref("game.curse.title"),
    tab: "map",
    parent: g,
  },
  {
    id: "gameDraw",
    path: `${g}/draw/:drawId`,
    route: "/games/[gameId]/draw/[drawId]",
    context: "game",
    auth: true,
    title: ref("game.drawPicker.title"),
    tab: "third",
    parent: `${g}/hand`,
  },
  {
    id: "gameRun",
    path: `${g}/runs/:runId`,
    route: "/games/[gameId]/runs/[runId]",
    context: "game",
    auth: true,
    title: ref("game.run.title"),
    tab: "game",
    parent: `${g}/score`,
  },
  {
    id: "gameMapRules",
    path: `${g}/map-rules/:categoryId?`,
    route: "/games/[gameId]/map-rules/[[categoryId]]",
    context: "game",
    auth: true,
    title: ref("game.mapRules.title"),
    tab: "game",
    parent: `${g}/score`,
  },
  {
    id: "gameCorrections",
    path: `${g}/corrections`,
    route: "/games/[gameId]/corrections",
    context: "game",
    auth: true,
    title: ref("game.corrections.screen.title"),
    tab: "game",
    parent: `${g}/score`,
  },
  {
    id: "gameAudit",
    path: `${g}/audit`,
    route: "/games/[gameId]/audit",
    context: "game",
    auth: true,
    title: ref("game.audit.title"),
    tab: "game",
    parent: `${g}/corrections`,
  },
  {
    id: "gameOutbox",
    path: `${g}/outbox`,
    route: "/games/[gameId]/outbox",
    context: "game",
    auth: true,
    title: ref("game.outbox.title"),
    tab: "game",
    parent: `${g}/score`,
  },
];

const byId = new Map(SCREENS.map((screen) => [screen.id, screen]));
const byRoute = new Map(SCREENS.map((screen) => [screen.route, screen]));

export function screenById(id: string): Screen {
  const screen = byId.get(id);
  if (screen === undefined) throw new Error(`No screen ${id}`);
  return screen;
}

/** The screen for a SvelteKit route id, or `undefined` (an unknown route). */
export function screenForRoute(routeId: string | null): Screen | undefined {
  return routeId === null ? undefined : byRoute.get(routeId);
}

/** `/games/:gameId/feed/:channel?` as a pattern for a path, built once. */
const PATTERNS = SCREENS.map((screen) => ({
  screen,
  pattern: new RegExp(
    `^${
      screen.path
        .replace(/\/:[A-Za-z]+\?/g, "(?:/[^/]+)?")
        .replace(/\/:[A-Za-z]+/g, "/[^/]+")
    }$`,
  ),
}));

/**
 * The screen a path opens, or `undefined` when the app has none for it. Only
 * the path counts, not a query or a fragment. The most specific screen wins
 * (`/rooms/new` before `/rooms/:roomId`).
 */
export function screenForPath(path: string): Screen | undefined {
  const pathname = path.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
  const literal = SCREENS.find((screen) => screen.path === pathname);
  if (literal !== undefined) return literal;
  return PATTERNS.find((entry) => entry.pattern.test(pathname))?.screen;
}

export type Params = Readonly<Record<string, string | undefined>>;

/** Fills `:name` and `:name?` in a path. A missing optional part is dropped. */
export function fill(path: string, params: Params): string {
  const done = path.replace(
    /\/:([A-Za-z]+)(\?)?/g,
    (_, name: string, optional: string | undefined) => {
      const value = params[name];
      if (value === undefined || value === "") {
        if (optional === undefined) {
          throw new Error(`Missing ${name} for ${path}`);
        }
        return "";
      }
      return `/${encodeURIComponent(value)}`;
    },
  );
  return done === "" ? "/" : done;
}

/**
 * The tab a question was opened from, when it was not the third one. A
 * question belongs to the tab it was opened over (03 §1.1): the page is the
 * same, the tab that stays selected and where back goes without history are
 * the tab's. The third tab is the default, so a link or a push names nothing.
 */
export type Origin = "map" | "feed";

/** `URLSearchParams`, or the router's read-only one. */
export type Search = { get(name: string): string | null };

const ORIGIN_PARAM = "from";

/** The origin a URL names, or `undefined` for anything else. */
export function originOf(
  search: Search | undefined,
): Origin | undefined {
  const value = search?.get(ORIGIN_PARAM);
  return value === "map" || value === "feed" ? value : undefined;
}

/** The URL of a question's page, opened from `from` (the third tab names none). */
export function questionPath(
  params: Params,
  questionId: string,
  from?: Origin,
): string {
  const path = fill("/games/:gameId/questions/:questionId", {
    ...params,
    questionId,
  });
  return from === undefined ? path : `${path}?${ORIGIN_PARAM}=${from}`;
}

const ORIGIN_PATH: Readonly<Record<Origin, string>> = {
  map: g,
  feed: `${g}/feed`,
};

/** The tab that stays selected on a screen. */
export function tabOf(
  screen: Screen | undefined,
  search?: Search,
): AppTab | GameTab | undefined {
  if (screen?.id === "gameQuestion") return originOf(search) ?? screen.tab;
  return screen?.tab;
}

/** Where back goes from a screen without history, or `undefined` for a root. */
export function parentPath(
  screen: Screen,
  params: Params,
  search?: Search,
): string | undefined {
  if (screen.id === "gameQuestion") {
    const origin = originOf(search);
    if (origin !== undefined) return fill(ORIGIN_PATH[origin], params);
  }
  return screen.parent === undefined ? undefined : fill(screen.parent, params);
}

/** The route as a pattern for error reports (`/games/:gameId/feed`). */
export function reportRoute(screen: Screen | undefined): string | undefined {
  return screen?.path.replaceAll("?", "");
}

export interface TabSpec<Id extends string> {
  readonly id: Id;
  readonly icon:
    | "nav.map"
    | "nav.chat"
    | "nav.cards"
    | "nav.me"
    | "time.hourglass"
    | "ui.locationPin";
  readonly title: MsgRef;
  /** The label of the native tab bar: a key of `messages/en/native.json`. */
  readonly native: MsgRef;
  readonly path: string;
}

// There are no `games` or `rules` icons yet (a design system task). These are
// the closest existing ones.
export const APP_TABS: readonly TabSpec<AppTab>[] = [
  {
    id: "games",
    icon: "nav.map",
    title: ref("games.home.title"),
    native: ref("native.tab.games"),
    path: "/",
  },
  {
    id: "maps",
    icon: "ui.locationPin",
    title: ref("maps.home.title"),
    native: ref("native.tab.maps"),
    path: "/maps",
  },
  {
    id: "rules",
    icon: "nav.cards",
    title: ref("rules.home.title"),
    native: ref("native.tab.rules"),
    path: "/rules",
  },
  {
    id: "profile",
    icon: "nav.me",
    title: ref("profile.home.title"),
    native: ref("native.tab.profile"),
    path: "/profile",
  },
];

/** What the third in-game tab is. It follows the role (03 §1.1). */
export type ThirdTab = "hand" | "questions" | "nextRun";

const THIRD: Readonly<
  Record<
    ThirdTab,
    {
      title: MsgRef;
      native: MsgRef;
      path: string;
      icon: TabSpec<GameTab>["icon"];
    }
  >
> = {
  hand: {
    title: ref("game.hand.title"),
    native: ref("native.tab.hand"),
    path: `${g}/hand`,
    icon: "nav.cards",
  },
  questions: {
    title: ref("game.questions.title"),
    native: ref("native.tab.questions"),
    path: `${g}/questions`,
    icon: "nav.cards",
  },
  nextRun: {
    title: ref("game.nextRun.title"),
    native: ref("native.tab.nextRun"),
    path: `${g}/next-run`,
    icon: "time.hourglass",
  },
};

export function gameTabs(third: ThirdTab): readonly TabSpec<GameTab>[] {
  return [
    {
      id: "map",
      icon: "nav.map",
      title: ref("game.map.title"),
      native: ref("native.tab.map"),
      path: g,
    },
    {
      id: "feed",
      icon: "nav.chat",
      title: ref("game.feed.title"),
      native: ref("native.tab.feed"),
      path: `${g}/feed`,
    },
    { id: "third", ...THIRD[third] },
    {
      id: "game",
      icon: "nav.me",
      title: ref("game.score.title"),
      native: ref("native.tab.game"),
      path: `${g}/score`,
    },
  ];
}

/** The third tab a route stands for, if it is one of its screens. */
export function thirdTabOf(screen: Screen | undefined): ThirdTab | undefined {
  switch (screen?.id) {
    case "gameHand":
    case "gameDraw":
      return "hand";
    case "gameQuestions":
    case "gameQuestion":
      return "questions";
    case "gameNextRun":
      return "nextRun";
    default:
      return undefined;
  }
}
