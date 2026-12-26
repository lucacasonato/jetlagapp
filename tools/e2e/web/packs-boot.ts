// The offline pack downloader of the web app (CLI-05) as a browser global, for
// `service-worker.spec.ts`. The spec runs it inside the real app's page, so the
// files land in that origin's OPFS where the real service worker serves them.
// The bucket is reached through `bucketFetch`, which the spec exposes from
// Node: the page's policy allows only the app's own origins, and this is not
// what is under test.
import type { PackManifest } from "../../../packages/bridge/src/schemas.ts";
import { PackDownloader } from "../../../apps/web/src/lib/packs/download.ts";
import type { StorageLike } from "../../../apps/web/src/lib/packs/store.ts";

interface Answer {
  status: number;
  base64: string;
}

declare function bucketFetch(
  url: string,
  range: string | null,
): Promise<Answer>;

const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join(
    "",
  );

const downloads = new PackDownloader({
  storage: navigator.storage as unknown as StorageLike,
  fetch: async (url, init) => {
    const answer = await bucketFetch(url, init?.headers?.["Range"] ?? null);
    return new Response(bytesOf(answer.base64).slice().buffer, {
      status: answer.status,
    });
  },
  sha256: async (data) => hex(await crypto.subtle.digest("SHA-256", data)),
  now: () => Temporal.Now.instant(),
  origin: location.origin,
  packsPath: "/_packs/",
});

(globalThis as unknown as { __packs: unknown }).__packs = {
  download: (manifest: PackManifest) => downloads.download(manifest),
  status: (id: string) => downloads.status(id),
  remove: (id: string) => downloads.remove(id),
};
