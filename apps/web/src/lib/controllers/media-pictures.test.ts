// The pictures of the feed (03 §9.6): which size a bubble loads, what is kept
// on the device by media id and size, and how the server's copy is doing.
import { expect, test } from "vitest";
import {
  type BridgeMedia,
  type MediaApi,
  MediaService,
} from "./media-service.ts";

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");

type View = Awaited<ReturnType<MediaApi["get"]>>;

const SOON = "2026-12-23T10:10:00Z";
const variant = (size: 320 | 1024 | 2048, format: "jpeg" | "avif") => ({
  size,
  format,
  url: `https://b/1/${size}.${format}`,
  expiresAt: SOON,
});
const READY_VARIANTS = [
  variant(320, "jpeg"),
  variant(1024, "jpeg"),
  variant(2048, "jpeg"),
  variant(320, "avif"),
  variant(1024, "avif"),
  variant(2048, "avif"),
];

/** A cache in memory, with the parts of `BlobCache` the service uses. */
class MemoryCache {
  readonly files = new Map<string, Blob>();
  cleared = 0;
  keys(prefix = "") {
    return [...this.files.keys()].filter((k) => k.startsWith(prefix));
  }
  get(key: string) {
    return Promise.resolve(this.files.get(key));
  }
  put(key: string, blob: Blob) {
    this.files.set(key, blob);
    return Promise.resolve();
  }
  clear() {
    this.cleared++;
    this.files.clear();
    return Promise.resolve();
  }
  close() {}
}

