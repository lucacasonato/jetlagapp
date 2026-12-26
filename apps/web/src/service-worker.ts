// The web app's service worker (CLI-05, 05 §1.8). SvelteKit bundles this file
// to `build/service-worker.js`. It caches the app shell of one build for
// offline start, serves offline map packs from OPFS, and shows Web Push.
// `worker.ts` has the logic, so tests run it without a browser.
import { version } from "$app/env";
import { assets, immutable } from "$app/manifest";
import type { StorageLike } from "./lib/packs/store.ts";
import type { WorkerScope } from "./worker/scope.ts";
import { shellFiles } from "./worker/shell.ts";
import { startWorker } from "./worker/worker.ts";

const scope = globalThis as unknown as WorkerScope & {
  navigator: { storage?: StorageLike };
};

startWorker({
  scope,
  build: {
    version,
    files: shellFiles([...immutable, ...assets].map((file) => file.path)),
  },
  storage: scope.navigator.storage,
});
