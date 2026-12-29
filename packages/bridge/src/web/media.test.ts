import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MediaFile, MultipartPlan } from "../schemas.ts";
import type { DurationString, InstantString } from "../time.ts";
import type {
  AudioAnalyserLike,
  AudioContextLike,
  CanvasLike,
  MediaRecorderLike,
  ResponseLike,
  WebEnv,
} from "./env.ts";
import { createWebBridge } from "./index.ts";
import {
  FakeBlob,
  FakeBlobCtor,
  FakeDocument,
  fakeEnv,
  realCrypto,
} from "./test-env.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const PT5M = "PT5M" as DurationString;

/** Image APIs that record what they were asked to draw. */
function imageApis() {
  const canvases: { width: number; height: number; quality: number }[] = [];
  const closed = vi.fn();
  class FakeCanvas implements CanvasLike {
    readonly width: number;
    readonly height: number;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return { drawImage: () => {} };
    }
    convertToBlob(o: { type: string; quality: number }) {
      canvases.push({
        width: this.width,
        height: this.height,
        quality: o.quality,
      });
      return Promise.resolve(
        new FakeBlob(`jpeg-${this.width}x${this.height}`, o.type),
      );
    }
  }
  return {
    canvases,
    closed,
    apis: {
      createImageBitmap: () =>
        Promise.resolve({ width: 4000, height: 3000, close: closed }),
      OffscreenCanvas: FakeCanvas,
    } satisfies Partial<WebEnv>,
  };
}

function mediaEnv(extra: Partial<WebEnv> = {}, document = new FakeDocument()) {
  return { document, env: fakeEnv({ document, crypto: realCrypto, ...extra }) };
}

test("without a document or crypto, capture is unsupported", async () => {
  const bridge = createWebBridge({ env: fakeEnv() });
  for (
    const c of [
      "media.photo.v1",
      "media.video.v1",
      "media.library.v1",
      "media.audio.v1",
    ]
  ) {
    expect(bridge.capabilities.has(c)).toBe(false);
  }
  await expect(
    bridge.media.capturePhoto({ lens: "default", maxEdge: 1024, quality: 0.8 }),
  ).rejects.toMatchObject({
    code: "unsupported",
    capability: "media.photo.v1",
  });
});

test("capturePhoto re-encodes to maxEdge and makes a 320 px thumbnail", async () => {
  const img = imageApis();
  const { env, document } = mediaEnv(img.apis);
  document.picks = () => [new FakeBlob("raw-photo-with-exif", "image/heic")];
  const bridge = createWebBridge({ env });

  const file = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 1024,
    quality: 0.8,
  });
  expect(document.inputs[0]).toMatchObject({
    type: "file",
    accept: "image/*",
    capture: "environment",
    multiple: false,
  });
  expect(img.canvases).toEqual([
    { width: 1024, height: 768, quality: 0.8 },
    { width: 320, height: 240, quality: 0.7 },
  ]);
  expect(img.closed).toHaveBeenCalledTimes(2);
  expect(file).toMatchObject({
    kind: "image",
    mime: "image/jpeg",
    width: 1024,
    height: 768,
    bytes: "jpeg-1024x768".length,
  });
  expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(file.thumbSha256).toMatch(/^[0-9a-f]{64}$/);
  expect(file.thumbSha256).not.toBe(file.sha256);
});

test("capturePhoto never upscales", async () => {
  const img = imageApis();
  const { env, document } = mediaEnv(img.apis);
  document.picks = () => [new FakeBlob("x", "image/jpeg")];
  const bridge = createWebBridge({ env });
  const file = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 8000,
    quality: 1,
  });
  expect([file.width, file.height]).toEqual([4000, 3000]);
});

test("capturePhoto passes the raw file through when it can't re-encode", async () => {
  const { env, document } = mediaEnv();
  document.picks = () => [new FakeBlob("raw", "image/jpeg")];
  const bridge = createWebBridge({ env });
  const file = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 1024,
    quality: 0.8,
  });
  expect(file).toMatchObject({ kind: "image", mime: "image/jpeg", bytes: 3 });
  expect(file).not.toHaveProperty("width");
  expect(file).not.toHaveProperty("thumbSha256");
});

