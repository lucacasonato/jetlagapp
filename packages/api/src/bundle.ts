// The live-update manifest (05 §1.5): `GET /v1/app/bundle` answers with the
// newest signed web bundle that this shell may run, or 204.
import { z } from "zod";

/** The channels a bundle can be released to (05 §1.5). */
export const BUNDLE_CHANNELS = ["production", "beta", "internal"] as const;
export type BundleChannel = (typeof BUNDLE_CHANNELS)[number];

/** `[A-Za-z0-9._-]{1,64}`: also the key of the source maps (05 §9.4). */
export const BUNDLE_ID = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * The API level this server build speaks. A bundle's `minServerApi` must not
 * be higher, so a bundle for a newer API is not offered before the server is
 * deployed. Bump it with breaking client-facing API changes.
 */
export const SERVER_API_VERSION = 1;

/** What a bundle needs from the native shell it runs in. */
export const zRequiresNative = z.object({
  /** The bridge major the bundle was built against. It must match exactly. */
  bridgeMajor: z.int().min(0),
  /** The shell's bridge minor has to be at least this. */
  minBridgeMinor: z.int().min(0),
  /** The shell's `nativeBuild` has to be at least this. */
  minBuild: z.int().min(0),
});
export type RequiresNative = z.infer<typeof zRequiresNative>;

/**
 * The query of the manifest request. The shell is described by its bridge
 * hello: `native` is `nativeBuild`, `bridge` is `major.minor`. `exclude` lists
 * the bundles this install rolled back from. `current` is the bundle that
 * runs now; the shell asks once per start, so the api counts these requests
 * as the sessions of the bundle (release health, 05 §9.2). The built-in
 * bundle sends none.
 */
export const zBundleQuery = z.object({
  platform: z.enum(["ios", "android", "web"]),
  native: z.string().regex(/^\d{1,9}$/),
  bridge: z.string().regex(/^\d{1,4}\.\d{1,4}$/),
  channel: z.enum(BUNDLE_CHANNELS).default("production"),
  /** Install id. The rollout percentage hashes it with the bundle id. */
  device: z.string().min(1).max(128),
  exclude: z.string().max(2000).optional(),
  current: z.string().regex(BUNDLE_ID).optional(),
});
export type BundleQuery = z.infer<typeof zBundleQuery>;

export const zBundleOffer = z.object({
  bundleId: z.string().regex(BUNDLE_ID),
  /** Presigned download URL of the signed zip. */
  url: z.url(),
  /** SHA-256 of the zip, hex. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** RSASSA-PKCS1-v1_5 over SHA-256 of the zip, base64. */
  signature: z.string().min(1),
  requiresNative: zRequiresNative,
  minServerApi: z.int().min(0),
  rolloutPercent: z.int().min(0).max(100),
});
export type BundleOffer = z.infer<typeof zBundleOffer>;

/**
 * The body of `POST /admin/app/bundles` (05 §10.6): the release CI registers a
 * bundle it has already uploaded to `bundles/<bundleId>/bundle.zip`, and puts it
 * on a channel.
 */
export const zBundleRelease = z.object({
  bundleId: z.string().regex(BUNDLE_ID),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  signature: z.string().min(1).max(1000),
  requiresNative: zRequiresNative,
  minServerApi: z.int().min(0),
  /** The git tag and commit the bundle was built from. */
  tag: z.string().max(100),
  commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  channel: z.enum(BUNDLE_CHANNELS),
  /** The share of installs that is offered the bundle at first. */
  rolloutPercent: z.int().min(0).max(100),
});
export type BundleRelease = z.infer<typeof zBundleRelease>;
