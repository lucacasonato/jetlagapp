// Web media capture and upload (05 §3.4).
//
// Photos and videos come from a file input (`capture` opens the camera on
// phones). Photos are re-encoded through a canvas, which drops EXIF, GPS and
// other metadata. Videos are passed through as they are: the browser can't
// enforce `maxDuration` or `maxEdge` on a file input, so the media worker
// rejects and re-encodes (05 §3.4 step 7). Voice messages use `MediaRecorder`.
import { BridgeError } from "../errors.ts";
import type {
  AudioLevel,
  AudioRecording,
  MediaFile,
  MediaKind,
  MultipartPlan,
  PickFromLibraryOptions,
  RecordAudioOptions,
  UploadStatus,
} from "../schemas.ts";
import { durationToTimerDelay, msToDuration } from "../time.ts";
import type {
  BlobLike,
  MediaRecorderLike,
  MediaStreamLike,
  WebEnv,
} from "./env.ts";
import { createEmitter, emptyModule } from "./module.ts";
import type { WebModule } from "./module.ts";

const THUMB_EDGE = 320;
const THUMB_QUALITY = 0.7;
const LEVEL_INTERVAL_MS = 100;
const AUDIO_MIME_PREFERENCE = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
];

interface StoredFile {
  blob: BlobLike;
  thumb: BlobLike | null;
}

interface UploadEntry {
  status: UploadStatus;
  running: boolean;
}