test("the file hash is the real SHA-256", async () => {
  const { env, document } = mediaEnv();
  document.picks = () => [new FakeBlob("abc", "image/jpeg")];
  const bridge = createWebBridge({ env });
  const file = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 10,
    quality: 1,
  });
  expect(file.sha256).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("cancelling the picker rejects with cancelled", async () => {
  const { env, document } = mediaEnv();
  document.picks = () => null;
  const bridge = createWebBridge({ env });
  await expect(
    bridge.media.capturePhoto({ lens: "default", maxEdge: 1024, quality: 0.8 }),
  ).rejects.toMatchObject({ code: "cancelled" });
  await expect(
    bridge.media.captureVideo({ maxDuration: PT5M, maxEdge: 1080 }),
  ).rejects.toMatchObject({ code: "cancelled" });
  expect(
    await bridge.media.pickFromLibrary({
      kinds: ["image"],
      multiple: true,
      maxEdge: 1024,
      quality: 0.8,
    }),
  ).toEqual([]);
});

test("captureVideo passes the file through", async () => {
  const { env, document } = mediaEnv();
  document.picks = () => [new FakeBlob("video-bytes", "video/mp4")];
  const bridge = createWebBridge({ env });
  const file = await bridge.media.captureVideo({
    maxDuration: PT5M,
    maxEdge: 1080,
  });
  expect(document.inputs[0]).toMatchObject({
    accept: "video/*",
    capture: "environment",
  });
  expect(file).toMatchObject({ kind: "video", mime: "video/mp4", bytes: 11 });
});

test("pickFromLibrary handles several files of both kinds", async () => {
  const img = imageApis();
  const { env, document } = mediaEnv(img.apis);
  document.picks = () => [
    new FakeBlob("a", "image/png"),
    new FakeBlob("clip", "video/mp4"),
  ];
  const bridge = createWebBridge({ env });
  const files = await bridge.media.pickFromLibrary({
    kinds: ["image", "video"],
    multiple: true,
    maxEdge: 2048,
    quality: 0.9,
  });
  expect(document.inputs[0]).toMatchObject({
    accept: "image/*,video/*",
    multiple: true,
  });
  expect(files.map((f) => f.kind)).toEqual(["image", "video"]);
  expect(new Set(files.map((f) => f.id)).size).toBe(2);
});

// --- Audio ------------------------------------------------------------------

function audioApis(options: { denyMic?: boolean } = {}) {
  const state = {
    recorder: null as FakeRecorder | null,
    stopped: 0,
    level: 128,
    contexts: 0,
    closed: 0,
  };
  class FakeRecorder implements MediaRecorderLike {
    static isTypeSupported(m: string) {
      return m === "audio/webm;codecs=opus";
    }
    readonly mimeType: string;
    ondataavailable: MediaRecorderLike["ondataavailable"] = null;
    onstop: MediaRecorderLike["onstop"] = null;
    onerror: MediaRecorderLike["onerror"] = null;
    started = false;
    constructor(_s: unknown, o?: { mimeType: string }) {
      this.mimeType = o?.mimeType ?? "";
      state.recorder = this;
    }
    start() {
      this.started = true;
    }
    paused = false;
    pause() {
      this.paused = true;
    }
    resume() {
      this.paused = false;
    }
    stop() {
      this.ondataavailable?.({
        data: new FakeBlob("opus-data", this.mimeType),
      });
      this.onstop?.();
    }
  }
  class FakeContext implements AudioContextLike {
    constructor() {
      state.contexts++;
    }
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    createAnalyser(): AudioAnalyserLike {
      return {
        fftSize: 0,
        getByteTimeDomainData: (into) => into.fill(state.level),
      };
    }
    close() {
      state.closed++;
      return Promise.resolve();
    }
  }
  const env = {
    MediaRecorder: FakeRecorder,
    AudioContext: FakeContext,
    Blob: FakeBlobCtor,
  } satisfies Partial<WebEnv>;
  const navigator = {
    mediaDevices: {
      getUserMedia: () =>
        options.denyMic
          ? Promise.reject(new Error("NotAllowedError"))
          : Promise.resolve({
            getTracks: () => [{ stop: () => state.stopped++ }],
          }),
    },
  };
  return { state, env, navigator };
}

