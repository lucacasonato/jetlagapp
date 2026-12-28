// The web app's service worker (CLI-05, 05 §1.8, §4.6.6, 03 §7): install and
// offline start, a safe update, Web Push while no page is open, and offline map
// packs from OPFS. The build is served by `apps/web/scripts/serve.ts` like the
// Website, so these scenarios do not need the api.
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import {
  chromium,
  expect,
  firefox,
  type Page,
  test,
  webkit,
} from "@playwright/test";
import { e2eEnv } from "../src/env.ts";
import { packsBundle } from "./packs-bundle.ts";

const env = e2eEnv();
/** Chromium needs this for a service worker on the stack's certificate. */
const CERTIFICATES = ["--ignore-certificate-errors"];
const BUILD = fileURLToPath(
  new URL("../../../apps/web/build/", import.meta.url),
);

const PUSH = {
  title: "Seekers asked a Radar question",
  body: "4:59 to answer",
  tag: "g1:q1",
  requireInteraction: true,
  data: {
    route: "/games/g1",
    gameId: "g1",
    subject: "q1",
    notification: "question_asked",
  },
};

/** Waits until the worker controls the page, which is when it can answer offline. */
async function controlled(page: Page): Promise<void> {
  // Not `evaluate`: a page that is about to reload would destroy its context
  // in the middle of the call. `waitForFunction` asks again in the new page.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

const shellCaches = (page: Page) =>
  page.evaluate(async () =>
    (await caches.keys()).filter((k) => k.startsWith("jl-shell-")).sort()
  );

async function watchCsp(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (globalThis as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return () =>
    page.evaluate(() => (globalThis as unknown as { __csp: string[] }).__csp);
}

test.describe("app shell", () => {
  test("installs, then starts offline from the cache", async ({ page, context }) => {
    const violations = await watchCsp(page);
    await page.goto(`${env.webUrl}/welcome`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await controlled(page);
    expect(await shellCaches(page)).toHaveLength(1);

    await context.setOffline(true);
    // A reload and a deep link that the server would answer with the fallback
    // page: both come from the worker's cache.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goto(`${env.webUrl}/rules/quickstart`);
    await expect(page.getByTestId("rule-chapter-page")).toBeVisible();
    await context.setOffline(false);

    // The worker's script, its cache and its fetches all pass the page policy.
    expect(await violations()).toEqual([]);
  });

  test("the worker file is served fresh and as a script", async ({ request }) => {
    const response = await request.get(`${env.webUrl}/service-worker.js`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("javascript");
    expect(response.headers()["cache-control"]).toBe("no-cache");
  });
});

/** A static server for a copy of the build, which the spec changes between loads. */
class Site {
  root = "";
  #server: Server | undefined;
  url = "";

  async start(): Promise<void> {
    this.root = await mkdtemp(join(tmpdir(), "jl-shell-"));
    await cp(BUILD, this.root, { recursive: true });
    const types: Record<string, string> = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
    };
    this.#server = createServer((request, response) => {
      void (async () => {
        const path = new URL(request.url ?? "/", "http://x").pathname;
        const clean = normalize(decodeURIComponent(path));
        let file = join(this.root, clean);
        try {
          const body = await readFile(file);
          response.writeHead(200, {
            "content-type": types[extname(file)] ?? "application/octet-stream",
            "cache-control": "no-cache",
          }).end(body);
        } catch {
          file = join(this.root, "index.html");
          response.writeHead(200, {
            "content-type": "text/html",
            "cache-control": "no-cache",
          }).end(await readFile(file));
        }
      })();
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, resolve));
    this.url = `http://localhost:${
      (this.#server.address() as AddressInfo).port
    }`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.#server ? this.#server.close(() => resolve()) : resolve()
    );
    await rm(this.root, { recursive: true, force: true });
  }

  /** What `vite build` would write for a second deploy. */
  async deploy(options: { marker: string; bundleId: string }): Promise<string> {
    const version = (JSON.parse(
      await readFile(join(this.root, "_app/version.json"), "utf8"),
    ) as { version: string }).version;
    const next = `${version}-${options.marker}`;
    const worker = join(this.root, "service-worker.js");
    await writeFile(
      worker,
      (await readFile(worker, "utf8")).replaceAll(version, next),
    );
    await writeFile(
      join(this.root, "_app/version.json"),
      JSON.stringify({ version: next }),
    );
    const page = join(this.root, "index.html");
    await writeFile(
      page,
      `${await readFile(page, "utf8")}<!-- ${options.marker} -->`,
    );
    const config = join(this.root, "config.json");
    await writeFile(
      config,
      JSON.stringify({
        ...JSON.parse(await readFile(config, "utf8")),
        bundleId: options.bundleId,
      }),
    );
    return next;
  }
}

