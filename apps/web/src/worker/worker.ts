// The service worker's wiring (CLI-05): what each event runs. The entry file
// (`index.ts`) supplies the build's manifest; tests supply fakes.
import { servePack } from "../lib/packs/serve.ts";
import type { StorageLike } from "../lib/packs/store.ts";
import { PACKS_PATH, type ToWorker } from "./messages.ts";
import { onNotificationClick, onPush } from "./push.ts";
import type { WorkerScope } from "./scope.ts";
import {
  createShellHandler,
  precacheShell,
  pruneShells,
  type ShellBuild,
} from "./shell.ts";

export interface WorkerOptions {
  scope: WorkerScope;
  build: ShellBuild;
  /** OPFS. Absent where the browser has none: packs then answer 404. */
  storage: StorageLike | undefined;
}

export function startWorker(options: WorkerOptions): void {
  const { scope, build } = options;
  const env = {
    caches: scope.caches,
    fetch: (request: Request | string, init?: { cache: "reload" }) =>
      scope.fetch(request, init),
    origin: scope.location.origin,
  };
  const shell = createShellHandler({
    env,
    build,
    // `config.json` names another bundle: the Website has a new build. Look
    // for its worker now instead of at the next navigation.
    onNewerBundle: () => void scope.registration.update().catch(() => {}),
  });

  scope.addEventListener("install", (event) => {
    // No `skipWaiting` here: the page picks the moment (`jetlag.skip-waiting`).
    event.waitUntil(precacheShell(env, build));
  });

  scope.addEventListener("activate", (event) => {
    event.waitUntil(
      pruneShells(scope.caches, build.version).then(() =>
        scope.clients.claim()
      ),
    );
  });

  scope.addEventListener("fetch", (event) => {
    const { request } = event;
    if (new URL(request.url).pathname.startsWith(PACKS_PATH)) {
      if (new URL(request.url).origin !== env.origin) return;
      event.respondWith(
        options.storage === undefined
          ? Promise.resolve(new Response("not found", { status: 404 }))
          : servePack(options.storage, request, PACKS_PATH),
      );
      return;
    }
    const response = shell.handle(request);
    if (response !== undefined) event.respondWith(response);
  });

  scope.addEventListener("push", (event) => {
    event.waitUntil(onPush(scope, event.data));
  });

  scope.addEventListener("notificationclick", (event) => {
    event.notification.close();
    event.waitUntil(onNotificationClick(scope, event.notification.data));
  });

  scope.addEventListener("message", (event) => {
    const message = event.data as ToWorker | null;
    if (message?.type === "jetlag.skip-waiting") {
      event.waitUntil(scope.skipWaiting());
    } else if (message?.type === "jetlag.status") {
      event.waitUntil(
        shell.bundleId().then((bundleId) =>
          event.source?.postMessage({
            type: "jetlag.status",
            version: build.version,
            bundleId,
          })
        ),
      );
    }
  });
}
