// Fakes for the browser APIs, shared by the web bridge tests.
import type {
  BlobLike,
  EventTargetLike,
  InputElementLike,
  NavigatorLike,
  WebEnv,
} from "./env.ts";

export class FakeTarget implements EventTargetLike {
  readonly listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  count(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
  dispatch(type: string) {
    for (const l of [...(this.listeners.get(type) ?? [])]) l();
  }
}

export class FakeBlob implements BlobLike {
  readonly bytes: Uint8Array;
  readonly type: string;
  constructor(bytes: Uint8Array | number[] | string, type = "") {
    this.bytes = typeof bytes === "string"
      ? Uint8Array.from(bytes, (c) => c.charCodeAt(0))
      : Uint8Array.from(bytes);
    this.type = type;
  }
  get size() {
    return this.bytes.length;
  }
  arrayBuffer() {
    return Promise.resolve(
      this.bytes.buffer.slice(
        this.bytes.byteOffset,
        this.bytes.byteOffset + this.bytes.byteLength,
      ) as ArrayBuffer,
    );
  }
  slice(start = 0, end = this.size, type = this.type) {
    return new FakeBlob(this.bytes.slice(start, end), type);
  }
}

/** Stands in for the `Blob` constructor: concatenates FakeBlob parts. */
export const FakeBlobCtor = class {
  constructor(parts: BlobLike[], options?: { type: string }) {
    const bytes = parts.flatMap((p) => [...(p as FakeBlob).bytes]);
    return new FakeBlob(bytes, options?.type);
  }
} as unknown as NonNullable<WebEnv["Blob"]>;

export class FakeInput extends FakeTarget implements InputElementLike {
  type = "";
  accept = "";
  multiple = false;
  capture = "";
  files: (BlobLike & { readonly name: string })[] | null = null;
  clicked = 0;
  readonly picks: () => BlobLike[] | null;
  /** `picks` is what the "user" chooses when the dialog opens. null cancels. */
  constructor(picks: () => BlobLike[] | null) {
    super();
    this.picks = picks;
  }
  click() {
    this.clicked++;
    void Promise.resolve().then(() => {
      const picked = this.picks();
      if (picked === null) return this.dispatch("cancel");
      this.files = picked.map((b) => Object.assign(b, { name: "file" }));
      this.dispatch("change");
    });
  }
}

export class FakeDocument extends FakeTarget {
  visibilityState = "visible";
  inputs: FakeInput[] = [];
  picks: () => BlobLike[] | null = () => null;
  createElement(_tag: "input") {
    const input = new FakeInput(() => this.picks());
    this.inputs.push(input);
    return input;
  }
}

const timers = globalThis as unknown as {
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  setInterval: (cb: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
};

/** An environment with nothing but a navigator. Add the APIs a test needs. */
export function fakeEnv(
  overrides: Partial<WebEnv> = {},
  navigator: Partial<NavigatorLike> = {},
): WebEnv {
  return {
    navigator: { language: "en-CH", userAgent: "test", ...navigator },
    // Looked up at call time so fake timers apply.
    setTimeout: (cb, ms) => timers.setTimeout(cb, ms),
    clearTimeout: (h) => timers.clearTimeout(h),
    setInterval: (cb, ms) => timers.setInterval(cb, ms),
    clearInterval: (h) => timers.clearInterval(h),
    now: () => 0,
    ...overrides,
  } as WebEnv;
}

const g = globalThis as unknown as {
  crypto: NonNullable<WebEnv["crypto"]>;
  atob: (data: string) => string;
};

export const realCrypto = g.crypto;
export const realAtob = g.atob;
