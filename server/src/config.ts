import { z } from "zod";

export const APP_ENVS = ["local", "test", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Allowed driver names per env var (05 §17.1). */
const DRIVERS = {
  IDP: ["dev", "real"],
  PUSH: ["local", "sandbox", "real"],
  MAIL: ["memory", "mailpit", "provider"],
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
  blobDir: string;
  /** Directory for `main.db` and `ephemeral.db` (the Railway volume in production). */
  dataDir: string;
  /** Serve HTTPS with these PEM files (local stack). Unset means plain HTTP. */
  tls?: { certFile: string; keyFile: string };
  /** SMTP sink for `MAIL=mailpit`. */
  smtp: { host: string; port: number };
  /** The map-pipeline service (05 §10.6.1). Unset: map builds are off. */
  mapPipeline?: { url: string; token: string };
  /** Deno reads `OTEL_DENO` itself. This only records whether it is on. */
  otelEnabled: boolean;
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
  BLOB_DIR: z.string().min(1).default(".local/blobs"),
  DATA_DIR: z.string().min(1).default(".local/data"),
  TLS_CERT_FILE: z.string().min(1).optional(),
  TLS_KEY_FILE: z.string().min(1).optional(),
  SMTP_HOST: z.string().min(1).default("localhost"),
  SMTP_PORT: z.string().regex(/^\d+$/, "must be an integer").transform(Number)
    .pipe(z.number().int().min(1).max(65535)).default(1025),
  MAP_PIPELINE_URL: z.url().optional(),
  MAP_PIPELINE_TOKEN: z.string().min(16, "needs at least 16 characters")
    .optional(),
  OTEL_DENO: z.string().optional(),
});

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
    blobDir: parsed.BLOB_DIR,
    dataDir: parsed.DATA_DIR,
    tls: parsed.TLS_CERT_FILE !== undefined && parsed.TLS_KEY_FILE !== undefined
      ? { certFile: parsed.TLS_CERT_FILE, keyFile: parsed.TLS_KEY_FILE }
      : undefined,
    smtp: { host: parsed.SMTP_HOST, port: parsed.SMTP_PORT },
    mapPipeline: parsed.MAP_PIPELINE_URL !== undefined &&
        parsed.MAP_PIPELINE_TOKEN !== undefined
      ? {
        url: parsed.MAP_PIPELINE_URL.replace(/\/+$/, ""),
        token: parsed.MAP_PIPELINE_TOKEN,
      }
      : undefined,
    otelEnabled: parsed.OTEL_DENO === "true",
  };
}
