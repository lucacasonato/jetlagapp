// Web Push with VAPID (RFC 8292) and aes128gcm content encoding (RFC 8188,
// RFC 8291). In-house sender (05 §7.1). The payload is JSON for the service
// worker (CLI-05): `{ title, body, tag, requireInteraction, data }`.
import type {
  PushMessage,
  PushProvider,
  PushResult,
  PushTarget,
} from "./push.ts";
import {
  base64urlDecode,
  base64urlEncode,
  shortId,
  signJwt,
  unixSeconds,
} from "./push-crypto.ts";

export interface VapidConfig {
  /** Uncompressed P-256 public key, base64url (65 bytes). */
  publicKey: string;
  /** P-256 private scalar, base64url (32 bytes). A secret. */
  privateKey: string;
  /** `mailto:` or `https:` contact for the push service. */
  subject: string;
}

export type WebFetch = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: Uint8Array;
  },
) => Promise<{ status: number }>;

const encoder = new TextEncoder();
const RECORD_SIZE = 4096;
/** 4096 minus the header (86 bytes), the padding delimiter and the tag. */
const MAX_PAYLOAD = RECORD_SIZE - 86 - 17;
const VAPID_LIFETIME = Temporal.Duration.from({ hours: 12 });
const DEFAULT_TTL = Temporal.Duration.from({ hours: 1 });

export interface WebPushPayload {
  title: string;
  body: string;
  tag?: string;
  requireInteraction: boolean;
  data: Record<string, string>;
}

export function buildWebPayload(message: PushMessage): WebPushPayload {
  return {
    title: message.title,
    body: message.body,
    ...(message.collapseId === undefined ? {} : { tag: message.collapseId }),
    requireInteraction: message.urgency === "high",
    data: { ...message.data },
  };
}

const bufferSource = (bytes: Uint8Array): BufferSource =>
  bytes as unknown as BufferSource;

async function hkdf(
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    bufferSource(secret),
    "HKDF",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: bufferSource(salt),
        info: bufferSource(info),
      },
      key,
      bytes * 8,
    ),
  );
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

/**
 * Encrypts `payload` for a subscription (RFC 8291). Returns the full request
 * body: the RFC 8188 header with the sender's public key, then one record.
 */
export async function encryptWebPush(
  payload: Uint8Array,
  keys: { p256dh: string; auth: string },
): Promise<Uint8Array> {
  if (payload.length > MAX_PAYLOAD) throw new RangeError("payload too large");
  const uaPublic = base64urlDecode(keys.p256dh);
  const authSecret = base64urlDecode(keys.auth);
  const sender = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", sender.publicKey),
  );
  const uaKey = await crypto.subtle.importKey(
    "raw",
    bufferSource(uaPublic),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey },
      sender.privateKey,
      256,
    ),
  );
  const ikm = await hkdf(
    shared,
    authSecret,
    concat(encoder.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(
    ikm,
    salt,
    encoder.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    ikm,
    salt,
    encoder.encode("Content-Encoding: nonce\0"),
    12,
  );
  const aes = await crypto.subtle.importKey(
    "raw",
    bufferSource(cek),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  // 0x02 marks the last (and only) record.
  const record = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: bufferSource(nonce) },
      aes,
      bufferSource(concat(payload, new Uint8Array([2]))),
    ),
  );
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, record);
}

export interface WebPushProviderOptions {
  config: VapidConfig;
  now: () => Temporal.Instant;
  fetch?: WebFetch;
}

export class WebPushProvider implements PushProvider {
  readonly #options: WebPushProviderOptions;
  readonly #fetch: WebFetch;
  #key: Promise<CryptoKey> | undefined;

  constructor(options: WebPushProviderOptions) {
    this.#options = options;
    this.#fetch = options.fetch ??
      ((input, init) =>
        fetch(input, { ...init, body: init.body as unknown as BodyInit }));
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    if (target.webPush === undefined) {
      return { status: "failed", retryable: false };
    }
    let origin: string;
    try {
      const url = new URL(target.token);
      if (url.protocol !== "https:" && url.hostname !== "127.0.0.1") {
        return { status: "failed", retryable: false };
      }
      origin = url.origin;
    } catch {
      return { status: "failed", retryable: false };
    }
    try {
      const body = await encryptWebPush(
        encoder.encode(JSON.stringify(buildWebPayload(message))),
        target.webPush,
      );
      const ttl = message.ttl ?? DEFAULT_TTL;
      const headers: Record<string, string> = {
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(Math.max(0, Math.ceil(ttl.total("seconds")))),
        urgency: message.urgency === "high" ? "high" : "normal",
        authorization: await this.#authorization(origin),
      };
      if (message.collapseId !== undefined) {
        // `Topic` is at most 32 URL-safe base64 characters.
        headers["topic"] = await shortId(message.collapseId, 16);
      }
      const response = await this.#fetch(target.token, {
        method: "POST",
        headers,
        body,
      });
      if (response.status === 201 || response.status === 200) {
        return { status: "delivered" };
      }
      if (response.status === 404 || response.status === 410) {
        return { status: "unregistered" };
      }
      return {
        status: "failed",
        retryable: response.status === 429 || response.status >= 500,
      };
    } catch (error) {
      if (error instanceof RangeError) {
        return { status: "failed", retryable: false };
      }
      return { status: "failed", retryable: true };
    }
  }

  async #authorization(audience: string): Promise<string> {
    const { publicKey, privateKey, subject } = this.#options.config;
    this.#key ??= (async () => {
      const raw = base64urlDecode(publicKey);
      return await crypto.subtle.importKey(
        "jwk",
        {
          kty: "EC",
          crv: "P-256",
          x: base64urlEncode(raw.slice(1, 33)),
          y: base64urlEncode(raw.slice(33, 65)),
          d: privateKey,
        },
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign"],
      );
    })();
    const now = this.#options.now();
    const jwt = await signJwt("ES256", await this.#key, {}, {
      aud: audience,
      exp: unixSeconds(now.add(VAPID_LIFETIME)),
      sub: subject,
    });
    return `vapid t=${jwt}, k=${publicKey}`;
  }
}
