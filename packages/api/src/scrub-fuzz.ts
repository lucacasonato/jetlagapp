// Test support for the scrubbers: seeded generators of text that carries
// something that must not leave the app. Used by the api, server and client
// tests. Not imported by production code.

export type SecretKind =
  | "coordinates"
  | "token"
  | "email"
  | "station"
  | "url"
  | "phone"
  | "id";

export interface FuzzCase {
  kind: SecretKind;
  /** Text that contains the secrets among harmless words. */
  text: string;
  /** None of these may survive scrubbing. */
  secrets: string[];
}

/** A small seeded generator (mulberry32). Tests must not depend on chance. */
export class Rng {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  next(): number {
    this.#state = (this.#state + 0x6D2B79F5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)] as T;
  }

  string(alphabet: string, length: number): string {
    let out = "";
    for (let i = 0; i < length; i++) {
      out += alphabet[this.int(0, alphabet.length - 1)];
    }
    return out;
  }
}

const HEX = "0123456789abcdef";
const B64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64STD =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const FILLER = [
  "failed to",
  "while loading",
  "could not read",
  "retry after",
  "unexpected end of",
  "request for",
  "handler threw",
  "sync stalled at",
  "the outbox said",
];

const SEPARATORS = [", ", ",", " ", "; ", "/", " | ", "%2C"];

function decimal(rng: Rng, whole: number, places: number): string {
  const sign = rng.next() < 0.4 ? "-" : "";
  return `${sign}${rng.int(0, whole)}.${rng.string("0123456789", places)}`;
}

function sentence(rng: Rng, secret: string): string {
  const before = rng.pick(FILLER);
  const after = rng.pick(FILLER);
  return rng.pick([
    `${before} ${secret}`,
    `${before} ${secret} ${after} the map`,
    `${secret} ${after}`,
    `Error: ${before} (${secret}).`,
    `${before} "${secret}" ${after}`,
  ]);
}

function coordinates(rng: Rng): FuzzCase {
  const lat = decimal(rng, 89, rng.int(2, 9));
  const lng = decimal(rng, 179, rng.int(2, 9));
  const style = rng.int(0, 5);
  let secret: string;
  const secrets = [lat, lng];
  switch (style) {
    case 0:
      secret = `${lat}${rng.pick(SEPARATORS)}${lng}`;
      break;
    case 1:
      secret = `lat=${lat}&lng=${lng}`;
      break;
    case 2:
      secret = `{"lat":${lat},"lng":${lng}}`;
      break;
    case 3:
      secret = `(${lat}, ${lng})`;
      break;
    case 4: {
      // One long number alone, as in a bare `position.lat` dump.
      const long = decimal(rng, 179, rng.int(5, 12));
      return {
        kind: "coordinates",
        text: sentence(rng, `at ${long}`),
        secrets: [long],
      };
    }
    default:
      secret = `latitude: ${lat} longitude: ${lng}`;
  }
  return { kind: "coordinates", text: sentence(rng, secret), secrets };
}

function token(rng: Rng): FuzzCase {
  const style = rng.int(0, 7);
  let secret: string;
  let secrets: string[];
  switch (style) {
    case 0:
      secret = rng.string(HEX, rng.pick([32, 40, 64]));
      secrets = [secret];
      break;
    case 1:
      secret = rng.string(B64URL, rng.int(24, 48));
      secrets = [secret];
      break;
    case 2: {
      const part = () => rng.string(B64URL, rng.int(12, 40));
      const jwt = `eyJ${part()}.eyJ${part()}.${part()}`;
      secret = jwt;
      secrets = jwt.split(".");
      break;
    }
    case 3: {
      const value = rng.string(B64URL, rng.int(20, 44));
      secret = `Bearer ${value}`;
      secrets = [value];
      break;
    }
    case 4: {
      const value = rng.string(B64URL, 32);
      secret = `jl_${value}`;
      secrets = [value];
      break;
    }
    case 5: {
      const hex = (n: number) => rng.string(HEX, n);
      secret = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
      secrets = [secret];
      break;
    }
    case 6:
      // Standard base64 with padding, so it can contain `/` and `+`.
      secret = `${rng.string(B64STD, rng.int(20, 40))}${rng.pick(["=", "=="])}`;
      secrets = [secret];
      break;
    default: {
      const value = rng.string(B64URL, rng.int(16, 40));
      secret = `${
        rng.pick(["token", "access_token", "secret", "password", "otp", "sig"])
      }=${value}`;
      secrets = [value];
    }
  }
  return { kind: "token", text: sentence(rng, secret), secrets };
}

