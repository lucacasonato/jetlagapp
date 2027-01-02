// What a browser suite needs to play a game against the local stack: a started
// game made by bots (`tools/simbot/src/seed-game.ts`, under Deno) and browser contexts signed in
// as two of its players. The sign-in calls the same routes as the app's sign-in
// screen, from the browser context's request API (see `signIn`).
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  askAndAnswer,
  gameView,
  sendCode,
  sendIntent,
  type Session,
  sessionOf,
  signIn as apiSignIn,
  WEB_CLIENT,
} from "./accounts.ts";
import { SimClockClient } from "./clock.ts";
import { e2eEnv, RATE_LIMIT_BYPASS } from "./env.ts";
import { MailpitClient } from "./mailpit.ts";
import { fakeMicrophone } from "./microphone.ts";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export interface SeededPlayer {
  email: string;
  userId: string;
  teamId: string;
}

export interface SeededGame {
  gameId: string;
  mapVersionId: string;
  /** Team ids in the order they hide. */
  hidingOrder: string[];
  players: SeededPlayer[];
}

function need(name: string): string {
  const value = process.env[name];
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}

/** A UUIDv7, which the api requires for an `Idempotency-Key`. */
function uuidv7(): string {
  const bytes = randomBytes(16);
  const now = BigInt(Date.now());
  for (let i = 0; i < 6; i++) {
    bytes[i] = Number((now >> BigInt(8 * (5 - i))) & 0xffn);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
    hex.slice(16, 20)
  }-${hex.slice(20)}`;
}

/** A fresh address: every game of a suite has its own players. */
export const newEmail = (): string => `${randomUUID()}@jetlag.test`;

/**
/**
 * Players on two teams (the first team has the larger half), and the room
 * started. `deck` sets the cards of the hider deck (`{ move: 1 }`), so a spec
 * knows what a draw can show. Without it the deck is the bots' four curses.
 * With more than two players, `hiderMates` and `seekerMates` are the other
 * members of each team: a team of one has no team channel.
 */
export async function seedGame(
  options: {
    deck?: Readonly<Record<string, number>>;
    /** The first two players' addresses, if the spec made the accounts first. */
    emails?: readonly [string, string];
    /** How many players in all. Default two. */
    players?: number;
    /** The room plays with the expansion. */
    expansion?: boolean;
    /**
     * Game days and a hard out, as offsets from the server clock now (ISO
     * durations), made in the room's zone, Europe/Monaco.
     */
    schedule?: {
      days: { startsIn: string; endsIn: string }[];
      hardOutIn?: string;
      hardOutRunPolicy?: "score_as_found" | "void_run";
    };
  } = {},
): Promise<
  SeededGame & {
    hider: SeededPlayer;
    seeker: SeededPlayer;
    hiderMates: SeededPlayer[];
    seekerMates: SeededPlayer[];
  }
> {
  const extra = Math.max(0, (options.players ?? 2) - 2);
  const env = e2eEnv();
  const { stdout } = await run("deno", [
    "run",
    "--allow-net",
    "--allow-read",
    "--allow-write",
    "--allow-env",
    "tools/simbot/src/seed-game.ts",
    "--api",
    env.apiUrl,
    "--mailpit",
    env.mailpitUrl,
    "--data",
    need("E2E_DATA_DIR"),
    "--blobs",
    need("E2E_BLOB_DIR"),
    "--ca",
    need("E2E_TLS_CA"),
    // The bots talk to the api directly, not through the web server that adds
    // the header for the pages, so they send it themselves.
    "--bypass",
    RATE_LIMIT_BYPASS.token,
    ...[
      ...(options.emails ?? [newEmail(), newEmail()]),
      ...Array.from({ length: extra }, () => newEmail()),
    ].flatMap((email) => ["--email", email]),
    ...Object.entries(options.deck ?? {}).flatMap((
      [defId, count],
    ) => ["--deck", `${defId}:${count}`]),
    ...(options.expansion === true ? ["--expansion", "1"] : []),
    ...(options.schedule === undefined
      ? []
      : ["--schedule", JSON.stringify(options.schedule)]),
  ], { cwd: ROOT, maxBuffer: 10_000_000 });
  const line = stdout.trim().split("\n").at(-1) ?? "";
  const seeded = JSON.parse(line) as SeededGame & { failures: unknown[] };
  if (seeded.failures.length > 0) {
    throw new Error(`seeding failed: ${JSON.stringify(seeded.failures)}`);
  }
  const first = seeded.hidingOrder[0];
  const hider = seeded.players.find((p) => p.teamId === first);
  const seeker = seeded.players.find((p) => p.teamId !== first);
  if (hider === undefined || seeker === undefined) {
    throw new Error("the first team to hide has no player");
  }
  return {
    ...seeded,
    hider,
    seeker,
    hiderMates: seeded.players.filter((p) => p.teamId === first && p !== hider),
    seekerMates: seeded.players.filter((p) =>
      p.teamId !== first && p !== seeker
    ),
  };
}

/**
 * Signs the page's browser context in by email code, through the same routes
 * as the sign-in screen. The refresh cookie lands in the context, and the app
 * picks it up on the next page load: every caller navigates next.
 *
 * The calls go through the context's request API, which shares the page's
 * cookies, not through a page of the app. Loading the app first only to call
 * the api cost a full boot per player, and that boot refreshes the session: a
 * refresh still in flight when the cookie is set, then cancelled by the next
 * navigation, left the cookie with a token the api had already rotated. With
 * no page of the app open there is nothing to race.
 *
 * An account without a display name is sent to the profile step by the app
 * (SCR-01), so one that has none gets `name`. Pass `name: null` to keep it
 * nameless, to test that step.
 */
export async function signIn(
  page: Page,
  email: string,
  options: { name?: string | null } = {},
): Promise<void> {
  const name = options.name === undefined ? "E2E Player" : options.name;
  const env = e2eEnv();
  const mail = new MailpitClient(env.mailpitUrl);
  const request = page.context().request;
  const headers = (write: boolean, token?: string) => ({
    origin: env.webUrl,
    "x-client": WEB_CLIENT,
    ...(write ? { "idempotency-key": uuidv7() } : {}),
    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  });
  const known = await mail.knownIds(email);
  // The api sends no code without a proof of work (SEC-02).
  const { challengeId } = await sendCode(request, env, email);
  const { code } = await mail.waitForCode(email, { ignore: known });
  const verified = await request.post(`${env.webUrl}/v1/auth/email/verify`, {
    headers: headers(true),
    data: { challengeId, code },
  });
  if (!verified.ok()) {
    throw new Error(
      `email verify ${verified.status()} ${await verified.text()}`,
    );
  }
  if (name === null) return;
  // Only an account that has no name yet: seeded players keep theirs.
  const token = (await verified.json() as { accessToken: string }).accessToken;
  const me = await request.get(`${env.webUrl}/v1/me`, {
    headers: headers(false, token),
  });
  if (!me.ok()) throw new Error(`me ${me.status()} ${await me.text()}`);
  const profile = await me.json() as { displayName: string | null };
  if (profile.displayName === null) {
    const patched = await request.patch(`${env.webUrl}/v1/me`, {
      headers: headers(true, token),
      data: { displayName: name },
    });
    if (!patched.ok()) {
      throw new Error(`me ${patched.status()} ${await patched.text()}`);
    }
  }
}

/** Where a browser context stands, for the pages that ask the device for it. */
export interface Position {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/** A device look for a picture: the user agent the app picks its look from. */
export interface DeviceLook {
  userAgent: string;
  deviceScaleFactor: number;
}

/** Contexts a spec opened with `openGame` or `seekingTable`, until `closeContexts`. */
const opened: BrowserContext[] = [];

/**
 * Closes every context the helpers opened. A context a spec makes itself is
 * not closed with the test, and a page left open keeps reconnecting while the
 * sim clock jumps, which slows the tests after it. Call it in `afterEach`.
 */
export async function closeContexts(): Promise<void> {
  for (const context of opened.splice(0)) await context.close();
  // Svelte's own errors (`https://svelte.dev/e/<code>`, such as a write to
  // state inside a derived value) are bugs, even when the page carries on.
  const errors = svelteErrors.splice(0);
  if (errors.length > 0) {
    throw new Error(`The page threw Svelte errors:\n${errors.join("\n")}`);
  }
}