function pictures(
  options: {
    view?: () => Partial<View> | Promise<never>;
    cache?: MemoryCache;
    avif?: boolean;
    pixelRatio?: number;
  } = {},
) {
  const fetched: string[] = [];
  const revoked: string[] = [];
  let made = 0;
  const cache = options.cache ?? new MemoryCache();
  const service = new MediaService({
    api: {
      get: () => {
        const view = options.view?.() ?? {
          id: "med_1",
          status: "ready",
          mime: "image/jpeg",
          thumb: { url: "https://b/1/320.jpeg", expiresAt: SOON },
          download: { url: "https://b/1/2048.jpeg", expiresAt: SOON },
          variants: READY_VARIANTS,
        };
        return Promise.resolve(view) as Promise<View>;
      },
    } as unknown as MediaApi,
    bridge: {} as BridgeMedia,
    now: () => NOW,
    fetch: ((url: string) => {
      fetched.push(url);
      return Promise.resolve(new Response(new Blob([url])));
    }) as unknown as typeof fetch,
    cache: () => Promise.resolve(cache as never),
    pixelRatio: () => options.pixelRatio ?? 3,
    objectUrls: {
      create: () => `blob:made/${++made}`,
      revoke: (url) => revoked.push(url),
    },
  });
  if (options.avif === true) service.supportAvif(true);
  return { service, fetched, revoked, cache };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Draws until the picture has what it can have: the service asks as it goes. */
async function settle(service: MediaService, id = "med_1") {
  let last = service.picture(id);
  for (let i = 0; i < 10; i++) {
    await tick();
    last = service.picture(id);
  }
  return last;
}

test("a bubble shows the 320 first, then the 1024 that fits a 3x screen, as AVIF where it decodes", async () => {
  const { service, fetched } = pictures({ avif: true });
  // Nothing is known yet.
  expect(service.picture("med_1")).toEqual({});
  const picture = await settle(service);
  expect(picture.src).toMatch(/^blob:made\//);
  expect(picture.placeholder).toMatch(/^blob:made\//);
  expect(picture.placeholder).not.toBe(picture.src);
  expect(fetched.sort()).toEqual([
    "https://b/1/1024.avif",
    "https://b/1/320.avif",
  ]);
});

test("without AVIF the JPEG is asked for, and a 1x screen needs only the 320", async () => {
  const sharp = pictures({ pixelRatio: 3 });
  await settle(sharp.service);
  expect(sharp.fetched.sort()).toEqual([
    "https://b/1/1024.jpeg",
    "https://b/1/320.jpeg",
  ]);
  const plain = pictures({ pixelRatio: 1 });
  const picture = await settle(plain.service);
  expect(plain.fetched).toEqual(["https://b/1/320.jpeg"]);
  // The small one is the sharp one: nothing to cross-fade from.
  expect(picture.placeholder).toBeUndefined();
  expect(picture.src).toMatch(/^blob:made\//);
});

test("the first draw has the server's 320 to show before it has loaded", async () => {
  const { service } = pictures();
  service.picture("med_1");
  await tick();
  // The cache is open and the addresses are in: the 320 is an address, until
  // the file itself is on the device.
  expect(service.picture("med_1").placeholder).toBe("https://b/1/320.jpeg");
});

test("a picture seen is kept by media id and size, so a new address, or none, does not lose it", async () => {
  const cache = new MemoryCache();
  const first = pictures({ cache, avif: true });
  await settle(first.service);
  expect(cache.keys().sort()).toEqual(["med_1/1024.avif", "med_1/320.avif"]);

  // A later visit with no connection at all: nothing is fetched.
  let asked = 0;
  const later = pictures({
    cache,
    avif: true,
    view: () => {
      asked++;
      return Promise.reject(new Error("offline")) as Promise<never>;
    },
  });
  const picture = await settle(later.service);
  expect(asked).toBeGreaterThan(0);
  expect(later.fetched).toEqual([]);
  expect(picture.src).toMatch(/^blob:made\//);
  expect(picture.placeholder).toMatch(/^blob:made\//);
});

test("the cache key ignores the signature of the address", async () => {
  const cache = new MemoryCache();
  await settle(pictures({ cache, avif: true }).service);
  const resigned = pictures({
    cache,
    avif: true,
    view: () => ({
      id: "med_1",
      status: "ready",
      mime: "image/jpeg",
      variants: READY_VARIANTS.map((v) => ({
        ...v,
        url: `${v.url}?X-Amz-Signature=other`,
      })),
    }),
  });
  await settle(resigned.service);
  expect(resigned.fetched).toEqual([]);
});

test("a 2048 already on the device (from the viewer) is what the bubble shows, with no 1024 asked for", async () => {
  const cache = new MemoryCache();
  cache.files.set("med_1/2048.jpg", new Blob(["large"]));
  cache.files.set("med_1/320.jpg", new Blob(["small"]));
  const { service, fetched } = pictures({ cache });
  const picture = await settle(service);
  expect(fetched).toEqual([]);
  expect(picture.src).toMatch(/^blob:made\//);
  expect(picture.placeholder).toMatch(/^blob:made\//);
});

test("the viewer loads the 2048 and shows the bubble's picture until it is there", async () => {
  const { service, fetched } = pictures();
  await settle(service);
  const before = service.large("med_1");
  expect(before.src).toBeUndefined();
  expect(before.placeholder).toMatch(/^blob:made\//);
  expect(fetched).toContain("https://b/1/2048.jpeg");
  await tick();
  await tick();
  expect(service.large("med_1").src).toMatch(/^blob:made\//);
});

test("a picture only the sender has, before the worker: their upload, never the small preview", async () => {
  const { service, fetched } = pictures({
    view: () => ({
      id: "med_1",
      status: "processing",
      mime: "image/jpeg",
      thumb: { url: "https://b/1/own-thumb", expiresAt: SOON },
      download: { url: "https://b/1/original", expiresAt: SOON },
      variants: [],
    }),
  });
  const picture = await settle(service);
  expect(fetched.sort()).toEqual([
    "https://b/1/original",
    "https://b/1/own-thumb",
  ]);
  expect(picture.src).toMatch(/^blob:made\//);
  expect(picture.preview).toBeUndefined();
});

test("while the worker has not made the sizes, the preview shows, as a preview", async () => {
  const { service } = pictures({
    view: () => ({
      id: "med_1",
      status: "processing",
      mime: "image/jpeg",
      // What others are given: only the 320 the worker made from the thumb.
      thumb: { url: "https://b/1/preview", expiresAt: SOON },
      download: null,
      variants: [variant(320, "jpeg")],
    }),
  });
  const picture = await settle(service);
  expect(picture.src).toMatch(/^blob:made\//);
  expect(picture.preview).toBe(true);
  expect(service.health("med_1")).toBe("processing");
});

test("a file the server refuses, or leaves processing for too long, is failed, and Try again gives it time", async () => {
  let now = NOW;
  const state = { status: "processing" };
  const service = new MediaService({
    api: {
      get: () =>
        Promise.resolve({
          id: "med_1",
          status: state.status,
          committedAt: NOW.toString(),
          thumb: null,
          download: null,
          variants: [],
        }),
    } as unknown as MediaApi,
    bridge: {} as BridgeMedia,
    now: () => now,
  });
  const look = async () => {
    service.picture("med_1");
    await tick();
    return service.health("med_1");
  };
  expect(await look()).toBe("processing");
  now = NOW.add({ minutes: 4 });
  expect(service.health("med_1")).toBe("processing");
  now = NOW.add({ minutes: 6 });
  expect(service.health("med_1")).toBe("failed");
  // Try again asks the server anew and starts the wait again.
  service.recheck("med_1");
  expect(await look()).toBe("processing");
  state.status = "rejected";
  service.recheck("med_1");
  expect(await look()).toBe("failed");
  state.status = "ready";
  service.recheck("med_1");
  expect(await look()).toBe("ready");
});

test("signing out forgets the pictures on the device: memory, addresses and the cache", async () => {
  const { service, revoked, cache } = pictures({ avif: true });
  await settle(service);
  expect(cache.keys()).not.toEqual([]);
  await service.forget();
  expect(cache.cleared).toBe(1);
  expect(cache.keys()).toEqual([]);
  expect(revoked.length).toBeGreaterThanOrEqual(2);
});