function audioBridge(options: { denyMic?: boolean } = {}) {
  const audio = audioApis(options);
  const time = { now: 0 };
  const env = fakeEnv(
    { ...audio.env, crypto: realCrypto, now: () => time.now },
    audio.navigator,
  );
  return { ...audio, time, bridge: createWebBridge({ env }) };
}

test("recordAudio records until stopAudio and reports the duration", async () => {
  const { bridge, state, time } = audioBridge();
  const levels: number[] = [];
  bridge.media.addListener("audioLevel", (e) => levels.push(e.level));

  const recording = bridge.media.recordAudio({ maxDuration: PT5M });
  await vi.advanceTimersByTimeAsync(0);
  expect(state.recorder?.started).toBe(true);
  // Opus/WebM is the supported type, mp4 is not.
  expect(state.recorder?.mimeType).toBe("audio/webm;codecs=opus");

  state.level = 128 + 64; // half scale
  time.now = 2_345;
  await vi.advanceTimersByTimeAsync(300);
  expect(levels).toHaveLength(3);
  expect(levels[0]).toBeCloseTo(0.5, 2);

  await bridge.media.stopAudio();
  const file = await recording;
  expect(file).toMatchObject({
    kind: "audio",
    mime: "audio/webm;codecs=opus",
    duration: "PT2.345S",
    bytes: 9,
  });
  expect(state.stopped).toBe(1);
  expect(state.closed).toBe(1);

  // The meter stops with the recording.
  await vi.advanceTimersByTimeAsync(500);
  expect(levels).toHaveLength(3);
});

test("a paused recording stays one file, and the pause does not count", async () => {
  const { bridge, state, time } = audioBridge();
  expect(bridge.capabilities.has("media.audioPause.v1")).toBe(true);
  const levels: number[] = [];
  bridge.media.addListener("audioLevel", (e) => levels.push(e.level));
  const recording = bridge.media.recordAudio({ maxDuration: PT5M });
  await vi.advanceTimersByTimeAsync(0);
  state.level = 128 + 64;
  time.now = 1_000;
  await bridge.media.pauseAudio();
  expect(state.recorder?.paused).toBe(true);
  const heard = levels.length;
  // Paused for a minute: no levels, and no time.
  time.now = 61_000;
  await vi.advanceTimersByTimeAsync(500);
  expect(levels).toHaveLength(heard);
  await bridge.media.resumeAudio();
  expect(state.recorder?.paused).toBe(false);
  time.now = 62_500;
  await vi.advanceTimersByTimeAsync(100);
  expect(levels.length).toBeGreaterThan(heard);
  await bridge.media.stopAudio();
  expect(await recording).toMatchObject({ duration: "PT2.5S" });
});

test("recordAudio stops by itself at maxDuration", async () => {
  const { bridge, state, time } = audioBridge();
  const recording = bridge.media.recordAudio({
    maxDuration: "PT30S" as DurationString,
  });
  await vi.advanceTimersByTimeAsync(0);
  time.now = 30_000;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await recording).toMatchObject({ duration: "PT30S" });
  expect(state.stopped).toBe(1);
});

