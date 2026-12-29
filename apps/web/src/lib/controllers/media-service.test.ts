import type { MediaFile } from "@jetlag/bridge";
import { LocalFileLost, MediaFileError, TransferError } from "@jetlag/client";
import { BridgeError } from "@jetlag/bridge";
import { expect, test } from "vitest";
import { peaksOf } from "./bridge-recorder.ts";
import {
  type BridgeMedia,
  type MediaApi,
  MediaService,
} from "./media-service.ts";

const file: MediaFile = {
  id: "local-1",
  kind: "audio",
  mime: "audio/webm",
  bytes: 1000,
  sha256: "a".repeat(64),
} as MediaFile;

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");

function setup(
  options: {
    uploads?: ("uploaded" | "failed")[];
    bridge?: Partial<BridgeMedia>;
    status?: string;
    fetch?: typeof fetch;
    cache?: { put(key: string, blob: Blob): Promise<void> };
  } = {},
) {
  const calls: string[] = [];
  const states = [...options.uploads ?? ["uploaded"]];
  const api = {
    create: () => {
      calls.push("create");
      return Promise.resolve({
        mediaId: "med_1",
        status: "pending",
        thumb: null,
        upload: {
          kind: "single",
          url: "https://b/put",
          headers: {},
          expiresAt: "2026-12-23T11:00:00Z",
        },
      });
    },
    upload: () => {
      calls.push("resume");
      return Promise.resolve({
        mediaId: "med_1",
        status: "uploading",
        thumb: null,
        upload: {
          kind: "single",
          uploaded: false,
          url: "https://b/put",
          headers: {},
          expiresAt: "2026-12-23T11:00:00Z",
        },
      });
    },
    complete: () => {
      calls.push("complete");
      return Promise.resolve({ mediaId: "med_1", status: "uploaded" });
    },
    get: () => {
      calls.push("get");
      return Promise.resolve({
        id: "med_1",
        status: options.status,
        thumb: { url: "https://b/thumb", expiresAt: "2026-12-23T10:10:00Z" },
        download: { url: "https://b/file", expiresAt: "2026-12-23T10:10:00Z" },
      });
    },
  } as unknown as MediaApi;
  let sent = 0;
  const bridge: BridgeMedia = {
    upload: () => {
      calls.push("put");
      sent += 1;
      return Promise.resolve();
    },
    uploadStatus: () => {
      const state = states[Math.min(sent - 1, states.length - 1)] ?? "uploaded";
      return Promise.resolve({
        mediaId: "med_1",
        state,
        bytesSent: 1000,
        thumbUploaded: true,
        completedParts: [],
      });
    },
    discard: () => Promise.resolve(),
    ...options.bridge,
  };
  const service = new MediaService({
    api,
    bridge,
    now: () => NOW,
    sleep: () => Promise.resolve(),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.cache === undefined ? {} : {
      cache: () => Promise.resolve(options.cache as never),
    }),
  });
  return { service, calls };
}

test("a picture the page made goes up with plain PUTs, not the bridge", async () => {
  const puts: { url: string; body: unknown }[] = [];
  const { service, calls } = setup({
    fetch: ((url: string, init: RequestInit) => {
      puts.push({ url, body: init.body });
      return Promise.resolve(new Response(null, { status: 200 }));
    }) as unknown as typeof fetch,
  });
  const picture = new Blob(["picture"], { type: "image/jpeg" });
  const thumb = new Blob(["thumb"], { type: "image/jpeg" });
  service.rememberHeld(
    { ...file, id: "page-1", kind: "image", mime: "image/jpeg" },
    picture,
    thumb,
  );
  const ids = await service.upload(
    "g1",
    [{ id: "page-1", kind: "image" }],
    context,
  );
  expect(ids).toEqual(["med_1"]);
  expect(calls).toEqual(["create", "complete"]);
  expect(puts).toEqual([{ url: "https://b/put", body: picture }]);
  expect(service.uploadOf("page-1")).toEqual({ state: "ready" });
});

test("a picture that was sent is kept by its media id, so it is there after a reload with no connection", async () => {
  const kept = new Map<string, Blob>();
  const { service } = setup({
    cache: {
      put: (key, blob) => {
        kept.set(key, blob);
        return Promise.resolve();
      },
    },
    fetch: (() =>
      Promise.resolve(
        new Response(null, { status: 200 }),
      )) as unknown as typeof fetch,
  });
  const picture = new Blob(["picture"], { type: "image/jpeg" });
  service.rememberHeld(
    { ...file, id: "page-1", kind: "image", mime: "image/jpeg" },
    picture,
    new Blob(["thumb"], { type: "image/jpeg" }),
  );
  await service.upload("g1", [{ id: "page-1", kind: "image" }], context);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect([...kept.keys()]).toEqual(["med_1/original"]);
  expect(kept.get("med_1/original")).toBe(picture);
});

