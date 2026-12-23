import { LOG_LEVELS, type LogLevel } from "../../../server/src/config.ts";
import type { S3Config } from "../../../server/src/drivers/s3.ts";
import { z } from "zod";

export interface WorkerConfig {
  host: string;
  port: number;
  logLevel: LogLevel;
  /** Shared secret of the api's requests. */
  token: string;
  s3: S3Config;
  /** Scratch space. The jobs make their own directories in it. */
  workDir: string;
  /** Files processed at once. */
  concurrency: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(`Invalid configuration:\n${message}`);
    this.name = "ConfigError";
  }
}

const port = z.string().regex(/^\d+$/, "must be an integer").transform(Number)
  .pipe(z.number().int().min(1).max(65535));

const schema = z.object({
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: port.default(8080),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  MEDIA_WORKER_TOKEN: z.string().min(16, "needs at least 16 characters"),
  S3_ENDPOINT: z.url(),
  S3_BUCKET: z.string().min(1).default("media"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_CA_FILE: z.string().min(1).optional(),
  WORK_DIR: z.string().min(1).default("/tmp/media-worker"),
  CONCURRENCY: z.string().regex(/^\d+$/).transform(Number)
    .pipe(z.number().int().min(1).max(16)).default(1),
});

export function parseConfig(
  env: Record<string, string | undefined>,
  readFile: (path: string) => string = Deno.readTextFileSync,
): WorkerConfig {
  const input: Record<string, string> = {};
  for (const key of Object.keys(schema.shape)) {
    const value = env[key];
    if (value !== undefined && value !== "") input[key] = value;
  }
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) =>
        `  ${String(i.path[0] ?? "(env)")}: ${i.message}`
      ).join("\n"),
    );
  }
  const c = result.data;
  return {
    host: c.HOST,
    port: c.PORT,
    logLevel: c.LOG_LEVEL,
    token: c.MEDIA_WORKER_TOKEN,
    s3: {
      endpoint: c.S3_ENDPOINT.replace(/\/+$/, ""),
      bucket: c.S3_BUCKET,
      region: c.S3_REGION,
      accessKeyId: c.S3_ACCESS_KEY_ID,
      secretAccessKey: c.S3_SECRET_ACCESS_KEY,
      ...(c.S3_CA_FILE === undefined ? {} : { caCert: readFile(c.S3_CA_FILE) }),
    },
    workDir: c.WORK_DIR,
    concurrency: c.CONCURRENCY,
  };
}
