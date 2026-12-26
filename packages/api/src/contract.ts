// Contract machinery (05 §4.1, §4.5): `route()` builds an oRPC contract
// procedure and requires a policy. `defineContract()` only accepts routes that
// were built with `route()`, so a route without a policy is a type error. The
// same check runs again at runtime, so a procedure that was cast through the
// types still fails when the server starts.
import {
  type AnyContractProcedure,
  type AnySchema,
  type ContractProcedure,
  type ErrorMap,
  type HTTPMethod,
  isContractProcedure,
  oc,
  type Schema,
} from "@orpc/contract";
import { z } from "zod";
import { type Policy, zPolicy } from "./policy.ts";
import { type ProblemCode, problemStatus, zProblemData } from "./problems.ts";

export type RouteMeta = {
  policy?: Policy;
  /**
   * The request or the response carries a secret (a token). The server marks
   * the response `no-store` and keeps the result out of the idempotency store.
   */
  secretOutput?: boolean;
  /**
   * The route takes no `Idempotency-Key` and its answers are not stored. For
   * uploads that are idempotent by content, such as position fixes.
   */
  noIdempotency?: boolean;
  /**
   * The route needs an `Idempotency-Key` but does not use the shared store:
   * its handler keeps the durable answer itself and replays it. Game intents
   * and the feed's writes, whose results live in `intent_results`.
   */
  ownIdempotency?: boolean;
  maxBodyBytes?: number;
  /** The output may be `null`, which goes out as `204 No Content`. */
  nullAs204?: boolean;
  /** A `Cache-Control` value the server sets on successful responses. */
  cacheControl?: string;
};

/** Marks the schema a wire output was built from (see `wireOutput`). */
export const WIRE_SCHEMA = Symbol.for("jetlag.api.wireSchema");

/**
 * An output schema in the direction the server needs it. Handlers return
 * domain values (Temporal objects, branded strings) and the response is the
 * encoded wire form. Zod's own validation runs the other way (wire to domain),
 * which is right for requests and wrong for responses.
 */
export interface WireOutput<S extends z.ZodType>
  extends Schema<z.output<S>, z.input<S>> {
  readonly [WIRE_SCHEMA]: S;
}

export function wireOutput<S extends z.ZodType>(schema: S): WireOutput<S> {
  return {
    [WIRE_SCHEMA]: schema,
    "~standard": {
      version: 1,
      vendor: "jetlag",
      validate(value) {
        const result = z.safeEncode(schema, value as z.output<S>);
        if (result.success) return { value: result.data as z.input<S> };
        return {
          issues: result.error.issues.map((issue) => ({
            message: issue.message,
            path: issue.path,
          })),
        };
      },
    },
  };
}

/** Returns the zod schema behind an input or wire-output schema, if any. */
export function zodSchemaOf(schema: unknown): z.ZodType | undefined {
  if (typeof schema !== "object" || schema === null) return undefined;
  const wire = (schema as { [WIRE_SCHEMA]?: z.ZodType })[WIRE_SCHEMA];
  if (wire !== undefined) return wire;
  return schema instanceof z.ZodType ? schema : undefined;
}

export type RouteMethod = Extract<
  HTTPMethod,
  "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
>;

export interface RouteDef<
  P extends Policy,
  I extends z.ZodType | undefined,
  O extends z.ZodType,
  E extends ErrorMap,
> {
  method: RouteMethod;
  /** oRPC path syntax: `/v1/rooms/{roomId}`. Admin routes live under `/admin/`. */
  path: `/v1/${string}` | `/admin/${string}`;
  summary: string;
  tags: readonly [string, ...string[]];
  policy: P;
  /** Path parameters and query (GET, DELETE) or body, merged. */
  input?: I;
  output: O;
  /** Typed problems the route can return, from `problemErrors()`. */
  errors?: E;
  /** Defaults to 200. */
  successStatus?: number;
  /** See `RouteMeta.secretOutput`. */
  secretOutput?: boolean;
  /** See `RouteMeta.noIdempotency`. */
  noIdempotency?: boolean;
  /** See `RouteMeta.ownIdempotency`. */
  ownIdempotency?: boolean;
  /** Requests with a bigger body get `request.too_large`. Unlimited if unset. */
  maxBodyBytes?: number;
  /** The output is nullable and `null` is answered with `204 No Content`. */
  nullAs204?: boolean;
  /** See `RouteMeta.cacheControl`. */
  cacheControl?: string;
}

