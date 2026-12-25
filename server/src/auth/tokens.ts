// Token and id primitives (05 §5.4). Secrets are 256 random bits from WebCrypto.
// A token is `<kind>.<sessionId>.<secret>`: the session id says which row to
// check and is not secret, the secret is only ever stored as a SHA-256 hash.
import { base64urlEncode } from "../drivers/push-crypto.ts";

export type TokenKind = "access" | "refresh";

const PREFIX: Record<TokenKind, string> = {
  access: "jlat",
  refresh: "jlrt",
};

const SESSION_ID = /^ses_[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** Random bytes as base64url text. */
function randomText(bytes: number): string {
  return base64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** An id with a type prefix, such as `usr_…`. 128 random bits. */
export function newId(
  prefix:
    | "usr"
    | "ses"
    | "dev"
    | "aud"
    | "con"
    | "vch"
    | "pkc"
    | "pky"
    | "idn"
    | "chl"
    | "att"
    | "imp"
    | "ubk"
    | "adm"
    | "adc"
    | "cit",
): string {
  return `${prefix}_${randomText(16)}`;
}

export function newSecret(): string {
  return randomText(32);
}

export function formatToken(
  kind: TokenKind,
  sessionId: string,
  secret: string,
): string {
  return `${PREFIX[kind]}.${sessionId}.${secret}`;
}

export interface ParsedToken {
  sessionId: string;
  secret: string;
}

/** `null` for anything that is not a token of this kind. */
export function parseToken(kind: TokenKind, text: string): ParsedToken | null {
  if (text.length > 512) return null;
  const parts = text.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX[kind]) return null;
  const [, sessionId, secret] = parts as [string, string, string];
  if (!SESSION_ID.test(sessionId) || !SECRET.test(secret)) return null;
  return { sessionId, secret };
}

/** Lower-case hex SHA-256. The secrets have 256 bits, so no salt is needed. */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two strings without stopping at the first difference. */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Hash that no secret has. Compared against when a session does not exist. */
export const NO_HASH = "0".repeat(64);

/** The bearer token of a request, or `null`. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header);
  return match === null ? null : match[1]!;
}
