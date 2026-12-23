/**
 * Pager relay (05 §9.5). Railway webhooks and monitor alerts POST here, and
 * the relay forwards a short message to the on-call destination.
 *
 * The destination is not decided yet, so it is configuration:
 * - `json`: POST `{title, message, priority}` as JSON. Works for ntfy-style
 *   services, a chat webhook, or our own api once it can push to admins.
 * - `pushover`: POST a form with `token`, `user`, `title`, `message`,
 *   `priority`.
 *
 * Railway does not sign payloads, so the request must carry the shared
 * secret as `Authorization: Bearer <secret>` (a custom webhook header).
 */

export type DestinationKind = "json" | "pushover";

export interface RelayConfig {
  /** Shared secret Railway sends in the `Authorization` header. */
  secret: string;
  destination: {
    kind: DestinationKind;
    url: string;
    /** Pushover only. */
    token?: string;
    user?: string;
  };
}

export interface Alert {
  title: string;
  message: string;
  /** -1 quiet, 0 normal, 1 high. */
  priority: -1 | 0 | 1;
}

const MAX_BODY = 64 * 1024;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function label(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number") return String(value);
  if (isObject(value)) return label(value.name) ?? label(value.id);
  return undefined;
}

/** Builds the page text from a Railway webhook payload. Unknown shapes still produce a message. */
export function formatAlert(payload: unknown): Alert {
  const body = isObject(payload) ? payload : {};
  const type = label(body.type) ?? "Unknown event";
  const resource = isObject(body.resource) ? body.resource : {};
  const where = [resource.project, resource.environment, resource.service]
    .map(label)
    .filter((part): part is string => part !== undefined)
    .join(" / ");
  const severity = label(body.severity)?.toUpperCase();
  const lines = [where, label(body.timestamp)].filter(Boolean);
  const details = isObject(body.details) ? body.details : {};
  for (const key of ["status", "message", "reason", "metric", "threshold"]) {
    const value = label(details[key]);
    if (value !== undefined) lines.push(`${key}: ${value}`);
  }
  const resolved = type.endsWith(".resolved");
  return {
    title: severity ? `[${severity}] ${type}` : type,
    message: lines.join("\n").slice(0, 500) || type,
    priority: resolved ? -1 : severity === "INFO" ? 0 : 1,
  };
}

function sameSecret(a: string, b: string): boolean {
  // Length is not secret here. The compare itself is constant time.
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function forward(
  config: RelayConfig["destination"],
  alert: Alert,
  fetcher: typeof fetch,
): Promise<boolean> {
  const init: RequestInit = config.kind === "pushover"
    ? {
      method: "POST",
      body: new URLSearchParams({
        token: config.token ?? "",
        user: config.user ?? "",
        title: alert.title,
        message: alert.message,
        priority: String(alert.priority),
      }),
    }
    : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(alert),
    };
  try {
    const response = await fetcher(config.url, init);
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/** Request handler. A 502 makes Railway retry the delivery. */
export function createRelay(
  config: RelayConfig,
  fetcher: typeof fetch = fetch,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") return new Response("ok");
    if (request.method !== "POST" || pathname !== "/alert") {
      return new Response("not found", { status: 404 });
    }
    const auth = request.headers.get("authorization") ?? "";
    if (!sameSecret(auth, `Bearer ${config.secret}`)) {
      return new Response("unauthorized", { status: 401 });
    }
    const text = await request.text();
    if (text.length > MAX_BODY) {
      return new Response("too large", { status: 413 });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return new Response("bad json", { status: 400 });
    }
    const ok = await forward(config.destination, formatAlert(payload), fetcher);
    return new Response(ok ? "sent" : "destination failed", {
      status: ok ? 200 : 502,
    });
  };
}

export function parseRelayConfig(
  env: Record<string, string | undefined>,
): RelayConfig {
  const need = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is required`);
    return value;
  };
  const kind = env.PAGER_DESTINATION_KIND ?? "json";
  if (kind !== "json" && kind !== "pushover") {
    throw new Error("PAGER_DESTINATION_KIND must be json or pushover");
  }
  return {
    secret: need("PAGER_RELAY_SECRET"),
    destination: {
      kind,
      url: need("PAGER_DESTINATION_URL"),
      ...(kind === "pushover"
        ? {
          token: need("PAGER_PUSHOVER_TOKEN"),
          user: need("PAGER_PUSHOVER_USER"),
        }
        : {}),
    },
  };
}
