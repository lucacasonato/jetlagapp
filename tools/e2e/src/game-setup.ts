// What a browser suite needs to play a game against the local stack: a started
// game made by bots (`tools/simbot/src/seed-game.ts`, under Deno) and browser contexts signed in
// as two of its players. The sign-in uses the api like the app does; only the
// UI for it (SCR-01) is not built yet, so the page calls the same routes.
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { solvePow } from "@jetlag/api/pow";
import { expect, type Locator, type Page } from "@playwright/test";
import { gameView, sendIntent, sessionOf } from "./accounts.ts";
import { SimClockClient } from "./clock.ts";
import { e2eEnv } from "./env.ts";
import { MailpitClient } from "./mailpit.ts";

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

/** Two players, one team each, and the room started. */
export async function seedGame(): Promise<
  SeededGame & { hider: SeededPlayer; seeker: SeededPlayer }
> {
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
    "--email",
    newEmail(),
    "--email",
    newEmail(),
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
  return { ...seeded, hider, seeker };
}

/**
 * Signs the page's browser context in by email code, as the sign-in screen
 * does. The refresh cookie lands in the context, and the app picks it up.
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
  await page.goto(`${env.webUrl}/welcome`);
  // Let the app finish starting before the sign-in. Its boot asks the api to
  // refresh the session. If that request goes out after the cookie is set and
  // the next navigation cancels it, the api has already rotated the token and
  // the cookie holds the old one: the next page load is signed out.
  await page.getByRole("heading", { level: 1 }).waitFor();
  const post = (
    path: string,
    body: unknown,
    options: { method?: string; token?: string } = {},
  ) =>
    page.evaluate(
      async ({ path, body, key, method, token }) => {
        const response = await fetch(path, {
          method,
          headers: {
            "content-type": "application/json",
            "idempotency-key": key,
            "x-client": "web/e2e (bundle e2e; bridge 1.0; os web; locale en)",
            ...(token === undefined
              ? {}
              : { authorization: `Bearer ${token}` }),
          },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          throw new Error(
            `${path} ${response.status} ${await response.text()}`,
          );
        }
        return await response.json() as Record<string, unknown>;
      },
      {
        path,
        body,
        key: uuidv7(),
        method: options.method ?? "POST",
        token: options.token,
      },
    );
  const known = await mail.knownIds(email);
  // The api sends no code without a proof of work (SEC-02).
  const asked = await post("/v1/auth/email/challenge", { email }) as {
    challenge: string;
    difficulty: number;
  };
  const started = await post("/v1/auth/email/start", {
    email,
    purpose: "signin",
    locale: "en",
    proof: {
      kind: "pow",
      challenge: asked.challenge,
      answer: solvePow(asked.challenge, asked.difficulty),
    },
  });
  const { code } = await mail.waitForCode(email, { ignore: known });
  const session = await post("/v1/auth/email/verify", {
    challengeId: started["challengeId"],
    code,
  });
  if (name === null) return;
  // Only an account that has no name yet: seeded players keep theirs.
  const token = session["accessToken"] as string;
  const profile = await page.evaluate(
    async ({ token }) =>
      await (await fetch("/v1/me", {
        headers: {
          authorization: `Bearer ${token}`,
          "x-client": "web/e2e (bundle e2e; bridge 1.0; os web; locale en)",
        },
      })).json() as { displayName: string | null },
    { token },
  );
  if (profile.displayName === null) {
    await post("/v1/me", { displayName: name }, { method: "PATCH", token });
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

/**
 * Opens the game in a fresh context of the same browser, signed in as the
 * player with `email`. A `position` gives the context a geolocation.
 */
export async function openGame(
  browser: import("@playwright/test").Browser,
  email: string,
  gameId: string,
  options: { position?: Position; look?: DeviceLook } = {},
): Promise<Page> {
  const env = e2eEnv();
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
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
  const page = await context.newPage();
  // What the page reports as wrong ends up in the run's log.
  page.on("console", (m) => {
    if (m.type() === "error") {
      console.log(`[page ${email.slice(0, 4)}] ${m.text()}`);
    }
  });
  page.on(
    "pageerror",
    (e) => console.log(`[page ${email.slice(0, 4)}] ${e.stack}`),
  );
  await signIn(page, email);
  await page.goto(`${env.webUrl}/games/${gameId}`);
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

/**
 * Plays a game up to seeking: both sides open the game, the hider starts the
 * hiding period and declares a station, and the period ends. A `position`
 * gives the seeker's browser a geolocation; a `look` goes to both browsers.
 */
export async function playUntilSeeking(
  browser: import("@playwright/test").Browser,
  options: { position?: Position; look?: DeviceLook } = {},
) {
  const clock = new SimClockClient(e2eEnv().apiUrl);
  // The sign-in routes are rate limited on the sim clock.
  await clock.advance("PT2M");
  const game = await seedGame();
  const hider = await openGame(browser, game.hider.email, game.gameId, {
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
  await expect(async () => {
    await hider.getByTestId("station-picker").getByRole("radio").first()
      .check();
  }).toPass();
  await hider.getByTestId("declare-station").getByRole("button").click();
  await expect(hider.getByTestId("declared-station")).toBeVisible();
  await clock.advance("PT30M");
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

/** The hider picks the first station of the list and declares it. */
export async function declareFirstStation(hider: Page): Promise<void> {
  const picker = hider.getByTestId("station-picker");
  const first = picker.getByRole("radio").first();
  await expect(first).toBeVisible();
  await first.check();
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
    await expect(page.getByRole("navigation")).toBeVisible({ timeout: 20_000 });
  }
}

/**
 * Presses a guarded button (a hold on the web, a swipe on phones) the way a
 * keyboard does: Enter shows Confirm and Cancel, and Confirm is pressed. A
 * pointer click is only the start of a hold.
 */
export async function holdConfirm(wrapper: Locator): Promise<void> {
  const button = wrapper.getByRole("button");
  await button.focus();
  await button.press("Enter");
  await wrapper.getByRole("group").getByRole("button").first().click();
}
