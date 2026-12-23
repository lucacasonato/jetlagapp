/** Environment of the off-Railway copy (05 §3.1 layer 3). */

export interface OffsiteConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
  /** Path of a PEM CA for a private endpoint (local stack only). */
  caFile?: string;
  /** Key prefix with trailing slash. */
  prefix: string;
  /** age recipients (`age1...`). Public keys, safe to keep in plain variables. */
  recipients: string[];
  retentionDays: number;
}

export type OffsiteSetting =
  | { configured: true; config: OffsiteConfig }
  | { configured: false };

const REQUIRED = [
  "OFFSITE_S3_ENDPOINT",
  "OFFSITE_S3_BUCKET",
  "OFFSITE_S3_REGION",
  "OFFSITE_S3_ACCESS_KEY_ID",
  "OFFSITE_S3_SECRET_ACCESS_KEY",
  "OFFSITE_AGE_RECIPIENTS",
] as const;

/**
 * Reads the off-site target. No variable set means "not configured" (the
 * provider isn't chosen yet, PLAN open question 21). A partial set is an error
 * that names what is missing, so a typo can't silently skip a backup.
 */
export function parseOffsiteConfig(
  env: Record<string, string | undefined>,
): OffsiteSetting {
  const value = (name: string) => env[name]?.trim() || undefined;
  const present = REQUIRED.filter((name) => value(name) !== undefined);
  if (present.length === 0) return { configured: false };
  const missing = REQUIRED.filter((name) => value(name) === undefined);
  if (missing.length > 0) {
    throw new Error(
      `Off-site backup is half configured. Missing: ${missing.join(", ")}`,
    );
  }

  const recipients = value("OFFSITE_AGE_RECIPIENTS")!.split(",").map((r) =>
    r.trim()
  ).filter(Boolean);
  for (const recipient of recipients) {
    if (!recipient.startsWith("age1")) {
      throw new Error("OFFSITE_AGE_RECIPIENTS: expected age1... public keys");
    }
  }
  const retentionDays = Number(value("OFFSITE_RETENTION_DAYS") ?? "30");
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error("OFFSITE_RETENTION_DAYS: expected a positive integer");
  }
  let prefix = value("OFFSITE_S3_PREFIX") ??
    `${value("APP_ENV") ?? "unknown"}/`;
  if (!prefix.endsWith("/")) prefix += "/";

  return {
    configured: true,
    config: {
      endpoint: value("OFFSITE_S3_ENDPOINT")!,
      bucket: value("OFFSITE_S3_BUCKET")!,
      region: value("OFFSITE_S3_REGION")!,
      accessKeyId: value("OFFSITE_S3_ACCESS_KEY_ID")!,
      secretAccessKey: value("OFFSITE_S3_SECRET_ACCESS_KEY")!,
      pathStyle: value("OFFSITE_S3_PATH_STYLE") !== "false",
      caFile: value("OFFSITE_S3_CA_FILE"),
      prefix,
      recipients,
      retentionDays,
    },
  };
}