/** Svelte runtime errors the pages threw since the last `closeContexts`. */
const svelteErrors: string[] = [];

/**
 * Opens the game in a fresh context of the same browser, signed in as the
 * player with `email`. A `position` gives the context a geolocation. The
 * context closes with `closeContexts`.
 */
export async function openGame(
  browser: Browser,
  email: string,
  gameId: string,
  options: {
    position?: Position;
    look?: DeviceLook;
    /** A display name for an account that has none. */
    name?: string;
    /** More options of the browser context, such as a viewport. */
    context?: BrowserContextOptions;
  } = {},
): Promise<Page> {
  const env = e2eEnv();
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    ...options.context,
    ...(options.look === undefined ? {} : {
      userAgent: options.look.userAgent,
      deviceScaleFactor: options.look.deviceScaleFactor,
      hasTouch: true,
    }),
    ...(options.position === undefined ? {} : {
      permissions: ["geolocation"],
      geolocation: options.position,
    }),
  });
  opened.push(context);
  await fakeMicrophone(context);
  const page = await context.newPage();
  // What the page reports as wrong ends up in the run's log.
  page.on("console", (m) => {
    if (m.type() === "error") {
      console.log(`[page ${email.slice(0, 4)}] ${m.text()}`);
    }
  });
  page.on("pageerror", (e) => {
    console.log(`[page ${email.slice(0, 4)}] ${e.stack}`);
    if (e.message.includes("svelte.dev/e/")) {
      svelteErrors.push(e.stack ?? e.message);
    }
  });
  await signIn(
    page,
    email,
    options.name === undefined ? {} : { name: options.name },
  );
  // The run's panel and actions are in the Game tab: games open there.
  await page.goto(`${env.webUrl}/games/${gameId}/score`);
  // The app has traded the refresh cookie for a session once the shell shows.
  // Leaving before that would abandon a rotated token.
  await page.getByRole("navigation").waitFor();
  return page;
}

