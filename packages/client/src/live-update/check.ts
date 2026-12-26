// The update check (05 §1.5): ask our manifest endpoint what this shell may
// run, download it, and stage it for the next cold start.
import type { BridgeHello } from "@jetlag/bridge";
import type { LiveUpdatePort } from "./port.ts";
import type { LiveUpdateState } from "./state.ts";

/** What `GET /v1/app/bundle` answers with (05 §1.5). */
export interface BundleOffer {
  bundleId: string;
  /** Presigned download URL of the signed zip. */
  url: string;
  /** SHA-256 of the zip, hex. */
  sha256: string;
  /** RSASSA-PKCS1-v1_5 over the SHA-256 of the zip, base64. */
  signature: string;
}

export type FetchLike = (url: string) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

export interface UpdateCheckDeps {
  port: LiveUpdatePort;
  state: LiveUpdateState;
  hello: BridgeHello;
  /** `https://api.example/v1/app/bundle`, without a query. */
  manifestUrl: string;
  /** `production`, `beta` or `internal`. */
  channel: string;
  fetch: FetchLike;
}

export type UpdateCheckResult =
  | { status: "none" }
  /** The offered bundle is the running or the staged one. */
  | { status: "current"; bundleId: string }
  /** Downloaded, verified and staged. It runs after the next cold start. */
  | { status: "staged"; bundleId: string };

export function parseOffer(value: unknown): BundleOffer {
  const o = value as Record<string, unknown> | null;
  const text = (key: string): string => {
    const v = o?.[key];
    if (typeof v !== "string" || v === "") {
      throw new Error(`manifest offer: ${key} is missing`);
    }
    return v;
  };
  const sha256 = text("sha256");
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error("manifest offer: sha256 is not a hex SHA-256");
  }
  return {
    bundleId: text("bundleId"),
    url: text("url"),
    sha256,
    signature: text("signature"),
  };
}

export function manifestQuery(
  hello: BridgeHello,
  channel: string,
  deviceId: string,
  exclude: readonly string[],
  /** The bundle that runs now, or `null` for the built-in one. */
  current: string | null = null,
): string {
  const params: [string, string][] = [
    ["platform", hello.platform],
    ["native", hello.nativeBuild],
    ["bridge", `${hello.bridgeVersion.major}.${hello.bridgeVersion.minor}`],
    ["channel", channel],
    ["device", deviceId],
    ["exclude", exclude.join(",")],
    ...(current === null ? [] : [["current", current] as [string, string]]),
  ];
  return params
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
}

export async function checkForUpdate(
  deps: UpdateCheckDeps,
): Promise<UpdateCheckResult> {
  const { port, state } = deps;
  const { deviceId } = await port.getDeviceId();
  const current = (await port.getCurrentBundle()).bundleId;
  const query = manifestQuery(
    deps.hello,
    deps.channel,
    deviceId,
    state.badBundles(),
    current,
  );
  const response = await deps.fetch(`${deps.manifestUrl}?${query}`);
  if (response.status === 204) return { status: "none" };
  if (response.status !== 200) {
    throw new Error(`manifest answered ${response.status}`);
  }
  const offer = parseOffer(await response.json());

  // The server skips excluded bundles. Don't trust that for the ones we know
  // are bad.
  if (state.badBundles().includes(offer.bundleId)) return { status: "none" };

  const next = (await port.getNextBundle()).bundleId;
  if (offer.bundleId === current || offer.bundleId === next) {
    return { status: "current", bundleId: offer.bundleId };
  }

  const { bundleIds } = await port.getDownloadedBundles();
  if (!bundleIds.includes(offer.bundleId)) {
    await port.downloadBundle({
      url: offer.url,
      bundleId: offer.bundleId,
      checksum: offer.sha256,
      signature: offer.signature,
    });
  }
  await port.setNextBundle({ bundleId: offer.bundleId });
  return { status: "staged", bundleId: offer.bundleId };
}
