// Web error capture (05 §9.4): `window.onerror`, unhandled rejections and
// explicit `report()` calls, scrubbed here and again by the server, batched
// every 10 s and on `pagehide`, kept offline (50 reports at most) and sent
// later. No SDK. Imported as `@jetlag/client/errors`.
import type { ErrorReportWire } from "@jetlag/api";
import {
  isEventName,
  REPORT_LIMITS,
  scrubRoute,
  scrubText,
  scrubUrl,
} from "@jetlag/api/scrub";

/** Keeps the reporter independent of the DOM types. */
export interface EventTargetLike {
  addEventListener(type: string, listener: (event: never) => void): void;
  removeEventListener(type: string, listener: (event: never) => void): void;
}

/** Where unsent reports survive a reload. The durable store plugs in here. */
export interface ReportStorage {
  load(): Promise<ErrorReportWire[]>;
  save(reports: ErrorReportWire[]): Promise<void>;
}

export type Frame = ErrorReportWire["frames"][number];

/** At most this many unsent reports are kept; the oldest are dropped. */
export const MAX_QUEUED = 50;
export const FLUSH_INTERVAL = Temporal.Duration.from({ seconds: 10 });

export interface ErrorReporterOptions {
  /** Full URL of `POST /v1/telemetry/errors`. */
  endpoint: string;
  /** Random id kept for the install. Only used by the server to rate-limit. */
  deviceId: string;
  release: ErrorReportWire["release"];
  platform: ErrorReportWire["platform"];
  os: string;
  modelClass: string;
  fetch?: typeof fetch;
  now?: () => Temporal.Instant;
  /** The current route as a pattern, such as `/games/:id/map`. */
  route?: () => string | undefined;
  /**
   * Strings that must never leave the device, such as the station names of the
   * map in play.
   * TODO(CLI-02b): wired to the loaded game's map when the local store exists.
   */
  sensitiveTerms?: () => readonly string[];
  /** TODO(CLI-02b): the durable store. Without it, reports live in memory. */
  storage?: ReportStorage;
  /** Schedules `run` after `delay`; returns a cancel function. */
  schedule?: (run: () => void, delay: Temporal.Duration) => () => void;
}

interface ErrorEventLike {
  error?: unknown;
  message?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
}

interface RejectionEventLike {
  reason?: unknown;
}

const defaultSchedule: NonNullable<ErrorReporterOptions["schedule"]> = (
  run,
  delay,
) => {
  const id = setTimeout(run, delay.total("milliseconds"));
  return () => clearTimeout(id);
};

/** `at fn (url:1:2)`, `at url:1:2`, `fn@url:1:2` and `url:1:2`. */
const V8_FRAME = /^\s*at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO_FRAME = /^(.*?)@(.+?):(\d+):(\d+)\s*$/;

/** Parses a browser stack. Lines that are not frames are skipped. */
export function parseStack(stack: string | undefined): Frame[] {
  if (stack === undefined) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n")) {
    const match = V8_FRAME.exec(line) ?? GECKO_FRAME.exec(line);
    if (match === null) continue;
    const [, fn, file, lineNo, colNo] = match;
    frames.push({
      file: file ?? "",
      line: Number(lineNo),
      col: Number(colNo),
      ...(fn === undefined || fn === "" ? {} : { fn }),
    });
  }
  return frames;
}