test("cancelAudio rejects with cancelled and releases the microphone", async () => {
  const { bridge, state } = audioBridge();
  const recording = bridge.media.recordAudio({ maxDuration: PT5M });
  const assertion = expect(recording).rejects.toMatchObject({
    code: "cancelled",
  });
  await vi.advanceTimersByTimeAsync(0);
  await bridge.media.cancelAudio();
  await assertion;
  expect(state.stopped).toBe(1);
  // A new recording can start again.
  const again = bridge.media.recordAudio({ maxDuration: PT5M });
  await vi.advanceTimersByTimeAsync(0);
  await bridge.media.stopAudio();
  await again;
});

test("only one recording at a time", async () => {
  const { bridge } = audioBridge();
  const first = bridge.media.recordAudio({ maxDuration: PT5M });
  await vi.advanceTimersByTimeAsync(0);
  await expect(bridge.media.recordAudio({ maxDuration: PT5M })).rejects
    .toMatchObject({
      code: "busy",
    });
  await bridge.media.stopAudio();
  await first;
});

test("a denied microphone is permissionDenied", async () => {
  const { bridge } = audioBridge({ denyMic: true });
  await expect(bridge.media.recordAudio({ maxDuration: PT5M })).rejects
    .toMatchObject({
      code: "permissionDenied",
    });
});

test("stopAudio and cancelAudio with nothing recording do nothing", async () => {
  const { bridge } = audioBridge();
  await bridge.media.stopAudio();
  await bridge.media.cancelAudio();
});

test("audio level events are unsupported without AudioContext", () => {
  const audio = audioApis();
  const { AudioContext: _a, ...rest } = audio.env;
  const bridge = createWebBridge({
    env: fakeEnv({ ...rest, crypto: realCrypto }, audio.navigator),
  });
  expect(bridge.capabilities.has("media.audio.v1")).toBe(true);
  expect(bridge.capabilities.has("media.audioLevel.v1")).toBe(false);
  expect(() => bridge.media.addListener("audioLevel", () => {})).toThrow(
    /not supported/,
  );
});

// --- Upload -----------------------------------------------------------------

interface Put {
  url: string;
  size: number;
  headers: Record<string, string> | undefined;
}

function uploadBridge(
  respond: (url: string, n: number) => Partial<ResponseLike> | Error,
) {
  const puts: Put[] = [];
  const document = new FakeDocument();
  const fetch: NonNullable<WebEnv["fetch"]> = (url, init) => {
    puts.push({ url, size: init.body.size, headers: init.headers });
    const r = respond(url, puts.length);
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      ...r,
    });
  };
  const env = fakeEnv({ document, crypto: realCrypto, fetch });
  return { puts, document, bridge: createWebBridge({ env }) };
}

const etag = (tag: string) => ({
  headers: { get: (n: string) => n === "ETag" ? tag : null },
});

function capture(
  { bridge, document }: ReturnType<typeof uploadBridge>,
  bytes: number,
): Promise<MediaFile> {
  document.picks =
    () => [new FakeBlob(new Uint8Array(bytes).fill(7), "video/mp4")];
  return bridge.media.captureVideo({ maxDuration: PT5M, maxEdge: 1080 });
}

function multipart(
  mediaId: string,
  partSize: number,
  urls: string[],
): MultipartPlan {
  return {
    mediaId,
    thumb: null,
    upload: {
      kind: "multipart",
      uploadId: "u",
      partSize,
      parts: urls.map((url, i) => ({ n: i + 1, url })),
      expiresAt: "2026-12-23T12:00:00.000Z" as InstantString,
    },
  };
}

const settled = () => vi.advanceTimersByTimeAsync(0);

test("single upload PUTs the file with its content type", async () => {
  const ctx = uploadBridge(() => ({}));
  const file = await capture(ctx, 100);
  const plan: MultipartPlan = {
    mediaId: "m1",
    thumb: null,
    upload: { kind: "single", url: "https://bucket.example/put/m1" },
  };
  await ctx.bridge.media.upload(file, plan);
  await settled();
  expect(ctx.puts).toEqual([
    {
      url: "https://bucket.example/put/m1",
      size: 100,
      headers: { "Content-Type": "video/mp4" },
    },
  ]);
  expect(await ctx.bridge.media.uploadStatus("m1")).toMatchObject({
    state: "uploaded",
    bytesSent: 100,
  });
});

