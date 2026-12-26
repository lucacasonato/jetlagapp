// The live-update manifest and the release of bundles (05 §1.5, §10.6).
//
// Bundles are zips in the `app-bundles` bucket under
// `bundles/<bundleId>/bundle.zip`. The release CI uploads the zip, then calls
// `release()`, which checks the bytes and puts the bundle on a channel. The
// manifest (`offer()`) answers from the channel rows, newest bundle first.
import { createHash } from "node:crypto";
import {
  type BundleChannel,
  type BundleOffer,
  type BundleQuery,
  type BundleRelease,
  SERVER_API_VERSION,
} from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { ObjectStorage } from "../drivers/s3.ts";
import type { Logger } from "../log.ts";
import {
  type BundleHealth,
  type HealthThresholds,
  ReleaseHealth,
  type Spike,
} from "./health.ts";
import type { HealthStore } from "./health-store.ts";
import { sha256Hex, verifyBundleSignature } from "./signature.ts";
import type { BundleStore, ChannelEntry } from "./store.ts";

/** Largest zip `release()` reads. Bundles are a few MB. */
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;

const DOWNLOAD_EXPIRES = Temporal.Duration.from({ hours: 1 });

export const bundleKey = (bundleId: string): string =>
  `bundles/${bundleId}/bundle.zip`;

export type BundleErrorCode =
  | "bundle.object_missing"
  | "bundle.too_large"
  | "bundle.sha_mismatch"
  | "bundle.signature_invalid"
  | "bundle.id_conflict"
  | "bundle.not_found"
  | "bundle.frozen"
  | "bundle.unavailable";

const STATUS: Record<BundleErrorCode, number> = {
  "bundle.object_missing": 422,
  "bundle.too_large": 422,
  "bundle.sha_mismatch": 422,
  "bundle.signature_invalid": 422,
  "bundle.id_conflict": 409,
  "bundle.not_found": 404,
  "bundle.frozen": 409,
  "bundle.unavailable": 503,
};

export class BundleError extends Error {
  readonly code: BundleErrorCode;
  readonly status: number;
  constructor(code: BundleErrorCode) {
    super(code);
    this.name = "BundleError";
    this.code = code;
    this.status = STATUS[code];
  }
}

export interface BundleServiceOptions {
  store: BundleStore;
  /** The `app-bundles` bucket. Without it nothing can be offered or released. */
  storage?: ObjectStorage | undefined;
  clock: Clock;
  logger: Logger;
  /** PEM. With it, releases whose signature does not verify are refused. */
  publicKey?: string | undefined;
  thresholds?: Partial<HealthThresholds>;
  /** Where the health counts live. Defaults to memory. */
  healthStore?: HealthStore;
  /** Called after the rollout of a bundle was frozen. */
  onFrozen?: (frozen: FrozenRollout) => void;
}

/** What `onFrozen` is told. */
export interface FrozenRollout {
  channel: BundleChannel;
  spike: Spike;
}

/** What `observeError()` needs from a stored report. */
export interface ErrorObservation {
  fingerprint: string;
  bundleId: string;
  count: number;
  isNew: boolean;
  now: Temporal.Instant;
}

/** Whether `device` is in the first `percent` of installs for this bundle. */
export function inRollout(
  device: string,
  bundleId: string,
  percent: number,
): boolean {
  if (percent >= 100) return true;
  if (percent <= 0) return false;
  const hash = createHash("sha256").update(`${device}:${bundleId}`).digest();
  return hash.readUInt32BE(0) % 100 < percent;
}

function parseBridge(text: string): { major: number; minor: number } {
  const [major, minor] = text.split(".").map(Number);
  return { major: major ?? 0, minor: minor ?? 0 };
}

/** Why a shell can not run the bundle, or `null`. */
function incompatibility(
  entry: ChannelEntry,
  shell: { major: number; minor: number; build: number },
): string | null {
  const need = entry.bundle.requiresNative;
  if (need.bridgeMajor !== shell.major) return "bridge major";
  if (shell.minor < need.minBridgeMinor) return "bridge minor";
  if (shell.build < need.minBuild) return "native build";
  if (entry.bundle.minServerApi > SERVER_API_VERSION) return "server api";
  return null;
}

export class BundleService {
  readonly #store: BundleStore;
  readonly #storage: ObjectStorage | undefined;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #publicKey: string | undefined;
  readonly #onFrozen: BundleServiceOptions["onFrozen"];
  readonly health: ReleaseHealth;