export function createMediaModule(env: WebEnv): WebModule {
  const files = new Map<string, StoredFile>();
  const uploads = new Map<string, UploadEntry>();
  let counter = 0;

  const canHash = !!env.crypto;
  const canPick = !!env.document && canHash;

  async function sha256(blob: BlobLike): Promise<string> {
    const digest = await env.crypto!.subtle.digest(
      "SHA-256",
      await blob.arrayBuffer(),
    );
    return [...new Uint8Array(digest)].map((b) =>
      b.toString(16).padStart(2, "0")
    )
      .join("");
  }

  /** Re-encodes to JPEG at most `maxEdge` on the long side. Null if unsupported. */
  async function reencode(
    blob: BlobLike,
    maxEdge: number,
    quality: number,
  ): Promise<{ blob: BlobLike; width: number; height: number } | null> {
    if (!env.createImageBitmap || !env.OffscreenCanvas) return null;
    try {
      const bitmap = await env.createImageBitmap(blob, {
        imageOrientation: "from-image",
      });
      try {
        const scale = Math.min(
          1,
          maxEdge / Math.max(bitmap.width, bitmap.height),
        );
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = new env.OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0, width, height);
        const out = await canvas.convertToBlob({ type: "image/jpeg", quality });
        return { blob: out, width, height };
      } finally {
        bitmap.close();
      }
    } catch {
      return null;
    }
  }

  async function store(
    blob: BlobLike,
    kind: MediaKind,
    extra: Partial<Pick<MediaFile, "width" | "height" | "duration">> = {},
    thumb: BlobLike | null = null,
  ): Promise<MediaFile> {
    const hash = await sha256(blob);
    const id = `local-${hash.slice(0, 16)}-${++counter}`;
    files.set(id, { blob, thumb });
    const file: MediaFile = {
      id,
      kind,
      mime: blob.type,
      bytes: blob.size,
      sha256: hash,
      ...extra,
    };
    if (thumb) file.thumbSha256 = await sha256(thumb);
    return file;
  }

  async function storeImage(
    raw: BlobLike,
    maxEdge: number,
    quality: number,
  ): Promise<MediaFile> {
    const image = await reencode(raw, maxEdge, quality);
    const thumb = await reencode(raw, THUMB_EDGE, THUMB_QUALITY);
    return store(
      image?.blob ?? raw,
      "image",
      image ? { width: image.width, height: image.height } : {},
      thumb?.blob ?? null,
    );
  }

  /** Opens the file picker. Resolves with [] when the user cancels. */
  function pickFiles(
    accept: string,
    options: { capture?: string; multiple: boolean },
  ): Promise<BlobLike[]> {
    return new Promise((resolve) => {
      const input = env.document!.createElement("input");
      input.type = "file";
      input.accept = accept;
      input.multiple = options.multiple;
      if (options.capture) input.capture = options.capture;
      const done = () => {
        input.removeEventListener("change", onChange);
        input.removeEventListener("cancel", onCancel);
      };
      const onChange = () => {
        done();
        resolve(input.files ? Array.from(input.files) : []);
      };
      const onCancel = () => {
        done();
        resolve([]);
      };
      input.addEventListener("change", onChange);
      input.addEventListener("cancel", onCancel);
      input.click();
    });
  }

  const cancelled = () => new BridgeError("cancelled", "capture cancelled");

  const capturePhoto = async (
    options: { maxEdge: number; quality: number },
  ): Promise<MediaFile> => {
    const [raw] = await pickFiles("image/*", {
      capture: "environment",
      multiple: false,
    });
    if (!raw) throw cancelled();
    return storeImage(raw, options.maxEdge, options.quality);
  };

  const captureVideo = async (): Promise<MediaFile> => {
    const [raw] = await pickFiles("video/*", {
      capture: "environment",
      multiple: false,
    });
    if (!raw) throw cancelled();
    return store(raw, "video");
  };

  const pickFromLibrary = async (
    options: PickFromLibraryOptions,
  ): Promise<MediaFile[]> => {
    const accept = options.kinds.map((k) => `${k}/*`).join(",");
    const picked = await pickFiles(accept, { multiple: options.multiple });
    const out: MediaFile[] = [];
    for (const raw of picked) {
      out.push(
        raw.type.startsWith("video/")
          ? await store(raw, "video")
          : await storeImage(raw, options.maxEdge, options.quality),
      );
    }
    return out;
  };

  // --- Audio ---------------------------------------------------------------

  const audioLevels = createEmitter<AudioLevel>();
  let activeAudio:
    | { stop(): void; cancel(): void; pause(): void; resume(): void }
    | null = null;

  const canRecord = !!env.MediaRecorder && !!env.navigator.mediaDevices &&
    !!env.Blob && canHash;

  const recordAudio = async (
    options: RecordAudioOptions,
  ): Promise<AudioRecording> => {
    if (activeAudio) throw new BridgeError("busy", "already recording");
    const Recorder = env.MediaRecorder!;
    let stream;
    try {
      stream = await env.navigator.mediaDevices!.getUserMedia({ audio: true });
    } catch (cause) {
      throw new BridgeError("permissionDenied", "microphone not available", {
        cause,
      });
    }
    const mimeType = AUDIO_MIME_PREFERENCE.find((m) =>
      Recorder.isTypeSupported(m)
    );
    const recorder = new Recorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: BlobLike[] = [];
    // Recorded time leaves out the pauses.
    let recordedMs = 0;
    let since: number | null = env.now();
    const recorded = () =>
      recordedMs + (since === null ? 0 : env.now() - since);

    return new Promise<AudioRecording>((resolve, reject) => {
      let wasCancelled = false;
      let meter: { stop(): void } | null = null;

      const maxMs = durationToTimerDelay(options.maxDuration);
      let limit = env.setTimeout(() => recorder.stop(), maxMs);
      const cleanup = () => {
        env.clearTimeout(limit);
        meter?.stop();
        for (const track of stream.getTracks()) track.stop();
        activeAudio = null;
      };

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        cleanup();
        reject(new BridgeError("failed", "recording failed"));
      };
      recorder.onstop = () => {
        const elapsed = recorded();
        cleanup();
        if (wasCancelled) return reject(cancelled());
        const blob = new env.Blob!(chunks, { type: recorder.mimeType });
        store(blob, "audio", { duration: msToDuration(elapsed) }).then(
          (file) =>
            resolve({
              ...file,
              kind: "audio",
              duration: msToDuration(elapsed),
            }),
          reject,
        );
      };

      activeAudio = {
        stop: () => recorder.stop(),
        cancel: () => {
          wasCancelled = true;
          recorder.stop();
        },
        pause: () => {
          if (since === null || !recorder.pause) return;
          recorder.pause();
          recordedMs = recorded();
          since = null;
          env.clearTimeout(limit);
        },
        resume: () => {
          if (since !== null || !recorder.resume) return;
          recorder.resume();
          since = env.now();
          limit = env.setTimeout(
            () => recorder.stop(),
            Math.max(0, maxMs - recordedMs),
          );
        },
      };
      meter = startMeter(env, stream, (level) => {
        if (since !== null) audioLevels.emit({ level });
      });
      recorder.start();
    });
  };

  // --- Upload --------------------------------------------------------------

  async function put(
    url: string,
    body: BlobLike,
    contentType?: string,
    signed: Record<string, string> = {},
  ): Promise<string | null> {
    const headers = {
      ...(contentType ? { "Content-Type": contentType } : {}),
      // The signature covers these, so they go out exactly as given.
      ...signed,
    };
    const res = await env.fetch!(url, {
      method: "PUT",
      body,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    });
    if (!res.ok) throw new UploadError(`http.${res.status}`);
    return res.headers.get("ETag");
  }

  async function runUpload(
    entry: UploadEntry,
    stored: StoredFile,
    plan: MultipartPlan,
  ): Promise<void> {
    const status = entry.status;
    entry.running = true;
    status.state = "uploading";
    delete status.problemCode;
    try {
      if (plan.thumb && stored.thumb && !status.thumbUploaded) {
        await put(
          plan.thumb.url,
          stored.thumb,
          stored.thumb.type,
          plan.thumb.headers,
        );
        status.thumbUploaded = true;
      }
      if (plan.upload.kind === "single") {
        await put(
          plan.upload.url,
          stored.blob,
          stored.blob.type,
          plan.upload.headers,
        );
        status.bytesSent = stored.blob.size;
      } else {
        const { partSize, parts } = plan.upload;
        // A resume plan names the parts the bucket already has.
        for (const done of plan.upload.completed ?? []) {
          if (status.completedParts.some((p) => p.n === done.n)) continue;
          status.completedParts.push({ n: done.n, etag: done.etag });
          status.bytesSent += partBytes(stored.blob.size, partSize, done.n);
        }
        for (const part of parts) {
          if (status.completedParts.some((p) => p.n === part.n)) continue;
          const start = (part.n - 1) * partSize;
          const slice = stored.blob.slice(start, start + partSize);
          const etag = await put(part.url, slice);
          // The bucket's CORS rules have to expose ETag (05 §3.4).
          if (!etag) throw new UploadError("etag.missing");
          status.completedParts.push({ n: part.n, etag });
          status.bytesSent += slice.size;
        }
      }
      status.state = "uploaded";
    } catch (e) {
      status.state = "failed";
      status.problemCode = e instanceof UploadError ? e.problemCode : "network";
    } finally {
      entry.running = false;
    }
  }

  const partBytes = (total: number, partSize: number, n: number): number =>
    Math.max(0, Math.min(partSize, total - (n - 1) * partSize));

  const upload = (file: MediaFile, plan: MultipartPlan): Promise<void> => {
    const stored = files.get(file.id);
    if (!stored) {
      return Promise.reject(
        new BridgeError("notFound", `unknown file ${file.id}`),
      );
    }
    let entry = uploads.get(plan.mediaId);
    if (!entry) {
      entry = {
        status: {
          mediaId: plan.mediaId,
          state: "queued",
          bytesSent: 0,
          thumbUploaded: false,
          completedParts: [],
        },
        running: false,
      };
      uploads.set(plan.mediaId, entry);
    }
    if (entry.running || entry.status.state === "uploaded") {
      return Promise.resolve();
    }
    entry.status.state = "queued";
    void runUpload(entry, stored, plan);
    return Promise.resolve();
  };

  const uploadStatus = (mediaId: string): Promise<UploadStatus> => {
    const entry = uploads.get(mediaId);
    return Promise.resolve(
      entry ? structuredCloneStatus(entry.status) : {
        mediaId,
        state: "unknown",
        bytesSent: 0,
        thumbUploaded: false,
        completedParts: [],
      },
    );
  };

  /** Object URLs of local files, made once per file and revoked with it. */
  const localUrls = new Map<string, string>();

  const localUrl = (fileId: string): Promise<string> => {
    const stored = files.get(fileId);
    if (!stored) {
      return Promise.reject(
        new BridgeError("notFound", `unknown file ${fileId}`),
      );
    }
    let address = localUrls.get(fileId);
    if (address === undefined) {
      address = env.objectUrls!.create(stored.blob);
      localUrls.set(fileId, address);
    }
    return Promise.resolve(address);
  };

  const discard = (fileId: string): Promise<void> => {
    files.delete(fileId);
    const address = localUrls.get(fileId);
    if (address !== undefined) {
      localUrls.delete(fileId);
      env.objectUrls?.revoke(address);
    }
    return Promise.resolve();
  };

  // --- Module --------------------------------------------------------------

  const module = emptyModule();
  const group: NonNullable<WebModule["groups"]["media"]> = {};
  module.groups.media = group;

  if (canPick) {
    group.capturePhoto = capturePhoto;
    group.captureVideo = captureVideo;
    group.pickFromLibrary = pickFromLibrary;
    module.capabilities.push(
      "media.photo.v1",
      "media.video.v1",
      "media.library.v1",
    );
  }
  if (canRecord) {
    group.recordAudio = recordAudio;
    group.stopAudio = () => {
      activeAudio?.stop();
      return Promise.resolve();
    };
    group.cancelAudio = () => {
      activeAudio?.cancel();
      return Promise.resolve();
    };
    module.capabilities.push("media.audio.v1");
    const Recorder = env.MediaRecorder as unknown as {
      prototype?: Partial<MediaRecorderLike>;
    };
    if (
      typeof Recorder.prototype?.pause === "function" &&
      typeof Recorder.prototype?.resume === "function"
    ) {
      group.pauseAudio = () => {
        activeAudio?.pause();
        return Promise.resolve();
      };
      group.resumeAudio = () => {
        activeAudio?.resume();
        return Promise.resolve();
      };
      module.capabilities.push("media.audioPause.v1");
    }
    if (env.AudioContext) {
      module.capabilities.push("media.audioLevel.v1");
      module.events["media.audioLevel"] = audioLevels.subscribe;
    }
  }
  if (env.fetch) {
    group.upload = upload;
    group.uploadStatus = uploadStatus;
    group.discard = discard;
    module.capabilities.push("media.upload.v1");
  }
  if (env.objectUrls) {
    group.localUrl = localUrl;
    module.capabilities.push("media.localUrl.v1");
  }
  return module;
}

class UploadError extends Error {
  readonly problemCode: string;
  constructor(problemCode: string) {
    super(problemCode);
    this.problemCode = problemCode;
  }
}

function structuredCloneStatus(s: UploadStatus): UploadStatus {
  return { ...s, completedParts: s.completedParts.map((p) => ({ ...p })) };
}

/** RMS level of the microphone stream, 0..1, every 100 ms. */
function startMeter(
  env: WebEnv,
  stream: MediaStreamLike,
  onLevel: (level: number) => void,
): { stop(): void } | null {
  if (!env.AudioContext) return null;
  const context = new env.AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const timer = env.setInterval(() => {
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += ((v - 128) / 128) ** 2;
    onLevel(Math.min(1, Math.sqrt(sum / samples.length)));
  }, LEVEL_INTERVAL_MS);
  return {
    stop() {
      env.clearInterval(timer);
      void context.close();
    },
  };
}
