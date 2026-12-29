import { describe, expect, it, vi } from "vitest";
import { isBridgeError } from "../errors.ts";
import type { BridgeHello, MediaFile, MultipartPlan } from "../schemas.ts";
import { BRIDGE_VERSION } from "../version.ts";
import { createNativeBridge } from "./index.ts";
import type { NativeBridgePlugin } from "./index.ts";

const capabilities = [
  "media.photo.v1",
  "media.audio.v1",
  "media.audioLevel.v1",
  "media.upload.v1",
  "media.uploadEvents.v1",
];

const hello = (caps: string[]): BridgeHello => ({
  bridgeVersion: BRIDGE_VERSION,
  nativeBuild: "1",
  platform: "android",
  osVersion: "16",
  locale: "en",
  capabilities: caps,
});

const file = {
  id: "f1",
  kind: "image",
  mime: "image/jpeg",
  bytes: 10,
  sha256: "a".repeat(64),
  thumbSha256: "b".repeat(64),
  width: 4,
  height: 3,
};

const plan = {
  mediaId: "med_1",
  thumb: { url: "https://b/t", headers: { "x-amz-checksum-sha256": "x=" } },
  upload: { kind: "single", url: "https://b/m" },
} as MultipartPlan;

const photoOptions = { lens: "default", maxEdge: 2048, quality: 0.8 } as const;

function plugin(over: Partial<NativeBridgePlugin> = {}): NativeBridgePlugin {
  return { hello: () => Promise.resolve(hello(capabilities)), ...over };
}

