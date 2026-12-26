// Accounts and api calls for browser specs, until the sign-in screens exist
// (TODO(SCR-01)). A spec signs a person in the way the app's own boot picks
// it up: through the web origin, so the refresh cookie lands in the browser
// context and the page restores the session from it. The same session then
// makes calls from the spec (a host's room, another player's join) with its
// access token.
import { randomBytes } from "node:crypto";
import type { APIRequestContext, BrowserContext } from "@playwright/test";
import type { E2eEnv } from "./env.ts";
import type { MailpitClient } from "./mailpit.ts";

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
   * A new access token from the refresh cookie of the browser context. The
   * page does the same when it boots, which ends the older token, so a spec
   * that calls the api after opening a page asks for one first.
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

/**
 * Signs `name` in with an email code and gives a new account its display
 * name. The browser context keeps the refresh cookie.
 */
export async function signIn(
  context: BrowserContext,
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
  const started = await context.request.post(
    `${env.webUrl}/v1/auth/email/start`,
    {
      headers: headers(true),
      data: { email, purpose: "signin" },
    },
  );
  if (!started.ok()) {
    throw new ApiError(started.status(), await started.text(), "email start");
  }
  const { challengeId } = await started.json() as { challengeId: string };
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
