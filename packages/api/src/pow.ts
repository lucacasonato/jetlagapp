// Proof of work for email sends (SEC-02, 05 §13 A3). The server hands out a
// signed challenge. The client looks for a counter such that
//
//   SHA-256( SHA-256(challenge) || counter as 8 bytes, big endian )
//
// starts with `difficulty` zero bits. The inner hash makes every try one
// SHA-256 block, which keeps the loop fast in a Web Worker. The server checks
// an answer with two hashes. Both sides use the code in this file.

const K = new Uint32Array(64);
const IV = new Uint32Array(8);

// Cube roots and square roots of the first primes, as the SHA-256 spec says.
(() => {
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) {
    if (primes.every((p) => n % p !== 0)) primes.push(n);
  }
  const frac = (x: number) => Math.floor((x - Math.floor(x)) * 2 ** 32);
  for (let i = 0; i < 64; i++) K[i] = frac(Math.cbrt(primes[i]!));
  for (let i = 0; i < 8; i++) IV[i] = frac(Math.sqrt(primes[i]!));
})();

const schedule = new Uint32Array(64);

/** One block: reads `w[0..15]`, adds the result into `state`. */
function compress(state: Uint32Array, w: Uint32Array): void {
  const s = schedule;
  for (let i = 0; i < 16; i++) s[i] = w[i]!;
  for (let i = 16; i < 64; i++) {
    const a = s[i - 15]!;
    const b = s[i - 2]!;
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    s[i] = (s[i - 16]! + s0 + s[i - 7]! + s1) | 0;
  }
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!;
  let e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!;
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^
      ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[i]! + s[i]!) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^
      ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0] = (state[0]! + a) | 0;
  state[1] = (state[1]! + b) | 0;
  state[2] = (state[2]! + c) | 0;
  state[3] = (state[3]! + d) | 0;
  state[4] = (state[4]! + e) | 0;
  state[5] = (state[5]! + f) | 0;
  state[6] = (state[6]! + g) | 0;
  state[7] = (state[7]! + h) | 0;
}

/** SHA-256 of `data`, synchronous. */
export function sha256(data: Uint8Array): Uint8Array {
  const state = new Uint32Array(IV);
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 2 ** 29));
  view.setUint32(padded.length - 4, (data.length << 3) >>> 0);
  const w = new Uint32Array(16);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    compress(state, w);
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, state[i]!);
  return out;
}

/** The hardest difficulty the code accepts. */
export const POW_MAX_BITS = 32;

/** Whether the first `bits` bits of the first word are zero. */
const meets = (word: number, bits: number) =>
  bits === 0 || Math.clz32(word) >= bits;

/** UTF-8 bytes of a string. This package has no DOM types, so no `TextEncoder`. */
export function utf8Bytes(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    }
  }
  return Uint8Array.from(out);
}

/** What a counter is hashed together with: the hash of the challenge text. */
export function powSeed(challenge: string): Uint8Array {
  return sha256(utf8Bytes(challenge));
}

function checkBits(bits: number): void {
  if (!Number.isInteger(bits) || bits < 0 || bits > POW_MAX_BITS) {
    throw new RangeError(`difficulty must be 0 to ${POW_MAX_BITS} bits`);
  }
}

/**
 * Looks for an answer. Returns the counter as a decimal string. Runs until it
 * finds one, so run it in a worker and `terminate()` the worker to give up.
 * `from` lets a caller split the search.
 */
export function solvePow(
  challenge: string,
  bits: number,
  from = 0,
): string {
  checkBits(bits);
  const seed = new DataView(powSeed(challenge).buffer);
  const w = new Uint32Array(16);
  for (let i = 0; i < 8; i++) w[i] = seed.getUint32(i * 4);
  w[10] = 0x80000000;
  w[15] = 40 * 8;
  const state = new Uint32Array(8);
  for (let counter = from;; counter++) {
    w[8] = Math.floor(counter / 2 ** 32);
    w[9] = counter >>> 0;
    state.set(IV);
    compress(state, w);
    if (meets(state[0]!, bits)) return String(counter);
  }
}

/** Whether `answer` solves `challenge` at `bits`. */
export function verifyPow(
  challenge: string,
  answer: string,
  bits: number,
): boolean {
  checkBits(bits);
  if (!/^(0|[1-9]\d{0,15})$/.test(answer)) return false;
  const counter = Number(answer);
  if (!Number.isSafeInteger(counter)) return false;
  const input = new Uint8Array(40);
  input.set(powSeed(challenge));
  const view = new DataView(input.buffer);
  view.setUint32(32, Math.floor(counter / 2 ** 32));
  view.setUint32(36, counter >>> 0);
  const digest = sha256(input);
  return meets(new DataView(digest.buffer).getUint32(0), bits);
}

/**
 * The token the server's development verifier accepts as an attestation of
 * `challenge`, on local runs and tests. Real devices send App Attest or Play
 * Integrity tokens; nothing outside `APP_ENV=local|test` accepts this one.
 */
export function devAttestationToken(
  platform: "ios" | "android",
  challenge: string,
): string {
  const digest = Array.from(
    sha256(utf8Bytes(challenge)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return `dev-attest.v1.${platform}.${digest}`;
}
