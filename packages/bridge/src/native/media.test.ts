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
