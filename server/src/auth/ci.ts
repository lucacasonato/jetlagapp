// CI credentials from GitHub Actions OIDC tokens (SEC-07).
//
// A workflow asks GitHub for an OIDC token with our audience and trades it
// here for a bearer that holds one scope, `deploy` or `release`. The grants in
// the config say which repository, workflow file, environment and refs may
// hold which scope. GitHub signs the token, so a claim that matches a grant is
// a fact about the run, not something the caller wrote.
//
//   - The signature is checked against GitHub's JWKS, which `jose` fetches on
//     demand, caches, and fetches again when a token names an unknown key.
//   - `iss`, `aud`, `exp`, `iat` and `nbf` are checked against the injected
//     clock. A token that lives longer than an hour is refused.
//   - The OIDC token's `jti` is stored with the bearer, and a second exchange
//     of the same token finds it and fails.
//   - The bearer is `jlci.<id>.<secret>`. Only a hash is stored. It lives
//     `CI_TOKEN_TTL`, long enough for the gate to wait out a quiet window.
//
// Every call of a CI run, and of an interactive admin, to the routes that take
// CI credentials is written to `admin_audit` (`record`).
import type { DatabaseSync } from "node:sqlite";
import { compactVerify, createRemoteJWKSet, customFetch, errors } from "jose";
import type { CiScope } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { CiPrincipal } from "../api/context.ts";
import type { CiGrant, CiOidcConfig } from "../config.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import { adminIdOf } from "./audit.ts";
import {
  constantTimeEqual,
  hashSecret,
  newId,
  newSecret,
  NO_HASH,
} from "./tokens.ts";

/** How long a CI credential works. The gate waits up to 30 minutes. */
export const CI_TOKEN_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 45,
});
/** An OIDC token that lives longer than this is not one of GitHub's. */
const MAX_OIDC_LIFETIME = Temporal.Duration.from({ hours: 1 });
/** Rows are kept this long past their expiry, so a replay still finds them. */
const KEEP_AFTER_EXPIRY = Temporal.Duration.from({ hours: 24 });
/** How far a token's clock may differ from ours. */
const SKEW = Temporal.Duration.from({ seconds: 60 });

