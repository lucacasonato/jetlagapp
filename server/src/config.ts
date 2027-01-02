import { z } from "zod";
import { CI_SCOPES, type CiScope, type Platform } from "@jetlag/api";
import { type BrevoConfig, parseSender } from "./drivers/mailer-brevo.ts";
import type { ApnsConfig } from "./drivers/push-apns.ts";
import type { FcmConfig } from "./drivers/push-fcm.ts";
import type { VapidConfig } from "./drivers/push-web.ts";
import { DEFAULT_SEND_GUARD, type SendGuardConfig } from "./auth/send-guard.ts";
import { NOMINATIM_URL } from "./maps/places.ts";

export const APP_ENVS = ["local", "test", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Allowed driver names per env var (05 §17.1). */
const DRIVERS = {
  IDP: ["dev", "real"],
  PUSH: ["local", "sandbox", "real"],
  MAIL: ["memory", "mailpit", "brevo"],
  CLOCK: ["system", "sim"],
  BLOB: ["memory", "fs", "s3"],
} as const;

export type DriverVar = keyof typeof DRIVERS;

/**
 * Drivers that only exist for local development and tests. They are refused
 * when `APP_ENV=production`. `BLOB=memory|fs` is on the list as well, because
 * production blobs live in S3.
 */
export const LOCAL_DRIVERS: Record<DriverVar, readonly string[]> = {
  IDP: ["dev"],
  PUSH: ["local"],
  MAIL: ["memory", "mailpit"],
  CLOCK: ["sim"],
  BLOB: ["memory", "fs"],
};

const DEFAULT_LOCAL_DRIVERS: Record<DriverVar, string> = {
  IDP: "dev",
  PUSH: "local",
  MAIL: "memory",
  CLOCK: "system",
  BLOB: "memory",
};

/** Client ids per platform that a provider's ID tokens may be issued for. */
export type ClientIds = Record<Platform, readonly string[]>;

export interface Config {
  appEnv: AppEnv;
  host: string;
  port: number;
  logLevel: LogLevel;
  drivers: {
    idp: (typeof DRIVERS.IDP)[number];
    push: (typeof DRIVERS.PUSH)[number];
    mail: (typeof DRIVERS.MAIL)[number];
    clock: (typeof DRIVERS.CLOCK)[number];
    blob: (typeof DRIVERS.BLOB)[number];
  };
  /**
   * Sign in with Apple and Google (05 §5.3). `aud` of an ID token must be one
   * of the ids of the platform the app says it runs on. Apple: the bundle id
   * (iOS) and the Services ID (web, Android). Google: the OAuth client ids,
   * with the web client id for Android's Credential Manager.
   */
  identity: {
    apple: ClientIds;
    google: ClientIds;
    /** The dev OIDC issuer. Trusted only with `APP_ENV=local|test` and `IDP=dev`. */
    devIssuerUrl: string;
    /**
     * Key of Sign in with Apple, for the refresh token exchange and the
     * revocation on deletion (05 §5.6). Unset: sign-in works, but no refresh
     * token is kept and none is revoked. The key is a secret.
     */
    appleSignIn?: { teamId: string; keyId: string; privateKey: string };
  };
  blobDir: string;
  /** Directory for `main.db` and `ephemeral.db` (the Railway volume in production). */
  dataDir: string;
  /** Serve HTTPS with these PEM files (local stack). Unset means plain HTTP. */
  tls?: { certFile: string; keyFile: string };
  /**
   * Proxies in front of the server that append to `X-Forwarded-For`. The
   * client address is that many entries from the right. 1 on Railway (its
   * edge), 0 locally, where nothing sits in front.
   */
  trustedProxyHops: number;
  /** SMTP sink for `MAIL=mailpit`. */
  smtp: { host: string; port: number };
  /** Header sender of outgoing mail. Unset: the driver's own default. */
  mailFrom?: string;
  /** Brevo settings for `MAIL=brevo`. The API key is a sealed variable. */
  brevo?: BrevoConfig;
  /**
   * The media bucket (05 §3.4). Unset: the media routes answer 503. Clients
   * use the same endpoint, so it must be reachable from the app.
   */
  s3?: {
    endpoint: string;
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    addressing: "path" | "virtual";
    /** PEM file of the CA behind the endpoint's certificate (local stack). */
    caFile?: string;
  };
  /**
   * The `maps` bucket (05 §10.2), where the map pipeline publishes map
   * versions and the geo engine and the publish step read them. Railway gives
   * each bucket its own credentials. Unset: `BLOB` stands in (local runs).
   */
  mapsS3?: {
    endpoint: string;
    bucket: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    addressing: "path" | "virtual";
  };
  /**
   * The `app-bundles` bucket (05 §1.5) that holds the signed web bundles.
   * Unset: the manifest answers 503 and the admin release routes do not exist.
   */
  bundles?: {
    s3: NonNullable<Config["s3"]>;
    /**
     * PEM public key the bundles are signed for. When set, a release is only
     * accepted if its signature verifies against it.
     */
    publicKey?: string;
  };
  /** The map-pipeline service (05 §10.6.1). Unset: map builds are off. */
  mapPipeline?: { url: string; token: string };
  /**
   * Where the border step's place search asks (02 §1.3): Nominatim's public
   * instance by default (`PLACE_SEARCH_URL`). The e2e suites point it at a
   * stub; `off` turns the search off (the route answers 503).
   */
  placeSearchUrl?: string;
  /**
   * Geofabrik's download server (`GEOFABRIK_URL`): its index picks a map's
   * region from the border at build time. Default: Geofabrik.
   */
  geofabrikUrl?: string;
  /**
   * The largest extract the map pipeline takes (`MAP_EXTRACT_CAP_MB`, the
   * pipeline's `MAX_EXTRACT_MB`), so the editor warns before a build.
   */
  mapExtractCapBytes: number;
  /**
   * The media-worker service (05 §3.4). Unset: uploads stay `uploaded` and
   * nothing is processed.
   */
  mediaWorker?: { url: string; token: string };
  /**
   * Push credentials (secrets) for `PUSH=sandbox|real`. A group is all set or
   * all unset (a partly set group is a config error). A platform without
   * credentials gets none: its pushes are skipped and the server logs a
   * warning at start.
   */
  push: {
    apns?: ApnsConfig;
    fcm?: FcmConfig;
    vapid?: VapidConfig;
  };
  /**
   * Email and passkey sign-in (05 §5). Local and test runs get development
   * values. Staging and production need `AUTH_SECRET`, `RP_ID` and
   * `WEB_ORIGINS`; without them `auth` is unset and the sign-in routes answer
   * 503.
   */
  auth?: AuthConfig;
  /** Credentials for device attestation on native email sends. Unset: none. */
  attestation?: AttestationConfig;
  /**
   * How CI runs prove themselves to the deploy gate and release routes
   * (SEC-07). Unset: no CI credential can be issued, and only interactive
   * admins reach those routes.
   */
  ciOidc?: CiOidcConfig;
  /**
   * Seconds Railway gives this process between SIGTERM and SIGKILL
   * (`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`). The drain has to finish inside.
   */
  drainSeconds: number;
  /** Players per room (03 §4.3). */
  maxRoomPlayers: number;
  /**
   * Keys for the unlock hashes (05 §6.4). Unset in staging and production:
   * the unlock routes answer 503. Local and test runs get a fixed dev key.
   */
  unlock?: UnlockPeppers;
  /** Deno reads `OTEL_DENO` itself. This only records whether it is on. */
  otelEnabled: boolean;
  /**
   * `E2E_RATE_LIMIT_BYPASS`: a request whose `X-E2E-Rate-Limit-Bypass` header
   * carries this token skips the route policy limits and the email send and
   * verify limits. The e2e harness sets it for the stack it starts, so specs
   * can sign in as often as they need without moving the sim clock. Refused
   * unless `APP_ENV=local` or `test`.
   */
  e2eRateLimitBypass?: string;
  /**
   * `E2E_LISTED_DECK_ORDER=1`: decks are not shuffled, the first card of the
   * room's deck is on top, so a browser suite knows what a draw shows. Refused
   * unless `APP_ENV=local` or `test`.
   */
  e2eListedDeckOrder?: boolean;
}

/** One workflow and environment that may hold one CI scope. */
export interface CiGrant {
  scope: CiScope;
  /** `owner/name`, as in the token's `repository` claim. */
  repository: string;
  /** The numeric `repository_id` claim, when set. Survives renames. */
  repositoryId?: string;
  /** Path of the workflow file, such as `.github/workflows/web-release.yml`. */
  workflow: string;
  /** The GitHub environment of the job (the `environment` claim). */
  environment: string;
  /** Allowed `ref` values. A trailing `*` matches a prefix. */
  refs: readonly string[];
}

export interface CiOidcConfig {
  issuer: string;
  jwksUri: string;
  /** The `aud` that the workflows request. */
  audience: string;
  grants: readonly CiGrant[];
}

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
export const GITHUB_OIDC_JWKS =
  "https://token.actions.githubusercontent.com/.well-known/jwks";

const zCiGrant = z.object({
  scope: z.enum(CI_SCOPES),
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  repositoryId: z.string().regex(/^\d+$/).optional(),
  workflow: z.string().regex(
    /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/,
  ),
  environment: z.string().min(1).max(100),
  refs: z.array(z.string().regex(/^refs\/(heads|tags)\/[^*]+\*?$/)).min(1),
}).strict();

/**
 * Local and test runs trust the dev issuer (`server/src/dev-issuer.ts`) with
 * these grants, so the deploy gate and the release tools run on the local
 * stack. They are never used elsewhere.
 */
export const DEV_CI_AUDIENCE = "jetlag-dev-ci";
export const DEV_CI_GRANTS: readonly CiGrant[] = [
  {
    scope: "deploy",
    repository: "dev/jetlag",
    workflow: ".github/workflows/staging-deploy-gate.yml",
    environment: "staging-deploy",
    refs: ["refs/heads/main"],
  },
  {
    scope: "release",
    repository: "dev/jetlag",
    workflow: ".github/workflows/web-release.yml",
    environment: "web-release",
    refs: ["refs/tags/web-v*"],
  },
];

function ciOidcConfig(
  parsed: z.infer<typeof envSchema>,
  issues: ConfigIssue[],
): CiOidcConfig | undefined {
  const local = parsed.APP_ENV === "local" || parsed.APP_ENV === "test";
  const devBase = parsed.DEV_IDP_URL.replace(/\/+$/, "");
  const dev = {
    issuer: `${devBase}/github`,
    jwksUri: `${devBase}/github/jwks`,
  };
  const given = {
    CI_OIDC_AUDIENCE: parsed.CI_OIDC_AUDIENCE,
    CI_OIDC_GRANTS: parsed.CI_OIDC_GRANTS,
  };
  if (
    given.CI_OIDC_AUDIENCE === undefined && given.CI_OIDC_GRANTS === undefined
  ) {
    return local
      ? { ...dev, audience: DEV_CI_AUDIENCE, grants: DEV_CI_GRANTS }
      : undefined;
  }
  for (const [variable, value] of Object.entries(given)) {
    if (value === undefined) {
      issues.push({
        code: "config.invalid",
        variable,
        message: "required when the other CI_OIDC_* variable is set",
      });
      return undefined;
    }
  }
  const bad = (message: string) => {
    issues.push({
      code: "config.invalid",
      variable: "CI_OIDC_GRANTS",
      message,
    });
    return undefined;
  };
  let json: unknown;
  try {
    json = JSON.parse(parsed.CI_OIDC_GRANTS!);
  } catch {
    return bad("must be a JSON array of grants");
  }
  const list = z.array(zCiGrant).min(1).safeParse(json);
  if (!list.success) {
    const issue = list.error.issues[0]!;
    return bad(
      `each grant needs scope (${
        CI_SCOPES.join("|")
      }), repository, workflow, environment and refs: ${
        issue.path.join(".")
      } ${issue.message}`,
    );
  }
  const grants = list.data.map((g): CiGrant => ({
    scope: g.scope,
    repository: g.repository,
    ...(g.repositoryId === undefined ? {} : { repositoryId: g.repositoryId }),
    workflow: g.workflow,
    environment: g.environment,
    refs: g.refs,
  }));
  // A workflow or an environment holds one scope, so that a deploy credential
  // can never come out of the release workflow or the other way round.
  for (const [i, a] of grants.entries()) {
    for (const b of grants.slice(i + 1)) {
      const sameEnvironment = a.environment === b.environment;
      const sameWorkflow = a.repository === b.repository &&
        a.workflow === b.workflow;
      if ((sameEnvironment || sameWorkflow) && a.scope !== b.scope) {
        return bad(
          `${
            sameEnvironment ? a.environment : a.workflow
          } is granted two scopes`,
        );
      }
    }
  }
  return local ? { ...dev, audience: parsed.CI_OIDC_AUDIENCE!, grants } : {
    issuer: GITHUB_OIDC_ISSUER,
    jwksUri: GITHUB_OIDC_JWKS,
    audience: parsed.CI_OIDC_AUDIENCE!,
    grants,
  };
}

export interface AuthConfig {
  /** Key of the HMACs behind email codes and rate-limit subjects. */
  secret: string;
  /** Apex domain that passkeys belong to. */
  rpId: string;
  rpName: string;
  /** Origins of the web app. Magic links, CSRF checks and passkeys use them. */
  webOrigins: readonly string[];
  /** More WebAuthn origins, such as `android:apk-key-hash:...`. */
  passkeyOrigins: readonly string[];
  /** Proof of work, challenge lifetime and the global send breaker (SEC-02). */
  sendGuard: SendGuardConfig;
}

/**
 * Credentials for App Attest and Play Integrity (SEC-02), given by the
 * product owner. Each half is optional. No verifier uses them yet.
 */
export interface AttestationConfig {
  /** `<team id>.<bundle id>` of the iOS app. */
  appleAppId?: string;
  /** Package name of the Android app. */
  googlePackage?: string;
  /** Service account JSON of the Google Cloud project with Play Integrity on. */
  googleCredentials?: string;
}

/** Values for `APP_ENV=local` and `test`. Never used elsewhere. */
export const DEV_AUTH: AuthConfig = {
  secret: "jetlag-local-development-secret-do-not-deploy",
  rpId: "localhost",
  rpName: "Jet Lag",
  webOrigins: [
    "https://localhost:5173",
    "http://localhost:5173",
    "https://localhost:4173",
    "http://localhost:4173",
  ],
  passkeyOrigins: [],
  // Low, so local runs and tests solve a proof in a few milliseconds.
  sendGuard: { ...DEFAULT_SEND_GUARD, powBits: 10 },
};

/** Secret keys by id. `current` signs new hashes, the others still verify. */
export interface UnlockPeppers {
  /** Key id to base64url key (at least 32 bytes). */
  keys: Record<string, string>;
  current: string;
}

/** Not a secret. Only local and test runs use it. */
const DEV_UNLOCK_PEPPERS: UnlockPeppers = {
  keys: { dev: "ZGV2LW9ubHktdW5sb2NrLXBlcHBlci1ub3Qtc2VjcmV0LTAwMDA" },
  current: "dev",
};

const PEPPER_KID = /^[A-Za-z0-9_-]{1,32}$/;
const PEPPER_KEY = /^[A-Za-z0-9_-]{43,}$/;

/** `kid:key,kid:key`. Returns the peppers or a message for the issue. */
function parsePeppers(
  list: string,
  current: string | undefined,
): UnlockPeppers | string {
  const keys: Record<string, string> = {};
  for (const entry of list.split(",")) {
    const [kid, key, ...rest] = entry.trim().split(":");
    if (
      kid === undefined || key === undefined || rest.length > 0 ||
      !PEPPER_KID.test(kid) || !PEPPER_KEY.test(key)
    ) {
      return "must be kid:key pairs, comma separated, with keys of at least 32 bytes in base64url";
    }
    if (Object.hasOwn(keys, kid)) return `duplicate key id ${kid}`;
    keys[kid] = key;
  }
  if (current === undefined) {
    return "UNLOCK_PEPPER_CURRENT is required when UNLOCK_PEPPERS is set";
  }
  if (!Object.hasOwn(keys, current)) {
    return "UNLOCK_PEPPER_CURRENT must be one of the key ids";
  }
  return { keys, current };
}

export type ConfigErrorCode =
  | "config.invalid"
  | "config.local_driver_in_production";

export interface ConfigIssue {
  code: ConfigErrorCode;
  /** Environment variable the issue is about. */
  variable: string;
  message: string;
}

export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  /** `config.local_driver_in_production` if any issue is one, else `config.invalid`. */
  get code(): ConfigErrorCode {
    return this.issues.some((i) =>
        i.code === "config.local_driver_in_production"
      )
      ? "config.local_driver_in_production"
      : "config.invalid";
  }

  constructor(issues: readonly ConfigIssue[]) {
    super(
      "Invalid configuration:\n" +
        issues.map((i) => `  [${i.code}] ${i.variable}: ${i.message}`).join(
          "\n",
        ),
    );
    this.name = "ConfigError";
    this.issues = issues;
  }
}

