// A small contract that uses every policy kind, and a harness around it. Tests
// use it to check the machinery without waiting for the real resource routes.
import {
  defineContract,
  problemErrors,
  route,
  zPage,
  zPageQuery,
} from "@jetlag/api";
import { FakeClock, zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import type {
  AccessResolver,
  Authenticator,
  Principal,
  RateLimiter,
} from "./context.ts";
import { type ApiHandler, createApiHandler } from "./handler.ts";
import { implementApi } from "./implement.ts";
import { MemoryIdempotencyStore } from "./idempotency.ts";
import { problem } from "./problems.ts";
import { Logger } from "../log.ts";
import { ErrorTelemetry, MemoryClientErrorStore } from "../telemetry/mod.ts";

/** Error telemetry over memory, with its log lines dropped. */
export function memoryErrorTelemetry(clock: FakeClock): ErrorTelemetry {
  return new ErrorTelemetry({
    clock,
    logger: new Logger({ clock, sink: () => {} }),
    store: new MemoryClientErrorStore(),
  });
}

export const testContract = defineContract({
  ping: route({
    method: "GET",
    path: "/v1/test/ping",
    summary: "Public ping",
    tags: ["test"],
    policy: { kind: "public", rateLimit: "public.default" },
    output: z.object({ pong: z.literal(true), at: zInstant }),
  }),
  list: route({
    method: "GET",
    path: "/v1/test/list",
    summary: "Paged list",
    tags: ["test"],
    policy: { kind: "user", verified: true },
    input: zPageQuery,
    output: zPage(z.string()),
  }),
  publicPost: route({
    method: "POST",
    path: "/v1/test/public",
    summary: "Public write",
    tags: ["test"],
    policy: { kind: "public", rateLimit: "public.sensitive" },
    input: z.object({ value: z.string() }),
    output: z.object({ n: z.number().int() }),
  }),
  own: route({
    method: "POST",
    path: "/v1/test/own",
    summary: "A write that keeps its own answer",
    tags: ["test"],
    policy: { kind: "user", verified: true },
    ownIdempotency: true,
    output: z.object({ n: z.number().int() }),
  }),
  things: {
    create: route({
      method: "POST",
      path: "/v1/test/things",
      summary: "Creates a thing",
      tags: ["test"],
      policy: { kind: "user", verified: true },
      input: z.object({
        name: z.string().min(1),
        at: zInstant,
        within: zDuration.optional(),
      }),
      output: z.object({ id: z.string(), at: zInstant, within: zDuration }),
      errors: problemErrors("auth.forbidden"),
    }),
    premium: route({
      method: "POST",
      path: "/v1/test/premium",
      summary: "Needs an entitlement",
      tags: ["test"],
      policy: { kind: "user", verified: true, entitlement: "exp1" },
      output: z.object({ ok: z.literal(true) }),
    }),
    sensitive: route({
      method: "POST",
      path: "/v1/test/sensitive",
      summary: "Needs a fresh sign-in",
      tags: ["test"],
      policy: { kind: "user", verified: true, stepUp: true },
      output: z.object({ ok: z.literal(true) }),
      errors: problemErrors("auth.step_up_required"),
    }),
    reject: route({
      method: "POST",
      path: "/v1/test/reject",
      summary: "Always a domain problem",
      tags: ["test"],
      policy: { kind: "user", verified: true },
      output: z.object({ ok: z.literal(true) }),
    }),
    crash: route({
      method: "POST",
      path: "/v1/test/crash",
      summary: "Always a crash",
      tags: ["test"],
      policy: { kind: "user", verified: true },
      output: z.object({ ok: z.literal(true) }),
    }),
  },
  verify: route({
    method: "POST",
    path: "/v1/test/verify",
    summary: "Verification route",
    tags: ["test"],
    policy: { kind: "unverifiedUser", purpose: "verifyEmail" },
    output: z.object({ ok: z.literal(true) }),
  }),
  rooms: {
    post: route({
      method: "POST",
      path: "/v1/test/rooms/{roomId}/posts",
      summary: "Room member write",
      tags: ["test"],
      policy: { kind: "room", param: "roomId", role: "member" },
      input: z.object({ roomId: z.string(), text: z.string() }),
      output: z.object({ roomId: z.string() }),
    }),
    close: route({
      method: "POST",
      path: "/v1/test/rooms/{roomId}/close",
      summary: "Room owner write",
      tags: ["test"],
      policy: { kind: "room", param: "roomId", role: "owner" },
      input: z.object({ roomId: z.string() }),
      output: z.object({ roomId: z.string() }),
    }),
  },
  games: {
    intent: route({
      method: "POST",
      path: "/v1/test/games/{gameId}/intents",
      summary: "Hider-only intent",
      tags: ["test"],
      policy: { kind: "game", param: "gameId", as: "currentHider" },
      input: z.object({ gameId: z.string() }),
      output: z.object({ n: z.number().int() }),
    }),
    locations: route({
      method: "POST",
      path: "/v1/test/games/{gameId}/locations",
      summary: "Location upload",
      tags: ["test"],
      policy: { kind: "scopedToken", token: "location", param: "gameId" },
      input: z.object({ gameId: z.string() }),
      output: z.object({ ok: z.literal(true) }),
    }),
  },
  admin: route({
    method: "POST",
    path: "/v1/test/admin/unlock",
    summary: "Admin write",
    tags: ["test"],
    policy: { kind: "admin", scope: "unlock" },
    output: z.object({ ok: z.literal(true) }),
  }),
});

/** Counts how often handlers ran, so tests can tell a replay from a rerun. */
export interface Calls {
  count: number;
}

export function createTestRouter(calls: Calls) {
  const os = implementApi(testContract);
  const next = () => ({ n: ++calls.count });
  return os.router({
    ping: os.ping.handler(({ context }) => ({
      pong: true as const,
      at: context.services.clock.now(),
    })),
    list: os.list.handler(({ input }) => ({
      items: Array.from(
        { length: Math.min(input.limit, 3) },
        (_, i) => `i${i}`,
      ),
      nextCursor: null,
    })),
    publicPost: os.publicPost.handler(() => next()),
    things: {
      create: os.things.create.handler(({ input }) => {
        ++calls.count;
        return {
          id: `thing-${calls.count}`,
          at: input.at,
          within: input.within ?? Temporal.Duration.from("PT0S"),
        };
      }),
      premium: os.things.premium.handler(() => ({ ok: true as const })),
      sensitive: os.things.sensitive.handler(() => ({ ok: true as const })),
      reject: os.things.reject.handler(() => {
        ++calls.count;
        throw problem("request.invalid", { params: { reason: "test" } });
      }),
      crash: os.things.crash.handler(() => {
        ++calls.count;
        throw new Error("secret detail");
      }),
    },
    own: os.own.handler(() => next()),
    verify: os.verify.handler(() => ({ ok: true as const })),
    rooms: {
      post: os.rooms.post.handler(({ input }) => ({ roomId: input.roomId })),
      close: os.rooms.close.handler(({ input }) => ({ roomId: input.roomId })),
    },
    games: {
      intent: os.games.intent.handler(() => next()),
      locations: os.games.locations.handler(() => ({ ok: true as const })),
    },
    admin: os.admin.handler(() => ({ ok: true as const })),
  });
}

/**
 * Reads the viewer from `x-test-principal` (JSON of a `Principal`), so tests
 * don't need sessions.
 */
export const headerAuthenticator: Authenticator = {
  authenticate(request) {
    const raw = request.headers.get("x-test-principal");
    if (raw === null) return Promise.resolve(null);
    const principal = JSON.parse(raw) as Principal & { strongAuthAt?: string };
    // JSON carries instants as text.
    if (
      principal.kind === "user" && typeof principal.strongAuthAt === "string"
    ) {
      return Promise.resolve({
        ...principal,
        strongAuthAt: Temporal.Instant.from(principal.strongAuthAt),
      });
    }
    return Promise.resolve(principal);
  },
};

export const verifiedUser = (
  userId: string,
  extra: Partial<Extract<Principal, { kind: "user" }>> = {},
): Principal => ({
  kind: "user",
  userId,
  sessionId: `ses_${userId}`,
  deviceId: null,
  emailVerified: true,
  entitlements: [],
  adminScopes: [],
  sessionScope: "user",
  strongAuthAt: null,
  ...extra,
});

export interface Harness {
  api: ApiHandler;
  clock: FakeClock;
  calls: Calls;
  store: MemoryIdempotencyStore;
  limited: string[];
  /** `fetch`-like helper that goes straight to the handler. */
  call(
    method: string,
    path: string,
    options?: {
      principal?: Principal | null;
      body?: unknown;
      rawBody?: string;
      key?: string | null;
      headers?: Record<string, string>;
    },
  ): Promise<Response>;
}

export function createHarness(options: {
  access?: AccessResolver;
  rateLimiter?: RateLimiter;
  trustedProxyHops?: number;
} = {}): Harness {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-23T10:00:00Z"));
  const calls: Calls = { count: 0 };
  const store = new MemoryIdempotencyStore();
  const limited: string[] = [];
  const api = createApiHandler({
    contract: testContract,
    router: createTestRouter(calls),
    services: {
      clock,
      version: "test",
      authenticator: headerAuthenticator,
      access: options.access ?? {
        roomRole: (userId, roomId) =>
          Promise.resolve(
            roomId === "room-1"
              ? (userId === "owner"
                ? "owner"
                : userId === "member"
                ? "member"
                : null)
              : null,
          ),
        gameRoles: (userId, gameId) =>
          Promise.resolve(
            gameId === "game-1" && userId !== "stranger"
              ? {
                member: true,
                currentHider: userId === "hider",
                currentSeeker: userId === "seeker",
              }
              : null,
          ),
      },
      rateLimiter: options.rateLimiter ?? {
        allow: (key, subject) => {
          limited.push(`${key}:${subject}`);
          return Promise.resolve(true);
        },
      },
      idempotency: store,
      errors: memoryErrorTelemetry(clock),
      problemTypeBase: "https://example.test/problems",
      ...(options.trustedProxyHops === undefined
        ? {}
        : { trustedProxyHops: options.trustedProxyHops }),
    },
  });
  return {
    api,
    clock,
    calls,
    store,
    limited,
    async call(method, path, o = {}) {
      const headers = new Headers(o.headers);
      if (o.principal) {
        headers.set("x-test-principal", JSON.stringify(o.principal));
      }
      if (o.key !== null && method !== "GET") {
        headers.set(
          "idempotency-key",
          o.key ?? "01924f4e-0000-7000-8000-000000000001",
        );
      }
      const hasBody = o.body !== undefined || o.rawBody !== undefined;
      if (hasBody) headers.set("content-type", "application/json");
      const request = new Request(`http://localhost${path}`, {
        method,
        headers,
        ...(hasBody ? { body: o.rawBody ?? JSON.stringify(o.body) } : {}),
      });
      return (await api.handle(request)).response;
    },
  };
}
