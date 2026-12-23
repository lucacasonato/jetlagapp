// FCM HTTP v1 (05 §7.1). Messages are data-only, so the app's
// `FirebaseMessagingService` builds the notification for the right channel
// and production and the local driver (05 §17.4) go through the same handler.
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "./push.ts";
import { importRs256PrivateKey, signJwt, unixSeconds } from "./push-crypto.ts";

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  /** The service account's private key, PEM text. A secret. */
  privateKeyPem: string;
  /** Defaults to Google's token endpoint. */
  tokenUri?: string;
}

export type FcmFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string> }>;

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const ASSERTION_LIFETIME = Temporal.Duration.from({ hours: 1 });
/** Fetch a new access token this long before the old one expires. */
const REFRESH_MARGIN = Temporal.Duration.from({ minutes: 5 });

/** The `data` map of the FCM message. Every value is a string. */
export function buildFcmData(message: PushMessage): Record<string, string> {
  return {
    ...message.data,
    title: message.title,
    body: message.body,
    ...(message.channel === undefined ? {} : { channel: message.channel }),
    ...(message.threadId === undefined ? {} : { threadId: message.threadId }),
  };
}

export function buildFcmMessage(
  token: string,
  message: PushMessage,
): Record<string, unknown> {
  return {
    token,
    data: buildFcmData(message),
    android: {
      priority: message.urgency === "high" ? "HIGH" : "NORMAL",
      ...(message.collapseId === undefined
        ? {}
        : { collapse_key: message.collapseId }),
      ...(message.ttl === undefined
        ? {}
        : { ttl: `${Math.max(0, Math.ceil(message.ttl.total("seconds")))}s` }),
    },
  };
}

export interface FcmProviderOptions {
  config: FcmConfig;
  now: () => Temporal.Instant;
  fetch?: FcmFetch;
}

export class FcmPushProvider implements PushProvider {
  readonly #options: FcmProviderOptions;
  readonly #fetch: FcmFetch;
  #key: Promise<CryptoKey> | undefined;
  #access: { token: string; expiresAt: Temporal.Instant } | undefined;

  constructor(options: FcmProviderOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    if (target.token === "") return { status: "failed", retryable: false };
    const url =
      `https://fcm.googleapis.com/v1/projects/${this.#options.config.projectId}/messages:send`;
    const body = JSON.stringify({
      message: buildFcmMessage(target.token, message),
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      let status: number;
      let text: string;
      try {
        const response = await this.#fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${await this.#accessToken(attempt > 0)}`,
          },
          body,
        });
        status = response.status;
        text = await response.text();
      } catch {
        return { status: "failed", retryable: true };
      }
      if (status === 200) return { status: "delivered" };
      const error = fcmError(text);
      if (status === 404 || error.code === "UNREGISTERED") {
        return { status: "unregistered" };
      }
      if (status === 401) {
        this.#access = undefined;
        continue;
      }
      return {
        status: "failed",
        retryable: status === 429 || status >= 500,
      };
    }
    return { status: "failed", retryable: true };
  }

  async #accessToken(refresh: boolean): Promise<string> {
    const now = this.#options.now();
    const cached = this.#access;
    if (
      !refresh && cached !== undefined &&
      Temporal.Instant.compare(now, cached.expiresAt.subtract(REFRESH_MARGIN)) <
        0
    ) {
      return cached.token;
    }
    const { clientEmail, privateKeyPem, tokenUri = DEFAULT_TOKEN_URI } =
      this.#options.config;
    this.#key ??= importRs256PrivateKey(privateKeyPem);
    const assertion = await signJwt("RS256", await this.#key, {}, {
      iss: clientEmail,
      scope: SCOPE,
      aud: tokenUri,
      iat: unixSeconds(now),
      exp: unixSeconds(now.add(ASSERTION_LIFETIME)),
    });
    const response = await this.#fetch(tokenUri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    const parsed = JSON.parse(await response.text()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (
      response.status !== 200 || typeof parsed.access_token !== "string" ||
      typeof parsed.expires_in !== "number"
    ) {
      throw new Error("fcm token request failed");
    }
    this.#access = {
      token: parsed.access_token,
      expiresAt: now.add({ seconds: parsed.expires_in }),
    };
    return parsed.access_token;
  }
}

/** The FCM error code from an error body, e.g. `UNREGISTERED`. */
function fcmError(body: string): { code?: string } {
  try {
    const parsed = JSON.parse(body) as {
      error?: { status?: unknown; details?: { errorCode?: unknown }[] };
    };
    const detail = parsed.error?.details?.find((d) =>
      typeof d.errorCode === "string"
    );
    const code = detail?.errorCode ?? parsed.error?.status;
    return typeof code === "string" ? { code } : {};
  } catch {
    return {};
  }
}
