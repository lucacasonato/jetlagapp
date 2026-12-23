// Test harness for the sign-in routes: the whole HTTP stack on a fake clock
// with an in-memory mailer, plus readers for the emails it keeps.
import { assertEquals } from "@std/assert";
import type { Problem } from "@jetlag/api";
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
}

export function setup(
  options: { policyLimits?: SignInOptions["policyLimits"] } = {},
) {
  const t = createTestAuth(options);
  const app = createApp({
    logger: t.logger,
    auth: t.auth,
    api: { clock: t.clock, trustedProxyHops: 1 },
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

/** Starts a sign-in and returns what the email holds. */
export async function startEmail(
  h: Harness,
  email: string,
  o: CallOptions = {},
) {
  const res = await h.call("POST", "/v1/auth/email/start", {
    ...o,
    body: { email, purpose: "signin", ...(o.body as object | undefined) },
  });
  assertEquals(res.status, 200, await res.clone().text());
  const body = await res.json() as { challengeId: string; expiresAt: string };
  return { ...lastMail(h.t, email.toLowerCase()), start: body };
}