const driverVar = (name: DriverVar) => z.enum(DRIVERS[name]).optional();

/** A comma-separated list of client ids. */
const clientIds = z.string().min(1).transform((text) =>
  text.split(",").map((id) => id.trim()).filter((id) => id !== "")
).optional();

const intVar = (min: number, max: number) =>
  z.string().regex(/^\d+$/, "must be an integer").transform(Number)
    .pipe(z.number().int().min(min).max(max));

const envSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.string().regex(/^\d+$/, "must be an integer").transform(Number)
    .pipe(z.number().int().min(0).max(65535)).default(8443),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  IDP: driverVar("IDP"),
  PUSH: driverVar("PUSH"),
  MAIL: driverVar("MAIL"),
  CLOCK: driverVar("CLOCK"),
  BLOB: driverVar("BLOB"),
  DEV_IDP_URL: z.url().default("http://localhost:8444"),
  APPLE_CLIENT_IDS_WEB: clientIds,
  APPLE_CLIENT_IDS_IOS: clientIds,
  APPLE_CLIENT_IDS_ANDROID: clientIds,
  GOOGLE_CLIENT_IDS_WEB: clientIds,
  GOOGLE_CLIENT_IDS_IOS: clientIds,
  GOOGLE_CLIENT_IDS_ANDROID: clientIds,
  APPLE_TEAM_ID: z.string().min(1).optional(),
  APPLE_KEY_ID: z.string().min(1).optional(),
  APPLE_PRIVATE_KEY: z.string().min(1).optional(),
  BLOB_DIR: z.string().min(1).default(".local/blobs"),
  DATA_DIR: z.string().min(1).default(".local/data"),
  TLS_CERT_FILE: z.string().min(1).optional(),
  TLS_KEY_FILE: z.string().min(1).optional(),
  SMTP_HOST: z.string().min(1).default("localhost"),
  SMTP_PORT: z.string().regex(/^\d+$/, "must be an integer").transform(Number)
    .pipe(z.number().int().min(1).max(65535)).default(1025),
  MAIL_FROM: z.string().min(1).optional(),
  BREVO_API_KEY: z.string().min(16, "needs at least 16 characters")
    .regex(/^[\x21-\x7e]+$/, "must be printable ASCII without spaces")
    .optional(),
  S3_ENDPOINT: z.url().optional(),
  S3_BUCKET: z.string().min(1).default("media"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ADDRESSING: z.enum(["path", "virtual"]).default("path"),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_CA_FILE: z.string().min(1).optional(),
  MAPS_S3_ENDPOINT: z.url().optional(),
  MAPS_S3_BUCKET: z.string().min(1).default("maps"),
  MAPS_S3_REGION: z.string().min(1).default("us-east-1"),
  /** Railway Buckets are addressed by host name (`virtual`). */
  MAPS_S3_ADDRESSING: z.enum(["path", "virtual"]).default("path"),
  MAPS_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  MAPS_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  BUNDLES_S3_ENDPOINT: z.url().optional(),
  BUNDLES_S3_BUCKET: z.string().min(1).default("app-bundles"),
  /** Railway Buckets are addressed by host name (`virtual`). */
  BUNDLES_S3_ADDRESSING: z.enum(["path", "virtual"]).default("path"),
  BUNDLES_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  BUNDLES_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  LIVE_UPDATE_PUBLIC_KEY: z.string().min(1).optional(),
  MAP_PIPELINE_URL: z.url().optional(),
  MAP_PIPELINE_TOKEN: z.string().min(16, "needs at least 16 characters")
    .optional(),
  PLACE_SEARCH_URL: z.union([z.literal("off"), z.url()]).optional(),
  GEOFABRIK_URL: z.url().optional(),
  MAP_EXTRACT_CAP_MB: z.coerce.number().int().min(1).default(2_048),
  MEDIA_WORKER_URL: z.url().optional(),
  MEDIA_WORKER_TOKEN: z.string().min(16, "needs at least 16 characters")
    .optional(),
  APNS_KEY: z.string().min(1).optional(),
  APNS_KEY_ID: z.string().min(1).optional(),
  APNS_TEAM_ID: z.string().min(1).optional(),
  FCM_SERVICE_ACCOUNT: z.string().min(1).optional(),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).optional(),
  AUTH_SECRET: z.string().min(32, "needs at least 32 characters").optional(),
  RP_ID: z.string().min(1).optional(),
  RP_NAME: z.string().min(1).default("Jet Lag"),
  WEB_ORIGINS: z.string().min(1).optional(),
  PASSKEY_ORIGINS: z.string().min(1).optional(),
  EMAIL_POW_BITS: intVar(0, 28).optional(),
  EMAIL_POW_TTL_SECONDS: intVar(10, 600).optional(),
  EMAIL_BREAKER_MAX: intVar(1, 1_000_000).optional(),
  EMAIL_BREAKER_WINDOW_MINUTES: intVar(1, 24 * 60).optional(),
  EMAIL_BREAKER_COOLDOWN_MINUTES: intVar(1, 24 * 60).optional(),
  APP_ATTEST_APP_ID: z.string().min(1).optional(),
  PLAY_INTEGRITY_PACKAGE: z.string().min(1).optional(),
  PLAY_INTEGRITY_CREDENTIALS: z.string().min(1).optional(),
  TRUSTED_PROXY_HOPS: z.string().regex(/^\d+$/, "must be an integer")
    .transform(Number).pipe(z.number().int().min(0).max(10)).optional(),
  CI_OIDC_AUDIENCE: z.string().min(1).max(200).optional(),
  CI_OIDC_GRANTS: z.string().min(2).optional(),
  RAILWAY_DEPLOYMENT_DRAINING_SECONDS: z.string().regex(
    /^\d+$/,
    "must be an integer",
  ).transform(Number).pipe(z.number().int().min(1).max(3600)).default(30),
  UNLOCK_PEPPERS: z.string().min(1).optional(),
  E2E_RATE_LIMIT_BYPASS: z.string().min(32, "needs at least 32 characters")
    .optional(),
  E2E_LISTED_DECK_ORDER: z.enum(["1"]).optional(),
  UNLOCK_PEPPER_CURRENT: z.string().min(1).optional(),
  ROOM_MAX_PLAYERS: z.string().regex(/^\d+$/, "must be an integer")
    .transform(Number).pipe(z.number().int().min(2).max(50)).default(12),
  OTEL_DENO: z.string().optional(),
});

