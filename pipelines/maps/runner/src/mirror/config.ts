// Settings of `maps-pipeline osm-update` (the `osm-mirror` cron service).
import { z } from "zod";
import type { RunnerConfig } from "../config.ts";
import { DEFAULT_PLANET_BASE } from "./planet.ts";
import type { MirrorOptions } from "./update.ts";

export const DEFAULT_REPLICATION_BASE =
  "https://planet.openstreetmap.org/replication/day";

const int = z.string().regex(/^\d+$/).transform(Number);

const envSchema = z.object({
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(1).default("maps"),
  STORE_DIR: z.string().min(1).optional(),
  /** The volume's directory for the planet (about 2.5x its size free). */
  OSM_DIR: z.string().min(1).default("/data/osm"),
  OSM_PLANET_BASE: z.string().min(1).default(DEFAULT_PLANET_BASE),
  OSM_REPLICATION_URL: z.string().min(1).default(DEFAULT_REPLICATION_BASE),
  OSM_PIECE_MAX_MB: int.pipe(z.number().int().min(1)).default(128),
  /** Boxes per `osmium extract` pass: about 4 GB of memory each. */
  OSM_CUT_BOXES_PER_PASS: int.pipe(z.number().int().min(1).max(4)).default(4),
  OSM_PIECE_MAX_ZOOM: int.pipe(z.number().int().min(0).max(14)).default(10),
  OSM_KEEP_VERSIONS: int.pipe(z.number().int().min(1)).default(2),
  OSM_DIFFS_PER_APPLY: int.pipe(z.number().int().min(1).max(31)).default(7),
  OSM_UPLOAD_PLANET: z.enum(["0", "1"]).default("1"),
}).superRefine((env, ctx) => {
  if (env.STORE_DIR !== undefined) return;
  for (
    const key of [
      "S3_ENDPOINT",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ] as const
  ) {
    if (env[key] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: "required unless STORE_DIR is set",
      });
    }
  }
});

export interface MirrorConfig {
  s3: RunnerConfig["s3"];
  storeDir: string | undefined;
  options: MirrorOptions;
}

export function parseMirrorConfig(
  env: Record<string, string | undefined>,
): MirrorConfig {
  const input: Record<string, string> = {};
  for (const key of Object.keys(envSchema.def.shape)) {
    const value = env[key];
    if (value !== undefined && value !== "") input[key] = value;
  }
  const result = envSchema.safeParse(input);
  if (!result.success) {
    throw new Error(
      `Invalid configuration:\n  ${
        result.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`)
          .join("\n  ")
      }`,
    );
  }
  const e = result.data;
  return {
    s3: e.S3_ENDPOINT === undefined || e.STORE_DIR !== undefined ? undefined : {
      endpoint: e.S3_ENDPOINT.replace(/\/+$/, ""),
      region: e.S3_REGION,
      accessKeyId: e.S3_ACCESS_KEY_ID!,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
      bucket: e.S3_BUCKET,
    },
    storeDir: e.STORE_DIR,
    options: {
      dir: e.OSM_DIR,
      planetBase: e.OSM_PLANET_BASE.replace(/\/+$/, ""),
      replicationBase: e.OSM_REPLICATION_URL.replace(/\/+$/, ""),
      maxPieceBytes: e.OSM_PIECE_MAX_MB * 1024 * 1024,
      maxZoom: e.OSM_PIECE_MAX_ZOOM,
      boxesPerPass: e.OSM_CUT_BOXES_PER_PASS,
      keep: e.OSM_KEEP_VERSIONS,
      batch: e.OSM_DIFFS_PER_APPLY,
      uploadPlanet: e.OSM_UPLOAD_PLANET === "1",
    },
  };
}
