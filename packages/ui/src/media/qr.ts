// Where QrScanner gets its codes from (04 §5.3). The component is a view: it
// takes a `QrSource` and shows what the source reports. The camera work is
// here, not in the view, and the native shells pass their own source.
//
// Web: `BarcodeDetector` where the browser has it, else a JavaScript decoder
// (`jsqr`, loaded only when needed). Native: the app wraps the bridge call
// `qr.scan()` (VisionKit on iOS, ML Kit on Android) with
// `createNativeQrSource`. This package never imports the bridge (V2-17).

export type QrFailure = "denied" | "unsupported" | "failed";

export class QrError extends Error {
  readonly failure: QrFailure;

  constructor(failure: QrFailure) {
    super(`QR scan failed: ${failure}`);
    this.name = "QrError";
    this.failure = failure;
  }
}

export interface QrScanOptions {
  /** Where a camera source shows its preview. Native sources ignore it. */
  readonly video?: HTMLVideoElement | undefined;
  readonly signal: AbortSignal;
  /** Called when scanning has begun, with what the camera can do. */
  readonly onReady?: ((info: { readonly torch: boolean }) => void) | undefined;
}

export interface QrSource {
  /** `camera` draws a preview in the view. `native` has its own screen. */
  readonly kind: "camera" | "native";
  /**
   * Resolves with the text of the first code, or `null` when the user
   * cancelled (native). Rejects with a `QrError`. Stops the camera when it
   * settles or when the signal aborts.
   */
  scan(options: QrScanOptions): Promise<string | null>;
  /** Turns the torch on or off. Returns whether it is on now. */
  setTorch?(on: boolean): Promise<boolean>;
}

// --- Web -------------------------------------------------------------------

/** Reads one code from a playing video, or `null` if there is none. */
export type FrameReader = (video: HTMLVideoElement) => Promise<string | null>;

interface DetectorLike {
  detect(source: HTMLVideoElement): Promise<readonly { rawValue: string }[]>;
}

interface DetectorConstructor {
  new (options: { formats: string[] }): DetectorLike;
  getSupportedFormats?(): Promise<string[]>;
}

export interface WebQrDeps {
  readonly mediaDevices?: Pick<MediaDevices, "getUserMedia"> | undefined;
  /** Replaces the detector choice. Used by tests. */
  readonly reader?: FrameReader | undefined;
  /** Waits between frames. Resolves early when the signal aborts. */
  readonly pause?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Milliseconds between two reads. A phone camera is read about six times a second. */
const FRAME_INTERVAL_MS = 160;

function pauseFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

/** `BarcodeDetector` when the browser has it, else the JavaScript decoder. */
export async function defaultReader(): Promise<FrameReader> {
  const Detector = (globalThis as { BarcodeDetector?: DetectorConstructor })
    .BarcodeDetector;
  if (Detector !== undefined) {
    const formats = await Detector.getSupportedFormats?.() ?? ["qr_code"];
    if (formats.includes("qr_code")) {
      const detector = new Detector({ formats: ["qr_code"] });
      return async (video) =>
        (await detector.detect(video))[0]?.rawValue ?? null;
    }
  }
  return jsReader();
}

/** Draws each frame to a canvas and decodes it in JavaScript. */
async function jsReader(): Promise<FrameReader> {
  const { default: decode } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) throw new QrError("unsupported");
  return (video) => {
    if (video.videoWidth === 0) return Promise.resolve(null);
    // A smaller frame is read faster and is enough for a code held close.
    const scale = Math.min(1, 640 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    return Promise.resolve(
      decode(frame.data, frame.width, frame.height)?.data ?? null,
    );
  };
}

function failureOf(error: unknown): QrError {
  if (error instanceof QrError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new QrError("denied");
  }
  return new QrError("failed");
}

/** The camera of the browser, read for QR codes. */
export function createWebQrSource(deps: WebQrDeps = {}): QrSource {
  let track: MediaStreamTrack | undefined;

  return {
    kind: "camera",

    async scan({ video, signal, onReady }) {
      const devices = deps.mediaDevices ??
        (typeof navigator === "undefined" ? undefined : navigator.mediaDevices);
      if (devices === undefined || video === undefined) {
        throw new QrError("unsupported");
      }
      const pause = deps.pause ?? pauseFor;
      let stream: MediaStream | undefined;
      try {
        const reader = deps.reader ?? await defaultReader();
        stream = await devices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        track = stream.getVideoTracks()[0];
        video.srcObject = stream;
        await video.play();
        const capabilities = track?.getCapabilities?.() as
          | { torch?: boolean }
          | undefined;
        onReady?.({ torch: capabilities?.torch === true });

        while (!signal.aborted) {
          const text = await reader(video);
          if (text !== null && text !== "") return text;
          await pause(FRAME_INTERVAL_MS, signal);
        }
        return null;
      } catch (error) {
        if (signal.aborted) return null;
        throw failureOf(error);
      } finally {
        for (const item of stream?.getTracks() ?? []) item.stop();
        if (video !== undefined) video.srcObject = null;
        track = undefined;
      }
    },

    async setTorch(on) {
      if (track === undefined) return false;
      try {
        await track.applyConstraints({
          advanced: [{ torch: on } as MediaTrackConstraintSet],
        });
        return on;
      } catch {
        return false;
      }
    },
  };
}

// --- Native ----------------------------------------------------------------

/**
 * Wraps the native scanner. The app passes a function that calls
 * `bridge.qr.scan()`, which opens the system scanner and returns the text of
 * the code, or `null` when the user closed it.
 */
export function createNativeQrSource(
  scan: () => Promise<{ readonly text: string } | null>,
): QrSource {
  return {
    kind: "native",
    async scan({ signal, onReady }) {
      onReady?.({ torch: false });
      try {
        const result = await scan();
        return signal.aborted ? null : result?.text ?? null;
      } catch (error) {
        if (signal.aborted) return null;
        throw failureOf(error);
      }
    },
  };
}
