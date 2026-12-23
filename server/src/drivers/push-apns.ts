// APNs over HTTP/2 with token authentication (05 §7.1). `node:http2` is the
// only transport that does HTTP/2 on Deno; the provider talks to it through
// `ApnsTransport`, so tests use a fake.
import http2 from "node:http2";
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "./push.ts";
import {
  importEs256PrivateKey,
  shortId,
  signJwt,
  unixSeconds,
} from "./push-crypto.ts";

export interface ApnsConfig {
  /** The `.p8` private key, PEM text. A secret. */
  keyPem: string;
  keyId: string;
  teamId: string;
}

export interface ApnsRequest {
  host: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}

export interface ApnsResponse {
  status: number;
  body: string;
}

export interface ApnsTransport {
  request(request: ApnsRequest): Promise<ApnsResponse>;
  close(): void;
}

export const APNS_HOSTS = {
  production: "api.push.apple.com",
  sandbox: "api.sandbox.push.apple.com",
} as const;

/** APNs asks for a fresh provider token at most every 20 minutes and at least hourly. */
const TOKEN_LIFETIME = Temporal.Duration.from({ minutes: 40 });
/** `apns-collapse-id` is at most 64 bytes. */
const MAX_COLLAPSE_ID = 64;

/**
 * The APNs payload for a message. The local driver sends the same JSON with
 * `xcrun simctl push` (05 §17.4).
 */
export function buildApnsPayload(
  message: PushMessage,
): Record<string, unknown> {
  const high = message.urgency === "high";
  return {
    aps: {
      alert: { title: message.title, body: message.body },
      sound: "default",
      "interruption-level": high ? "time-sensitive" : "active",
      "relevance-score": high ? 1 : 0.5,
      ...(message.threadId === undefined
        ? {}
        : { "thread-id": message.threadId }),
    },
    ...message.data,
  };
}

export interface ApnsProviderOptions {
  config: ApnsConfig;
  now: () => Temporal.Instant;
  /** Environment for tokens that don't say. `sandbox` for `PUSH=sandbox`. */
  defaultEnvironment: "sandbox" | "production";
  /** Topic for targets without a bundle id. */
  defaultBundleId?: string;
  transport?: ApnsTransport;
}

export class ApnsPushProvider implements PushProvider {
  readonly #options: ApnsProviderOptions;
  readonly #transport: ApnsTransport;
  #key: Promise<CryptoKey> | undefined;
  #jwt: { token: string; issuedAt: Temporal.Instant } | undefined;

  constructor(options: ApnsProviderOptions) {
    this.#options = options;
    this.#transport = options.transport ?? new Http2ApnsTransport();
  }

  close(): void {
    this.#transport.close();
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    const topic = target.bundleId ?? this.#options.defaultBundleId;
    if (topic === undefined || target.token === "") {
      return { status: "failed", retryable: false };
    }
    const environment = target.environment ?? this.#options.defaultEnvironment;
    const now = this.#options.now();
    const body = JSON.stringify(buildApnsPayload(message));
    const headers: Record<string, string> = {
      "apns-topic": topic,
      "apns-push-type": "alert",
      "apns-priority": message.urgency === "high" ? "10" : "5",
    };
    if (message.ttl !== undefined) {
      headers["apns-expiration"] = String(
        unixSeconds(now.add(message.ttl)),
      );
    }
    if (message.collapseId !== undefined) {
      headers["apns-collapse-id"] =
        new TextEncoder().encode(message.collapseId).length > MAX_COLLAPSE_ID
          ? await shortId(message.collapseId, 32)
          : message.collapseId;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      let response: ApnsResponse;
      try {
        response = await this.#transport.request({
          host: APNS_HOSTS[environment],
          path: `/3/device/${encodeURIComponent(target.token)}`,
          headers: {
            ...headers,
            authorization: `bearer ${await this.#token(attempt > 0)}`,
          },
          body,
        });
      } catch {
        return { status: "failed", retryable: true };
      }
      const reason = apnsReason(response.body);
      if (response.status === 200) return { status: "delivered" };
      if (response.status === 410) return { status: "unregistered" };
      if (response.status === 403 && reason === "ExpiredProviderToken") {
        continue;
      }
      return {
        status: "failed",
        retryable: response.status === 429 || response.status >= 500,
      };
    }
    return { status: "failed", retryable: true };
  }

  async #token(refresh: boolean): Promise<string> {
    const now = this.#options.now();
    const cached = this.#jwt;
    if (
      !refresh && cached !== undefined &&
      Temporal.Instant.compare(now, cached.issuedAt.add(TOKEN_LIFETIME)) < 0
    ) {
      return cached.token;
    }
    const { keyPem, keyId, teamId } = this.#options.config;
    this.#key ??= importEs256PrivateKey(keyPem);
    const token = await signJwt("ES256", await this.#key, { kid: keyId }, {
      iss: teamId,
      iat: unixSeconds(now),
    });
    this.#jwt = { token, issuedAt: now };
    return token;
  }
}

function apnsReason(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { reason?: unknown };
    return typeof parsed.reason === "string" ? parsed.reason : undefined;
  } catch {
    return undefined;
  }
}

/** `node:http2` client. One session per origin, reused and reopened as needed. */
export class Http2ApnsTransport implements ApnsTransport {
  readonly #origin: (host: string) => string;
  readonly #timeoutMs: number;
  readonly #sessions = new Map<string, http2.ClientHttp2Session>();

  constructor(
    options: {
      origin?: (host: string) => string;
      timeout?: Temporal.Duration;
    } = {},
  ) {
    this.#origin = options.origin ?? ((host) => `https://${host}`);
    this.#timeoutMs =
      (options.timeout ?? Temporal.Duration.from({ seconds: 10 }))
        .total({ unit: "milliseconds" });
  }

  #session(host: string): http2.ClientHttp2Session {
    const known = this.#sessions.get(host);
    if (known !== undefined && !known.closed && !known.destroyed) return known;
    const session = http2.connect(this.#origin(host));
    const forget = () => {
      if (this.#sessions.get(host) === session) this.#sessions.delete(host);
    };
    session.on("close", forget);
    session.on("error", forget);
    session.unref();
    this.#sessions.set(host, session);
    return session;
  }

  request(request: ApnsRequest): Promise<ApnsResponse> {
    return new Promise((resolve, reject) => {
      const stream = this.#session(request.host).request({
        ":method": "POST",
        ":path": request.path,
        ...request.headers,
      });
      let status = 0;
      let body = "";
      stream.setEncoding("utf8");
      stream.setTimeout(this.#timeoutMs, () => {
        stream.close(http2.constants.NGHTTP2_CANCEL);
        reject(new Error("apns timeout"));
      });
      stream.on("response", (headers) => {
        status = Number(headers[":status"]);
      });
      stream.on("data", (chunk: string) => body += chunk);
      stream.on("end", () => resolve({ status, body }));
      stream.on("error", reject);
      stream.end(request.body);
    });
  }

  close(): void {
    for (const session of this.#sessions.values()) session.close();
    this.#sessions.clear();
  }
}
