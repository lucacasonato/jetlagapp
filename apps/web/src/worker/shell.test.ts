import { expect, test } from "vitest";
import { startWorker } from "./worker.ts";
import { pageFiles, shellFiles } from "./shell.ts";
import { FakeScope, navigation, ORIGIN } from "./testing.ts";

const FILES = ["/_app/immutable/entry/start.a1.js", "/_app/immutable/a/b.css"];
const config = (bundleId: string) =>
  JSON.stringify({ apiUrl: "", bundleId, channel: "internal" });

/** A deployed build: files, the page and its config. */
function deploy(scope: FakeScope, label: string, bundleId = "2026.12.25-1") {
  const { files } = scope.network;
  files.clear();
  files.set("/index.html", `page ${label}`);
  files.set("/config.json", config(bundleId));
  for (const path of FILES) files.set(path, `${path} ${label}`);
}

function worker(scope: FakeScope, version: string) {
  startWorker({
    scope: scope.asScope(),
    build: { version, files: FILES },
    storage: undefined,
  });
}

async function text(response: Response | undefined): Promise<string> {
  return await response!.text();
}

test("the manifest becomes absolute paths without maps or duplicate fonts", () => {
  expect(
    shellFiles([
      "_app/immutable/a.js",
      "/already/absolute.css",
      "_app/immutable/a.js.map",
      "_app/immutable/f.woff",
      "_app/immutable/f.woff2",
      "_app/immutable/g.woff",
      "_app/immutable/a.js",
    ]),
  ).toEqual([
    "/_app/immutable/a.js",
    "/already/absolute.css",
    "/_app/immutable/f.woff2",
    "/_app/immutable/g.woff",
  ]);
});

test("the files the page names are cached even if the manifest lacks them", async () => {
  expect(
    pageFiles(
      `<link rel="modulepreload" href="/_app/immutable/a.js">` +
        `<script type="module" src="/_app/immutable/boot.x1.js"></script>` +
        `<a href="/rooms/r1">x</a><script src="https://cdn.example/x.js"></script>` +
        `<link href="/_app/immutable/a.js?v=1#x">`,
    ),
  ).toEqual(["/_app/immutable/a.js", "/_app/immutable/boot.x1.js"]);

  const scope = new FakeScope();
  deploy(scope, "v1");
  // `finish-build.ts` writes the bootstrap script after the manifest is made.
  scope.network.files.set(
    "/index.html",
    `<script type="module" src="/_app/immutable/boot.x1.js"></script>`,
  );
  scope.network.files.set("/_app/immutable/boot.x1.js", "boot");
  worker(scope, "v1");
  await scope.dispatch("install");
  await scope.dispatch("activate");
  scope.network.online = false;
  expect(
    await text(
      await scope.fetchEvent(
        new Request(`${ORIGIN}/_app/immutable/boot.x1.js`),
      ),
    ),
  ).toBe("boot");
});

test("install caches the page, the files and the config under the version", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  worker(scope, "v1");
  await scope.dispatch("install");
  expect(scope.caches.paths("jl-shell-v1")).toEqual([
    "/_app/immutable/a/b.css",
    "/_app/immutable/entry/start.a1.js",
    "/config.json",
    "/index.html",
  ]);
  // The worker waits for the page: no `skipWaiting` of its own.
  expect(scope.skipped).toBe(0);
});

test("a file that fails to cache fails the install and leaves no cache", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  scope.network.broken.add("/_app/immutable/a/b.css");
  worker(scope, "v1");
  await expect(scope.dispatch("install")).rejects.toThrow(/b\.css/);
  expect(await scope.caches.keys()).toEqual([]);
});

test("the page and its files answer offline from the build's cache", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  worker(scope, "v1");
  await scope.dispatch("install");
  await scope.dispatch("activate");
  scope.network.online = false;

  // Any route is the shell page: the app routes in the browser.
  expect(await text(await scope.fetchEvent(navigation("/games/g1/feed")))).toBe(
    "page v1",
  );
  expect(await text(await scope.fetchEvent(navigation("/")))).toBe("page v1");
  expect(
    await text(
      await scope.fetchEvent(
        new Request(`${ORIGIN}/_app/immutable/entry/start.a1.js`),
      ),
    ),
  ).toBe("/_app/immutable/entry/start.a1.js v1");
  // The settings of the build answer when there is no network.
  const offlineConfig = await scope.fetchEvent(
    new Request(`${ORIGIN}/config.json`),
  );
  expect(JSON.parse(await text(offlineConfig)).bundleId).toBe("2026.12.25-1");
  expect(scope.clients.claimed).toBe(1);
});