test("multipart upload slices parts and collects ETags", async () => {
  const ctx = uploadBridge((_u, n) => etag(`"etag${n}"`));
  const file = await capture(ctx, 25);
  const plan = multipart(
    "m2",
    10,
    [1, 2, 3].map((n) => `https://bucket.example/p${n}`),
  );
  await ctx.bridge.media.upload(file, plan);
  await settled();
  expect(ctx.puts.map((p) => p.size)).toEqual([10, 10, 5]);
  expect(ctx.puts.every((p) => p.headers === undefined)).toBe(true);
  expect(await ctx.bridge.media.uploadStatus("m2")).toEqual({
    mediaId: "m2",
    state: "uploaded",
    bytesSent: 25,
    thumbUploaded: false,
    completedParts: [
      { n: 1, etag: '"etag1"' },
      { n: 2, etag: '"etag2"' },
      { n: 3, etag: '"etag3"' },
    ],
  });
});

test("a failed part leaves the status failed, and a new plan resumes after it", async () => {
  let failOn: number | null = 2;
  const ctx = uploadBridge((_u, n) =>
    n === failOn ? { ok: false, status: 503 } : etag(`"e${n}"`)
  );
  const file = await capture(ctx, 25);
  const plan = (urls: string[]) => multipart("m3", 10, urls);
  const urls = ["https://b/1", "https://b/2", "https://b/3"];

  await ctx.bridge.media.upload(file, plan(urls));
  await settled();
  expect(await ctx.bridge.media.uploadStatus("m3")).toMatchObject({
    state: "failed",
    problemCode: "http.503",
    bytesSent: 10,
    completedParts: [{ n: 1, etag: '"e1"' }],
  });

  failOn = null;
  ctx.puts.length = 0;
  await ctx.bridge.media.upload(file, plan(urls.map((u) => `${u}?fresh`)));
  await settled();
  // Part 1 is not sent again.
  expect(ctx.puts.map((p) => p.url)).toEqual([
    "https://b/2?fresh",
    "https://b/3?fresh",
  ]);
  const status = await ctx.bridge.media.uploadStatus("m3");
  expect(status).toMatchObject({ state: "uploaded", bytesSent: 25 });
  expect(status.completedParts.map((p) => p.n)).toEqual([1, 2, 3]);
  expect(status).not.toHaveProperty("problemCode");
});

test("a part response without ETag fails the upload", async () => {
  const ctx = uploadBridge(() => ({}));
  const file = await capture(ctx, 5);
  await ctx.bridge.media.upload(file, multipart("m4", 10, ["https://b/1"]));
  await settled();
  expect(await ctx.bridge.media.uploadStatus("m4")).toMatchObject({
    state: "failed",
    problemCode: "etag.missing",
  });
});

test("network errors fail the upload without throwing", async () => {
  const ctx = uploadBridge(() => new Error("offline"));
  const file = await capture(ctx, 5);
  await ctx.bridge.media.upload(file, {
    mediaId: "m5",
    thumb: null,
    upload: { kind: "single", url: "https://b/x" },
  });
  await settled();
  expect(await ctx.bridge.media.uploadStatus("m5")).toMatchObject({
    state: "failed",
    problemCode: "network",
  });
});

test("the thumbnail goes up first", async () => {
  const img = imageApis();
  const puts: string[] = [];
  const document = new FakeDocument();
  document.picks = () => [new FakeBlob("raw", "image/jpeg")];
  const bridge = createWebBridge({
    env: fakeEnv({
      document,
      crypto: realCrypto,
      ...img.apis,
      fetch: (url) => {
        puts.push(url);
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => null },
        });
      },
    }),
  });
  const file = await bridge.media.capturePhoto({
    lens: "default",
    maxEdge: 1024,
    quality: 0.8,
  });
  await bridge.media.upload(file, {
    mediaId: "m6",
    thumb: { url: "https://b/thumb" },
    upload: { kind: "single", url: "https://b/main" },
  });
  await settled();
  expect(puts).toEqual(["https://b/thumb", "https://b/main"]);
  expect(await bridge.media.uploadStatus("m6")).toMatchObject({
    state: "uploaded",
    thumbUploaded: true,
  });
});