  constructor(options: BundleServiceOptions) {
    this.#store = options.store;
    this.#storage = options.storage;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#publicKey = options.publicKey;
    this.#onFrozen = options.onFrozen;
    this.health = new ReleaseHealth(
      options.clock,
      options.thresholds,
      options.healthStore,
    );
  }

  // ---- The manifest ----

  /**
   * The newest bundle on the channel that this shell can run, that the install
   * has not rolled back from and that its rollout bucket includes. `null` means
   * 204. A frozen rollout keeps serving the installs it already covers.
   */
  async offer(query: BundleQuery): Promise<BundleOffer | null> {
    // The web app is deployed as the Website, never as a bundle.
    if (query.platform === "web") return null;
    const storage = this.#storage;
    if (storage === undefined) throw new BundleError("bundle.unavailable");
    // The shell asks once per start, so a request that names the running
    // bundle is one session of it. Only bundles we released count.
    if (
      query.current !== undefined &&
      this.#store.sha256Of(query.current) !== null
    ) this.health.recordSession(query.current, this.#clock.now());
    const bridge = parseBridge(query.bridge);
    const shell = { ...bridge, build: Number(query.native) };
    const exclude = new Set(
      (query.exclude ?? "").split(",").filter((id) => id !== ""),
    );
    for (const entry of this.#store.channel(query.channel)) {
      const { bundle } = entry;
      if (exclude.has(bundle.bundleId)) continue;
      if (incompatibility(entry, shell) !== null) continue;
      if (!inRollout(query.device, bundle.bundleId, entry.rolloutPercent)) {
        continue;
      }
      const url = await storage.presignGet(bundleKey(bundle.bundleId), {
        expires: DOWNLOAD_EXPIRES,
      });
      return {
        bundleId: bundle.bundleId,
        url: url.url,
        sha256: bundle.sha256,
        signature: bundle.signature,
        requiresNative: bundle.requiresNative,
        minServerApi: bundle.minServerApi,
        rolloutPercent: entry.rolloutPercent,
      };
    }
    return null;
  }

  // ---- Release ----

  /**
   * Registers a bundle that is already in the bucket and puts it on a channel.
   * Checks the bytes first: the hash must match and, when a public key is
   * configured, so must the signature. A repeat of the same release (a CI
   * retry) changes nothing.
   */
  async release(
    input: BundleRelease,
  ): Promise<{ created: boolean; entry: ChannelEntry }> {
    const storage = this.#storage;
    if (storage === undefined) throw new BundleError("bundle.unavailable");
    const known = this.#store.sha256Of(input.bundleId);
    if (known !== null && known !== input.sha256) {
      throw new BundleError("bundle.id_conflict");
    }
    if (known === null) {
      const bytes = await this.#readZip(storage, input.bundleId);
      if (sha256Hex(bytes) !== input.sha256) {
        throw new BundleError("bundle.sha_mismatch");
      }
      if (
        this.#publicKey !== undefined &&
        !verifyBundleSignature(this.#publicKey, bytes, input.signature)
      ) {
        throw new BundleError("bundle.signature_invalid");
      }
      const now = this.#clock.now();
      this.#store.insert({
        bundleId: input.bundleId,
        sha256: input.sha256,
        signature: input.signature,
        requiresNative: input.requiresNative,
        minServerApi: input.minServerApi,
        tag: input.tag,
        commit: input.commit,
        createdAt: now,
      });
    }
    const created = this.#store.addToChannel(
      input.channel,
      input.bundleId,
      input.rolloutPercent,
      this.#clock.now(),
    );
    this.#logger.info("bundle.released", {
      bundleId: input.bundleId,
      channel: input.channel,
      rolloutPercent: input.rolloutPercent,
      created,
    });
    return {
      created,
      entry: this.#store.entry(input.channel, input.bundleId)!,
    };
  }

  async #readZip(
    storage: ObjectStorage,
    bundleId: string,
  ): Promise<Uint8Array> {
    const object = await storage.get(bundleKey(bundleId));
    if (object === null) throw new BundleError("bundle.object_missing");
    if (object.size > MAX_BUNDLE_BYTES) {
      await object.body.cancel();
      throw new BundleError("bundle.too_large");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = object.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BUNDLE_BYTES) {
        await reader.cancel();
        throw new BundleError("bundle.too_large");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  // ---- Channels ----

  /** The channel's entries, newest first, with what the health check sees. */
  list(
    channel: BundleChannel,
  ): { entry: ChannelEntry; health: BundleHealth }[] {
    return this.#store.channel(channel).map((entry) => ({
      entry,
      health: this.health.snapshot(entry.bundle.bundleId),
    }));
  }

  #entry(channel: BundleChannel, bundleId: string): ChannelEntry {
    const entry = this.#store.entry(channel, bundleId);
    if (entry === null) throw new BundleError("bundle.not_found");
    return entry;
  }

  /** A frozen rollout can only be narrowed. Resume it first to widen it. */
  setRollout(
    channel: BundleChannel,
    bundleId: string,
    rolloutPercent: number,
  ): ChannelEntry {
    const entry = this.#entry(channel, bundleId);
    if (entry.frozenAt !== null && rolloutPercent > entry.rolloutPercent) {
      throw new BundleError("bundle.frozen");
    }
    this.#store.setRollout(channel, bundleId, rolloutPercent);
    this.#logger.info("bundle.rollout_set", {
      bundleId,
      channel,
      rolloutPercent,
    });
    return this.#entry(channel, bundleId);
  }

  freeze(
    channel: BundleChannel,
    bundleId: string,
    reason: string,
  ): ChannelEntry {
    const entry = this.#entry(channel, bundleId);
    if (entry.frozenAt === null) {
      this.#store.setFrozen(channel, bundleId, {
        at: this.#clock.now(),
        reason,
      });
    }
    return this.#entry(channel, bundleId);
  }

  resume(channel: BundleChannel, bundleId: string): ChannelEntry {
    const entry = this.#entry(channel, bundleId);
    this.#store.setFrozen(channel, bundleId, null);
    this.#logger.info("bundle.rollout_resumed", {
      bundleId,
      channel,
      rolloutPercent: entry.rolloutPercent,
    });
    return this.#entry(channel, bundleId);
  }

  /**
   * Takes the bundle off the channel: server-side rollback. Installs that run
   * it are offered the next older bundle (or nothing) on their next check.
   */
  withdraw(channel: BundleChannel, bundleId: string): void {
    if (!this.#store.removeFromChannel(channel, bundleId)) {
      throw new BundleError("bundle.not_found");
    }
    this.#logger.info("bundle.withdrawn", { bundleId, channel });
  }

  // ---- Release health ----

  /** Drops health counts that nothing looks at any more. Returns the rows. */
  purgeHealth(): number {
    return this.health.purge();
  }

  /**
   * Called for every stored client error report. A bundle whose new
   * fingerprints spike freezes the rollout on every channel that serves it
   * and is still young enough to be watched.
   */
  observeError(error: ErrorObservation): void {
    const counted = this.health.record({
      bundleId: error.bundleId,
      fingerprint: error.fingerprint,
      count: error.count,
      isNew: error.isNew,
      at: error.now,
    });
    if (!counted) return;
    const { observeFor } = this.health.thresholds;
    for (const entry of this.#store.entriesOf(error.bundleId)) {
      if (entry.frozenAt !== null) continue;
      if (
        Temporal.Instant.compare(error.now, entry.addedAt.add(observeFor)) > 0
      ) continue;
      const list = this.#store.channel(entry.channel);
      const index = list.findIndex((e) =>
        e.bundle.bundleId === entry.bundle.bundleId
      );
      const previous = list[index + 1]?.bundle.bundleId ?? null;
      const spike = this.health.check(entry.bundle.bundleId, previous);
      if (spike === null) continue;
      this.freeze(
        entry.channel,
        entry.bundle.bundleId,
        `new fingerprint ${spike.fingerprint}: ${spike.fingerprintEvents} ` +
          `reports in the last hour (` +
          (spike.rule === "sessions" ? `${spike.sessions} sessions, ` : "") +
          `${spike.events} from new fingerprints, ` +
          `previous bundle ${spike.baseline})`,
      );
      this.#logger.error("bundle.rollout_frozen", {
        bundleId: entry.bundle.bundleId,
        channel: entry.channel,
        rolloutPercent: entry.rolloutPercent,
        fingerprint: spike.fingerprint,
        events: spike.events,
        baseline: spike.baseline,
        sessions: spike.sessions,
        rule: spike.rule,
      });
      try {
        this.#onFrozen?.({ channel: entry.channel, spike });
      } catch (error) {
        // The freeze stands; only the alert failed.
        this.#logger.error("bundle.freeze_alert_failed", {
          bundleId: entry.bundle.bundleId,
          errorName: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  }
}