test("the api, other origins, other methods and unknown files are left alone", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  worker(scope, "v1");
  await scope.dispatch("install");
  for (
    const request of [
      new Request(`${ORIGIN}/v1/games`),
      new Request(`${ORIGIN}/healthz`),
      new Request(`${ORIGIN}/readyz`),
      new Request(`${ORIGIN}/internal/dev/probe`),
      new Request(`${ORIGIN}/.well-known/assetlinks.json`),
      new Request(`${ORIGIN}/_app/version.json`),
      new Request("https://bucket.example/_app/immutable/entry/start.a1.js"),
      new Request(`${ORIGIN}/_app/immutable/entry/start.a1.js`, {
        method: "POST",
      }),
      new Request(`${ORIGIN}/_app/immutable/entry/start.a1.js`, {
        headers: { Range: "bytes=0-1" },
      }),
      new Request(`${ORIGIN}/something.png`),
    ]
  ) {
    expect(await scope.fetchEvent(request), request.url).toBeUndefined();
  }
});

test("a new build does not touch the running one's cache until it activates", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  worker(scope, "v1");
  await scope.dispatch("install");

  // The Website deploys v2. Its worker installs next to v1's.
  const next = new FakeScope();
  next.caches.caches.set(
    "jl-shell-v1",
    scope.caches.caches.get("jl-shell-v1")!,
  );
  deploy(next, "v2");
  worker(next, "v2");
  await next.dispatch("install");
  expect(await next.caches.keys()).toEqual(["jl-shell-v1", "jl-shell-v2"]);
  // v1 still answers with v1's page: files and page stay one build.
  expect(await text(await scope.fetchEvent(navigation("/")))).toBe("page v1");

  await next.dispatch("activate");
  expect(await next.caches.keys()).toEqual(["jl-shell-v2"]);
  expect(await text(await next.fetchEvent(navigation("/")))).toBe("page v2");
});

test("only the shell caches of other builds are deleted", async () => {
  const scope = new FakeScope();
  deploy(scope, "v2");
  await scope.caches.open("jl-shell-v1");
  await scope.caches.open("other-cache");
  worker(scope, "v2");
  await scope.dispatch("install");
  await scope.dispatch("activate");
  expect((await scope.caches.keys()).sort()).toEqual([
    "jl-shell-v2",
    "other-cache",
  ]);
});

test("the config comes from the network, and a newer bundle starts an update check", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1", "2026.12.25-1");
  worker(scope, "v1");
  await scope.dispatch("install");

  const same = await scope.fetchEvent(new Request(`${ORIGIN}/config.json`));
  expect(JSON.parse(await text(same)).bundleId).toBe("2026.12.25-1");
  expect(scope.updates).toBe(0);

  // Another deploy changed config.json. The shell cache still has the old one.
  scope.network.files.set("/config.json", config("2026.12.26-2"));
  const latest = await scope.fetchEvent(new Request(`${ORIGIN}/config.json`));
  expect(JSON.parse(await text(latest)).bundleId).toBe("2026.12.26-2");
  expect(scope.updates).toBe(1);

  // A server error is not a newer bundle: the installed one answers.
  scope.network.broken.add("/config.json");
  const failing = await scope.fetchEvent(new Request(`${ORIGIN}/config.json`));
  expect(JSON.parse(await text(failing)).bundleId).toBe("2026.12.25-1");
});

test("a hashed file missing from the list is kept once it was fetched", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1");
  scope.network.files.set("/_app/immutable/chunks/late.js", "late");
  worker(scope, "v1");
  await scope.dispatch("install");
  const url = `${ORIGIN}/_app/immutable/chunks/late.js`;
  expect(await text(await scope.fetchEvent(new Request(url)))).toBe("late");
  scope.network.online = false;
  expect(await text(await scope.fetchEvent(new Request(url)))).toBe("late");
});

test("the page chooses when to take over, and can ask which build runs", async () => {
  const scope = new FakeScope();
  deploy(scope, "v1", "2026.12.25-1");
  worker(scope, "v1");
  await scope.dispatch("install");
  await scope.dispatch("message", { data: { type: "jetlag.skip-waiting" } });
  expect(scope.skipped).toBe(1);

  const replies: unknown[] = [];
  await scope.dispatch("message", {
    data: { type: "jetlag.status" },
    source: { postMessage: (m: unknown) => void replies.push(m) },
  });
  expect(replies).toEqual([
    { type: "jetlag.status", version: "v1", bundleId: "2026.12.25-1" },
  ]);
  // Anything else is ignored.
  await scope.dispatch("message", { data: { type: "nope" } });
  await scope.dispatch("message", { data: null });
  expect(scope.skipped).toBe(1);
});
