// Test harness for the media routes: the real `/v1` router and media service
// on an in-memory database, against an S3 server. The S3 server is the
// in-process fake, or the local versitygw when `S3_TEST_ENDPOINT` is set
// (and `S3_TEST_CA` names the mkcert root CA).
import type { Problem } from "@jetlag/api";
import { contract } from "@jetlag/api";
import { type Clock, FakeClock, systemClock } from "@jetlag/time";
import { createHash } from "node:crypto";
import { router } from "../api/routes.ts";
import {
  type AccessResolver,
  type ApiServices,
  createApiHandler,
  MemoryIdempotencyStore,
  type Principal,
  unlimitedRateLimiter,
} from "../api/mod.ts";
import {
  headerAuthenticator,
  memoryErrorTelemetry,
  verifiedUser,
} from "../api/testing.ts";
import { openStorage, type Storage } from "../db/mod.ts";
import { seedGame, seedUser } from "../db/testing.ts";
import { type S3Config, S3ObjectStorage } from "../drivers/s3.ts";
import { FakeS3Server } from "../drivers/s3-testing.ts";
import { MediaService, type MediaServiceOptions } from "./service.ts";
import { MediaStore } from "./store.ts";

export const MiB = 1024 * 1024;

export const GAME = "gam_1";
export const HIDER = "usr_hider";
export const SEEKER = "usr_seeker";
export const OTHER = "usr_other";

/** Deterministic bytes, so failures reproduce. */
export function bytesOf(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let x = (Math.imul(seed, 40503) + 1) >>> 0;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

export interface S3Target {
  name: string;
  /** The fake can move time. The live server can't. */
  fake: boolean;
}

/** The S3 servers the tests run against. */
export function s3Targets(): S3Target[] {
  const targets: S3Target[] = [{ name: "fake S3", fake: true }];
  if (liveConfig() !== undefined) {
    targets.push({ name: "local S3", fake: false });
  }
  return targets;
}

function liveConfig(): S3Config | undefined {
  try {
    const endpoint = Deno.env.get("S3_TEST_ENDPOINT");
    if (endpoint === undefined) return undefined;
    const ca = Deno.env.get("S3_TEST_CA");
    return {
      endpoint,
      bucket: Deno.env.get("S3_TEST_BUCKET") ?? "media",
      region: "us-east-1",
      accessKeyId: "jetlag-dev",
      secretAccessKey: "jetlag-dev-secret",
      ...(ca === undefined ? {} : { caCert: Deno.readTextFileSync(ca) }),
    };
  } catch {
    // No permission to read the environment: only the fake runs.
    return undefined;
  }
}

// deno-lint-ignore no-explicit-any
export type Json = any;

export interface Fixture {
  clock: Clock;
  /** Set only for the fake target. */
  fakeClock: FakeClock | undefined;
  fakeS3: FakeS3Server | undefined;
  storage: S3ObjectStorage;
  db: Storage;
  service: MediaService;
  api: ReturnType<typeof createApiHandler>;
  /** `fetch` that trusts the S3 server's CA. */
  s3Fetch(url: string, init?: RequestInit): Promise<Response>;
  /** The API as a user. */
  call(
    method: string,
    path: string,
    options?: {
      as?: Principal | null;
      body?: unknown;
      key?: string | null;
    },
  ): Promise<{ status: number; body: Json; response: Response }>;
  close(): Promise<void>;
}

export const access: AccessResolver = {
  roomRole: () => Promise.resolve(null),
  gameRoles: (userId, gameId) =>
    Promise.resolve(
      gameId !== GAME
        ? null
        : userId === HIDER
        ? { member: true, currentHider: true, currentSeeker: false }
        : userId === SEEKER
        ? { member: true, currentHider: false, currentSeeker: true }
        : null,
    ),
};

let keyCounter = 0;
const nextKey = () =>
  `01924f4e-0000-7000-8000-${String(++keyCounter).padStart(12, "0")}`;

export function createFixture(
  target: S3Target,
  options: Partial<MediaServiceOptions> & { withMedia?: boolean } = {},
): Fixture {
  const fakeClock = target.fake
    ? new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"))
    : undefined;
  const clock: Clock = fakeClock ?? systemClock;
  const fakeS3 = target.fake ? FakeS3Server.start(clock) : undefined;
  const config = fakeS3?.config ?? liveConfig()!;
  const storage = new S3ObjectStorage(config, clock);
  const http = config.caCert
    ? Deno.createHttpClient({ caCerts: [config.caCert] })
    : undefined;

  const db = openStorage(":memory:");
  for (const id of [HIDER, SEEKER, OTHER]) seedUser(db.main, id);
  seedGame(db.main, GAME);

  const service = new MediaService({
    storage,
    store: new MediaStore(db.main),
    clock,
    partSize: 5 * MiB,
    ...options,
  });
  const services: ApiServices = {
    clock,
    version: "test",
    authenticator: headerAuthenticator,
    access,
    rateLimiter: unlimitedRateLimiter,
    idempotency: new MemoryIdempotencyStore(),
    problemTypeBase: "https://example.test/problems",
    errors: memoryErrorTelemetry(
      fakeClock ?? new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z")),
    ),
    ...(options.withMedia === false ? {} : { media: service }),
  };
  const api = createApiHandler({ contract, router, services });

  return {
    clock,
    fakeClock,
    fakeS3,
    storage,
    db,
    service,
    api,
    s3Fetch: (url, init) =>
      fetch(url, { ...init, client: http } as RequestInit),
    async call(method, path, o = {}) {
      const headers = new Headers();
      if (o.as !== null) {
        headers.set("x-test-principal", JSON.stringify(o.as));
      }
      if (o.key !== null && method !== "GET") {
        headers.set("idempotency-key", o.key ?? nextKey());
      }
      const hasBody = o.body !== undefined;
      if (hasBody) headers.set("content-type", "application/json");
      const request = new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(hasBody ? { body: JSON.stringify(o.body) } : {}),
      });
      const { response } = await api.handle(request);
      const text = await response.text();
      return {
        status: response.status,
        body: text === "" ? undefined : JSON.parse(text),
        response,
      };
    },
    async close() {
      await fakeS3?.close();
      storage.close();
      http?.close();
      db.close();
    },
  };
}

export const as = (userId: string): Principal => verifiedUser(userId);

export type { Problem };