const PREFIX = "jlci";
const ID = /^cit_[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

export type CiRejection =
  | "signature"
  | "claims"
  | "grant"
  | "replay"
  | "keys"
  | "unconfigured";

/**
 * `invalid`: the token is not acceptable, whatever the reason (the caller
 * gets one answer for all of them). `unavailable`: GitHub's keys could not
 * be fetched, or CI sign-in is not configured.
 */
export class CiError extends Error {
  constructor(
    readonly code: "invalid" | "unavailable",
    readonly reason: CiRejection,
  ) {
    super(`ci token ${reason}`);
    this.name = "CiError";
  }
}

export interface IssuedCiToken {
  accessToken: string;
  accessExpiresAt: Temporal.Instant;
  scope: CiScope;
}

/** What `record` writes to `admin_audit`. */
export interface CiCall {
  /** `null`: nobody the audit can name (anonymous, or a user who is no admin). */
  who: CiPrincipal | { kind: "admin"; userId: string } | null;
  scope: CiScope;
  route: string;
  method: string;
  outcome: "ok" | "denied" | "error";
  /** The problem code of a refusal or an error. */
  code?: string | undefined;
}

type Claims = Record<string, unknown>;

const seconds = (value: unknown): Temporal.Instant | undefined =>
  typeof value === "number" && Number.isFinite(value)
    ? Temporal.Instant.fromEpochMilliseconds(Math.trunc(value * 1000))
    : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" && value.length <= 500
    ? value
    : undefined;

/** `refs/tags/web-v*` matches by prefix, anything else exactly. */
function refMatches(pattern: string, ref: string): boolean {
  return pattern.endsWith("*")
    ? ref.startsWith(pattern.slice(0, -1))
    : ref === pattern;
}

export class CiAuth {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #config: CiOidcConfig | undefined;
  readonly #keys: ReturnType<typeof createRemoteJWKSet> | undefined;

  constructor(options: {
    db: DatabaseSync;
    clock: Clock;
    logger?: Logger | undefined;
    /** Without it nothing can be exchanged. Audit and verification still work. */
    config?: CiOidcConfig | undefined;
    /** Defaults to the global `fetch`. For tests. */
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    /** `jose` defaults: 10 minutes, and 30 seconds between refetches. */
    jwks?: { cacheMaxAge?: number; cooldownDuration?: number };
  }) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#config = options.config;
    if (options.config !== undefined) {
      this.#keys = createRemoteJWKSet(new URL(options.config.jwksUri), {
        ...options.jwks,
        timeoutDuration: 5000,
        ...(options.fetch === undefined
          ? {}
          : { [customFetch]: options.fetch }),
      });
    }
  }

  /** Trades a GitHub Actions OIDC token for a CI credential. */
  async exchange(idToken: string): Promise<IssuedCiToken> {
    try {
      return await this.#exchange(idToken);
    } catch (error) {
      if (error instanceof CiError) {
        this.#logger?.warn("ci.token_rejected", { reason: error.reason });
      }
      throw error;
    }
  }

  async #exchange(idToken: string): Promise<IssuedCiToken> {
    const config = this.#config;
    if (config === undefined || this.#keys === undefined) {
      throw new CiError("unavailable", "unconfigured");
    }
    let claims: Claims;
    try {
      const { payload } = await compactVerify(idToken, this.#keys, {
        algorithms: ["RS256"],
      });
      const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
      if (typeof parsed !== "object" || parsed === null) {
        throw new CiError("invalid", "claims");
      }
      claims = parsed as Claims;
    } catch (error) {
      if (error instanceof CiError) throw error;
      // A token that is wrong in itself is the caller's problem. Keys that
      // cannot be fetched (network, timeout, bad answer) are ours.
      if (
        error instanceof errors.JWSInvalid ||
        error instanceof errors.JWSSignatureVerificationFailed ||
        error instanceof errors.JWKSNoMatchingKey ||
        error instanceof errors.JWKSMultipleMatchingKeys ||
        error instanceof errors.JOSEAlgNotAllowed ||
        error instanceof errors.JOSENotSupported ||
        error instanceof SyntaxError
      ) {
        throw new CiError("invalid", "signature");
      }
      throw new CiError("unavailable", "keys");
    }
    const now = this.#clock.now();
    const jti = this.#checkClaims(claims, config, now);
    const grant = this.#grantOf(claims, config);
    const run = {
      repository: claims["repository"] as string,
      workflow: grant.workflow,
      environment: grant.environment,
      ref: claims["ref"] as string,
      runId: text(claims["run_id"]) ?? "",
    };
    const id = newId("cit");
    const secret = newSecret();
    const secretHash = await hashSecret(secret);
    const expiresAt = now.add(CI_TOKEN_TTL);
    const inserted = transaction(this.#db, () => {
      this.#db.prepare("DELETE FROM ci_tokens WHERE expires_at <= ?")
        .run(instantToDb(now.subtract(KEEP_AFTER_EXPIRY)));
      return this.#db.prepare(
        `INSERT INTO ci_tokens (id, secret_hash, jti, scope, repository,
           workflow, environment, ref, run_id, issued_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (jti) DO NOTHING`,
      ).run(
        id,
        secretHash,
        jti,
        grant.scope,
        run.repository,
        run.workflow,
        run.environment,
        run.ref,
        run.runId,
        instantToDb(now),
        instantToDb(expiresAt),
      ).changes;
    });
    if (inserted === 0) throw new CiError("invalid", "replay");
    this.#logger?.info("ci.token_issued", {
      scope: grant.scope,
      repository: run.repository,
      environment: run.environment,
      runId: run.runId,
    });
    this.#audit(now, `${grant.scope}.token`, {
      scope: grant.scope,
      repository: run.repository,
      workflow: run.workflow,
      environment: run.environment,
      ref: run.ref,
      runId: run.runId,
      tokenId: id,
    });
    return {
      accessToken: `${PREFIX}.${id}.${secret}`,
      accessExpiresAt: expiresAt,
      scope: grant.scope,
    };
  }

  /** Checks the standard claims. Returns the token's `jti`. */
  #checkClaims(
    claims: Claims,
    config: CiOidcConfig,
    now: Temporal.Instant,
  ): string {
    const exp = seconds(claims["exp"]);
    const iat = seconds(claims["iat"]);
    const nbf = claims["nbf"] === undefined
      ? undefined
      : seconds(claims["nbf"]);
    const aud = claims["aud"];
    const audiences = typeof aud === "string"
      ? [aud]
      : Array.isArray(aud)
      ? aud.filter((a): a is string => typeof a === "string")
      : [];
    const jti = text(claims["jti"]);
    const ok = claims["iss"] === config.issuer &&
      audiences.includes(config.audience) &&
      exp !== undefined && iat !== undefined &&
      Temporal.Instant.compare(exp.add(SKEW), now) > 0 &&
      Temporal.Instant.compare(iat.subtract(SKEW), now) <= 0 &&
      Temporal.Instant.compare(exp, iat.add(MAX_OIDC_LIFETIME)) <= 0 &&
      (claims["nbf"] === undefined ||
        (nbf !== undefined &&
          Temporal.Instant.compare(nbf.subtract(SKEW), now) <= 0)) &&
      text(claims["sub"]) !== undefined && jti !== undefined &&
      text(claims["run_id"]) !== undefined;
    if (!ok) throw new CiError("invalid", "claims");
    return jti!;
  }

  /** The grant that the run's repository, workflow, environment and ref match. */
  #grantOf(claims: Claims, config: CiOidcConfig): CiGrant {
    const repository = text(claims["repository"]);
    const environment = text(claims["environment"]);
    const ref = text(claims["ref"]);
    const jobWorkflow = text(claims["job_workflow_ref"]);
    if (
      repository === undefined || environment === undefined ||
      ref === undefined || jobWorkflow === undefined
    ) {
      throw new CiError("invalid", "grant");
    }
    // `owner/repo/.github/workflows/file.yml@refs/heads/main`.
    const at = jobWorkflow.lastIndexOf("@");
    const workflowPath = at < 0 ? jobWorkflow : jobWorkflow.slice(0, at);
    const workflowRef = at < 0 ? "" : jobWorkflow.slice(at + 1);
    const grant = config.grants.find((g) =>
      g.repository === repository &&
      (g.repositoryId === undefined ||
        String(claims["repository_id"]) === g.repositoryId) &&
      g.environment === environment &&
      workflowPath === `${g.repository}/${g.workflow}` &&
      g.refs.some((r) => refMatches(r, ref)) &&
      g.refs.some((r) => refMatches(r, workflowRef))
    );
    if (grant === undefined) throw new CiError("invalid", "grant");
    return grant;
  }

  /** The run behind a bearer, or `null` for anything that is not a live credential. */
  async authenticate(token: string): Promise<CiPrincipal | null> {
    if (token.length > 200) return null;
    const parts = token.split(".");
    if (parts.length !== 3 || parts[0] !== PREFIX) return null;
    const [, id, secret] = parts as [string, string, string];
    if (!ID.test(id) || !SECRET.test(secret)) return null;
    const row = this.#db.prepare(
      `SELECT secret_hash, scope, repository, workflow, environment, ref,
              run_id, expires_at FROM ci_tokens WHERE id = ?`,
    ).get(id) as
      | {
        secret_hash: string;
        scope: CiScope;
        repository: string;
        workflow: string;
        environment: string;
        ref: string;
        run_id: string;
        expires_at: string;
      }
      | undefined;
    // Compare against a hash that no secret has, so a missing row takes as
    // long as a wrong secret.
    const same = constantTimeEqual(
      await hashSecret(secret),
      row?.secret_hash ?? NO_HASH,
    );
    if (row === undefined || !same) return null;
    if (
      Temporal.Instant.compare(
        instantFromDb(row.expires_at),
        this.#clock.now(),
      ) <= 0
    ) return null;
    return {
      kind: "ci",
      tokenId: id,
      scope: row.scope,
      repository: row.repository,
      workflow: row.workflow,
      environment: row.environment,
      ref: row.ref,
      runId: row.run_id,
    };
  }

  /** Writes one call of a CI run or an admin to `admin_audit` and the log. */
  record(call: CiCall): void {
    const { who } = call;
    const principal = who === null ? "none" : who.kind;
    this.#logger?.info("ci.call", {
      route: call.route,
      principal,
      scope: call.scope,
      outcome: call.outcome,
    });
    const base = {
      route: call.route,
      method: call.method,
      outcome: call.outcome,
      scope: call.scope,
      ...(call.code === undefined ? {} : { code: call.code }),
    };
    if (who?.kind === "ci") {
      this.#audit(this.#clock.now(), `${call.scope}.call`, {
        ...base,
        // What the credential holds, which is not the route's scope when the
        // call was refused.
        credentialScope: who.scope,
        repository: who.repository,
        workflow: who.workflow,
        environment: who.environment,
        ref: who.ref,
        runId: who.runId,
        tokenId: who.tokenId,
      });
    } else if (who?.kind === "admin") {
      const adminId = adminIdOf(this.#db, who.userId);
      // A user who is no admin has no `admin_users` row to name.
      if (adminId === null) return;
      this.#audit(this.#clock.now(), `${call.scope}.call`, base, adminId);
    }
  }

  #audit(
    at: Temporal.Instant,
    kind: string,
    details: Record<string, string | number | boolean>,
    adminId: string | null = null,
  ): void {
    this.#db.prepare(
      `INSERT INTO admin_audit (id, at, principal, admin_user_id, kind, details_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      newId("aud"),
      instantToDb(at),
      adminId === null ? "ci" : "admin",
      adminId,
      kind,
      JSON.stringify(details),
    );
  }
}
