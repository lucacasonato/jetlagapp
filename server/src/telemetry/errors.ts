// Client error telemetry (05 §9.4): scrub, rate limit, fingerprint, store and
// log what `POST /v1/telemetry/errors` receives, and serve the admin views.
import {
  type ErrorReport,
  type ErrorSummary,
  type Frame,
  isEventName,
  REPORT_LIMITS,
  scrubRoute,
  scrubText,
  scrubUrl,
} from "@jetlag/api";
import type { z } from "zod";
import type { zErrorBatch } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { Logger } from "../log.ts";
import { problem } from "../api/problems.ts";
import { networkOf, WindowCounter } from "./limits.ts";
import {
  type ClientErrorStore,
  RETENTION,
  type StoredClientError,
} from "./store.ts";
import type { Symbolicator } from "./symbolicate.ts";

/** Limits from 05 §9.4. */
export const ERROR_LIMITS = {
  /** Reports per minute and device id. */
  perDevice: 30,
  /** Reports per minute and /24 (/48 for IPv6). */
  perNetwork: 300,
  /** Reports of one fingerprint per minute before sampling starts. */
  breaker: 1000,
  /** One in this many reports is kept above the breaker. */
  breakerSample: 10,
  /** Log lines per fingerprint and minute before they are sampled. */
  logPerMinute: 10,
  logSample: 10,
} as const;

export type ErrorBatch = z.output<typeof zErrorBatch>;

export interface ErrorTelemetryOptions {
  clock: Clock;
  logger: Logger;
  store: ClientErrorStore;
  /** Without it, stacks stay unresolved. */
  symbolicator?: Symbolicator;
  /**
   * Strings to remove from messages, such as station names. The server has no
   * map data of its own, so this is empty unless a caller supplies it.
   */
  sensitiveTerms?: () => readonly string[];
  /**
   * Called for every report that was stored, after the store has it. The
   * release health of live-update bundles counts new fingerprints from it.
   */
  onRecorded?: (recorded: RecordedReport) => void;
}

/** A report that was stored, as the observer sees it. */
export interface RecordedReport {
  fingerprint: string;
  report: ErrorReport;
  /** Reports it stands for, after sampling. */
  count: number;
  /** The fingerprint was new. */
  isNew: boolean;
  now: Temporal.Instant;
}

const BUNDLE_ID = /^[A-Za-z0-9._-]{1,64}$/;
const IMAGE_UUID = /^[0-9A-Fa-f-]{16,64}$/;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}

/** `https://host/assets/a.js` gives `/assets/a.js`. */
function pathOf(file: string): string {
  try {
    return new URL(file).pathname;
  } catch {
    return file;
  }
}

function inApp(frame: Frame): boolean {
  if (!("file" in frame)) return true;
  return frame.file !== "" && !/^(native|<anonymous>|node:)/.test(frame.file);
}

export class ErrorTelemetry {
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #store: ClientErrorStore;
  readonly #symbolicator: Symbolicator | undefined;
  readonly #terms: () => readonly string[];
  readonly #onRecorded: ((recorded: RecordedReport) => void) | undefined;
  readonly #devices: WindowCounter;
  readonly #networks: WindowCounter;
  readonly #fingerprints: WindowCounter;
  readonly #logged: WindowCounter;

  constructor(options: ErrorTelemetryOptions) {
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#store = options.store;
    this.#symbolicator = options.symbolicator;
    this.#terms = options.sensitiveTerms ?? (() => []);
    this.#onRecorded = options.onRecorded;
    this.#devices = new WindowCounter(options.clock);
    this.#networks = new WindowCounter(options.clock);
    this.#fingerprints = new WindowCounter(options.clock);
    this.#logged = new WindowCounter(options.clock);
  }