function email(rng: Rng): FuzzCase {
  const local = rng.string(
    "abcdefghijklmnopqrstuvwxyz0123456789._",
    rng.int(3, 12),
  )
    .replace(/^[._]+|[._]+$/g, "x");
  const tag = rng.next() < 0.3 ? `+${rng.string("abcdef", 4)}` : "";
  const domain = rng.pick([
    "example.com",
    "mail.example.org",
    "exämple.de",
    "sub.domain.co.uk",
    "gmail.com",
  ]);
  const address = `${local}${tag}@${domain}`;
  return {
    kind: "email",
    text: sentence(rng, address),
    secrets: [address],
  };
}

function station(rng: Rng, names: readonly string[]): FuzzCase {
  const name = rng.pick(names);
  const form = rng.int(0, 4);
  let secret: string;
  switch (form) {
    case 0:
      secret = name;
      break;
    case 1:
      secret = name.toUpperCase();
      break;
    case 2:
      secret = `/stations/${encodeURIComponent(name)}/arrive`;
      break;
    case 3:
      secret = `station "${name}" not found`;
      break;
    default:
      secret = `https://app.example/map?station=${encodeURIComponent(name)}`;
  }
  return { kind: "station", text: sentence(rng, secret), secrets: [name] };
}

function url(rng: Rng): FuzzCase {
  const token = rng.string(B64URL, rng.int(16, 32));
  const lat = decimal(rng, 89, rng.int(3, 8));
  const lng = decimal(rng, 179, rng.int(3, 8));
  const query = rng.pick([
    `token=${token}`,
    `lat=${lat}&lng=${lng}`,
    `code=${rng.string("0123456789", 6)}&state=${token}`,
    `q=${rng.string("abcdef", 5)}`,
  ]);
  const fragment = rng.next() < 0.5 ? `#access_token=${token}` : "";
  const scheme = rng.pick(["https", "http", "app", "capacitor"]);
  const full = `${scheme}://user:pw${
    rng.string("abc", 3)
  }@app.example:8443/games/map?${query}${fragment}`;
  const secrets = ["user:pw", `?${query}`];
  if (query.includes(token) || fragment !== "") secrets.push(token);
  if (query.startsWith("lat=")) secrets.push(lat, lng);
  return { kind: "url", text: sentence(rng, full), secrets };
}

function phone(rng: Rng): FuzzCase {
  const digits = (n: number) => rng.string("0123456789", n);
  const number = rng.pick([
    `+41 79 ${digits(3)} ${digits(2)} ${digits(2)}`,
    `+44 7${digits(3)} ${digits(6)}`,
    `(${digits(3)}) ${digits(3)}-${digits(4)}`,
    `+1-${digits(3)}-${digits(3)}-${digits(4)}`,
    `0${digits(2)} ${digits(4)} ${digits(4)}`,
  ]);
  return { kind: "phone", text: sentence(rng, number), secrets: [number] };
}

function typedId(rng: Rng): FuzzCase {
  const prefix = rng.pick(["usr", "gam", "rom", "dev", "mem"]);
  const ulid = rng.string(CROCKFORD, 26);
  return {
    kind: "id",
    text: sentence(rng, `${prefix}_${ulid}`),
    secrets: [ulid],
  };
}

/** `count` cases per kind, in a fixed order for a given seed. */
export function fuzzCases(
  seed: number,
  count: number,
  stationNames: readonly string[],
): FuzzCase[] {
  const rng = new Rng(seed);
  const out: FuzzCase[] = [];
  for (let i = 0; i < count; i++) {
    out.push(
      coordinates(rng),
      token(rng),
      email(rng),
      url(rng),
      phone(rng),
      typedId(rng),
    );
    if (stationNames.length > 0) out.push(station(rng, stationNames));
  }
  return out;
}

/** Two or three cases in one string, so rules can't depend on the text around. */
export function mixedCases(
  seed: number,
  count: number,
  stationNames: readonly string[],
): FuzzCase[] {
  const rng = new Rng(seed ^ 0x5bd1e995);
  const pool = fuzzCases(seed + 1, count, stationNames);
  const out: FuzzCase[] = [];
  for (let i = 0; i < count; i++) {
    const parts = [rng.pick(pool), rng.pick(pool), rng.pick(pool)];
    out.push({
      kind: parts[0]!.kind,
      text: parts.map((p) => p.text).join(` ${rng.pick(FILLER)} `),
      secrets: parts.flatMap((p) => p.secrets),
    });
  }
  return out;
}