test.describe("update", () => {
  const site = new Site();
  test.beforeAll(() => site.start());
  test.afterAll(() => site.stop());

  test("a new deploy is found, then swapped in at a safe moment", async ({ page }) => {
    await page.goto(`${site.url}/welcome`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await controlled(page);
    const [first] = await shellCaches(page);
    const before = (JSON.parse(
      await readFile(join(BUILD, "config.json"), "utf8"),
    ) as { bundleId: string }).bundleId;
    const status = () =>
      page.evaluate(async () => {
        const reply = new Promise<unknown>((resolve) =>
          navigator.serviceWorker.addEventListener(
            "message",
            (e) => resolve(e.data),
            { once: true },
          )
        );
        navigator.serviceWorker.controller!.postMessage({
          type: "jetlag.status",
        });
        return await reply;
      });
    expect(await status()).toMatchObject({
      type: "jetlag.status",
      version: first!.replace("jl-shell-", ""),
      bundleId: before,
    });

    // The Website deploys a new build. The page reads `config.json` at every
    // start; seeing another bundle id makes the worker look for its new script,
    // which the app then installs and applies on its own outside a game.
    const second = await site.deploy({ marker: "second", bundleId: "e2e-2" });
    // A mark on this document: it is gone once the swap has reloaded the page.
    await page.evaluate(() => {
      (globalThis as unknown as { __beforeSwap: boolean }).__beforeSwap = true;
    });
    await page.evaluate(() => fetch("/config.json", { cache: "no-store" }));
    // The page reloads in the middle of this: a read that lands in the reload
    // counts as "not yet".
    await expect.poll(
      () => shellCaches(page).catch(() => [] as string[]),
      { timeout: 20_000 },
    ).toEqual([
      `jl-shell-${second}`,
    ]);
    // The swap reloads the page onto the new build's shell.
    await page.waitForFunction(
      () => !(globalThis as unknown as { __beforeSwap?: boolean }).__beforeSwap,
      undefined,
      { timeout: 20_000 },
    );
    await controlled(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const cached = await page.evaluate(
      async (name) =>
        await (await (await caches.open(name)).match("/index.html"))!.text(),
      `jl-shell-${second}`,
    );
    expect(cached).toContain("<!-- second -->");
    expect(await status()).toMatchObject({
      version: second,
      bundleId: "e2e-2",
    });
    expect(first).not.toBe(`jl-shell-${second}`);
  });
});

test.describe("web push", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "the DevTools protocol delivers pushes in Chromium only",
  );

  test("shows the server's payload while no page is open", async () => {
    // The headless shell can't be granted notification permission. The new
    // headless mode of the full Chromium can.
    const browser = await chromium.launch({
      channel: "chromium",
      args: CERTIFICATES,
    });
    const context = await browser.newContext({
      baseURL: env.webUrl,
      ignoreHTTPSErrors: true,
    });
    const origin = new URL(env.webUrl).origin;
    await context.grantPermissions(["notifications"], { origin });
    const reader = await context.newPage();
    await reader.goto(`${env.webUrl}/welcome`);
    await controlled(reader);
    const cdpReader = await context.newCDPSession(reader);
    const registrations: string[] = [];
    cdpReader.on("ServiceWorker.workerRegistrationUpdated", (event) => {
      for (const r of event.registrations) registrations.push(r.registrationId);
    });
    await cdpReader.send("ServiceWorker.enable");
    await expect.poll(() => registrations.length).toBeGreaterThan(0);
    const registrationId = registrations.at(-1)!;

    const deliver = (data: string) =>
      cdpReader.send("ServiceWorker.deliverPushMessage", {
        origin,
        registrationId,
        data,
      });
    const payload = JSON.stringify({
      ...PUSH,
      // Fields the worker must not show, even if a payload carried them.
      image: "https://example.invalid/hider.jpg",
      data: { ...PUSH.data, station: "Zurich HB" },
    });
    // No page of the app is open: only the worker receives the push.
    await reader.goto("about:blank");
    await deliver(payload);
    await reader.goto(`${env.webUrl}/welcome`);
    await controlled(reader);

    const notifications = () =>
      reader.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const list = await registration.getNotifications();
        return list.map((n) => ({
          title: n.title,
          body: n.body,
          tag: n.tag,
          requireInteraction: n.requireInteraction,
          data: n.data,
          image: (n as unknown as { image?: string }).image ?? "",
        }));
      });
    // Chromium sometimes drops a push that the DevTools protocol hands to a
    // worker that was just stopped, which can happen to any of the pushes
    // here, so a push that has not shown yet is handed over again. The tag
    // makes a repeat replace the notification instead of adding one.
    const shownAfter = <T>(
      data: string,
      read: (list: Awaited<ReturnType<typeof notifications>>) => T,
      arrived: (value: T) => boolean,
      timeout?: number,
    ) => {
      let attempts = 0;
      return expect.poll(async () => {
        const value = read(await notifications());
        if (!arrived(value) && attempts++ < 8) await deliver(data);
        return value;
      }, { ...(timeout === undefined ? {} : { timeout }), intervals: [500] });
    };
    await shownAfter(payload, (l) => l, (l) => l.length > 0, 20_000).toEqual([{
      title: PUSH.title,
      body: PUSH.body,
      tag: PUSH.tag,
      requireInteraction: true,
      data: PUSH.data,
      image: "",
    }]);

    // A second push with the same tag replaces the first.
    const second = JSON.stringify({ ...PUSH, body: "2:00 to answer" });
    await deliver(second);
    await shownAfter(
      second,
      (l) => l.map((n) => n.body),
      (bodies) => !bodies.includes(PUSH.body),
    ).toEqual(["2:00 to answer"]);

    // No payload at all: still a notification, with the generic text.
    await deliver("");
    await shownAfter(
      "",
      (l) => l.map((n) => n.title).sort(),
      (titles) => titles.includes("Check your game"),
    ).toContain("Check your game");
    await context.close();
    await browser.close();
  });
});

