// `bridge.media` for the native bridge (05 §3.4): the TypeScript half of the
// shells' capture and upload code. The shell does the work; this validates
// what comes back and turns plugin errors into `BridgeError`s.
import type { BridgeModule } from "../assemble.ts";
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
  PickFromLibraryOptions,
  RecordAudioOptions,
} from "../schemas.ts";
import { z } from "zod";
import { call, callVoid, listen } from "./plugin.ts";
import type { NativeListenable } from "./plugin.ts";

/** What the shell's plugin offers for media. Absent methods are not compiled in. */
export interface NativeMediaPlugin extends NativeListenable {
  capturePhoto?(options: CapturePhotoOptions): Promise<unknown>;
  captureVideo?(options: CaptureVideoOptions): Promise<unknown>;
  recordAudio?(options: RecordAudioOptions): Promise<unknown>;
  stopAudio?(): Promise<void>;
  cancelAudio?(): Promise<void>;
  pauseAudio?(): Promise<void>;
  resumeAudio?(): Promise<void>;
  uploadMedia?(
    options: { file: MediaFile; plan: MultipartPlan },
  ): Promise<void>;
  mediaUploadStatus?(options: { mediaId: string }): Promise<unknown>;
  discardMedia?(options: { fileId: string }): Promise<void>;
  /** The system photo picker. Resolves `{ files }`; rejects `cancelled`. */
  pickMediaFromLibrary?(options: PickFromLibraryOptions): Promise<unknown>;
  /** The web view's address of a local file (`…/_capacitor_file_/…`). */
  mediaLocalUrl?(options: { fileId: string }): Promise<unknown>;
}

/**
 * What `mediaLocalUrl` resolves to: a file the shell serves to its own web
 * view (iOS `capacitor://localhost`, Android `https://localhost`), never
 * anything else.
 */
const Picked = z.object({ files: z.array(MediaFile) });

const LocalUrl = z.object({
  url: z.string().regex(
    /^(capacitor:\/\/localhost|https:\/\/localhost)\/_capacitor_file_\//,
  ),
});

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
  if (
    has("media.audioPause.v1", "pauseAudio") &&
    has("media.audioPause.v1", "resumeAudio")
  ) {
    group.pauseAudio = () => callVoid(() => plugin.pauseAudio!());
    group.resumeAudio = () => callVoid(() => plugin.resumeAudio!());
    capabilities.push("media.audioPause.v1");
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
  if (has("media.library.v1", "pickMediaFromLibrary")) {
    group.pickFromLibrary = (o) =>
      call(() => plugin.pickMediaFromLibrary!(o), Picked).then((r) => r.files);
    capabilities.push("media.library.v1");
  }
  if (has("media.localUrl.v1", "mediaLocalUrl")) {
    group.localUrl = (fileId) =>
      call(() => plugin.mediaLocalUrl!({ fileId }), LocalUrl).then((r) =>
        r.url
      );
    capabilities.push("media.localUrl.v1");
  }
  if (has("media.uploadEvents.v1", "addListener")) {
    events["media.uploadChanged"] = (cb) =>
      listen(plugin, "mediaUploadChanged", UploadStatus, cb);
    capabilities.push("media.uploadEvents.v1");
  }
  return { capabilities, groups: { media: group }, events };
}