/** A UUID version 7 (RFC 9562), the format of the API's idempotency keys. */
export function uuidv7(now: Temporal.Instant): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = now.epochMilliseconds;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
    hex.slice(16, 20)
  }-${hex.slice(20)}`;
}

const instantText = (instant: Temporal.Instant): string =>
  instant.toString({ fractionalSecondDigits: 3 });

export class ErrorReporter {
  readonly #options: ErrorReporterOptions;
  readonly #now: () => Temporal.Instant;
  readonly #fetch: typeof fetch;
  readonly #schedule: NonNullable<ErrorReporterOptions["schedule"]>;
  #queue: ErrorReportWire[] = [];
  #breadcrumbs: string[] = [];
  #cancelTimer: (() => void) | undefined;
  #loaded: Promise<void> | undefined;
  #flushing: Promise<void> = Promise.resolve();
  #uninstall: (() => void) | undefined;

  constructor(options: ErrorReporterOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => Temporal.Now.instant());
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#schedule = options.schedule ?? defaultSchedule;
  }

  /** Event names only, such as `map.pan`. Anything else is ignored. */
  addBreadcrumb(name: string): void {
    if (!isEventName(name)) return;
    this.#breadcrumbs.push(name);
    if (this.#breadcrumbs.length > REPORT_LIMITS.breadcrumbs) {
      this.#breadcrumbs.shift();
    }
  }

  /** Reports a caught error, for example from the outbox or sync layers. */
  report(
    error: unknown,
    options: { kind?: "js_error" | "unhandled_rejection" } = {},
  ): void {
    this.#enqueue(this.#build(error, options.kind ?? "js_error"));
  }

  /** Listens for `error`, `unhandledrejection` and `pagehide` on `target`. */
  install(target: EventTargetLike): () => void {
    this.uninstall();
    const onError = (event: ErrorEventLike) => {
      if (event.error !== undefined && event.error !== null) {
        this.report(event.error);
        return;
      }
      // Cross-origin scripts and resource errors have no error object.
      this.#enqueue(this.#build(
        {
          name: "Error",
          message: event.message ?? "",
          frames: event.filename === undefined || event.filename === ""
            ? []
            : [{
              file: event.filename,
              line: event.lineno ?? 0,
              col: event.colno ?? 0,
            }],
        },
        "js_error",
      ));
    };
    const onRejection = (event: RejectionEventLike) =>
      this.report(event.reason, { kind: "unhandled_rejection" });
    const onHide = () => void this.flush();
    target.addEventListener("error", onError as (event: never) => void);
    target.addEventListener(
      "unhandledrejection",
      onRejection as (event: never) => void,
    );
    target.addEventListener("pagehide", onHide);
    this.#uninstall = () => {
      target.removeEventListener("error", onError as (event: never) => void);
      target.removeEventListener(
        "unhandledrejection",
        onRejection as (event: never) => void,
      );
      target.removeEventListener("pagehide", onHide);
    };
    return () => this.uninstall();
  }

  uninstall(): void {
    this.#uninstall?.();
    this.#uninstall = undefined;
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
  }

  /** Reports waiting to be sent. */
  get pending(): readonly ErrorReportWire[] {
    return this.#queue;
  }

  /**
   * Sends what is queued, up to one batch at a time. Reports that failed for a
   * reason that may pass (offline, 408, 429, 5xx) stay queued. Resolves when the
   * queue has been tried once.
   */
  flush(): Promise<void> {
    this.#flushing = this.#flushing.then(() => this.#flushOnce());
    return this.#flushing;
  }

  async #flushOnce(): Promise<void> {
    await this.#load();
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
    while (this.#queue.length > 0) {
      const batch = this.#queue.slice(0, REPORT_LIMITS.batch);
      let status: number;
      try {
        const response = await this.#fetch(this.#options.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": uuidv7(this.#now()),
          },
          body: JSON.stringify({
            deviceId: this.#options.deviceId,
            reports: batch,
          }),
          keepalive: true,
        });
        status = response.status;
        await response.body?.cancel();
      } catch {
        // Offline. Keep everything and try again on the next report.
        await this.#persist();
        this.#arm();
        return;
      }
      const retry = status === 408 || status === 429 || status >= 500;
      if (retry) {
        await this.#persist();
        this.#arm();
        return;
      }
      // Sent, or refused for good (4xx): either way these are done.
      this.#queue = this.#queue.slice(batch.length);
      await this.#persist();
    }
  }

  #build(
    error: unknown,
    kind: "js_error" | "unhandled_rejection",
  ): ErrorReportWire {
    const options = { terms: this.#options.sensitiveTerms?.() ?? [] };
    const isObject = typeof error === "object" && error !== null;
    const name = isObject && "name" in error && typeof error.name === "string"
      ? error.name
      : "Error";
    const message = isObject && "message" in error &&
        typeof error.message === "string"
      ? error.message
      : String(error);
    let frames: Frame[] = [];
    if (isObject && "frames" in error && Array.isArray(error.frames)) {
      frames = error.frames as Frame[];
    } else if (
      isObject && "stack" in error && typeof error.stack === "string"
    ) {
      frames = parseStack(error.stack);
    }
    const route = this.#options.route?.();
    return {
      kind,
      platform: this.#options.platform,
      release: this.#options.release,
      os: scrubText(this.#options.os, options).slice(0, 64),
      device: { modelClass: this.#options.modelClass.slice(0, 32) },
      occurredAt: instantText(this.#now()),
      name: scrubText(name, options).slice(0, 100),
      message: scrubText(message, options).slice(0, REPORT_LIMITS.message),
      frames: frames.slice(0, REPORT_LIMITS.frames).map((frame) =>
        "file" in frame
          ? {
            file: scrubUrl(frame.file, options).slice(0, 500),
            line: frame.line,
            col: frame.col,
            ...(frame.fn === undefined
              ? {}
              : { fn: scrubText(frame.fn, options).slice(0, 200) }),
          }
          : frame
      ),
      ...(route === undefined ? {} : { route: scrubRoute(route) }),
      breadcrumbs: [...this.#breadcrumbs],
      count: 1,
    };
  }

  #enqueue(report: ErrorReportWire): void {
    void this.#load().then(async () => {
      const top = report.frames[0];
      const same = this.#queue.find((q) =>
        q.kind === report.kind && q.name === report.name &&
        q.message === report.message &&
        JSON.stringify(q.frames[0]) === JSON.stringify(top)
      );
      if (same !== undefined) same.count += 1;
      else this.#queue.push(report);
      if (this.#queue.length > MAX_QUEUED) {
        this.#queue = this.#queue.slice(-MAX_QUEUED);
      }
      await this.#persist();
      this.#arm();
    });
  }

  #arm(): void {
    if (this.#cancelTimer !== undefined || this.#queue.length === 0) return;
    this.#cancelTimer = this.#schedule(() => {
      this.#cancelTimer = undefined;
      void this.flush();
    }, FLUSH_INTERVAL);
  }

  #load(): Promise<void> {
    this.#loaded ??= (async () => {
      const stored = await this.#options.storage?.load().catch(() => []) ?? [];
      this.#queue = [...stored, ...this.#queue].slice(-MAX_QUEUED);
    })();
    return this.#loaded;
  }

  async #persist(): Promise<void> {
    await this.#options.storage?.save(this.#queue).catch(() => undefined);
  }
}
