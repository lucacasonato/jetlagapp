// The release side of live updates (05 §1.5, §10.6): name, zip and sign a web
// build, and talk to the admin routes of the api. No dependencies beyond the
// shared constants, so it runs in a bare CI job.
import { createHash, createSign, createVerify } from "node:crypto";
import {
  BUNDLE_CHANNELS,
  BUNDLE_ID,
  type BundleChannel,
  type BundleRelease,
  type RequiresNative,
  SERVER_API_VERSION,
} from "../../../packages/api/src/bundle.ts";
import { BRIDGE_VERSION } from "../../../packages/bridge/src/version.ts";

export { BUNDLE_CHANNELS, BUNDLE_ID, SERVER_API_VERSION };
export type { BundleChannel, BundleRelease, RequiresNative };

export class ReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseError";
  }
}

/** `web-v2026.12.1` is version `2026.12.1`. */
export function versionOfTag(tag: string): string {
  const match = /^web-v([0-9][0-9A-Za-z._-]{0,40})$/.exec(tag);
  if (match === null) {
    throw new ReleaseError(`tag ${tag} is not web-v<version>`);
  }
  return match[1]!;
}

/**
 * `web-v2026.12.1` goes to `production`, `web-v2026.12.1-beta.1` to `beta` and
 * `web-v2026.12.1-internal.1` to `internal`.
 */
export function channelOfTag(tag: string): BundleChannel {
  const version = versionOfTag(tag);
  if (/-beta(\.|$)/.test(version)) return "beta";
  if (/-internal(\.|$)/.test(version)) return "internal";
  return "production";
}

/** Production starts staged; the other channels are for testers. */
export function defaultRollout(channel: BundleChannel): number {
  return channel === "production" ? 10 : 100;
}

/**
 * The bundle id: the version and the first seven characters of the commit. It
 * is known before the build, so the build can compile it in (error reports
 * and source maps are keyed by it, 05 §9.4).
 */
export function bundleIdOf(tag: string, commit: string): string {
  if (!/^[0-9a-f]{7,40}$/.test(commit)) {
    throw new ReleaseError(`commit ${commit} is not a git hash`);
  }
  const id = `${versionOfTag(tag)}-${commit.slice(0, 7)}`;
  if (!BUNDLE_ID.test(id)) throw new ReleaseError(`bundle id ${id} is invalid`);
  return id;
}

/**
 * What the bundle needs from the shell: the bridge version it was built
 * against (`BRIDGE_VERSION`, compiled into it) and the oldest native build it
 * supports, which is `minBuild` of `apps/native/live-update/requires.json`.
 */
export function requiresNativeOf(minBuild: number): RequiresNative {
  if (!Number.isInteger(minBuild) || minBuild < 0) {
    throw new ReleaseError(`minBuild ${minBuild} is not a build number`);
  }
  return {
    bridgeMajor: BRIDGE_VERSION.major,
    minBridgeMinor: BRIDGE_VERSION.minor,
    minBuild,
  };
}

/** Secrets in env vars often have their newlines written as `\n`. */
export const pemOf = (text: string): string =>
  text.includes("\\n") ? text.replaceAll("\\n", "\n") : text;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** RSASSA-PKCS1-v1_5 over SHA-256, base64: what the plugin verifies. */
export function signBundle(bytes: Uint8Array, privateKeyPem: string): string {
  try {
    return createSign("RSA-SHA256").update(bytes).sign(
      pemOf(privateKeyPem),
      "base64",
    );
  } catch {
    // The message of the crypto error can quote key material.
    throw new ReleaseError("the private key could not sign (is it a PEM?)");
  }
}

export function verifyBundle(
  bytes: Uint8Array,
  signature: string,
  publicKeyPem: string,
): boolean {
  try {
    return createVerify("RSA-SHA256").update(bytes).verify(
      pemOf(publicKeyPem),
      signature,
      "base64",
    );
  } catch {
    return false;
  }
}

/** `bundle.json` next to `bundle.zip`: what `register` sends to the api. */
export interface PackagedBundle {
  bundleId: string;
  sha256: string;
  signature: string;
  size: number;
  requiresNative: RequiresNative;
  minServerApi: number;
  tag: string;
  commit: string;
}

export async function zipDirectory(dir: string, zip: string): Promise<void> {
  await Deno.remove(zip).catch(() => {});
  // Relative paths from `dir`, no extra file attributes.
  const absolute = zip.startsWith("/") ? zip : `${Deno.cwd()}/${zip}`;
  const { success, stderr } = await new Deno.Command("zip", {
    args: ["-q", "-r", "-X", absolute, "."],
    cwd: dir,
    stderr: "piped",
  }).output();
  if (!success) {
    throw new ReleaseError(`zip failed: ${new TextDecoder().decode(stderr)}`);
  }
}

export interface PackageOptions {
  /** The build output to ship, such as `apps/web/build`. */
  dir: string;
  /** Where `bundle.zip` and `bundle.json` go. */
  out: string;
  tag: string;
  commit: string;
  minBuild: number;
  privateKeyPem: string;
  /** The key the shells carry. The signature has to verify with it. */
  publicKeyPem: string;
}

/**
 * Zips the build, signs the zip and checks the signature with the public key
 * the shells embed, so a wrong secret fails the release instead of producing
 * a bundle no device would accept.
 */