/** Near the Monaco fixture's stations. */
export const SEEKERS: Position = {
  latitude: 43.7396,
  longitude: 7.4276,
  accuracy: 8,
};

/** Where the hider's team answers from: a few hundred metres from `SEEKERS`. */
const HIDER_AT = { lat: 43.7384, lon: 7.4246, accuracyM: 10 };

/** The same place, as a browser position for the hider's device. */
export const HIDER: Position = {
  latitude: HIDER_AT.lat,
  longitude: HIDER_AT.lon,
  accuracy: HIDER_AT.accuracyM,
};

/**
 * Plays a game up to seeking: both sides open the game, the hider starts the
 * hiding period and declares a station, and the period ends. A `position`
 * gives the seeker's browser a geolocation; a `look` goes to both browsers.
 */
export async function playUntilSeeking(
  browser: Browser,
  options: {
    position?: Position;
    /** Where the hider's device is. Without it the hider's browser has none. */
    hiderPosition?: Position;
    look?: DeviceLook;
    /** How many players in all. Default two. */
    players?: number;
    game?: Parameters<typeof seedGame>[0];
  } = {},
) {
  const clock = new SimClockClient(e2eEnv().apiUrl);
  const game = await seedGame({
    ...(options.players === undefined ? {} : { players: options.players }),
    ...options.game,
  });
  const hider = await openGame(browser, game.hider.email, game.gameId, {
    ...(options.hiderPosition === undefined
      ? {}
      : { position: options.hiderPosition }),
    ...(options.look === undefined ? {} : { look: options.look }),
  });
  const seeker = await openGame(
    browser,
    game.seeker.email,
    game.gameId,
    options,
  );
  await hider.getByTestId("start-hiding").getByRole("button").click();
  await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
  await chooseStation(hider);
  await hider.getByTestId("declare-station").getByRole("button").click();
  await expect(hider.getByTestId("declared-station")).toBeVisible();
  // Both pages open again once the hiding period is over. The jump closes
  // their sockets, a page left to reconnect on its own backs off (and its
  // token has expired on the sim clock), and its idea of the server's time
  // trails the sim clock: an answer's fix must be newer than the question.
  await moveClock(clock, "PT30M", [hider, seeker]);
  await expect(seeker.getByTestId("seeking-panel")).toBeVisible();
  return { game, hider, seeker, clock };
}

