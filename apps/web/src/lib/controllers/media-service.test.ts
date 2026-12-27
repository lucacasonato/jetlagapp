import type { MediaFile } from "@jetlag/bridge";
import { LocalFileLost } from "@jetlag/client";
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

function setup(options: { uploads?: ("uploaded" | "failed")[] } = {}) {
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
  };
  const service = new MediaService({
    api,
    bridge,
    now: () => NOW,
    sleep: () => Promise.resolve(),
  });
  return { service, calls };
}

const context = {
  idempotencyKey: "k",
  signal: new AbortController().signal,
};

test("a file is created, put, completed and named by its media id", async () => {
  const { service, calls } = setup();
  service.remember(file);
  expect(service.uploadOf("local-1")).toEqual({ state: "waiting" });
  const ids = await service.upload(
    "g1",
    [{ id: "local-1", kind: "audio" }],
    context,
  );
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
  ).rejects.toThrow("upload failed");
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
  ).rejects.toBeInstanceOf(LocalFileLost);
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

test("peaks cover the recording in a hundred steps", () => {
  expect(peaksOf([])).toHaveLength(100);
  const peaks = peaksOf(
    Array.from({ length: 1000 }, (_, i) => (i < 500 ? 0 : 1)),
  );
  expect(peaks).toHaveLength(100);
  expect(peaks[10]).toBe(0);
  expect(peaks[90]).toBe(255);
});
