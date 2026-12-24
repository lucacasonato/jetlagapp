import { expect, test } from "vitest";
import {
  createNativeQrSource,
  createWebQrSource,
  QrError,
  type QrFailure,
} from "./qr.ts";

function fakeCamera(options: { torch?: boolean; fail?: string } = {}) {
  let stopped = 0;
  const constraints: unknown[] = [];
  const track = {
    stop: () => (stopped += 1),
    getCapabilities: () => ({ torch: options.torch ?? false }),
    applyConstraints: (value: unknown) => {
      constraints.push(value);
      return Promise.resolve();
    },
  };
  const stream = {
    getVideoTracks: () => [track],
    getTracks: () => [track],
  };
  const mediaDevices = {
    getUserMedia: () => {
      if (options.fail !== undefined) {
        const error = new Error("no");
        error.name = options.fail;
        return Promise.reject(error);
      }
      return Promise.resolve(stream);
    },
  } as unknown as MediaDevices;
  const video = {
    srcObject: null as unknown,
    play: () => Promise.resolve(),
  } as unknown as HTMLVideoElement;
  return { mediaDevices, video, stopped: () => stopped, constraints };
}

const noPause = () => Promise.resolve();

async function failure(run: Promise<unknown>): Promise<QrFailure | "none"> {
  try {
    await run;
    return "none";
  } catch (error) {
    return error instanceof QrError ? error.failure : "none";
  }
}

test("a camera source reads frames until one has a code, then stops the camera", async () => {
  const camera = fakeCamera({ torch: true });
  const frames = [null, null, "JL-4821"];
  const source = createWebQrSource({
    mediaDevices: camera.mediaDevices,
    reader: () => Promise.resolve(frames.shift() ?? null),
    pause: noPause,
  });
  let torch: boolean | undefined;
  const text = await source.scan({
    video: camera.video,
    signal: new AbortController().signal,
    onReady: (info) => (torch = info.torch),
  });
  expect(text).toBe("JL-4821");
  expect(torch).toBe(true);
  expect(camera.stopped()).toBe(1);
  expect(camera.video.srcObject).toBeNull();
});

test("a blocked camera is reported as denied", async () => {
  const camera = fakeCamera({ fail: "NotAllowedError" });
  const source = createWebQrSource({
    mediaDevices: camera.mediaDevices,
    reader: () => Promise.resolve(null),
    pause: noPause,
  });
  const run = source.scan({
    video: camera.video,
    signal: new AbortController().signal,
  });
  expect(await failure(run)).toBe("denied");
});

test("no camera, or no place for the preview, is unsupported", async () => {
  const camera = fakeCamera();
  const signal = new AbortController().signal;
  const withoutDevices = createWebQrSource({ mediaDevices: undefined });
  // Node has no `navigator.mediaDevices`.
  expect(await failure(withoutDevices.scan({ video: camera.video, signal })))
    .toBe(
      "unsupported",
    );
  const withoutVideo = createWebQrSource({ mediaDevices: camera.mediaDevices });
  expect(await failure(withoutVideo.scan({ signal }))).toBe("unsupported");
});

test("aborting stops the camera and ends without a result", async () => {
  const camera = fakeCamera();
  const abort = new AbortController();
  const source = createWebQrSource({
    mediaDevices: camera.mediaDevices,
    reader: () => {
      abort.abort();
      return Promise.resolve(null);
    },
    pause: noPause,
  });
  const text = await source.scan({ video: camera.video, signal: abort.signal });
  expect(text).toBeNull();
  expect(camera.stopped()).toBe(1);
});

test("the torch is a track constraint, only while scanning", async () => {
  const camera = fakeCamera({ torch: true });
  const source = createWebQrSource({
    mediaDevices: camera.mediaDevices,
    reader: () => Promise.resolve(null),
    pause: noPause,
  });
  expect(await source.setTorch?.(true)).toBe(false);
  const abort = new AbortController();
  let applied: boolean | undefined;
  const run = source.scan({
    video: camera.video,
    signal: abort.signal,
    onReady: () => {
      void source.setTorch?.(true).then((on) => (applied = on));
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  abort.abort();
  await run;
  expect(applied).toBe(true);
  expect(camera.constraints).toEqual([{ advanced: [{ torch: true }] }]);
});

test("the native source returns the text, null when closed, and maps errors", async () => {
  const signal = new AbortController().signal;
  expect(
    await createNativeQrSource(() => Promise.resolve({ text: "JL-1" })).scan({
      signal,
    }),
  ).toBe("JL-1");
  expect(
    await createNativeQrSource(() => Promise.resolve(null)).scan({ signal }),
  ).toBeNull();
  const denied = createNativeQrSource(() => {
    const error = new Error("no");
    error.name = "NotAllowedError";
    return Promise.reject(error);
  });
  expect(await failure(denied.scan({ signal }))).toBe("denied");
});
