import { z } from "zod";

/** Version of the build output. Bump it whenever the same inputs would give different artifacts. */
export const PIPELINE_VERSION = "1";
/** Version of the geo algorithms that feed the artifacts (none yet). */
export const GEO_ALGO_VERSION = "0";

export interface RunnerConfig {
  host: string;
  port: number;
  /** Shared secret of the api -> pipeline requests. */
  token: string;
  s3: {
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucket: string;
  };
  /** Scratch space for builds. */
  workDir: string;
  /** Base URL (or directory) of the Geofabrik layout: `{base}/{region}/{name}-{yymmdd}.osm.pbf`. */
  geofabrikBase: string;
  /** Base URL (or directory) of the Protomaps builds: `{base}/{build}.pmtiles`. */
  basemapBase: string;
  /** Map size cap for v1 (PLAN Q5 is not decided; these are placeholders). */
  limits: {
    maxBboxAreaKm2: number;
    maxExtractBytes: number;
  };
  /** Builds that run at the same time. */
  concurrency: number;
}

const int = z.string().regex(/^\d+$/).transform(Number);

const envSchema = z.object({
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: int.pipe(z.number().int().min(0).max(65535)).default(8090),
  PIPELINE_TOKEN: z.string().min(16, "needs at least 16 characters"),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1).default("maps"),
  WORK_DIR: z.string().min(1).default("/work"),
  GEOFABRIK_BASE: z.string().min(1).default("https://download.geofabrik.de"),
  BASEMAP_BASE: z.string().min(1).default("https://build.protomaps.com"),
  MAX_BBOX_AREA_KM2: int.default(60_000),
  MAX_EXTRACT_MB: int.default(2_048),
  CONCURRENCY: int.pipe(z.number().int().min(1).max(8)).default(1),
});

export class ConfigError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n  ${issues.join("\n  ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export function parseConfig(
  env: Record<string, string | undefined>,
): RunnerConfig {
  const input: Record<string, string> = {};
  for (const key of Object.keys(envSchema.shape)) {
    const value = env[key];
    if (value !== undefined && value !== "") input[key] = value;
  }
  const result = envSchema.safeParse(input);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`),
    );
  }
  const e = result.data;
  return {
    host: e.HOST,
    port: e.PORT,
    token: e.PIPELINE_TOKEN,
    s3: {
      endpoint: e.S3_ENDPOINT.replace(/\/+$/, ""),
      region: e.S3_REGION,
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
      bucket: e.S3_BUCKET,
    },
    workDir: e.WORK_DIR.replace(/\/+$/, ""),
    geofabrikBase: e.GEOFABRIK_BASE.replace(/\/+$/, ""),
    basemapBase: e.BASEMAP_BASE.replace(/\/+$/, ""),
    limits: {
      maxBboxAreaKm2: e.MAX_BBOX_AREA_KM2,
      maxExtractBytes: e.MAX_EXTRACT_MB * 1024 * 1024,
    },
    concurrency: e.CONCURRENCY,
  };
}