describe("native media", () => {
  it("validates what the shell returns", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({ capturePhoto: () => Promise.resolve(file) }),
    });
    expect(await bridge.media.capturePhoto(photoOptions)).toEqual(file);

    const bad = await createNativeBridge({
      plugin: plugin({ capturePhoto: () => Promise.resolve({ id: "x" }) }),
    });
    await expect(bad.media.capturePhoto(photoOptions)).rejects.toThrow();
  });

  it("turns shell error codes into bridge errors", async () => {
    const bridge = await createNativeBridge({
      plugin: plugin({
        capturePhoto: () =>
          Promise.reject(
            Object.assign(new Error("no"), { code: "permissionDenied" }),
          ),
        recordAudio: () => Promise.reject(new Error("boom")),
      }),
    });
    const photo = await bridge.media.capturePhoto(photoOptions)
      .catch((e: unknown) => e);
    expect(isBridgeError(photo, "permissionDenied")).toBe(true);
    const audio = await bridge.media.recordAudio({
      maxDuration: "PT5M" as never,
    }).catch((e: unknown) => e);
    expect(isBridgeError(audio, "failed")).toBe(true);
  });

  it("passes the file and plan to the shell and reads the status", async () => {
    const uploadMedia = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin({
        uploadMedia,
        mediaUploadStatus: ({ mediaId }) =>
          Promise.resolve({
            mediaId,
            state: "uploading",
            bytesSent: 5,
            thumbUploaded: true,
            completedParts: [{ n: 1, etag: '"e"' }],
          }),
      }),
    });
    await bridge.media.upload(file as MediaFile, plan);
    expect(uploadMedia).toHaveBeenCalledWith({ file, plan });
    expect(await bridge.media.uploadStatus("med_1")).toMatchObject({
      state: "uploading",
      completedParts: [{ n: 1, etag: '"e"' }],
    });
  });

  it("subscribes to plugin events and stops after remove", async () => {
    let emit: (payload: unknown) => void = () => {};
    const removed = vi.fn(() => Promise.resolve());
    const bridge = await createNativeBridge({
      plugin: plugin({
        addListener: (_event, callback) => {
          emit = callback;
          return Promise.resolve({ remove: removed });
        },
      }),
    });
    const levels: number[] = [];
    const handle = bridge.media.addListener(
      "audioLevel",
      (e) => levels.push(e.level),
    );
    emit({ level: 0.5 });
    emit({ level: "loud" });
    expect(levels).toEqual([0.5]);
    handle.remove();
    emit({ level: 0.7 });
    expect(levels).toEqual([0.5]);
    await Promise.resolve();
    expect(removed).toHaveBeenCalled();
  });

  it("picks from the library through the shell and checks the files", async () => {
    const pickMediaFromLibrary = vi.fn(() =>
      Promise.resolve({ files: [file] })
    );
    const options = {
      kinds: ["image" as const, "video" as const],
      multiple: true,
      maxEdge: 2048,
      quality: 0.8,
    };
    const bridge = await createNativeBridge({
      plugin: {
        ...plugin({ pickMediaFromLibrary }),
        hello: () =>
          Promise.resolve(hello([...capabilities, "media.library.v1"])),
      },
    });
    expect(bridge.capabilities.has("media.library.v1")).toBe(true);
    expect(await bridge.media.pickFromLibrary(options)).toEqual([file]);
    expect(pickMediaFromLibrary).toHaveBeenCalledWith(options);

    // A shell without the picker says so: the feed tells the person, and
    // the old "nothing happens" is gone.
    const old = await createNativeBridge({ plugin: plugin() });
    const error = await old.media.pickFromLibrary(options)
      .catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });

  it("serves a local file only from the shell's own file address", async () => {
    const mediaLocalUrl = vi.fn(({ fileId }: { fileId: string }) =>
      Promise.resolve({
        url: fileId === "f1"
          ? "capacitor://localhost/_capacitor_file_/var/app/media/f1/main.m4a"
          : "https://evil.example/f2",
      })
    );
    const bridge = await createNativeBridge({
      plugin: {
        ...plugin({ mediaLocalUrl }),
        hello: () =>
          Promise.resolve(hello([...capabilities, "media.localUrl.v1"])),
      },
    });
    expect(await bridge.media.localUrl("f1")).toBe(
      "capacitor://localhost/_capacitor_file_/var/app/media/f1/main.m4a",
    );
    expect(mediaLocalUrl).toHaveBeenCalledWith({ fileId: "f1" });
    await expect(bridge.media.localUrl("f2")).rejects.toThrow();
  });

  it("leaves what the shell did not advertise unsupported", async () => {
    const bridge = await createNativeBridge({
      plugin: {
        ...plugin({ capturePhoto: () => Promise.resolve(file) }),
        hello: () => Promise.resolve(hello(["media.audio.v1"])),
      },
    });
    const error = await bridge.media.capturePhoto(photoOptions)
      .catch((e: unknown) => e);
    expect(isBridgeError(error, "unsupported")).toBe(true);
  });
});

describe("pausing a recording", () => {
  it("goes to the shell when it says it can", async () => {
    const plugin = {
      hello: () =>
        Promise.resolve(hello([...capabilities, "media.audioPause.v1"])),
      recordAudio: vi.fn(() => new Promise(() => {})),
      stopAudio: vi.fn(() => Promise.resolve()),
      cancelAudio: vi.fn(() => Promise.resolve()),
      pauseAudio: vi.fn(() => Promise.resolve()),
      resumeAudio: vi.fn(() => Promise.resolve()),
    } as unknown as NativeBridgePlugin;
    const bridge = await createNativeBridge({ plugin });
    expect(bridge.capabilities.has("media.audioPause.v1")).toBe(true);
    await bridge.media.pauseAudio();
    await bridge.media.resumeAudio();
    expect(plugin.pauseAudio).toHaveBeenCalledOnce();
    expect(plugin.resumeAudio).toHaveBeenCalledOnce();
  });

  it("is not offered by a shell without it", async () => {
    const plugin = {
      hello: () => Promise.resolve(hello(capabilities)),
      recordAudio: vi.fn(() => new Promise(() => {})),
      stopAudio: vi.fn(() => Promise.resolve()),
      cancelAudio: vi.fn(() => Promise.resolve()),
    } as unknown as NativeBridgePlugin;
    const bridge = await createNativeBridge({ plugin });
    expect(bridge.capabilities.has("media.audioPause.v1")).toBe(false);
  });
});
