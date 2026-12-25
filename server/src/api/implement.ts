// Root middleware for the API (05 §4.5, §4.3). `implementApi` is the only way
// the server implements a contract, so every route passes the policy check and
// the idempotency check before its handler runs.
import {
  type ContractRouter,
  implement,
  type ImplementerInternalWithMiddlewares,
  type Meta,
  ORPCError,
  os,
} from "@orpc/server";
import {
  type CiScope,
  type ProblemCode,
  PROBLEMS,
  type RouteMeta,
} from "@jetlag/api";
import { type ApiContext, userIdOf } from "./context.ts";
import type { StoredResult } from "./idempotency.ts";
import { enforcePolicy } from "./policy.ts";
import { problem, problemCoreOf } from "./problems.ts";

const base = os.$context<ApiContext>();

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

export const UUID_V7: RegExp =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** How long results are kept (05 §4.3). */
const RESULT_TTL = Temporal.Duration.from({ hours: 24 });
/** A first request that never finished blocks retries for this long. */
const PENDING_TTL = Temporal.Duration.from({ minutes: 2 });

/** 401, 403 and 429 depend on who asks and when, so they are never replayed. */
const NOT_STORED = new Set([401, 403, 408, 425, 429]);

/** The problem code of an error, for the audit row. */
function codeOf(error: unknown): string {
  return error instanceof ORPCError
    ? problemCoreOf(error).code
    : "server.internal";
}

/**
 * The routes that take CI credentials (SEC-07) write every call to
 * `admin_audit`, whoever made it and however it ended. A server without the
 * audit does not serve them.
 */
async function auditedCall<T>(
  scope: CiScope,
  context: ApiContext,
  run: () => Promise<T>,
): Promise<T> {
  const { ci } = context.services;
  if (ci === undefined) throw problem("server.unavailable");
  const viewer = context.principal;
  const who = viewer?.kind === "ci"
    ? viewer
    : viewer?.kind === "user"
    ? { kind: "admin" as const, userId: viewer.userId }
    : null;
  const call = {
    who,
    scope,
    route: context.state.route ?? "unmatched",
    method: context.http.method,
  };
  try {
    const result = await run();
    ci.record({ ...call, outcome: "ok" });
    return result;
  } catch (error) {
    const refused = error instanceof ORPCError &&
      (error.status === 401 || error.status === 403);
    ci.record({
      ...call,
      outcome: refused ? "denied" : "error",
      code: codeOf(error),
    });
    throw error;
  }
}

const policyMiddleware = base.middleware(
  async ({ context, procedure, next }, input) => {
    const meta = procedure["~orpc"].meta as RouteMeta;
    const policy = meta.policy;
    if (policy?.kind === "admin" && policy.ci === true) {
      return await auditedCall(policy.scope as CiScope, context, async () => {
        await enforcePolicy(policy, context, input);
        return await next();
      });
    }
    await enforcePolicy(policy, context, input);
    return await next();
  },
);

function storable(error: unknown): error is ORPCError<ProblemCode, unknown> {
  return error instanceof ORPCError &&
    Object.hasOwn(PROBLEMS, error.code) &&
    error.status < 500 && !NOT_STORED.has(error.status);
}

const idempotencyMiddleware = base.middleware(
  async ({ context, procedure, next }, _input, output) => {
    const { http, services, principal } = context;
    // Results with tokens in them are never stored.
    const meta = procedure["~orpc"].meta as RouteMeta;
    if (meta.secretOutput === true || meta.noIdempotency === true) {
      return await next();
    }
    if (READ_ONLY.has(http.method) || http.fingerprint === null) {
      return await next();
    }
    const key = http.idempotencyKey;
    if (key === null) throw problem("idempotency.key_missing");
    if (!UUID_V7.test(key)) throw problem("idempotency.key_invalid");
    // The handler keeps the answer itself (game intents: `intent_results`).
    if (meta.ownIdempotency === true) return await next();

    const now = services.clock.now();
    const scope = userIdOf(principal) ??
      (principal?.kind === "ci" ? `ci:${principal.tokenId}` : "anonymous");
    const begun = await services.idempotency.begin({
      scope,
      key,
      fingerprint: http.fingerprint,
      now,
      // TODO(SEC-01c): the feed's routes on a game are kept with no expiry
      // and nothing sweeps them. Their intents are answered by `intent_results`.
      expiresAt: meta.policy?.kind === "game" ? null : now.add(RESULT_TTL),
      pendingUntil: now.add(PENDING_TTL),
    });

    switch (begun.state) {
      case "conflict":
        throw problem("idempotency.key_reused");
      case "in_progress":
        throw problem("idempotency.in_progress");
      case "replay":
        context.state.replayed = true;
        if (begun.result.kind === "problem") {
          throw problem(begun.result.code, begun.result.data);
        }
        return output(begun.result.output);
      case "new":
        break;
    }

    let stored: StoredResult;
    try {
      const result = await next();
      stored = { kind: "ok", output: result.output };
      await services.idempotency.complete(scope, key, stored);
      return result;
    } catch (error) {
      if (storable(error)) {
        await services.idempotency.complete(scope, key, {
          kind: "problem",
          code: error.code,
          data: (error.data ?? {}) as Record<string, never>,
        });
      } else {
        await services.idempotency.release(scope, key);
      }
      throw error;
    }
  },
);

/**
 * The implementer for a contract. Every procedure built from it runs the
 * policy check, then the idempotency check, then its handler.
 */
export function implementApi<T extends Record<string, ContractRouter<Meta>>>(
  contract: T,
): ImplementerInternalWithMiddlewares<T, ApiContext, ApiContext> {
  return implement(contract)
    .$context<ApiContext>()
    .use(policyMiddleware)
    .use(
      idempotencyMiddleware,
    ) as unknown as ImplementerInternalWithMiddlewares<
      T,
      ApiContext,
      ApiContext
    >;
}
