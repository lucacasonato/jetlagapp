// The browser APIs the web bridge uses, as small structural types.
//
// The web bridge never reads globals directly: it takes a `WebEnv`. That keeps
// the package free of the DOM lib (it also type checks under Deno) and lets
// tests pass plain fakes instead of a DOM implementation.

export interface BlobLike {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start?: number, end?: number, type?: string): BlobLike;
}

export interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface GeolocationPositionLike {
  readonly coords: {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracy: number;
    readonly speed: number | null;
    readonly heading: number | null;
  };
  /** Epoch milliseconds. Converted at the boundary and never kept. */
  readonly timestamp: number;
}

export interface GeolocationLike {
  getCurrentPosition(
    success: (p: GeolocationPositionLike) => void,
    error: (e: { code: number }) => void,
    options?: {
      enableHighAccuracy?: boolean;
      maximumAge?: number;
      timeout?: number;
    },
  ): void;
  watchPosition(
    success: (p: GeolocationPositionLike) => void,
    error: (e: { code: number }) => void,
    options?: {
      enableHighAccuracy?: boolean;
      maximumAge?: number;
      timeout?: number;
    },
  ): number;
  clearWatch(id: number): void;
}

export interface MediaStreamLike {
  getTracks(): { stop(): void }[];
}

export interface PushSubscriptionLike {
  toJSON(): {
    endpoint?: string;
    keys?: Record<string, string | undefined>;
  };
}

export interface ServiceWorkerRegistrationLike {
  readonly pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>;
    subscribe(options: {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    }): Promise<PushSubscriptionLike>;
  };
}

/** A WebAuthn credential that serializes itself (`toJSON`, 2024 browsers and later). */
export interface PublicKeyCredentialLike {
  toJSON(): Record<string, unknown>;
}

export interface CredentialsContainerLike {
  create(
    options: { publicKey: unknown },
  ): Promise<PublicKeyCredentialLike | null>;
  get(
    options: { publicKey: unknown; mediation?: "conditional" },
  ): Promise<PublicKeyCredentialLike | null>;
}

export interface NavigatorLike {
  readonly language: string;
  readonly userAgent: string;
  readonly geolocation?: GeolocationLike;
  readonly permissions?: {
    query(descriptor: { name: string }): Promise<{ state: string }>;
  };
  vibrate?(pattern: number | number[]): boolean;
  share?(data: { url?: string; text?: string }): Promise<void>;
  readonly mediaDevices?: {
    getUserMedia(constraints: { audio: boolean }): Promise<MediaStreamLike>;
  };
  readonly serviceWorker?: {
    readonly ready: Promise<ServiceWorkerRegistrationLike>;
  };
  readonly credentials?: CredentialsContainerLike;
  readonly wakeLock?: {
    request(type: "screen"): Promise<{ release(): Promise<void> }>;
  };
}

export interface InputElementLike extends EventTargetLike {
  type: string;
  accept: string;
  multiple: boolean;
  capture: string;
  readonly files: ArrayLike<BlobLike & { readonly name: string }> | null;
  click(): void;
}

export interface DocumentLike extends EventTargetLike {
  readonly visibilityState: string;
  createElement(tag: "input"): InputElementLike;
}