  /** The same scrubbing the client runs, applied again on receipt. */
  scrub(report: ErrorReport): ErrorReport {
    const options = { terms: this.#terms() };
    const frames = report.frames.slice(0, REPORT_LIMITS.frames).map(
      (frame): Frame => {
        if ("file" in frame) {
          return {
            file: scrubUrl(frame.file, options),
            line: frame.line,
            col: frame.col,
            ...(frame.fn === undefined
              ? {}
              : { fn: scrubText(frame.fn, options).slice(0, 200) }),
          };
        }
        return {
          // The UUID names the binary and is needed to symbolicate. It is only
          // kept if it is shaped like one.
          image: scrubText(frame.image).slice(0, 200),
          uuid: IMAGE_UUID.test(frame.uuid) ? frame.uuid : "invalid",
          offset: frame.offset,
        };
      },
    );
    return {
      kind: report.kind,
      platform: report.platform,
      release: {
        bundleId: BUNDLE_ID.test(report.release.bundleId)
          ? report.release.bundleId
          : "unknown",
        nativeBuild: report.release.nativeBuild,
        bridge: report.release.bridge,
      },
      os: scrubText(report.os, options).slice(0, 64),
      device: {
        modelClass: scrubText(report.device.modelClass, options).slice(0, 32),
      },
      occurredAt: report.occurredAt,
      name: scrubText(report.name, options).slice(0, 100),
      message: scrubText(report.message, options).slice(
        0,
        REPORT_LIMITS.message,
      ),
      frames,
      ...(report.route === undefined
        ? {}
        : { route: scrubRoute(report.route) }),
      breadcrumbs: report.breadcrumbs.filter(isEventName).slice(
        -REPORT_LIMITS.breadcrumbs,
      ),
      count: report.count,
    };
  }

  /**
   * Error name plus the top three in-app frames, and the release they ran in,
   * so the same bug in a new bundle is a new fingerprint (05 §9.2).
   */
  async fingerprint(report: ErrorReport): Promise<string> {
    const top = report.frames.filter(inApp).slice(0, 3).map((frame) =>
      "file" in frame
        ? `${pathOf(frame.file)}:${frame.line}:${frame.col}:${frame.fn ?? ""}`
        : `${frame.image}:${frame.uuid}:${frame.offset}`
    );
    const release = report.platform === "web"
      ? report.release.bundleId
      : String(report.release.nativeBuild);
    const parts = [report.kind, report.name, release, ...top];
    if (top.length === 0) {
      parts.push(report.route ?? "", report.message.slice(0, 60));
    }
    return (await sha256Hex(parts.join("\n"))).slice(0, 16);
  }

  /**
   * Counts the batch against the device and network limits, then stores each
   * report. Throws `rate_limit.exceeded` before storing anything. Returns how
   * many reports were stored.
   */
  async ingest(
    batch: ErrorBatch,
    from: { clientKey: string; userId?: string },
  ): Promise<number> {
    const cost = batch.reports.length;
    const network = networkOf(from.clientKey);
    if (
      !this.#devices.take(batch.deviceId, cost, ERROR_LIMITS.perDevice) ||
      !this.#networks.take(network, cost, ERROR_LIMITS.perNetwork)
    ) {
      throw problem("rate_limit.exceeded");
    }
    const now = this.#clock.now();
    let stored = 0;
    for (const raw of batch.reports) {
      const report = this.scrub(raw);
      const fingerprint = await this.fingerprint(report);
      let count = report.count;
      const seen = this.#fingerprints.add(fingerprint, report.count);
      if (seen > ERROR_LIMITS.breaker) {
        // Past the breaker one report in ten stands in for all of them.
        const n = this.#fingerprints.add(`sample:${fingerprint}`, 1);
        if (n % ERROR_LIMITS.breakerSample !== 0) continue;
        count *= ERROR_LIMITS.breakerSample;
      }
      const isNew = this.#store.record({ fingerprint, report, now, count });
      stored++;
      this.#log(fingerprint, report, isNew, from.userId);
      this.#onRecorded?.({ fingerprint, report, count, isNew, now });
    }
    return stored;
  }

  #log(
    fingerprint: string,
    report: ErrorReport,
    isNew: boolean,
    userId: string | undefined,
  ): void {
    // Lines are sampled per fingerprint, the counts in the store stay exact.
    const lines = this.#logged.add(fingerprint, 1);
    if (
      !isNew && lines > ERROR_LIMITS.logPerMinute &&
      lines % ERROR_LIMITS.logSample !== 0
    ) return;
    this.#logger.error("client_error", {
      message: report.message,
      fingerprint,
      release: report.release.bundleId,
      nativeBuild: report.release.nativeBuild,
      kind: report.kind,
      platform: report.platform,
      errorName: report.name,
      ...(report.route === undefined ? {} : { route: report.route }),
      count: report.count,
      isNew,
      ...(userId === undefined ? {} : { userId }),
    });
  }

  // ---- Admin views ----

  summary(row: StoredClientError): ErrorSummary {
    return {
      fingerprint: row.fingerprint,
      kind: row.kind,
      name: row.name,
      message: row.message,
      firstSeen: row.firstSeen,
      lastSeen: row.lastSeen,
      count: row.count,
      releases: row.releases,
      symbolicated: row.symbolication === "resolved" ||
        row.symbolication === "partial",
    };
  }

  list(
    limit: number,
    cursor: string | undefined,
  ): { items: ErrorSummary[]; nextCursor: string | null } {
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && after === undefined) {
      throw problem("request.invalid");
    }
    const rows = this.#store.list(limit + 1, after);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.summary(row)),
      nextCursor: rows.length > limit && last !== undefined
        ? encodeCursor(last)
        : null,
    };
  }

  /** One fingerprint. Resolves its sample stack first if that hasn't happened. */
  async detail(fingerprint: string): Promise<StoredClientError | null> {
    await this.symbolicate(fingerprint);
    return this.#store.get(fingerprint);
  }

  /** Resolves the sample stack of one fingerprint, if it needs it. */
  async symbolicate(fingerprint: string): Promise<void> {
    const row = this.#store.get(fingerprint);
    if (
      row === null || this.#symbolicator === undefined ||
      (row.symbolication !== null && row.symbolication !== "missing_maps")
    ) return;
    const result = await this.#symbolicator.resolve(row.sample);
    this.#store.setResolved(fingerprint, result.stack, result.state);
    if (result.state === "resolved" || result.state === "partial") {
      const top = result.stack?.[0];
      this.#logger.info("client_error.resolved", {
        message: top === undefined
          ? "resolved"
          : `${top.file}:${top.line ?? 0} ${top.fn ?? ""}`.trim(),
        fingerprint,
        release: row.sample.release.bundleId,
      });
    }
  }

  /** For the job that resolves new fingerprints in the background. */
  async symbolicatePending(limit: number): Promise<number> {
    const pending = this.#store.unresolved(limit);
    for (const fingerprint of pending) await this.symbolicate(fingerprint);
    return pending.length;
  }

  /** Drops fingerprints not seen for 30 days. */
  purge(): number {
    return this.#store.purge(this.#clock.now().subtract(RETENTION));
  }
}

function encodeCursor(row: StoredClientError): string {
  return btoa(
    `${
      row.lastSeen.toString({ fractionalSecondDigits: 3 })
    }|${row.fingerprint}`,
  )
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodeCursor(
  cursor: string,
): { lastSeen: Temporal.Instant; fingerprint: string } | undefined {
  try {
    const padded = cursor.replaceAll("-", "+").replaceAll("_", "/");
    const [at, fingerprint] = atob(padded).split("|");
    if (at === undefined || fingerprint === undefined) return undefined;
    return { lastSeen: Temporal.Instant.from(at), fingerprint };
  } catch {
    return undefined;
  }
}