/** The hider's team sends the computed answer of the question that waits. */
export async function answerWaitingQuestion(
  hider: Page,
  game: { gameId: string; hider: { email: string } },
): Promise<void> {
  const env = e2eEnv();
  const clock = new SimClockClient(env.apiUrl);
  const session = await sessionOf(hider.context(), env, game.hider.email);
  const view = await gameView(session, game.gameId);
  const asked = view.streams.flatMap((s) => s.items).filter((item) =>
    item.type === "QuestionAsked"
  ).at(-1);
  if (asked === undefined) throw new Error("no question was asked");
  // The position an answer is computed from must be newer than the question.
  await clock.advance("PT10S");
  await sendIntent(session, game.gameId, "SendAnswer", {
    questionId: asked.data["questionId"],
    how: "computed",
    answerFix: { ...HIDER_AT, fixAt: { $instant: (await clock.now()).now } },
  });
}

/** Picks a segment of a segmented control by clicking its label, which every browser takes. */
export async function showTab(page: Page, name: RegExp): Promise<void> {
  await page.locator("label").filter({
    has: page.getByRole("radio", { name }),
  }).click();
}

/** A station chosen in the station search: its id and its name. */
export interface ChosenStation {
  readonly id: string;
  readonly name: string;
}

/**
 * Opens the station search of the picker in `scope` and picks a station:
 * the `index`th of the list a query finds (`query`, default "a" matches
 * nearly every name), or the first whose name is not `not`. The overlay is
 * a layer of the page, outside `scope`.
 */
export async function chooseStation(
  scope: Page | Locator,
  options: { index?: number; not?: string; query?: string } = {},
): Promise<ChosenStation> {
  const page = "page" in scope && typeof scope.page === "function"
    ? scope.page()
    : scope as Page;
  const overlay = page.getByTestId("search-overlay");
  await expect(async () => {
    await scope.getByTestId("station-search").getByRole("button").click({
      timeout: 2_000,
    });
    await expect(overlay).toBeVisible({ timeout: 2_000 });
  }).toPass();
  const field = overlay.getByRole("combobox");
  await expect(field).toBeFocused();
  await field.fill(options.query ?? "a");
  const rows = overlay.getByRole("option");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  for (let i = options.index ?? 0; i < count; i++) {
    const row = rows.nth(i);
    const id = (await row.getAttribute("data-value")) ?? "";
    const name = (await row.locator("[data-type]").first().innerText())
      .replace(/[⁦-⁩]/g, "").trim();
    if (name === options.not) continue;
    await row.click();
    await expect(overlay).toHaveCount(0);
    return { id, name };
  }
  throw new Error("no station to choose");
}

/** The hider picks a station from the search and declares it. */
export async function declareFirstStation(hider: Page): Promise<void> {
  await chooseStation(hider);
  await hider.getByTestId("declare-station").getByRole("button").click();
  await expect(hider.getByTestId("declared-station")).toBeVisible();
}

/**
 * Moves the sim clock and brings the pages along. The server's heartbeat runs
 * on that clock, so a move closes every socket, and a page that reconnects on
 * its own backs off longer with every move. Opening the page again connects it
 * at once, from its stored copy of the game.
 */
export async function moveClock(
  clock: SimClockClient,
  duration: string,
  pages: readonly Page[],
): Promise<void> {
  await clock.advance(duration);
  for (const page of pages) {
    await page.reload();
    await shellIsUp(page);
  }
}

/**
 * The game shell is on the page again after a reload. A modal dialog (the one
 * that says a day is over, a curse) takes everything behind it out of the
 * accessibility tree, the navigation with it, and opens as soon as the page has
 * caught up: the navigation can be visible for a moment only, or never to a
 * check that polls. It is in the document from the first render, so that is
 * what this waits for.
 */