const context = {
  idempotencyKey: "k",
  signal: new AbortController().signal,
};

test("a file is created, put, completed and named by its media id", async () => {
  const { service, calls } = setup();
  service.remember(file);
  // Only attached to a draft: not on its way, and not "waiting" either.
  expect(service.uploadOf("local-1")).toBeUndefined();
  const sending = service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  );
  // The first thing a send does is say the file is on its way, before the
  // server has answered: a photo just taken never shows "waiting".
  expect(service.uploadOf("local-1")?.state).toBe("uploading");
  const ids = await sending;
  expect(ids).toEqual(["med_1"]);
  expect(calls).toEqual(["create", "put", "complete"]);
  expect(service.uploadOf("local-1")).toEqual({ state: "ready" });
});

test("a failed put asks for fresh addresses and goes on", async () => {
  const { service, calls } = setup({ uploads: ["failed", "uploaded"] });
  service.remember(file);
  const ids = await service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  );
  expect(ids).toEqual(["med_1"]);
  expect(calls).toEqual(["create", "put", "resume", "put", "complete"]);
});

test("a retry after the page failed resumes the same media record", async () => {
  const { service, calls } = setup({
    uploads: ["failed", "failed", "failed", "uploaded"],
  });
  service.remember(file);
  await expect(
    service.upload("g1", [{ id: "local-1", kind: "audio" }], context),
  ).rejects.toMatchObject({
    fileId: "local-1",
    cause: expect.any(TransferError),
  });
  expect(service.uploadOf("local-1")?.state).toBe("paused");
  calls.length = 0;
  await service.upload("g1", [{ id: "local-1", kind: "audio" }], context);
  // No second record is made on the server.
  expect(calls[0]).toBe("resume");
  expect(calls).not.toContain("create");
});

test("a file the device does not have is lost", async () => {
  const { service } = setup();
  await expect(
    service.upload("g1", [{ id: "nope", kind: "image" }], context),
  ).rejects.toMatchObject({ fileId: "nope", cause: expect.any(LocalFileLost) });
});

test("addresses are asked for once and then served", async () => {
  const { service, calls } = setup();
  expect(service.thumb("med_1")).toBeUndefined();
  expect(await service.fetchDownload("med_1")).toBe("https://b/file");
  expect(service.thumb("med_1")).toBe("https://b/thumb");
  expect(calls.filter((c) => c === "get")).toHaveLength(1);
  // A queued file has no server address.
  expect(service.thumb("local-1")).toBeUndefined();
});

test("a put the shell refuses is a transfer failure, not a lost connection", async () => {
  const { service, calls } = setup({
    bridge: {
      upload: () =>
        Promise.reject(new BridgeError("failed", "url not allowed")),
    },
  });
  service.remember(file);
  const error = await service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  ).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MediaFileError);
  expect((error as MediaFileError).cause).toMatchObject({
    problemCode: "url.not_allowed",
  });
  // One request to the api, no resume storm.
  expect(calls).toEqual(["create"]);
  expect(service.uploadOf("local-1")?.state).toBe("paused");
});

test("a put the browser blocks ends as a transfer failure after three tries", async () => {
  const { service, calls } = setup({
    uploads: ["failed", "failed", "failed"],
  });
  service.remember(file);
  const error = await service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  ).catch((e: unknown) => e);
  expect((error as MediaFileError).cause).toBeInstanceOf(TransferError);
  expect(calls.filter((c) => c === "resume")).toHaveLength(2);
});

test("the sender's own file plays from the device until the server's copy is ready", async () => {
  const asked: string[] = [];
  const local = setup({
    status: "processing",
    bridge: {
      localUrl: (id) => {
        asked.push(id);
        return Promise.resolve(`blob:local/${id}`);
      },
    },
  });
  const { service } = local;
  service.remember(file);
  // Queued: by its local id, at once.
  expect(await service.fetchDownload("local-1")).toBe("blob:local/local-1");
  expect(service.download("local-1")).toBe("blob:local/local-1");
  expect(service.thumb("local-1")).toBe("blob:local/local-1");
  await service.upload("g1", [{ id: "local-1", kind: "audio" }], context);
  // Sent, and the server is still processing: still the device's file.
  expect(await service.fetchDownload("med_1")).toBe("blob:local/local-1");
  expect(asked).toEqual(["local-1"]);

  const ready = setup({
    status: "ready",
    bridge: { localUrl: (id) => Promise.resolve(`blob:local/${id}`) },
  });
  ready.service.remember(file);
  await ready.service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  );
  // Processed: the server's copy.
  expect(await ready.service.fetchDownload("med_1")).toBe("https://b/file");
  expect(ready.service.thumb("med_1")).toBe("https://b/thumb");
});

