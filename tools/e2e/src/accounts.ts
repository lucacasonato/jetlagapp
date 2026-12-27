// Accounts and api calls for browser specs, until the sign-in screens exist
// (TODO(SCR-01)). A spec signs a person in the way the app's own boot picks
// it up: through the web origin, so the refresh cookie lands in the browser
// context and the page restores the session from it. The same session then
// makes calls from the spec (a host's room, another player's join) with its
// access token.
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { solvePow } from "@jetlag/api/pow";
import type { APIRequestContext, BrowserContext } from "@playwright/test";
import type { E2eEnv } from "./env.ts";
import { SimClockClient } from "./clock.ts";
import { sleep } from "./env.ts";
import { MailpitClient } from "./mailpit.ts";
import { dataDir } from "./provision.ts";

/** What a web client puts in `X-Client` (05 §4.3). */
export const WEB_CLIENT = "web/e2e (bundle e2e; bridge 1.0; os web; locale en)";

/** A UUIDv7, the shape every non-read call needs as its idempotency key. */
export function uuidv7(): string {
  const bytes = randomBytes(16);
  let millis = BigInt(Date.now());
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(millis & 0xffn);
    millis >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
    hex.slice(16, 20)
  }-${hex.slice(20)}`;
}

export interface Account {
  readonly name: string;
  readonly email: string;
  readonly userId: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown, what: string) {
    super(`${what}: ${status} ${JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

/** One account's calls to the api, through the web origin. */
export class Session {
  readonly account: Account;
  readonly #request: APIRequestContext;
  readonly #env: E2eEnv;
  #accessToken: string;

  constructor(
    request: APIRequestContext,
    env: E2eEnv,
    account: Account,
    accessToken: string,
  ) {
    this.#request = request;
    this.#env = env;
    this.account = account;
    this.#accessToken = accessToken;
  }

  /**
   * A new access token from the refresh cookie of the request context. When
   * that cookie is the browser context's, the page uses it too: each refresh
   * ends the other's access token, so a spec that calls the api while a page
   * is open takes its own session (`ownSession`).
   */
  async refresh(): Promise<void> {
    const response = await this.#request.post(
      `${this.#env.webUrl}/v1/auth/refresh`,
      {
        headers: {
          origin: this.#env.webUrl,
          "x-client": WEB_CLIENT,
          "idempotency-key": uuidv7(),
        },
        data: {},
      },
    );
    if (!response.ok()) {
      throw new ApiError(response.status(), await response.text(), "refresh");
    }
    this.#accessToken = (await response.json() as { accessToken: string })
      .accessToken;
  }

  /** Calls `method path` and returns the JSON answer. */
  async call<T = unknown>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const key = uuidv7();
    const send = () =>
      this.#request.fetch(`${this.#env.webUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#accessToken}`,
          origin: this.#env.webUrl,
          "x-client": WEB_CLIENT,
          ...(method === "GET" ? {} : { "idempotency-key": key }),
        },
        ...(body === undefined ? {} : { data: body }),
      });
    let response = await send();
    if (response.status() === 401) {
      await this.refresh();
      response = await send();
    }
    const text = await response.text();
    const parsed = text === "" ? null : JSON.parse(text) as unknown;
    if (!response.ok()) {
      throw new ApiError(response.status(), parsed, `${method} ${path}`);
    }
    return parsed as T;
  }
}

/** What a game view holds that a spec reads: the events of the viewer's streams. */
export interface GameViewItems {
  streams: {
    stream: string;
    items: { type: string; data: Record<string, unknown> }[];
  }[];
}

/**
 * A session of its own for an account that is already signed in on `context`
 * (for a spec that acts as a player the page also plays). The sim clock is not
 * moved: a game may be running on it.
 */
export async function sessionOf(
  context: BrowserContext,
  env: E2eEnv,
  email: string,
): Promise<Session> {
  return await ownSession(
    context,
    env,
    new MailpitClient(env.mailpitUrl),
    { name: email, email, userId: "" },
    null,
  );
}