export async function packageBundle(
  options: PackageOptions,
): Promise<PackagedBundle> {
  const bundleId = bundleIdOf(options.tag, options.commit);
  await Deno.mkdir(options.out, { recursive: true });
  const zip = `${options.out}/bundle.zip`;
  await zipDirectory(options.dir, zip);
  const bytes = await Deno.readFile(zip);
  const signature = signBundle(bytes, options.privateKeyPem);
  if (!verifyBundle(bytes, signature, options.publicKeyPem)) {
    throw new ReleaseError(
      "the signature does not verify with the public key the apps embed; " +
        "LIVE_UPDATE_PRIVATE_KEY is not the pair of apps/native/live-update/public.pem",
    );
  }
  const packaged: PackagedBundle = {
    bundleId,
    sha256: sha256Hex(bytes),
    signature,
    size: bytes.byteLength,
    requiresNative: requiresNativeOf(options.minBuild),
    minServerApi: SERVER_API_VERSION,
    tag: options.tag,
    commit: options.commit,
  };
  await Deno.writeTextFile(
    `${options.out}/bundle.json`,
    JSON.stringify(packaged, null, 2) + "\n",
  );
  return packaged;
}

export const bundleKey = (bundleId: string): string =>
  `bundles/${bundleId}/bundle.zip`;
export const metaKey = (bundleId: string): string =>
  `bundles/${bundleId}/meta.json`;

/** The one call the upload needs (`S3SymbolStore` has it). */
export interface PutStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

export async function uploadBundle(
  out: string,
  store: PutStore,
): Promise<PackagedBundle> {
  const packaged = JSON.parse(
    await Deno.readTextFile(`${out}/bundle.json`),
  ) as PackagedBundle;
  const bytes = await Deno.readFile(`${out}/bundle.zip`);
  if (sha256Hex(bytes) !== packaged.sha256) {
    throw new ReleaseError("bundle.zip does not match bundle.json");
  }
  await store.put(bundleKey(packaged.bundleId), bytes, "application/zip");
  const meta = new TextEncoder().encode(JSON.stringify(packaged, null, 2));
  await store.put(metaKey(packaged.bundleId), meta, "application/json");
  return packaged;
}

// ---- The admin routes of the api ----

export interface AdminClient {
  /** `https://api.example`, no trailing slash. */
  url: string;
  token: string;
  fetch?: typeof fetch;
}

/** What `GET /admin/app/channels/{channel}` lists for one bundle. */
export interface ChannelEntryView {
  channel: BundleChannel;
  bundleId: string;
  rolloutPercent: number;
  frozen: { at: string; reason: string | null } | null;
  health?: { newFingerprints: number; events: number; sessions?: number };
}

async function call(
  client: AdminClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await (client.fetch ?? fetch)(
    `${client.url.replace(/\/+$/, "")}${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${client.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );
  const text = await response.text();
  if (!response.ok) {
    let code = "";
    try {
      code = (JSON.parse(text) as { code?: string }).code ?? "";
    } catch {
      // Not our JSON: the status is all there is to say.
    }
    throw new ReleaseError(
      `${method} ${path}: ${response.status}${code === "" ? "" : ` ${code}`}`,
    );
  }
  return text === "" ? {} : JSON.parse(text);
}

const entryPath = (channel: BundleChannel, bundleId: string) =>
  `/admin/app/channels/${channel}/${encodeURIComponent(bundleId)}`;

export function channelOf(name: string): BundleChannel {
  if (!(BUNDLE_CHANNELS as readonly string[]).includes(name)) {
    throw new ReleaseError(
      `channel ${name} is not one of ${BUNDLE_CHANNELS.join(", ")}`,
    );
  }
  return name as BundleChannel;
}

export function percentOf(text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    throw new ReleaseError(`${text} is not a percentage from 0 to 100`);
  }
  return n;
}

/** Registers the uploaded bundle and puts it on the channel. */
export function registerBundle(
  client: AdminClient,
  packaged: PackagedBundle,
  channel: BundleChannel,
  rolloutPercent: number,
): Promise<{ created: boolean; entry: ChannelEntryView }> {
  const body: BundleRelease = {
    bundleId: packaged.bundleId,
    sha256: packaged.sha256,
    signature: packaged.signature,
    requiresNative: packaged.requiresNative,
    minServerApi: packaged.minServerApi,
    tag: packaged.tag,
    commit: packaged.commit,
    channel,
    rolloutPercent,
  };
  return call(client, "POST", "/admin/app/bundles", body) as Promise<
    { created: boolean; entry: ChannelEntryView }
  >;
}

export function listChannel(
  client: AdminClient,
  channel: BundleChannel,
): Promise<{ channel: BundleChannel; entries: ChannelEntryView[] }> {
  return call(client, "GET", `/admin/app/channels/${channel}`) as Promise<
    { channel: BundleChannel; entries: ChannelEntryView[] }
  >;
}

export function setRollout(
  client: AdminClient,
  channel: BundleChannel,
  bundleId: string,
  rolloutPercent: number,
): Promise<ChannelEntryView> {
  return call(client, "PUT", `${entryPath(channel, bundleId)}/rollout`, {
    rolloutPercent,
  }) as Promise<ChannelEntryView>;
}

export function freezeRollout(
  client: AdminClient,
  channel: BundleChannel,
  bundleId: string,
  reason?: string,
): Promise<ChannelEntryView> {
  return call(
    client,
    "POST",
    `${entryPath(channel, bundleId)}/freeze`,
    reason === undefined ? {} : { reason },
  ) as Promise<ChannelEntryView>;
}

export function resumeRollout(
  client: AdminClient,
  channel: BundleChannel,
  bundleId: string,
): Promise<ChannelEntryView> {
  return call(
    client,
    "POST",
    `${entryPath(channel, bundleId)}/resume`,
  ) as Promise<ChannelEntryView>;
}

export async function withdrawBundle(
  client: AdminClient,
  channel: BundleChannel,
  bundleId: string,
): Promise<void> {
  await call(client, "DELETE", entryPath(channel, bundleId));
}
