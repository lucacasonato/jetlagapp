// Test harness for the sign-in routes: the whole HTTP stack on a fake clock
// with an in-memory mailer, plus readers for the emails it keeps.
import { assertEquals } from "@std/assert";
import { type Problem, solvePow } from "@jetlag/api";
import type { AuthConfig } from "../config.ts";
import { createApp } from "../server.ts";
import { createTestAuth, type TestAuth } from "./testing.ts";
import type { SignInOptions } from "./mod.ts";

let counter = 0;
export const newKey = (): string =>
  `01924f4e-0000-7000-8000-${String(++counter).padStart(12, "0")}`;

export const WEB_ORIGIN = "https://localhost:5173";
export const NATIVE_CLIENT = "ios/2026.12.3 (bridge 3.2; locale de-CH)";
export const WEB_CLIENT = "web/2026.12.3";

export interface CallOptions {
  token?: string;
  body?: unknown;
  client?: string | null;
  origin?: string;
  cookie?: string;
  ip?: string;
  key?: string | null;
  /** More request headers. */
  headers?: Record<string, string>;
}

export function setup(
  options: {
    policyLimits?: SignInOptions["policyLimits"];
    config?: AuthConfig;
    attestation?: SignInOptions["attestation"];
    /** `ApiServices.e2eRateLimitBypass`. */
    e2eRateLimitBypass?: string;
  } = {},
) {
  const t = createTestAuth(options);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: {
      clock: t.clock,
      trustedProxyHops: 1,
      ...(options.e2eRateLimitBypass !== undefined &&
        { e2eRateLimitBypass: options.e2eRateLimitBypass }),
    },
  });
  async function call(
    method: string,
    path: string,
    o: CallOptions = {},
  ): Promise<Response> {
    const headers = new Headers();
    if (o.token !== undefined) {
      headers.set("authorization", `Bearer ${o.token}`);
    }
    if (method !== "GET" && o.key !== null) {
      headers.set("idempotency-key", o.key ?? newKey());
    }
    if (o.client !== null) headers.set("x-client", o.client ?? NATIVE_CLIENT);
    if (o.origin !== undefined) headers.set("origin", o.origin);
    if (o.cookie !== undefined) headers.set("cookie", o.cookie);
    headers.set("x-forwarded-for", o.ip ?? "192.0.2.10");
    for (const [name, value] of Object.entries(o.headers ?? {})) {
      headers.set(name, value);
    }
    if (o.body !== undefined) headers.set("content-type", "application/json");
    return await app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
      }),
    );
  }
  return { t, app, call };
}

export type Harness = ReturnType<typeof setup>;

export async function problemOf(response: Response): Promise<Problem> {
  assertEquals(
    response.headers.get("content-type"),
    "application/problem+json",
  );
  return await response.json() as Problem;
}

/** The code and the link token in the newest email to `to`. */
export function lastMail(t: TestAuth, to: string): {
  code: string;
  linkToken: string;
  challengeId: string;
  text: string;
  html: string;
} {
  const mail = [...t.mailer.sent].reverse().find((m) => m.to === to);
  if (mail === undefined) throw new Error("no mail was sent");
  const code = /^(\d{6})$/m.exec(mail.text)?.[1];
  const linkToken = /\/auth\/link\/(vch_[\w-]+\.[\w-]+)/.exec(mail.text)?.[1];
  if (code === undefined || linkToken === undefined) {
    throw new Error("mail has no code or link");
  }
  return {
    code,
    linkToken,
    challengeId: linkToken.split(".")[0]!,
    text: mail.text,
    html: mail.html ?? "",
  };
}

/** The body of a send to `email` with a valid proof for the client's kind. */
export async function sendBody(
  h: Harness,
  email: string,
  o: CallOptions = {},
): Promise<Record<string, unknown>> {
  const res = await h.call("POST", "/v1/auth/email/challenge", {
    ...o,
    key: null,
    body: { email },
  });
  assertEquals(res.status, 200, await res.clone().text());
  const { challenge, difficulty } = await res.json() as {
    challenge: string;
    difficulty: number;
  };
  // A proof of work works for every client.
  const proof = {
    kind: "pow",
    challenge,
    answer: solvePow(challenge, difficulty),
  };
  return { email, purpose: "signin", proof };
}

/** Starts a sign-in and returns what the email holds. */
export async function startEmail(
  h: Harness,
  email: string,
  o: CallOptions = {},
) {
  const res = await h.call("POST", "/v1/auth/email/start", {
    ...o,
    body: {
      ...await sendBody(h, email, o),
      ...(o.body as object | undefined),
    },
  });
  assertEquals(res.status, 200, await res.clone().text());
  const body = await res.json() as { challengeId: string; expiresAt: string };
  return { ...lastMail(h.t, email.toLowerCase()), start: body };
}
