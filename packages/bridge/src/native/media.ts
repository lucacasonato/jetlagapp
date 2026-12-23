// `bridge.media` for the native bridge (05 §3.4): the TypeScript half of the
// shells' capture and upload code. The shell does the work; this validates
// what comes back and turns plugin errors into `BridgeError`s.
import type { z } from "zod";
import type { BridgeModule } from "../assemble.ts";
import type { Handle } from "../bridge.ts";
import { BridgeError } from "../errors.ts";
import type { BridgeErrorCode } from "../errors.ts";
import type { Capability } from "../protocol.ts";
import {
  AudioLevel,
  AudioRecording,
  MediaFile,
  UploadStatus,
} from "../schemas.ts";
import type {
  CapturePhotoOptions,
  CaptureVideoOptions,
  MultipartPlan,
  RecordAudioOptions,
} from "../schemas.ts";

type MediaEvent = "mediaAudioLevel" | "mediaUploadChanged";

/** What the shell's plugin offers for media. Absent methods are not compiled in. */
export interface NativeMediaPlugin {
  capturePhoto?(options: CapturePhotoOptions): Promise<unknown>;
  captureVideo?(options: CaptureVideoOptions): Promise<unknown>;
  recordAudio?(options: RecordAudioOptions): Promise<unknown>;
  stopAudio?(): Promise<void>;
  cancelAudio?(): Promise<void>;
  uploadMedia?(
    options: { file: MediaFile; plan: MultipartPlan },
  ): Promise<void>;
  mediaUploadStatus?(options: { mediaId: string }): Promise<unknown>;
  discardMedia?(options: { fileId: string }): Promise<void>;
  addListener?(
    event: MediaEvent,
    callback: (payload: unknown) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

const CODES: ReadonlySet<string> = new Set<BridgeErrorCode>([
  "unsupported",
  "permissionDenied",
  "cancelled",
  "notFound",
  "busy",
  "failed",
]);

/** The shell rejects with one of the bridge error codes in `code`. */
function toBridgeError(error: unknown): BridgeError {
  if (error instanceof BridgeError) return error;
  const { code, message } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return new BridgeError(
    typeof code === "string" && CODES.has(code)
      ? (code as BridgeErrorCode)
      : "failed",
    typeof message === "string" ? message : "native media call failed",
    { cause: error },
  );
}

async function call<T>(
  run: () => Promise<unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await run();
  } catch (error) {
    throw toBridgeError(error);
  }
  return schema.parse(raw);
}

async function callVoid(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    throw toBridgeError(error);
  }
}

/** Subscribes to a plugin event. The handle works before the plugin answers. */
function listen<T>(
  plugin: NativeMediaPlugin,
  event: MediaEvent,
  schema: z.ZodType<T>,
  callback: (payload: T) => void,
): Handle {
  let removed = false;
  const pending = plugin.addListener!(event, (raw) => {
    const parsed = schema.safeParse(raw);
    if (!removed && parsed.success) callback(parsed.data);
  });
  return {
    remove() {
      removed = true;
      void pending.then((h) => h.remove(), () => {});
    },
  };
}

/**
 * Media for the native bridge. Only what the shell advertised in `hello` is
 * provided; everything else stays an "unsupported" stub.
 */
export function createNativeMediaModule(
  plugin: NativeMediaPlugin,
  advertised: ReadonlySet<string>,
): BridgeModule {
  const has = (capability: Capability, method: keyof NativeMediaPlugin) =>
    advertised.has(capability) && typeof plugin[method] === "function";

  const group: NonNullable<BridgeModule["groups"]["media"]> = {};
  const events: BridgeModule["events"] = {};
  const capabilities: Capability[] = [];

  if (has("media.photo.v1", "capturePhoto")) {
    group.capturePhoto = (o) => call(() => plugin.capturePhoto!(o), MediaFile);
    capabilities.push("media.photo.v1");
  }
  if (has("media.video.v1", "captureVideo")) {
    group.captureVideo = (o) => call(() => plugin.captureVideo!(o), MediaFile);
    capabilities.push("media.video.v1");
  }
  if (has("media.audio.v1", "recordAudio")) {
    group.recordAudio = (o) =>
      call(() => plugin.recordAudio!(o), AudioRecording);
    group.stopAudio = () => callVoid(() => plugin.stopAudio!());
    group.cancelAudio = () => callVoid(() => plugin.cancelAudio!());
    capabilities.push("media.audio.v1");
  }
  if (has("media.audioLevel.v1", "addListener")) {
    events["media.audioLevel"] = (cb) =>
      listen(plugin, "mediaAudioLevel", AudioLevel, cb);
    capabilities.push("media.audioLevel.v1");
  }
  if (has("media.upload.v1", "uploadMedia")) {
    group.upload = (file, plan) =>
      callVoid(() => plugin.uploadMedia!({ file, plan }));
    group.uploadStatus = (mediaId) =>
      call(() => plugin.mediaUploadStatus!({ mediaId }), UploadStatus);
    group.discard = (fileId) =>
      callVoid(() => plugin.discardMedia!({ fileId }));
    capabilities.push("media.upload.v1");
  }
  if (has("media.uploadEvents.v1", "addListener")) {
    events["media.uploadChanged"] = (cb) =>
      listen(plugin, "mediaUploadChanged", UploadStatus, cb);
    capabilities.push("media.uploadEvents.v1");
  }
  return { capabilities, groups: { media: group }, events };
}
