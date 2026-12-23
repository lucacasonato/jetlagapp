// A software WebAuthn authenticator for tests (05 §11.2). It does what a
// browser and a platform authenticator do for the server's sake: makes an ES256
// key pair, builds a "none" attestation and signs assertions, so the server's
// SimpleWebAuthn checks run on real data. No browser and no network.
import { base64urlDecode, base64urlEncode } from "../drivers/push-crypto.ts";

const encoder = new TextEncoder();

type Json = Record<string, unknown>;
type Bytes = Uint8Array<ArrayBuffer>;

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** CBOR byte string header and bytes (RFC 8949 major type 2). */
function cborBytes(bytes: Uint8Array): Bytes {
  const n = bytes.length;
  const head = n < 24
    ? [0x40 | n]
    : n < 256
    ? [0x58, n]
    : [0x59, n >> 8, n & 0xff];
  return concat(new Uint8Array(head), bytes);
}

/** CBOR text string, for short ASCII keys. */
function cborText(text: string): Bytes {
  return concat(new Uint8Array([0x60 | text.length]), encoder.encode(text));
}

/** The COSE_Key of an ES256 public key, as CBOR. */
function coseKey(x: Uint8Array, y: Uint8Array): Bytes {
  return concat(
    new Uint8Array([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
    cborBytes(x),
    new Uint8Array([0x22]),
    cborBytes(y),
  );
}

function derInteger(raw: Uint8Array): Bytes {
  let start = 0;
  while (start < raw.length - 1 && raw[start] === 0) start++;
  let body: Bytes = raw.slice(start);
  if (body[0]! & 0x80) body = concat(new Uint8Array([0]), body);
  return concat(new Uint8Array([0x02, body.length]), body);
}

/** WebCrypto gives `r || s`. WebAuthn wants an ASN.1 DER sequence. */
function derSignature(raw: Uint8Array): Bytes {
  const body = concat(
    derInteger(raw.slice(0, 32)),
    derInteger(raw.slice(32)),
  );
  return concat(new Uint8Array([0x30, body.length]), body);
}

async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

function counterBytes(n: number): Bytes {
  return new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

export class VirtualAuthenticator {
  readonly credentialId: string;
  /** What the next assertion reports. Passkeys of sync providers keep it at 0. */
  counter = 0;
  readonly #rpId: string;
  readonly #origin: string;
  readonly #keys: Promise<CryptoKeyPair>;
  readonly #id: Uint8Array;

  constructor(options: { rpId: string; origin: string }) {
    this.#rpId = options.rpId;
    this.#origin = options.origin;
    this.#id = crypto.getRandomValues(new Uint8Array(32));
    this.credentialId = base64urlEncode(this.#id);
    this.#keys = crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    ) as Promise<CryptoKeyPair>;
  }

  #clientData(type: string, challenge: string, origin = this.#origin) {
    return encoder.encode(JSON.stringify({
      type,
      challenge,
      origin,
      crossOrigin: false,
    }));
  }

  /** Answers `navigator.credentials.create` for the options the server sent. */
  async create(
    options: Json,
    overrides: { origin?: string } = {},
  ): Promise<Json> {
    const jwk = await crypto.subtle.exportKey(
      "jwk",
      (await this.#keys).publicKey,
    );
    const key = coseKey(
      base64urlDecode(jwk.x!),
      base64urlDecode(jwk.y!),
    );
    const authData = concat(
      await sha256(encoder.encode(this.#rpId)),
      // User present, user verified, attested credential data.
      new Uint8Array([0x45]),
      counterBytes(this.counter),
      new Uint8Array(16),
      new Uint8Array([this.#id.length >> 8, this.#id.length & 255]),
      this.#id,
      key,
    );
    const attestation = concat(
      new Uint8Array([0xa3]),
      cborText("fmt"),
      cborText("none"),
      cborText("attStmt"),
      new Uint8Array([0xa0]),
      cborText("authData"),
      cborBytes(authData),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      response: {
        clientDataJSON: base64urlEncode(
          this.#clientData(
            "webauthn.create",
            options.challenge as string,
            overrides.origin,
          ),
        ),
        attestationObject: base64urlEncode(attestation),
        transports: ["internal"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  /**
   * Answers `navigator.credentials.get`. `userHandle` is what the credential
   * was created for (a discoverable credential reports it).
   */
  async get(
    options: Json,
    userHandle: string | null,
    overrides: { origin?: string } = {},
  ): Promise<Json> {
    const clientData = this.#clientData(
      "webauthn.get",
      options.challenge as string,
      overrides.origin,
    );
    const authData = concat(
      await sha256(encoder.encode(this.#rpId)),
      // User present and user verified.
      new Uint8Array([0x05]),
      counterBytes(this.counter),
    );
    const signed = concat(authData, await sha256(clientData));
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        (await this.#keys).privateKey,
        signed,
      ),
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      response: {
        clientDataJSON: base64urlEncode(clientData),
        authenticatorData: base64urlEncode(authData),
        signature: base64urlEncode(derSignature(signature)),
        ...(userHandle === null
          ? {}
          : { userHandle: base64urlEncode(encoder.encode(userHandle)) }),
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
}
