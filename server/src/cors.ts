// CORS for `/v1` (05 §4.3). Only listed origins get any CORS header. Cookies
// (the web refresh token) are only allowed for the web origins; the native
// shells' origins never get `Access-Control-Allow-Credentials`.

/** Origins of the native shells: iOS and Android WebViews. No cookies. */
export const NATIVE_ORIGINS: readonly string[] = [
  "capacitor://localhost",
  "https://localhost",
];

const ALLOWED_HEADERS = [
  "authorization",
  "content-type",
  "content-encoding",
  "idempotency-key",
  "x-client",
  "accept-language",
  "if-none-match",
].join(", ");

const EXPOSED_HEADERS = ["etag", "retry-after", "x-request-id"].join(", ");

const PREFLIGHT_MAX_AGE = "600";

export interface CorsOptions {
  /** Origins of the web app. The only ones that may send credentials. */
  webOrigins: readonly string[];
}

/** Whether the request is a CORS preflight (`OPTIONS` with a requested method). */
export function isPreflight(request: Request): boolean {
  return request.method === "OPTIONS" &&
    request.headers.has("origin") &&
    request.headers.has("access-control-request-method");
}

/**
 * The CORS headers for a response to `request`, or an empty list if the
 * origin is not allowed. `Vary: Origin` is always there when an `Origin` was
 * sent, so a cache never serves one origin's answer to another.
 */
export function corsHeaders(
  request: Request,
  options: CorsOptions,
): [string, string][] {
  const origin = request.headers.get("origin");
  if (origin === null) return [];
  const headers: [string, string][] = [["vary", "Origin"]];
  const web = options.webOrigins.includes(origin);
  if (!web && !NATIVE_ORIGINS.includes(origin)) return headers;
  headers.push(["access-control-allow-origin", origin]);
  if (web) headers.push(["access-control-allow-credentials", "true"]);
  headers.push(["access-control-expose-headers", EXPOSED_HEADERS]);
  if (isPreflight(request)) {
    headers.push(
      ["access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE"],
      ["access-control-allow-headers", ALLOWED_HEADERS],
      ["access-control-max-age", PREFLIGHT_MAX_AGE],
    );
  }
  return headers;
}

/**
 * Adds CORS headers to a response, or answers a preflight at once. Only
 * `/v1` paths take part; everything else is returned as it is.
 */
export function withCors(
  request: Request,
  response: Response,
  options: CorsOptions,
): Response {
  if (!new URL(request.url).pathname.startsWith("/v1/")) return response;
  // A socket upgrade is not subject to CORS.
  if (response.status === 101) return response;
  const headers = corsHeaders(request, options);
  if (headers.length === 0) return response;
  if (isPreflight(request)) {
    // The answer to a preflight never has a body, whatever the router said.
    const answer = new Response(null, { status: 204 });
    for (const [name, value] of headers) answer.headers.set(name, value);
    return answer;
  }
  for (const [name, value] of headers) {
    if (name === "vary") response.headers.append(name, value);
    else response.headers.set(name, value);
  }
  return response;
}