test("a dropped file has no local address", async () => {
  const { service } = setup({
    bridge: { localUrl: (id) => Promise.resolve(`blob:local/${id}`) },
  });
  service.remember(file);
  expect(await service.fetchDownload("local-1")).toBe("blob:local/local-1");
  await service.drop("local-1");
  expect(service.download("local-1")).toBeUndefined();
});

test("a file the shell cannot read is lost at once, and its upload shows failed", async () => {
  for (
    const bridge of [
      {
        upload: () => Promise.reject(new BridgeError("failed", "file changed")),
      },
      {
        uploadStatus: () =>
          Promise.resolve({
            mediaId: "med_1",
            state: "failed" as const,
            problemCode: "file.read",
            bytesSent: 0,
            thumbUploaded: false,
            completedParts: [],
          }),
      },
    ]
  ) {
    const { service, calls } = setup({ bridge });
    service.remember(file);
    const error = await service.upload(
      "g1",
      [{ id: "local-1", kind: "audio" }],
      context,
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({
      fileId: "local-1",
      cause: expect.any(LocalFileLost),
    });
    // No resume: no try would read it.
    expect(calls).not.toContain("resume");
    expect(service.uploadOf("local-1")?.state).toBe("failed");
  }
});

test("a file the server refuses names the file", async () => {
  const refusal = new Error("type");
  const api = {
    create: () => Promise.reject(refusal),
  };
  const refusing = new MediaService({
    api: api as unknown as MediaApi,
    bridge: {
      upload: () => Promise.resolve(),
      uploadStatus: () => Promise.reject(new Error("unused")),
      discard: () => Promise.resolve(),
    },
    now: () => NOW,
  });
  refusing.remember(file);
  const error = await refusing.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  ).catch((e: unknown) => e);
  expect(error).toMatchObject({ fileId: "local-1", cause: refusal });
});

test("peaks cover the recording in a hundred steps", () => {
  expect(peaksOf([])).toHaveLength(100);
  const peaks = peaksOf(
    Array.from({ length: 1000 }, (_, i) => (i < 500 ? 0 : 1)),
  );
  expect(peaks).toHaveLength(100);
  expect(peaks[10]).toBe(0);
  expect(peaks[90]).toBe(255);
});

function processing(
  state: { status: string; gets?: string[] },
  now: () => Temporal.Instant,
) {
  return new MediaService({
    api: {
      get: () => {
        state.gets?.push(state.status);
        return Promise.resolve({
          id: "med_9",
          status: state.status,
          thumb: null,
          download: state.status === "ready"
            ? { url: "https://b/ready", expiresAt: "2026-12-23T11:00:00Z" }
            : null,
        });
      },
    } as unknown as MediaApi,
    bridge: {
      upload: () => Promise.resolve(),
      uploadStatus: () => Promise.reject(new Error("unused")),
      discard: () => Promise.resolve(),
    },
    now,
  });
}

test("a file still processing is asked for again after a backoff, and plays once ready", async () => {
  const state = { status: "processing", gets: [] as string[] };
  let now = NOW;
  const service = processing(state, () => now);
  expect(await service.fetchDownload("med_9")).toBeUndefined();
  // Looked at right away again: the held address is still fresh.
  service.download("med_9");
  await Promise.resolve();
  expect(state.gets).toEqual(["processing"]);
  // After the backoff it is asked for again, on its own.
  state.status = "ready";
  now = now.add({ seconds: 3 });
  service.download("med_9");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(service.download("med_9")).toBe("https://b/ready");
  expect(state.gets).toEqual(["processing", "ready"]);
});

test("play or MediaReady asks again for a file whose address was held while it processed", async () => {
  const state = { status: "processing" };
  const service = processing(state, () => NOW);
  expect(await service.fetchDownload("med_9")).toBeUndefined();
  state.status = "ready";
  // The person pressed play: no reload needed.
  expect(await service.fetchDownload("med_9")).toBe("https://b/ready");
  // A ready address is kept when the feed says it is ready.
  state.status = "processing";
  service.refresh("med_9");
  expect(service.download("med_9")).toBe("https://b/ready");

  const other = processing({ status: "processing" }, () => NOW);
  expect(await other.fetchDownload("med_9")).toBeUndefined();
  other.refresh("med_9");
  // Dropped: the next look asks the server.
  expect(other.download("med_9")).toBeUndefined();
});