test("upload of an unknown file and status of an unknown upload", async () => {
  const ctx = uploadBridge(() => ({}));
  const file = await capture(ctx, 5);
  await expect(
    ctx.bridge.media.upload({ ...file, id: "nope" }, {
      mediaId: "m7",
      thumb: null,
      upload: { kind: "single", url: "https://b/x" },
    }),
  ).rejects.toMatchObject({ code: "notFound" });
  expect(await ctx.bridge.media.uploadStatus("never")).toMatchObject({
    state: "unknown",
  });
});

test("signed headers go out as given, on the thumbnail and the file", async () => {
  const ctx = uploadBridge(() => ({}));
  const file = await capture(ctx, 100);
  await ctx.bridge.media.upload(file, {
    mediaId: "m8",
    thumb: null,
    upload: {
      kind: "single",
      url: "https://b/x",
      headers: { "x-amz-checksum-sha256": "abc=" },
    },
  });
  await settled();
  expect(ctx.puts[0]!.headers).toEqual({
    "Content-Type": "video/mp4",
    "x-amz-checksum-sha256": "abc=",
  });
});

test("a resume plan skips the parts the bucket already has", async () => {
  const ctx = uploadBridge((_u, n) => etag(`"new${n}"`));
  const file = await capture(ctx, 25);
  const plan = multipart("m9", 10, ["https://b/p3"]);
  if (plan.upload.kind !== "multipart") throw new Error("unreachable");
  plan.upload.parts = [{ n: 3, url: "https://b/p3" }];
  plan.upload.completed = [{ n: 1, etag: '"a"' }, { n: 2, etag: '"b"' }];
  await ctx.bridge.media.upload(file, plan);
  await settled();
  expect(ctx.puts.map((p) => p.url)).toEqual(["https://b/p3"]);
  expect(await ctx.bridge.media.uploadStatus("m9")).toMatchObject({
    state: "uploaded",
    bytesSent: 25,
    completedParts: [
      { n: 1, etag: '"a"' },
      { n: 2, etag: '"b"' },
      { n: 3, etag: '"new1"' },
    ],
  });
});

test("a local file plays from one object URL until it is discarded", async () => {
  const made: unknown[] = [];
  const revoked: string[] = [];
  const document = new FakeDocument();
  const bridge = createWebBridge({
    env: fakeEnv({
      document,
      crypto: realCrypto,
      fetch: () => Promise.reject(new Error("unused")),
      objectUrls: {
        create: (blob) => {
          made.push(blob);
          return `blob:local/${made.length}`;
        },
        revoke: (url) => revoked.push(url),
      },
    }),
  });
  expect(bridge.capabilities.has("media.localUrl.v1")).toBe(true);
  const file = await capture({ bridge, document, puts: [] }, 5);
  expect(await bridge.media.localUrl(file.id)).toBe("blob:local/1");
  expect(await bridge.media.localUrl(file.id)).toBe("blob:local/1");
  expect(made).toHaveLength(1);
  await bridge.media.discard(file.id);
  expect(revoked).toEqual(["blob:local/1"]);
  await expect(bridge.media.localUrl(file.id)).rejects.toMatchObject({
    code: "notFound",
  });
});

test("discard forgets the file", async () => {
  const ctx = uploadBridge(() => ({}));
  const file = await capture(ctx, 5);
  await ctx.bridge.media.discard(file.id);
  await expect(
    ctx.bridge.media.upload(file, {
      mediaId: "m10",
      thumb: null,
      upload: { kind: "single", url: "https://b/x" },
    }),
  ).rejects.toMatchObject({ code: "notFound" });
});
