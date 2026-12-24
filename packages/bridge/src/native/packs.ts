// `bridge.packs` for the native bridge (05 §4.6.6): the TypeScript half of the
// shells' offline map pack code. The shell downloads in the background, checks
// every chunk and file, and serves the files to the web view with Range
// support; this validates what comes back.
import { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { Capability } from "../protocol.ts";
import { PackStatus, PackStorage } from "../schemas.ts";
import type { PackManifest } from "../schemas.ts";
import { call, callVoid } from "./plugin.ts";

/** What the shell's plugin offers for packs. Absent methods are not compiled in. */
export interface NativePacksPlugin {
  downloadPack?(options: { manifest: PackManifest }): Promise<void>;
  packStatus?(options: { mapVersionId: string }): Promise<unknown>;
  removePack?(options: { mapVersionId: string }): Promise<void>;
  packBaseUrl?(options: { mapVersionId: string }): Promise<unknown>;
  packStorage?(): Promise<unknown>;
}

const BaseUrl = z.object({ url: z.url() });

export function createNativePacksModule(
  plugin: NativePacksPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const group: NonNullable<BridgeModule["groups"]["packs"]> = {};
  const capabilities: Capability[] = [];
  if (
    advertised.has("packs.v1") && typeof plugin.downloadPack === "function" &&
    typeof plugin.packStatus === "function" &&
    typeof plugin.removePack === "function" &&
    typeof plugin.packBaseUrl === "function" &&
    typeof plugin.packStorage === "function"
  ) {
    group.download = (manifest) =>
      callVoid(() => plugin.downloadPack!({ manifest }));
    group.status = (mapVersionId) =>
      call(() => plugin.packStatus!({ mapVersionId }), PackStatus);
    group.remove = (mapVersionId) =>
      callVoid(() => plugin.removePack!({ mapVersionId }));
    group.baseUrl = async (mapVersionId) =>
      (await call(() => plugin.packBaseUrl!({ mapVersionId }), BaseUrl)).url;
    group.storage = () => call(() => plugin.packStorage!(), PackStorage);
    capabilities.push("packs.v1");
  }
  return { capabilities, groups: { packs: group }, events: {} };
}
