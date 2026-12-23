// The refresh token of web clients (05 §5.4): an HttpOnly, Secure,
// SameSite=Strict cookie scoped to the refresh route. Scripts never see it.
// Because a browser attaches it by itself, a request that relies on it must
// pass the CSRF check (05 §5.6): the `Origin` is one of ours and the custom
// `X-Client` header is there, which a cross-site form cannot send.
import type { Clock } from "@jetlag/time";

export const REFRESH_COOKIE = "jl_refresh";
export const REFRESH_COOKIE_PATH = "/v1/auth/refresh";

function attributes(maxAge: number): string {
  return `Path=${REFRESH_COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

/** `Set-Cookie` value that stores the token until it expires. */
export function refreshCookie(
  token: string,
  expiresAt: Temporal.Instant,
  clock: Clock,
): string {
  const seconds = Math.max(
    0,
    Math.floor(clock.now().until(expiresAt).total("seconds")),
  );
  return `${REFRESH_COOKIE}=${token}; ${attributes(seconds)}`;
}

/** `Set-Cookie` value that removes the cookie. */
export function clearedRefreshCookie(): string {
  return `${REFRESH_COOKIE}=; ${attributes(0)}`;
}

/** The value of cookie `name`, or `null`. */
export function readCookie(headers: Headers, name: string): string | null {
  const header = headers.get("cookie");
  if (header === null) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value === "" ? null : value;
    }
  }
  return null;
}

/**
 * The CSRF check for requests that carry the cookie: `Origin` must be in the
 * allow-list and `X-Client` must be present. A missing `Origin` fails.
 */
export function passesCsrfCheck(
  headers: Headers,
  allowedOrigins: readonly string[],
): boolean {
  const origin = headers.get("origin");
  return origin !== null && allowedOrigins.includes(origin) &&
    headers.get("x-client") !== null;
}