const serviceAccountSchema = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  token_uri: z.string().min(1).optional(),
});

/** Secrets in an env var often have their newlines written as `\n`. */
const unescapeNewlines = (text: string) => text.replaceAll("\\n", "\n");

/** Reads one credential group. All variables or none; otherwise an issue. */
function credentialGroup<T>(
  names: readonly string[],
  parsed: object,
  issues: ConfigIssue[],
  build: (value: Record<string, string>) => T | string,
): T | undefined {
  const values = parsed as Record<string, string | undefined>;
  const present = names.filter((n) => values[n] !== undefined);
  if (present.length === 0) return undefined;
  for (const name of names) {
    if (values[name] === undefined) {
      issues.push({
        code: "config.invalid",
        variable: name,
        message: `required when ${present[0]} is set`,
      });
      return undefined;
    }
  }
  const built = build(values as Record<string, string>);
  if (typeof built === "string") {
    issues.push({
      code: "config.invalid",
      variable: names[0]!,
      message: built,
    });
    return undefined;
  }
  return built;
}

/** `addr@host` or `Name <addr@host>`: one mailbox, no line breaks. */
const SENDER =
  /^(?:[^<>@,;:"\\\r\n]*<[^\s<>@,;:"()\\]+@[^\s<>@,;:"()\\]+>|[^\s<>@,;:"()\\]+@[^\s<>@,;:"()\\]+)$/;

const listOf = (text: string | undefined) =>
  (text ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");

/** The sign-in settings, the development ones, or none. */
function authConfig(
  parsed: {
    APP_ENV: AppEnv;
    AUTH_SECRET?: string | undefined;
    RP_ID?: string | undefined;
    RP_NAME: string;
    WEB_ORIGINS?: string | undefined;
    PASSKEY_ORIGINS?: string | undefined;
    EMAIL_POW_BITS?: number | undefined;
    EMAIL_POW_TTL_SECONDS?: number | undefined;
    EMAIL_BREAKER_MAX?: number | undefined;
    EMAIL_BREAKER_WINDOW_MINUTES?: number | undefined;
    EMAIL_BREAKER_COOLDOWN_MINUTES?: number | undefined;
  },
  issues: ConfigIssue[],
): AuthConfig | undefined {
  const local = parsed.APP_ENV === "local" || parsed.APP_ENV === "test";
  const base = local ? DEV_AUTH.sendGuard : DEFAULT_SEND_GUARD;
  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
  const sendGuard: SendGuardConfig = {
    powBits: parsed.EMAIL_POW_BITS ?? base.powBits,
    challengeTtl: parsed.EMAIL_POW_TTL_SECONDS === undefined
      ? base.challengeTtl
      : Temporal.Duration.from({ seconds: parsed.EMAIL_POW_TTL_SECONDS }),
    breaker: {
      max: parsed.EMAIL_BREAKER_MAX ?? base.breaker.max,
      window: parsed.EMAIL_BREAKER_WINDOW_MINUTES === undefined
        ? base.breaker.window
        : minutes(parsed.EMAIL_BREAKER_WINDOW_MINUTES),
      cooldown: parsed.EMAIL_BREAKER_COOLDOWN_MINUTES === undefined
        ? base.breaker.cooldown
        : minutes(parsed.EMAIL_BREAKER_COOLDOWN_MINUTES),
    },
  };
  const given = {
    AUTH_SECRET: parsed.AUTH_SECRET,
    RP_ID: parsed.RP_ID,
    WEB_ORIGINS: parsed.WEB_ORIGINS,
  };
  const present = Object.entries(given).filter(([, v]) => v !== undefined);
  if (present.length === 0) {
    return local ? { ...DEV_AUTH, sendGuard } : undefined;
  }
  if (present.length < 3 && !local) {
    for (const [variable, value] of Object.entries(given)) {
      if (value === undefined) {
        issues.push({
          code: "config.invalid",
          variable,
          message: `required when ${present[0]![0]} is set`,
        });
      }
    }
    return undefined;
  }
  const webOrigins = parsed.WEB_ORIGINS === undefined
    ? [...DEV_AUTH.webOrigins]
    : listOf(parsed.WEB_ORIGINS);
  for (const origin of webOrigins) {
    if (!URL.canParse(origin) || new URL(origin).origin !== origin) {
      issues.push({
        code: "config.invalid",
        variable: "WEB_ORIGINS",
        message: "must be a comma-separated list of origins, no path",
      });
      return undefined;
    }
  }
  return {
    secret: parsed.AUTH_SECRET ?? DEV_AUTH.secret,
    rpId: parsed.RP_ID ?? DEV_AUTH.rpId,
    rpName: parsed.RP_NAME,
    webOrigins,
    passkeyOrigins: listOf(parsed.PASSKEY_ORIGINS),
    sendGuard,
  };
}

/** Parses and validates the environment. Throws a `ConfigError` listing every problem. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  // Empty strings count as unset.
  const input: Record<string, string> = {};
  for (const key of Object.keys(envSchema.shape)) {
    const value = env[key];
    if (value !== undefined && value !== "") input[key] = value;
  }

  const result = envSchema.safeParse(input);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((issue) => ({
      code: "config.invalid" as const,
      variable: String(issue.path[0] ?? "(env)"),
      message: issue.message,
    })));
  }
  const parsed = result.data;
  const production = parsed.APP_ENV === "production";
  const issues: ConfigIssue[] = [];

  const drivers = {} as Record<DriverVar, string>;
  for (const name of Object.keys(DRIVERS) as DriverVar[]) {
    let value: string | undefined = parsed[name];
    if (value === undefined) {
      // Only local and test runs fall back to local drivers. The clock
      // always defaults to the system clock.
      if (
        name === "CLOCK" || parsed.APP_ENV === "local" ||
        parsed.APP_ENV === "test"
      ) {
        value = DEFAULT_LOCAL_DRIVERS[name];
      } else {
        issues.push({
          code: "config.invalid",
          variable: name,
          message: `required when APP_ENV=${parsed.APP_ENV}`,
        });
        continue;
      }
    }
    if (production && LOCAL_DRIVERS[name].includes(value)) {
      issues.push({
        code: "config.local_driver_in_production",
        variable: name,
        message:
          `${name}=${value} is a local driver and is refused when APP_ENV=production`,
      });
    }
    drivers[name] = value;
  }
  if (
    (parsed.TLS_CERT_FILE === undefined) !== (parsed.TLS_KEY_FILE === undefined)
  ) {
    issues.push({
      code: "config.invalid",
      variable: parsed.TLS_CERT_FILE === undefined
        ? "TLS_CERT_FILE"
        : "TLS_KEY_FILE",
      message: "TLS_CERT_FILE and TLS_KEY_FILE must be set together",
    });
  }
  if (
    (parsed.MAP_PIPELINE_URL === undefined) !==
      (parsed.MAP_PIPELINE_TOKEN === undefined)
  ) {
    issues.push({
      code: "config.invalid",
      variable: parsed.MAP_PIPELINE_URL === undefined
        ? "MAP_PIPELINE_URL"
        : "MAP_PIPELINE_TOKEN",
      message: "MAP_PIPELINE_URL and MAP_PIPELINE_TOKEN must be set together",
    });
  }
  if (
    (parsed.MEDIA_WORKER_URL === undefined) !==
      (parsed.MEDIA_WORKER_TOKEN === undefined)
  ) {
    issues.push({
      code: "config.invalid",
      variable: parsed.MEDIA_WORKER_URL === undefined
        ? "MEDIA_WORKER_URL"
        : "MEDIA_WORKER_TOKEN",
      message: "MEDIA_WORKER_URL and MEDIA_WORKER_TOKEN must be set together",
    });
  }
  let brevo: BrevoConfig | undefined;
  if (drivers.MAIL === "brevo") {
    for (const variable of ["BREVO_API_KEY", "MAIL_FROM"] as const) {
      if (parsed[variable] === undefined) {
        issues.push({
          code: "config.invalid",
          variable,
          message: "required when MAIL=brevo",
        });
      }
    }
    if (
      parsed.MAIL_FROM !== undefined &&
      (!SENDER.test(parsed.MAIL_FROM) ||
        parseSender(parsed.MAIL_FROM) === undefined)
    ) {
      issues.push({
        code: "config.invalid",
        variable: "MAIL_FROM",
        message:
          "must be an address or Name <address>, name up to 70 characters",
      });
    } else if (
      parsed.BREVO_API_KEY !== undefined &&
      parsed.MAIL_FROM !== undefined
    ) {
      brevo = {
        apiKey: parsed.BREVO_API_KEY,
        from: parsed.MAIL_FROM,
      };
    }
  }
  const s3 = credentialGroup(
    ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
    parsed,
    issues,
    (v): NonNullable<Config["s3"]> => ({
      endpoint: v.S3_ENDPOINT!.replace(/\/+$/, ""),
      bucket: parsed.S3_BUCKET,
      region: parsed.S3_REGION,
      accessKeyId: v.S3_ACCESS_KEY_ID!,
      secretAccessKey: v.S3_SECRET_ACCESS_KEY!,
      addressing: parsed.S3_ADDRESSING,
      ...(parsed.S3_CA_FILE === undefined ? {} : { caFile: parsed.S3_CA_FILE }),
    }),
  );
  // A partly set group gets its issue from `credentialGroup`.
  if (
    drivers.BLOB === "s3" && parsed.S3_ENDPOINT === undefined &&
    parsed.S3_ACCESS_KEY_ID === undefined &&
    parsed.S3_SECRET_ACCESS_KEY === undefined
  ) {
    for (
      const variable of [
        "S3_ENDPOINT",
        "S3_ACCESS_KEY_ID",
        "S3_SECRET_ACCESS_KEY",
      ]
    ) {
      issues.push({
        code: "config.invalid",
        variable,
        message: "required when BLOB=s3",
      });
    }
  }
  const mapsS3 = credentialGroup(
    ["MAPS_S3_ENDPOINT", "MAPS_S3_ACCESS_KEY_ID", "MAPS_S3_SECRET_ACCESS_KEY"],
    parsed,
    issues,
    (v): NonNullable<Config["mapsS3"]> => ({
      endpoint: v.MAPS_S3_ENDPOINT!.replace(/\/+$/, ""),
      bucket: parsed.MAPS_S3_BUCKET,
      region: parsed.MAPS_S3_REGION,
      accessKeyId: v.MAPS_S3_ACCESS_KEY_ID!,
      secretAccessKey: v.MAPS_S3_SECRET_ACCESS_KEY!,
      addressing: parsed.MAPS_S3_ADDRESSING,
    }),
  );
  const bundlesS3 = credentialGroup(
    [
      "BUNDLES_S3_ENDPOINT",
      "BUNDLES_S3_ACCESS_KEY_ID",
      "BUNDLES_S3_SECRET_ACCESS_KEY",
    ],
    parsed,
    issues,
    (v): NonNullable<Config["s3"]> => ({
      endpoint: v.BUNDLES_S3_ENDPOINT!.replace(/\/+$/, ""),
      bucket: parsed.BUNDLES_S3_BUCKET,
      region: parsed.S3_REGION,
      addressing: parsed.BUNDLES_S3_ADDRESSING,
      accessKeyId: v.BUNDLES_S3_ACCESS_KEY_ID!,
      secretAccessKey: v.BUNDLES_S3_SECRET_ACCESS_KEY!,
      ...(parsed.S3_CA_FILE === undefined ? {} : { caFile: parsed.S3_CA_FILE }),
    }),
  );
  if (parsed.LIVE_UPDATE_PUBLIC_KEY !== undefined && bundlesS3 === undefined) {
    issues.push({
      code: "config.invalid",
      variable: "LIVE_UPDATE_PUBLIC_KEY",
      message: "needs the BUNDLES_S3_* variables",
    });
  }
  const push: Config["push"] = {};
  const apns = credentialGroup(
    ["APNS_KEY", "APNS_KEY_ID", "APNS_TEAM_ID"],
    parsed,
    issues,
    (v): ApnsConfig => ({
      keyPem: unescapeNewlines(v.APNS_KEY!),
      keyId: v.APNS_KEY_ID!,
      teamId: v.APNS_TEAM_ID!,
    }),
  );
  if (apns) push.apns = apns;
  const appleSignIn = credentialGroup(
    ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"],
    parsed,
    issues,
    (v): NonNullable<Config["identity"]["appleSignIn"]> => ({
      teamId: v.APPLE_TEAM_ID!,
      keyId: v.APPLE_KEY_ID!,
      privateKey: unescapeNewlines(v.APPLE_PRIVATE_KEY!),
    }),
  );
  const fcm = credentialGroup(
    ["FCM_SERVICE_ACCOUNT"],
    parsed,
    issues,
    (v): FcmConfig | string => {
      let json: unknown;
      try {
        json = JSON.parse(v.FCM_SERVICE_ACCOUNT!);
      } catch {
        return "must be the service account JSON";
      }
      const account = serviceAccountSchema.safeParse(json);
      if (!account.success) {
        return "must be a service account with project_id, client_email and private_key";
      }
      return {
        projectId: account.data.project_id,
        clientEmail: account.data.client_email,
        privateKeyPem: account.data.private_key,
        ...(account.data.token_uri === undefined
          ? {}
          : { tokenUri: account.data.token_uri }),
      };
    },
  );
  if (fcm) push.fcm = fcm;
  const vapid = credentialGroup(
    ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
    parsed,
    issues,
    (v): VapidConfig | string =>
      /^(mailto:|https:)/.test(v.VAPID_SUBJECT!)
        ? {
          publicKey: v.VAPID_PUBLIC_KEY!,
          privateKey: v.VAPID_PRIVATE_KEY!,
          subject: v.VAPID_SUBJECT!,
        }
        : "VAPID_SUBJECT must start with mailto: or https:",
  );
  if (vapid) push.vapid = vapid;
  const auth = authConfig(parsed, issues);
  const attestation: AttestationConfig = {
    ...(parsed.APP_ATTEST_APP_ID !== undefined &&
      { appleAppId: parsed.APP_ATTEST_APP_ID }),
    ...(parsed.PLAY_INTEGRITY_PACKAGE !== undefined &&
      { googlePackage: parsed.PLAY_INTEGRITY_PACKAGE }),
    ...(parsed.PLAY_INTEGRITY_CREDENTIALS !== undefined &&
      { googleCredentials: parsed.PLAY_INTEGRITY_CREDENTIALS }),
  };
  const ciOidc = ciOidcConfig(parsed, issues);
  let unlock: UnlockPeppers | undefined;
  if (parsed.UNLOCK_PEPPERS !== undefined) {
    const peppers = parsePeppers(
      parsed.UNLOCK_PEPPERS,
      parsed.UNLOCK_PEPPER_CURRENT,
    );
    if (typeof peppers === "string") {
      issues.push({
        code: "config.invalid",
        variable: "UNLOCK_PEPPERS",
        message: peppers,
      });
    } else {
      unlock = peppers;
    }
  } else if (parsed.APP_ENV === "local" || parsed.APP_ENV === "test") {
    unlock = DEV_UNLOCK_PEPPERS;
  }
  if (
    parsed.E2E_RATE_LIMIT_BYPASS !== undefined &&
    parsed.APP_ENV !== "local" && parsed.APP_ENV !== "test"
  ) {
    issues.push({
      code: "config.invalid",
      variable: "E2E_RATE_LIMIT_BYPASS",
      message: `is refused when APP_ENV=${parsed.APP_ENV}`,
    });
  }
  if (
    parsed.E2E_LISTED_DECK_ORDER !== undefined &&
    parsed.APP_ENV !== "local" && parsed.APP_ENV !== "test"
  ) {
    issues.push({
      code: "config.invalid",
      variable: "E2E_LISTED_DECK_ORDER",
      message: `is refused when APP_ENV=${parsed.APP_ENV}`,
    });
  }
  if (issues.length > 0) throw new ConfigError(issues);

  return {
    appEnv: parsed.APP_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    drivers: {
      idp: drivers.IDP as Config["drivers"]["idp"],
      push: drivers.PUSH as Config["drivers"]["push"],
      mail: drivers.MAIL as Config["drivers"]["mail"],
      clock: drivers.CLOCK as Config["drivers"]["clock"],
      blob: drivers.BLOB as Config["drivers"]["blob"],
    },
    identity: {
      apple: {
        web: parsed.APPLE_CLIENT_IDS_WEB ?? [],
        ios: parsed.APPLE_CLIENT_IDS_IOS ?? [],
        android: parsed.APPLE_CLIENT_IDS_ANDROID ?? [],
      },
      google: {
        web: parsed.GOOGLE_CLIENT_IDS_WEB ?? [],
        ios: parsed.GOOGLE_CLIENT_IDS_IOS ?? [],
        android: parsed.GOOGLE_CLIENT_IDS_ANDROID ?? [],
      },
      devIssuerUrl: parsed.DEV_IDP_URL.replace(/\/+$/, ""),
      ...(appleSignIn && { appleSignIn }),
    },
    blobDir: parsed.BLOB_DIR,
    dataDir: parsed.DATA_DIR,
    tls: parsed.TLS_CERT_FILE !== undefined && parsed.TLS_KEY_FILE !== undefined
      ? { certFile: parsed.TLS_CERT_FILE, keyFile: parsed.TLS_KEY_FILE }
      : undefined,
    trustedProxyHops: parsed.TRUSTED_PROXY_HOPS ??
      (parsed.APP_ENV === "local" || parsed.APP_ENV === "test" ? 0 : 1),
    smtp: { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT },
    ...(parsed.MAIL_FROM !== undefined && { mailFrom: parsed.MAIL_FROM }),
    ...(brevo && { brevo }),
    mapPipeline: parsed.MAP_PIPELINE_URL !== undefined &&
        parsed.MAP_PIPELINE_TOKEN !== undefined
      ? {
        url: parsed.MAP_PIPELINE_URL.replace(/\/+$/, ""),
        token: parsed.MAP_PIPELINE_TOKEN,
      }
      : undefined,
    ...(parsed.PLACE_SEARCH_URL !== "off" && {
      placeSearchUrl: (parsed.PLACE_SEARCH_URL ?? NOMINATIM_URL).replace(
        /\/+$/,
        "",
      ),
    }),
    ...(parsed.GEOFABRIK_URL !== undefined && {
      geofabrikUrl: parsed.GEOFABRIK_URL.replace(/\/+$/, ""),
    }),
    mapExtractCapBytes: parsed.MAP_EXTRACT_CAP_MB * 1024 * 1024,
    mediaWorker: parsed.MEDIA_WORKER_URL !== undefined &&
        parsed.MEDIA_WORKER_TOKEN !== undefined
      ? {
        url: parsed.MEDIA_WORKER_URL.replace(/\/+$/, ""),
        token: parsed.MEDIA_WORKER_TOKEN,
      }
      : undefined,
    ...(s3 && { s3 }),
    ...(mapsS3 && { mapsS3 }),
    ...(bundlesS3 && {
      bundles: {
        s3: bundlesS3,
        ...(parsed.LIVE_UPDATE_PUBLIC_KEY !== undefined && {
          publicKey: unescapeNewlines(parsed.LIVE_UPDATE_PUBLIC_KEY),
        }),
      },
    }),
    ...(ciOidc && { ciOidc }),
    drainSeconds: parsed.RAILWAY_DEPLOYMENT_DRAINING_SECONDS,
    maxRoomPlayers: parsed.ROOM_MAX_PLAYERS,
    push,
    ...(auth && { auth }),
    ...(Object.keys(attestation).length > 0 && { attestation }),
    ...(unlock && { unlock }),
    otelEnabled: parsed.OTEL_DENO === "true",
    ...(parsed.E2E_RATE_LIMIT_BYPASS !== undefined && {
      e2eRateLimitBypass: parsed.E2E_RATE_LIMIT_BYPASS,
    }),
    ...(parsed.E2E_LISTED_DECK_ORDER !== undefined && {
      e2eListedDeckOrder: true,
    }),
  };
}