test.describe("notification taps", () => {
  test("a tap the worker reports opens the route in the open page", async ({ page }) => {
    await page.goto(`${env.webUrl}/welcome`);
    await controlled(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // What the worker posts to a window after `notificationclick` (unit tested
    // in `worker/push.test.ts`). The page turns it into a navigation.
    await page.evaluate(() =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "jetlag.push",
            event: "tap",
            payload: {
              id: "rules",
              category: null,
              threadId: null,
              data: { route: "/rules/quickstart" },
            },
          },
        }),
      )
    );
    await expect(page).toHaveURL(`${env.webUrl}/rules/quickstart`);
    // A route outside the app does nothing.
    await page.evaluate(() =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", {
          data: {
            type: "jetlag.push",
            event: "tap",
            payload: {
              id: null,
              category: null,
              threadId: null,
              data: { route: "https://example.invalid/" },
            },
          },
        }),
      )
    );
    await expect(page).toHaveURL(`${env.webUrl}/rules/quickstart`);
  });
});

test.describe("offline map packs", () => {
  const sha = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  const CHUNK = 8 * 1024;
  const big = Uint8Array.from(
    { length: CHUNK * 2 + 100 },
    (_, i) => (i * 7) % 251,
  );
  const small = Uint8Array.from({ length: 300 }, (_, i) => (i * 3) % 256);
  const names = {
    big: `${sha(big)}.pmtiles`,
    small: `${sha(small)}.fgb`,
  };
  const bucket = new Map([
    ["https://bucket.example/big?sig=1", big],
    ["https://bucket.example/small?sig=1", small],
  ]);
  const manifest = {
    mapVersionId: "mv_e2e",
    files: [
      {
        path: `maps/pm/mv_e2e/${names.big}`,
        url: "https://bucket.example/big?sig=1",
        sha256: sha(big),
        bytes: big.length,
        chunk: {
          bytes: CHUNK,
          sha256: [
            sha(big.slice(0, CHUNK)),
            sha(big.slice(CHUNK, CHUNK * 2)),
            sha(big.slice(CHUNK * 2)),
          ],
        },
      },
      {
        path: `maps/pm/mv_e2e/${names.small}`,
        url: "https://bucket.example/small?sig=1",
        sha256: sha(small),
        bytes: small.length,
      },
    ],
    expiresAt: "2999-01-01T00:00:00Z",
  };

  /** The app's own page with the downloader in it and a bucket behind it. */
  async function open(page: Page, requests: string[]) {
    await page.exposeFunction(
      "bucketFetch",
      (url: string, range: string | null) => {
        requests.push(range ?? "whole");
        const bytes = bucket.get(url);
        if (bytes === undefined) return { status: 403, base64: "" };
        const match = range === null ? null : /^bytes=(\d+)-(\d+)$/.exec(range);
        const part = match === null
          ? bytes
          : bytes.slice(Number(match[1]), Number(match[2]) + 1);
        return {
          status: match === null ? 200 : 206,
          base64: Buffer.from(part).toString("base64"),
        };
      },
    );
    await page.goto(`${env.webUrl}/welcome`);
    await controlled(page);
    await page.evaluate(await packsBundle());
  }

  const settled = (page: Page) =>
    expect.poll(async () => {
      const status = await page.evaluate(() =>
        (globalThis as unknown as {
          __packs: {
            status(
              id: string,
            ): Promise<{ state: string; problemCode?: string }>;
          };
        }).__packs.status("mv_e2e")
      );
      return `${status.state} ${status.problemCode ?? ""}`.trim();
    }, { timeout: 20_000 }).toBe("complete");

  const fromPack = (page: Page, name: string, range?: string) =>
    page.evaluate(async ([file, header]) => {
      const response = await fetch(`/_packs/mv_e2e/${file}`, {
        headers: header === undefined ? {} : { Range: header },
      });
      return {
        status: response.status,
        contentRange: response.headers.get("content-range"),
        acceptRanges: response.headers.get("accept-ranges"),
        bytes: [...new Uint8Array(await response.arrayBuffer())],
      };
    }, [name, range] as const);

  test("download into OPFS, then serve with Range through the worker", async ({ browserName }) => {
    // A profile on disk, like a real browser has. WebKit refuses OPFS in the
    // private context that tests get by default.
    const profile = await mkdtemp(join(tmpdir(), "jl-profile-"));
    const context = await { chromium, firefox, webkit }[browserName]
      .launchPersistentContext(profile, {
        ignoreHTTPSErrors: true,
        ...(browserName === "chromium" ? { args: CERTIFICATES } : {}),
      });
    const page = await context.newPage();
    try {
      await download(page);
    } finally {
      await context.close();
      await rm(profile, { recursive: true, force: true });
    }
  });

  async function download(page: Page) {
    const requests: string[] = [];
    await open(page, requests);
    await page.evaluate(
      (m) =>
        (globalThis as unknown as {
          __packs: { download(m: unknown): Promise<void> };
        })
          .__packs.download(m),
      manifest,
    );
    await settled(page);
    // Three chunks of the big file, one request for the small one.
    expect(requests).toEqual([
      `bytes=0-${CHUNK - 1}`,
      `bytes=${CHUNK}-${CHUNK * 2 - 1}`,
      `bytes=${CHUNK * 2}-${big.length - 1}`,
      "whole",
    ]);

    const whole = await fromPack(page, names.small);
    expect(whole.status).toBe(200);
    expect(whole.acceptRanges).toBe("bytes");
    expect(whole.bytes).toEqual([...small]);

    // What PMTiles asks for: a header, then a slice from the middle.
    const header = await fromPack(page, names.big, "bytes=0-126");
    expect(header.status).toBe(206);
    expect(header.contentRange).toBe(`bytes 0-126/${big.length}`);
    expect(header.bytes).toEqual([...big.slice(0, 127)]);
    const middle = await fromPack(
      page,
      names.big,
      `bytes=${CHUNK - 5}-${CHUNK + 4}`,
    );
    expect(middle.bytes).toEqual([...big.slice(CHUNK - 5, CHUNK + 5)]);
    const tail = await fromPack(page, names.big, "bytes=-50");
    expect(tail.bytes).toEqual([...big.slice(-50)]);
    const past = await fromPack(page, names.big, `bytes=${big.length}-`);
    expect(past.status).toBe(416);
    expect((await fromPack(page, "0".repeat(64) + ".pmtiles")).status).toBe(
      404,
    );

    // The files survive a reload (OPFS, not memory).
    await page.reload();
    await controlled(page);
    await page.evaluate(await packsBundle());
    expect((await fromPack(page, names.small)).bytes).toEqual([...small]);

    await page.evaluate(() =>
      (globalThis as unknown as {
        __packs: { remove(id: string): Promise<void> };
      })
        .__packs.remove("mv_e2e")
    );
    // Nothing of the pack is left to serve.
    expect((await fromPack(page, names.small)).status).toBe(404);
  }
});
