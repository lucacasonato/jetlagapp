// `bridge.packs` on the web (05 §4.6.6): packs in OPFS, served to GL JS by the
// service worker. The shells have their own implementation behind the same
// interface, so `packSource` and the map code don't know the difference.
import { BridgeError, type BridgeModule, PackManifest } from "@jetlag/bridge";
import { PACKS_PATH } from "../../worker/messages.ts";
import { PackDownloader, type PackDownloaderOptions } from "./download.ts";
import type { StorageLike } from "./store.ts";

export interface WebPacksOptions {
  storage: StorageLike;
  fetch: PackDownloaderOptions["fetch"];
  sha256: PackDownloaderOptions["sha256"];
  now: PackDownloaderOptions["now"];
  origin: string;
  /**
   * True when the service worker controls this page. Only then do requests
   * under `/_packs/` reach it, otherwise they would get the app's fallback page.
   */
  controlled: () => boolean;
}

/** The module, and the downloader behind it for tests and the start-up sweep. */
export function createWebPacksModule(
  options: WebPacksOptions,
): { module: BridgeModule; downloads: PackDownloader } {
  const downloads = new PackDownloader({
    storage: options.storage,
    fetch: options.fetch,
    sha256: options.sha256,
    now: options.now,
    origin: options.origin,
    packsPath: PACKS_PATH,
  });
  const module: BridgeModule = {
    capabilities: ["packs.v1"],
    groups: {
      packs: {
        download(manifest) {
          const parsed = PackManifest.safeParse(manifest);
          if (!parsed.success) {
            return Promise.reject(
              new BridgeError("failed", "invalid pack manifest"),
            );
          }
          return downloads.download(parsed.data);
        },
        status: (mapVersionId) => downloads.status(mapVersionId),
        remove: (mapVersionId) => downloads.remove(mapVersionId),
        baseUrl(mapVersionId) {
          if (!options.controlled()) {
            return Promise.reject(
              new BridgeError("failed", "the service worker is not active yet"),
            );
          }
          return Promise.resolve(downloads.baseUrl(mapVersionId));
        },
        storage: () => downloads.storage(),
      },
    },
    events: {},
  };
  return { module, downloads };
}