export interface MediaRecorderLike {
  readonly mimeType: string;
  ondataavailable: ((event: { data: BlobLike }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
  pause?(): void;
  resume?(): void;
}

export interface AudioAnalyserLike {
  fftSize: number;
  getByteTimeDomainData(into: Uint8Array): void;
}

export interface AudioContextLike {
  createMediaStreamSource(stream: MediaStreamLike): {
    connect(node: AudioAnalyserLike): void;
  };
  createAnalyser(): AudioAnalyserLike;
  close(): Promise<void>;
}

export interface ImageBitmapLike {
  readonly width: number;
  readonly height: number;
  close(): void;
}

export interface CanvasLike {
  getContext(type: "2d"): {
    drawImage(
      image: ImageBitmapLike,
      x: number,
      y: number,
      w: number,
      h: number,
    ): void;
  } | null;
  convertToBlob(options: { type: string; quality: number }): Promise<BlobLike>;
}

export interface ResponseLike {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
}

export interface WebEnv {
  readonly navigator: NavigatorLike;
  readonly document?: DocumentLike;
  readonly window?: EventTargetLike;
  readonly fetch?: (
    url: string,
    init: { method: string; body: BlobLike; headers?: Record<string, string> },
  ) => Promise<ResponseLike>;
  readonly crypto?: {
    readonly subtle: {
      digest(algorithm: "SHA-256", data: ArrayBuffer): Promise<ArrayBuffer>;
    };
  };
  readonly Notification?: {
    readonly permission: string;
    requestPermission(): Promise<string>;
  };
  /** WebAuthn: the JSON helpers turn server options into API options. */
  readonly PublicKeyCredential?: {
    parseCreationOptionsFromJSON?(options: unknown): unknown;
    parseRequestOptionsFromJSON?(options: unknown): unknown;
  };
  readonly Blob?: new (
    parts: BlobLike[],
    options?: { type: string },
  ) => BlobLike;
  readonly MediaRecorder?: {
    new (
      stream: MediaStreamLike,
      options?: { mimeType: string },
    ): MediaRecorderLike;
    isTypeSupported(mimeType: string): boolean;
  };
  readonly AudioContext?: new () => AudioContextLike;
  readonly createImageBitmap?: (
    blob: BlobLike,
    options?: { imageOrientation: "from-image" },
  ) => Promise<ImageBitmapLike>;
  readonly OffscreenCanvas?: new (width: number, height: number) => CanvasLike;
  readonly atob?: (data: string) => string;
  /** `URL.createObjectURL` and `URL.revokeObjectURL`. */
  readonly objectUrls?: {
    create(blob: BlobLike): string;
    revoke(url: string): void;
  };
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly setInterval: (callback: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  /** Monotonic milliseconds (`performance.now`). Only used for elapsed time. */
  readonly now: () => number;
}

/** The real browser environment. Call in a browser, or in tests that stub globals. */
export function webEnvFromGlobal(): WebEnv {
  const g = globalThis as unknown as Record<string, unknown>;
  const perf = g["performance"] as { now(): number };
  // A browser's global functions throw "Illegal invocation" when they are
  // called as methods of another object, as `env.fetch(...)` does.
  const bound = (target: Record<string, unknown>, name: string): unknown => {
    const fn = target[name];
    return typeof fn === "function"
      ? (fn as (...args: unknown[]) => unknown).bind(target)
      : fn;
  };
  return {
    navigator: g["navigator"] as NavigatorLike,
    document: g["document"] as DocumentLike | undefined,
    // `window` is the global object in a page.
    window: g["addEventListener"]
      ? (g as unknown as EventTargetLike)
      : undefined,
    fetch: bound(g, "fetch") as WebEnv["fetch"],
    crypto: g["crypto"] as WebEnv["crypto"],
    Notification: g["Notification"] as WebEnv["Notification"],
    PublicKeyCredential: g[
      "PublicKeyCredential"
    ] as WebEnv["PublicKeyCredential"],
    Blob: g["Blob"] as WebEnv["Blob"],
    MediaRecorder: g["MediaRecorder"] as WebEnv["MediaRecorder"],
    AudioContext:
      (g["AudioContext"] ?? g["webkitAudioContext"]) as WebEnv["AudioContext"],
    createImageBitmap: bound(g, "createImageBitmap") as WebEnv[
      "createImageBitmap"
    ],
    OffscreenCanvas: g["OffscreenCanvas"] as WebEnv["OffscreenCanvas"],
    atob: bound(g, "atob") as WebEnv["atob"],
    objectUrls: objectUrlsOf(g["URL"]),
    setTimeout: bound(g, "setTimeout") as WebEnv["setTimeout"],
    clearTimeout: bound(g, "clearTimeout") as WebEnv["clearTimeout"],
    setInterval: bound(g, "setInterval") as WebEnv["setInterval"],
    clearInterval: bound(g, "clearInterval") as WebEnv["clearInterval"],
    now: () => perf.now(),
  } as WebEnv;
}

function objectUrlsOf(url: unknown): WebEnv["objectUrls"] {
  const api = url as {
    createObjectURL?: (blob: unknown) => string;
    revokeObjectURL?: (url: string) => void;
  } | undefined;
  if (
    typeof api?.createObjectURL !== "function" ||
    typeof api.revokeObjectURL !== "function"
  ) return undefined;
  return {
    create: (blob) => api.createObjectURL!(blob),
    revoke: (address) => api.revokeObjectURL!(address),
  };
}