export async function shellIsUp(page: Page): Promise<void> {
  await expect(page.getByRole("navigation", { includeHidden: true }).first())
    .toBeAttached({ timeout: 20_000 });
}

/**
 * Confirms a guarded button (a hold on the web, a swipe on phones) the way a
 * keyboard does: Enter, held on the focused control until it has filled (or
 * the slider's thumb has reached the end). A pointer hold can miss when the
 * screen above grows as the page catches up; a key on the focused control
 * cannot.
 */
export async function holdConfirm(wrapper: Locator): Promise<void> {
  const button = wrapper.getByRole("button");
  await button.focus();
  const page = wrapper.page();
  await page.keyboard.down("Enter");
  // The hold is 600 ms; a little more lets it land.
  await page.waitForTimeout(900);
  await page.keyboard.up("Enter");
}

/** The hider holds "Send: {answer}" on the open question page. */
export async function holdSendAnswer(page: Page): Promise<void> {
  await holdConfirm(
    page.locator(".hold").filter({
      has: page.getByRole("button", { name: /^send: /i }),
    }),
  );
}

/** Everything the page keeps on this device: IndexedDB, local and session storage. */
export async function storedText(page: Page): Promise<string> {
  return await page.evaluate(async () => {
    const parts: string[] = [];
    for (const area of [localStorage, sessionStorage]) {
      for (let i = 0; i < area.length; i++) {
        const key = area.key(i)!;
        parts.push(key, area.getItem(key) ?? "");
      }
    }
    const databases = await indexedDB.databases();
    for (const info of databases) {
      if (info.name === undefined) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const name of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        parts.push(JSON.stringify(rows));
      }
      db.close();
    }
    return parts.join("\n");
  });
}

/** Radar questions of the smallest size. Each one is a draw 2, keep 1. */
const RADARS = [
  "radar.r1",
  "radar.r2",
  "radar.r3",
  "radar.r4",
  "radar.r5",
  "radar.r6",
  "radar.r7",
  "radar.r8",
  "radar.r9",
];

export interface Table {
  hider: Page;
  seeker: Page;
  /** The station the hider declared. */
  station: string;
  gameId: string;
  /** The two sides' api sessions, for what the screens do not do yet. */
  hiderApi: Session;
  seekerApi: Session;
  /** The seekers ask the question at `index` (0 to 8) and the hider answers it. */
  ask(index: number): Promise<void>;
}

/** An account's api session in a context of its own. */
async function apiSession(
  browser: Browser,
  email: string,
): Promise<Session> {
  const env = e2eEnv();
  const context: BrowserContext = await browser.newContext({
    ignoreHTTPSErrors: true,
  });
  opened.push(context);
  return await apiSignIn(
    context,
    env,
    new MailpitClient(env.mailpitUrl),
    "Player",
    email,
  );
}

/**
 * A game in the seeking phase: a hider and a seeker with a page each, a deck of
 * `deck` (so a draw shows what a spec expects) and the hider's station
 * declared. Questions are asked and answered by the api (`table.ask`) until the
 * question screens (SCR-10) exist; what the hider does with the cards is on
 * screen.
 */
export async function seekingTable(
  browser: Browser,
  deck: Readonly<Record<string, number>>,
  options: { context?: BrowserContextOptions } = {},
): Promise<Table> {
  const env = e2eEnv();
  const clock = new SimClockClient(env.apiUrl);
  const emails = [newEmail(), newEmail()] as const;
  const sessions = new Map<string, Session>();
  for (const email of emails) {
    sessions.set(email, await apiSession(browser, email));
  }
  const game = await seedGame({ deck, emails });
  const hiderApi = sessions.get(game.hider.email)!;
  const seekerApi = sessions.get(game.seeker.email)!;
  const hider = await openGame(browser, game.hider.email, game.gameId, options);
  const seeker = await openGame(
    browser,
    game.seeker.email,
    game.gameId,
    options,
  );

  await hider.getByTestId("start-hiding").getByRole("button").click();
  await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
  const station = (await chooseStation(hider)).name;
  await hider.getByTestId("declare-station").getByRole("button").click();
  await expect(hider.getByTestId("declared-station")).toContainText(station);
  await clock.advance("PT30M");
  await expect(hider.getByTestId("seeking-panel")).toBeVisible();
  await expect(seeker.getByTestId("seeking-panel")).toBeVisible();

  return {
    hider,
    seeker,
    station,
    gameId: game.gameId,
    hiderApi,
    seekerApi,
    ask: (index) =>
      askAndAnswer(seekerApi, hiderApi, game.gameId, clock, RADARS[index]!),
  };
}