/** Sends a game action as this account, as the app's outbox does. */
export async function sendIntent(
  session: Session,
  gameId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<unknown> {
  return await session.call("POST", `/v1/games/${gameId}/intents`, {
    type,
    payload,
  });
}

/** The game as this account is allowed to see it. */
export async function gameView(
  session: Session,
  gameId: string,
): Promise<GameViewItems> {
  return await session.call<GameViewItems>("GET", `/v1/games/${gameId}/view`);
}

/**
 * Signs `name` in with an email code and gives a new account its display
 * name. The browser context keeps the refresh cookie.
 */
/**
 * Asks the api to send a sign-in code, with the proof of work it needs
 * (SEC-02), as the web app does. Returns the answer of `email/start`.
 */
export async function sendCode(
  request: Pick<APIRequestContext, "post">,
  env: E2eEnv,
  email: string,
): Promise<{ challengeId: string }> {
  const headers = (write: boolean) => ({
    origin: env.webUrl,
    "x-client": WEB_CLIENT,
    ...(write ? { "idempotency-key": uuidv7() } : {}),
  });
  const asked = await request.post(`${env.webUrl}/v1/auth/email/challenge`, {
    headers: headers(false),
    data: { email },
  });
  if (!asked.ok()) {
    throw new ApiError(asked.status(), await asked.text(), "email challenge");
  }
  const { challenge, difficulty } = await asked.json() as {
    challenge: string;
    difficulty: number;
  };
  const started = await request.post(`${env.webUrl}/v1/auth/email/start`, {
    headers: headers(true),
    data: {
      email,
      purpose: "signin",
      locale: "en",
      proof: {
        kind: "pow",
        challenge,
        answer: solvePow(challenge, difficulty),
      },
    },
  });
  if (!started.ok()) {
    throw new ApiError(started.status(), await started.text(), "email start");
  }
  return await started.json() as { challengeId: string };
}

export async function signIn(
  context: Pick<BrowserContext, "request">,
  env: E2eEnv,
  mail: MailpitClient,
  name: string,
  /** Sign in to the account of an earlier call, from another context. */
  existing?: string,
): Promise<Session> {
  const email = existing ??
    `${name.toLowerCase()}-${randomBytes(4).toString("hex")}@jetlag.test`;
  const headers = (write: boolean) => ({
    origin: env.webUrl,
    "x-client": WEB_CLIENT,
    ...(write ? { "idempotency-key": uuidv7() } : {}),
  });
  const known = await mail.knownIds(email);
  const { challengeId } = await sendCode(context.request, env, email);
  const { code } = await mail.waitForCode(email, { ignore: known });
  const verified = await context.request.post(
    `${env.webUrl}/v1/auth/email/verify`,
    { headers: headers(true), data: { challengeId, code } },
  );
  if (!verified.ok()) {
    throw new ApiError(
      verified.status(),
      await verified.text(),
      "email verify",
    );
  }
  const session = await verified.json() as {
    userId: string;
    accessToken: string;
  };
  const account: Account = { name, email, userId: session.userId };
  const signedIn = new Session(
    context.request,
    env,
    account,
    session.accessToken,
  );
  if (existing === undefined) {
    await signedIn.call("PATCH", "/v1/me", { displayName: name });
  }
  return signedIn;
}

/**
 * Sim time before a sign-in. The api allows 30 mailed codes an hour from one
 * network; a spec signs in twice, so this keeps it well under that.
 */
const SIGN_IN_GAP = "PT5M";

/**
 * The account of `page` signed in a second time, on a request context of its
 * own, for the calls a spec makes while the page is open. A session has one
 * access token, so a spec that shared the page's session and the page would
 * each end the other's token on every refresh, and a spec's call could be
 * refused again right after its refresh. It lives in a second browser context
 * of the same browser, which the test runner closes with the others.
 */
export async function ownSession(
  context: BrowserContext,
  env: E2eEnv,
  mail: MailpitClient,
  page: Account,
  /** Sim time to move on first; `null` where a game's clock must not move. */
  gap: string | null = SIGN_IN_GAP,
): Promise<Session> {
  const own = await context.browser()!.newContext({ ignoreHTTPSErrors: true });
  // The api limits mailed codes per address and network, and the sim clock
  // stands still: each sign-in moves it on.
  if (gap !== null) await new SimClockClient(env.apiUrl).advance(gap);
  return await signIn(
    own,
    env,
    mail,
    page.name,
    page.email,
  );
}

function openDatabase(): DatabaseSync {
  const db = new DatabaseSync(`${dataDir()}/main.db`);
  db.exec("PRAGMA busy_timeout = 10000;");
  return db;
}

/** The base game, and optionally the expansion. */
export function grantProducts(
  userId: string,
  products: readonly ("base" | "exp1")[] = ["base"],
  at = "2026-12-01T00:00:00.000Z",
): void {
  const db = openDatabase();
  try {
    for (const product of products) {
      db.prepare(
        `INSERT INTO entitlements (user_id, product_id, source, granted_at)
         VALUES (?, ?, 'admin', ?) ON CONFLICT (user_id, product_id) DO NOTHING`,
      ).run(userId, product, at);
    }
  } finally {
    db.close();
  }
}

/** Takes the copies of the game away from an account. */
export function revokeProducts(userId: string): void {
  const db = openDatabase();
  try {
    db.prepare(`DELETE FROM entitlements WHERE user_id = ?`).run(userId);
  } finally {
    db.close();
  }
}

export interface MapSeed {
  id: string;
  title: string;
  stations: number;
  /** `null`: not published. */
  published: {
    number: number;
    at: string;
    lifecycle?: "current" | "deprecated";
  } | null;
  visibility?: "private" | "public";
  recommendedSize?: "S" | "M" | "L";
}

/** Maps owned by `ownerId`, with a content-addressed version each. */
export function seedMaps(
  ownerId: string,
  maps: readonly MapSeed[],
): Map<string, string> {
  const db = openDatabase();
  const versions = new Map<string, string>();
  try {
    for (const map of maps) {
      db.prepare(
        `INSERT OR IGNORE INTO player_maps
           (id, owner_user_id, title, visibility, recommended_size, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      ).run(
        map.id,
        ownerId,
        map.title,
        map.visibility ?? "private",
        map.recommendedSize ?? null,
      );
      if (map.published === null) continue;
      const id = `mv_${
        Buffer.from(`${map.id}:${map.published.number}`).toString("hex").padEnd(
          64,
          "0",
        )
          .slice(0, 64)
      }`;
      versions.set(map.id, id);
      const facts = {
        report: {
          entries: [],
          errors: 0,
          warnings: 0,
          infos: 0,
          blocksPublishing: false,
        },
        questionAvailability: {},
        stats: {
          stationCount: map.stations,
          areaM2: 1_000_000,
          featureCounts: {},
        },
        gameDataBytes: 1000,
      };
      db.prepare(
        `INSERT OR IGNORE INTO player_map_versions
           (id, map_id, version, definition_json, status, lifecycle, published_at, facts_json)
         VALUES (?, ?, ?, '{}', 'ready', ?, ?, ?)`,
      ).run(
        id,
        map.id,
        map.published.number,
        map.published.lifecycle ?? "current",
        map.published.at,
        JSON.stringify(facts),
      );
    }
  } finally {
    db.close();
  }
  return versions;
}

/**
 * Everything a room-creation spec starts from: an account with the base game
 * (and the expansion if asked) and some maps. The sim clock stands still, so
 * the api's sign-in rate window never empties by itself: each sign-in moves it
 * on.
 */
export async function signInWithMaps(
  context: BrowserContext,
  env: E2eEnv,
  options: {
    products?: readonly ("base" | "exp1")[];
    maps?: readonly MapSeed[];
  } = {},
): Promise<Session & { versions: Map<string, string> }> {
  const mail = new MailpitClient(env.mailpitUrl);
  await new SimClockClient(env.apiUrl).advance(SIGN_IN_GAP);
  // The browser context holds this sign-in, for the page. The spec's own
  // calls use a second session.
  const signedIn = await signIn(context, env, mail, "Host");
  const session = await ownSession(context, env, mail, signedIn.account);
  const userId = session.account.userId;
  grantProducts(userId, options.products ?? ["base"]);
  const prefix = userId.replace(/[^a-z0-9]/gi, "").slice(0, 12);
  const maps = (options.maps ?? DEFAULT_MAPS).map((map) => ({
    ...map,
    id: `${map.id}_${prefix}`,
  }));
  return Object.assign(session, { versions: seedMaps(userId, maps) });
}

export const DEFAULT_MAPS: readonly MapSeed[] = [
  {
    id: "map_zurich",
    title: "Zurich",
    stations: 312,
    published: { number: 3, at: "2026-12-12T10:00:00.000Z" },
  },
  {
    id: "map_lausanne",
    title: "Lausanne",
    stations: 60,
    published: { number: 1, at: "2026-12-05T10:00:00.000Z" },
  },
  {
    id: "map_draft",
    title: "Harbour draft",
    stations: 0,
    published: null,
  },
];

// -- playing a game from the specs ------------------------------------------

/** A position as the game's intents take it. Monaco's old town unless told. */
export interface GameFix {
  lat: number;
  lon: number;
  accuracyM: number;
  fixAt: { $instant: string };
}

/** An instant in an intent's payload, from the sim clock's reading (05 §2.6). */
export function fixAt(
  reading: { now: string },
  offsetSeconds = 0,
): { $instant: string } {
  return {
    $instant: new Date(Date.parse(reading.now) + offsetSeconds * 1000)
      .toISOString(),
  };
}

export const MONACO = { lat: 43.7384, lon: 7.4246, accuracyM: 8 } as const;

/** The events this account may read, oldest first in each stream. */
async function gameItems(
  session: Session,
  gameId: string,
): Promise<GameViewItems["streams"][number]["items"]> {
  const view = await gameView(session, gameId);
  return view.streams.flatMap((stream) => stream.items);
}

/**
 * The seekers ask a question and the hider answers it, by the api, as two
 * players do on a walk. It leaves the hider with a draw offer to pick from.
 * The clock moves a little in between, as time passes in a game; the answer
 * is on time.
 */
export async function askAndAnswer(
  seeker: Session,
  hider: Session,
  gameId: string,
  clock: SimClockClient,
  catalogId: string,
): Promise<void> {
  const before =
    (await gameItems(seeker, gameId)).filter((item) =>
      item.type === "QuestionAsked"
    ).length;
  await sendIntent(seeker, gameId, "AskQuestion", {
    catalogId,
    askFix: { ...MONACO, fixAt: fixAt(await clock.now()) },
    manualPin: false,
  });
  const asked = (await gameItems(seeker, gameId)).filter((item) =>
    item.type === "QuestionAsked"
  );
  const question = asked[before]?.data?.["questionId"];
  if (typeof question !== "string") {
    throw new Error("the question was not asked");
  }
  await clock.advance("PT10S");
  await sendIntent(hider, gameId, "SendAnswer", {
    questionId: question,
    how: "computed",
    answerFix: {
      lat: MONACO.lat + 0.001,
      lon: MONACO.lon + 0.001,
      accuracyM: MONACO.accuracyM,
      fixAt: fixAt(await clock.now()),
    },
  });
  // Time passes between questions, in small steps: the server pings by the
  // sim clock, and a socket needs real time to answer between two pings.
  for (let i = 0; i < 3; i++) {
    await clock.advance("PT10S");
    await sleep(100);
  }
}