type InputSchema<I> = I extends z.ZodType ? I : Schema<unknown, unknown>;

/** A contract procedure that carries its policy in its type. */
export type PolicedProcedure<P extends Policy = Policy> =
  & AnyContractProcedure
  & { readonly "~policy": P };

export type RouteProcedure<
  P extends Policy,
  I extends z.ZodType | undefined,
  O extends z.ZodType,
  E extends ErrorMap,
> =
  & ContractProcedure<InputSchema<I>, WireOutput<O>, E, RouteMeta>
  & { readonly "~policy": P };

export function route<
  const P extends Policy,
  O extends z.ZodType,
  I extends z.ZodType | undefined = undefined,
  const E extends ErrorMap = Record<never, never>,
>(def: RouteDef<P, I, O, E>): RouteProcedure<P, I, O, E> {
  let builder = oc.$meta<RouteMeta>({}).route({
    method: def.method,
    path: def.path,
    summary: def.summary,
    tags: [...def.tags],
    successStatus: def.successStatus ?? 200,
  }).meta({
    policy: def.policy,
    ...(def.secretOutput === true ? { secretOutput: true } : {}),
    ...(def.noIdempotency === true ? { noIdempotency: true } : {}),
    ...(def.ownIdempotency === true ? { ownIdempotency: true } : {}),
    ...(def.maxBodyBytes === undefined
      ? {}
      : { maxBodyBytes: def.maxBodyBytes }),
    ...(def.nullAs204 === true ? { nullAs204: true } : {}),
    ...(def.cacheControl === undefined
      ? {}
      : { cacheControl: def.cacheControl }),
  }).errors(def.errors ?? {});
  if (def.input !== undefined) {
    builder = builder.input(
      def.input as AnySchema,
    ) as unknown as typeof builder;
  }
  return builder.output(wireOutput(def.output)) as unknown as RouteProcedure<
    P,
    I,
    O,
    E
  >;
}

/** Error map entries for typed problems: `errors: problemErrors("auth.forbidden")`. */
export function problemErrors<const C extends ProblemCode>(
  ...codes: readonly C[]
): { [K in C]: { status: number; data: typeof zProblemData } } {
  const map: Record<string, { status: number; data: typeof zProblemData }> = {};
  for (const code of codes) {
    map[code] = { status: problemStatus(code), data: zProblemData };
  }
  return map as { [K in C]: { status: number; data: typeof zProblemData } };
}

export type PolicedContract = {
  [key: string]: PolicedProcedure | PolicedContract;
};

/**
 * Declares a contract tree. Every leaf must come from `route()`, which is what
 * attaches the policy. Also checks the policies at runtime.
 */
export function defineContract<const T extends PolicedContract>(
  contract: T,
): T {
  assertPolicies(contract);
  return contract;
}

export interface RouteInfo {
  /** Router path, such as `["server", "status"]`. */
  path: readonly string[];
  method: string;
  httpPath: string;
  policy: Policy | undefined;
  maxBodyBytes: number | undefined;
  procedure: AnyContractProcedure;
}

/** Every procedure in a contract tree, in a stable order. */
export function listRoutes(contract: unknown): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (node: unknown, path: readonly string[]) => {
    if (isContractProcedure(node)) {
      const def = node["~orpc"];
      out.push({
        path,
        method: def.route.method ?? "POST",
        httpPath: def.route.path ?? `/${path.join("/")}`,
        policy: (def.meta as RouteMeta).policy,
        maxBodyBytes: (def.meta as RouteMeta).maxBodyBytes,
        procedure: node,
      });
    } else if (typeof node === "object" && node !== null) {
      for (const key of Object.keys(node).sort()) {
        walk((node as Record<string, unknown>)[key], [...path, key]);
      }
    }
  };
  walk(contract, []);
  return out;
}

export class MissingPolicyError extends Error {
  readonly routes: readonly string[];
  constructor(routes: readonly string[]) {
    super(`routes without a valid policy: ${routes.join(", ")}`);
    this.name = "MissingPolicyError";
    this.routes = routes;
  }
}

/** Throws `MissingPolicyError` if any route lacks a valid policy. */
export function assertPolicies(contract: unknown): void {
  const bad = listRoutes(contract)
    .filter((r) => !zPolicy.safeParse(r.policy).success)
    .map((r) => `${r.method} ${r.httpPath}`);
  if (bad.length > 0) throw new MissingPolicyError(bad);
}