/** Opens the Questions tab of a seeker. */
export async function openQuestions(seeker: Page): Promise<void> {
  await seeker.getByRole("navigation").getByRole("button", {
    name: /questions/i,
  }).click();
  await expect(seeker.getByTestId("questions-tab")).toBeVisible();
}

/**
 * A seeker asks the first question of a category from the catalog, as a
 * player does, from the position of their browser.
 */
export async function askFromCatalog(
  seeker: Page,
  category: "radar" | "matching" | "measuring" | "thermometer" | "photo",
): Promise<void> {
  await openQuestions(seeker);
  await showTab(seeker, /^ask$/i);
  const catalog = seeker.getByTestId("question-catalog");
  await catalog.getByRole("button", { name: new RegExp(category, "i") })
    .first().click();
  await catalog.locator(`li[data-category=${category}]`).first().getByRole(
    "button",
    { name: /^ask$/i },
  ).click();
  const sheet = seeker.getByTestId("ask-sheet");
  await expect(sheet).toHaveAttribute("data-state", "valid");
  await sheet.getByRole("button", { name: /^ask$/i }).click();
  await expect(seeker.getByTestId("ask-sheet")).toBeHidden();
}

/** The id of the newest question the account's streams hold. */
export async function lastQuestionId(
  session: Session,
  gameId: string,
): Promise<string> {
  const view = await gameView(session, gameId);
  const asked = view.streams.flatMap((s) => s.items).filter((item) =>
    item.type === "QuestionAsked"
  ).at(-1);
  if (asked === undefined) throw new Error("no question was asked");
  return String(asked.data["questionId"]);
}

/** A card of the hider team's hand. */
export interface HandCard {
  id: string;
  defId: string;
}

/** The hider team's hand: what they kept or drew, less what they spent. */
export async function handOf(
  session: Session,
  gameId: string,
): Promise<HandCard[]> {
  const view = await gameView(session, gameId);
  const known = new Map<string, HandCard>();
  const hand = new Set<string>();
  const cards = (value: unknown) => (value ?? []) as HandCard[];
  const ids = (value: unknown) => ((value ?? []) as unknown[]).map(String);
  for (const item of view.streams.flatMap((s) => s.items)) {
    const data = item.data;
    if (item.type === "DrawOfferCreated") {
      for (const card of cards(data["revealed"])) known.set(card.id, card);
    } else if (item.type === "DrawOfferResolved") {
      for (const id of ids(data["kept"])) hand.add(id);
    } else if (item.type === "CardsDrawnDirect") {
      for (const card of cards(data["cards"])) {
        known.set(card.id, card);
        hand.add(card.id);
      }
    } else if (item.type === "CardsDiscarded") {
      for (const id of ids(data["cardIds"])) hand.delete(id);
    } else if (item.type === "CurseCast") {
      hand.delete(String(data["cardId"]));
    }
  }
  return [...hand].flatMap((id) => known.get(id) ?? []);
}

/** The hider opens the pending question from the active strip. */
export async function openQuestionPage(hider: Page): Promise<void> {
  const item = hider.locator("li[data-kind=question]").getByRole("button")
    .first();
  // A question's own page has no strip: leave it for the screen before.
  if (await hider.getByTestId("question-detail").isVisible()) {
    await hider.goBack();
  }
  await item.click();
  await expect(hider.getByTestId("question-detail")).toBeVisible();
}
