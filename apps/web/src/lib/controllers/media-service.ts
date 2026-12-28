// The files of messages (05 §3.4, 03 §9.6): uploads and addresses.
//
// A photo, video or voice message is a file on this device first (the bridge
// has stripped its metadata and made its hash). It is committed on the server
// with `POST /v1/media`, put into the bucket with presigned requests the
// bridge makes (a single PUT, or parts it can resume), and completed. Only
// then does the message name it. The outbox calls `upload` when it sends the
// message record, so the upload retries and waits for a connection with the
// record, and a message queued offline carries its files until it can send.
//
// The service also holds the short-lived addresses of files in messages: the
// preview of a picture and the file of a picture, video or voice message.
//
// A picture the page made itself (a hider's, through the redactor) is held
// here as bytes and goes up with plain PUTs instead of the bridge.
import type { Api, FeedMedia, LocalMedia, SendContext } from "@jetlag/client";
import {
  backoffDelay,
  LocalFileLost,
  MediaFileError,
  systemRandom,
  TransferError,
} from "@jetlag/client";
import { isBridgeError } from "@jetlag/bridge";
import type { JetlagBridge, MediaFile, MultipartPlan } from "@jetlag/bridge";
import type { UploadInfo } from "@jetlag/ui";

export type MediaApi = Pick<
  Api["media"],
  "create" | "upload" | "complete" | "get"
>;

export type BridgeMedia =
  & Pick<JetlagBridge["media"], "upload" | "uploadStatus" | "discard">
  /** Only with `media.localUrl.v1`. */
  & Partial<Pick<JetlagBridge["media"], "localUrl">>;

export interface MediaServiceOptions {
  api: MediaApi;
  bridge: BridgeMedia;
  /** The server's time, for the expiry of an address. */
  now(): Temporal.Instant;
  /** How often a running upload is looked at. */
  poll?: Temporal.Duration;
  /** Waits. A test passes a fake. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** For the pictures the page holds. A test passes a fake. */
  fetch?: typeof fetch;
}

/** What is known of one file on its way. */
interface Transfer {
  file: MediaFile;
  mediaId?: string;
  info: UploadInfo;
  /** The bytes, for a file the page made. Others are the bridge's. */
  held?: { readonly blob: Blob; readonly thumb: Blob };
}

interface Address {
  thumb: string | undefined;
  download: string | undefined;
  /** The server's state of the file; `ready` once its own copy is made. */
  status: string | undefined;
  /** While the server is processing it: when to look again. */
  recheckAt?: Temporal.Instant | undefined;
  expiresAt: Temporal.Instant;
}

type Listener = () => void;

/** Fresh addresses are asked for this long before the old ones end. */
const EXPIRY_MARGIN = Temporal.Duration.from({ seconds: 30 });
/** A failed address request is not repeated for this long. */
const RETRY_AFTER = Temporal.Duration.from({ seconds: 5 });
const MAX_RESUMES = 3;
/** States after which a file's addresses change no more. */
const FINAL_STATUSES: ReadonlySet<string> = new Set([
  "ready",
  "rejected",
  "deleted",
]);
/** A file still processing is looked at after 2 s, doubling up to 30 s. */
const PROCESSING_BACKOFF = {
  base: Temporal.Duration.from({ seconds: 2 }),
  cap: Temporal.Duration.from({ seconds: 30 }),
};

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

export class MediaService implements FeedMedia {
  readonly #o: MediaServiceOptions;
  readonly #transfers = new Map<string, Transfer>();
  readonly #addresses = new Map<string, Address>();
  readonly #loading = new Map<string, Promise<void>>();
  readonly #failedAt = new Map<string, Temporal.Instant>();
  /** How often a file still processing has been looked at, by media id. */
  readonly #checks = new Map<string, number>();
  /** Addresses of local files, by local id. */
  readonly #locals = new Map<string, string>();
  readonly #localLoading = new Map<string, Promise<string | undefined>>();
  readonly #listeners = new Set<Listener>();

  constructor(options: MediaServiceOptions) {
    this.#o = options;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  // -- uploads ---------------------------------------------------------------

  /** A file the bridge made on this device, before it is sent. */
  remember(file: MediaFile): void {
    this.#transfers.set(file.id, { file, info: { state: "waiting" } });
  }

  /** The file the bridge made, while the device has it. */
  fileOf(localId: string): MediaFile | undefined {
    return this.#transfers.get(localId)?.file;
  }

  /** A picture the page made: its bytes stay here until it is sent. */
  rememberHeld(file: MediaFile, blob: Blob, thumb: Blob): void {
    this.#transfers.set(file.id, {
      file,
      info: { state: "waiting" },
      held: { blob, thumb },
    });
  }

  /** Whether the device still has the file. */
  has(localId: string): boolean {
    return this.#transfers.has(localId);
  }

  /** Forgets a file that will not be sent, and its copy on the device. */
  async drop(localId: string): Promise<void> {
    const transfer = this.#transfers.get(localId);
    const url = this.#locals.get(localId);
    if (transfer?.held !== undefined && url !== undefined) {
      URL.revokeObjectURL(url);
    }
    this.#locals.delete(localId);
    this.#localLoading.delete(localId);
    if (this.#transfers.delete(localId) && transfer?.held === undefined) {
      await this.#o.bridge.discard(localId).catch(() => undefined);
    }
  }

  /** The state of a file's upload, by its local id. */
  uploadOf(localId: string): UploadInfo | undefined {
    return this.#transfers.get(localId)?.info;
  }

  async upload(
    gameId: string,
    files: readonly LocalMedia[],
    context: SendContext,
  ): Promise<string[]> {
    const ids: string[] = [];
    // One at a time: the connection that is there serves the first file best.
    for (const file of files) {
      try {
        ids.push(await this.#one(gameId, file, context.signal));
      } catch (error) {
        // The sender names the file in what it tells the screen.
        throw new MediaFileError(file.id, error);
      }
    }
    return ids;
  }

  #set(transfer: Transfer, info: UploadInfo): void {
    transfer.info = info;
    this.#changed();
  }

  async #one(
    gameId: string,
    local: LocalMedia,
    signal: AbortSignal,
  ): Promise<string> {
    const transfer = this.#transfers.get(local.id);
    if (transfer === undefined) throw new LocalFileLost();
    const { file } = transfer;
    try {
      let plan: MultipartPlan;
      if (transfer.mediaId === undefined) {
        const made = await this.#o.api.create({
          purpose: "chat",
          gameId,
          // The server knows `audio/mp4`, not `audio/mp4;codecs=mp4a.40.2`.
          mime: (file.mime.split(";")[0] ?? file.mime).trim(),
          bytes: file.bytes,
          sha256: file.sha256,
          ...(file.thumbSha256 === undefined
            ? {}
            : { thumbSha256: file.thumbSha256 }),
        }, { signal });
        transfer.mediaId = made.mediaId;
        plan = planOf(made.mediaId, made);
      } else {
        plan = planOf(
          transfer.mediaId,
          await this.#o.api.upload({ id: transfer.mediaId }, { signal }),
        );
      }
      if (transfer.held !== undefined) {
        this.#set(transfer, {
          state: "uploading",
          sentBytes: 0,
          totalBytes: file.bytes,
        });
        await this.#putHeld(transfer.held, plan, signal);
        this.#set(transfer, { state: "processing" });
        await this.#o.api.complete(
          { id: transfer.mediaId, parts: [] },
          { signal },
        );
        this.#set(transfer, { state: "ready" });
        return transfer.mediaId;
      }
      for (let attempt = 0;; attempt++) {
        this.#set(transfer, {
          state: "uploading",
          sentBytes: 0,
          totalBytes: file.bytes,
        });
        try {
          await this.#o.bridge.upload(file, plan);
        } catch (error) {
          // The shell refused the plan (an address it does not allow) or the
          // file: the api answered, so this is not a lost connection.
          if (isUnreadable(error)) throw new LocalFileLost();
          throw new TransferError(codeOf(error), { cause: error });
        }
        const status = await this.#await(transfer, signal);
        if (status.state === "uploaded") {
          this.#set(transfer, { state: "processing" });
          await this.#o.api.complete(
            { id: transfer.mediaId, parts: status.completedParts },
            { signal },
          );
          this.#set(transfer, { state: "ready" });
          return transfer.mediaId;
        }
        // The shell could not read the file: no try will.
        if (status.problemCode?.startsWith("file.") === true) {
          throw new LocalFileLost();
        }
        if (attempt + 1 >= MAX_RESUMES) {
          // A browser that blocks the bucket (CORS, CSP) says `network` here
          // while the api answers: the outbox backs off and, after a few,
          // gives the message up as failed.
          throw new TransferError(status.problemCode ?? "unknown");
        }
        // Fresh addresses for what the bucket still lacks.
        plan = planOf(
          transfer.mediaId,
          await this.#o.api.upload({ id: transfer.mediaId }, { signal }),
        );
      }
    } catch (error) {
      if (transfer.info.state !== "ready") {
        this.#set(transfer, {
          ...transfer.info,
          state: error instanceof LocalFileLost ? "failed" : "paused",
        });
      }
      throw error;
    }
  }

  /** The preview and the picture, each in one PUT. */
  async #putHeld(
    held: NonNullable<Transfer["held"]>,
    plan: MultipartPlan,
    signal: AbortSignal,
  ): Promise<void> {
    // The page makes pictures well under the single-upload limit.
    if (plan.upload.kind !== "single") {
      throw new Error("a picture of the page never needs a multipart upload");
    }
    const put = async (
      to: {
        url: string;
        headers?: Readonly<Record<string, string>> | undefined;
      },
      body: Blob,
    ) => {
      let response: Response;
      try {
        response = await (this.#o.fetch ?? fetch)(to.url, {
          method: "PUT",
          headers: to.headers ?? {},
          body,
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        // A browser that blocks the bucket (CORS, CSP) lands here: the outbox
        // backs off and, after a few, gives the message up as failed.
        throw new TransferError("network", { cause: error });
      }
      if (!response.ok) throw new TransferError(`http_${response.status}`);
    };
    if (plan.thumb !== null) await put(plan.thumb, held.thumb);
    await put(plan.upload, held.blob);
  }

  async #await(
    transfer: Transfer,
    signal: AbortSignal,
  ): Promise<Awaited<ReturnType<BridgeMedia["uploadStatus"]>>> {
    const sleep = this.#o.sleep ?? wait;
    const every =
      (this.#o.poll ?? Temporal.Duration.from({ milliseconds: 250 }))
        .total({ unit: "milliseconds" });
    for (;;) {
      const status = await this.#o.bridge.uploadStatus(transfer.mediaId!);
      if (status.state === "uploaded" || status.state === "failed") {
        return status;
      }
      if (status.state === "unknown") {
        // The device lost the upload (the page reloaded): the file is gone too.
        throw new LocalFileLost();
      }
      this.#set(transfer, {
        state: "uploading",
        sentBytes: status.bytesSent,
        totalBytes: transfer.file.bytes,
      });
      await sleep(every, signal);
    }
  }

  // -- addresses -------------------------------------------------------------
  //
  // A file this device still holds is shown and played from the device (by
  // its local id while queued, uploading or failed, and by its media id after)
  // until the server says its own copy is processed. Then the server's is used.

  /**
   * The feed heard that the server's copy is ready (`MediaReady`): an address
   * held from while it was processing is dropped, so the next look loads the
   * server's copy.
   */
  refresh(mediaId: string): void {
    const held = this.#addresses.get(mediaId);
    if (held === undefined || held.status === "ready") return;
    // No change event: the feed calls this while it draws, and draws again
    // when the new address has loaded.
    this.#addresses.delete(mediaId);
    this.#checks.delete(mediaId);
  }

  /** The address of a file's preview, once it is known. Asks for it if not. */
  thumb(id: string): string | undefined {
    const local = this.#preferLocal(id);
    // A local video is a file to play, not a picture to show.
    if (local !== undefined) {
      return this.#transfers.get(local)?.file.kind === "video"
        ? undefined
        : this.#localUrl(local);
    }
    return this.#address(id)?.thumb;
  }

  /** The address of the file itself, once it is known. Asks for it if not. */
  download(id: string): string | undefined {
    const local = this.#preferLocal(id);
    if (local !== undefined) return this.#localUrl(local);
    return this.#address(id)?.download;
  }

  /** Waits for the address of the file itself. `undefined` when there is none. */
  async fetchDownload(id: string): Promise<string | undefined> {
    if (id.startsWith("med_")) {
      // Asked to play: an address held from before the file was ready is
      // asked for again now.
      const held = this.#addresses.get(id);
      if (
        held?.download === undefined && held !== undefined &&
        !this.#loading.has(id)
      ) this.#load(id);
      else this.#address(id);
      await this.#loading.get(id);
    }
    const local = this.#preferLocal(id);
    if (local !== undefined) {
      const url = await this.#fetchLocal(local);
      if (url !== undefined) return url;
    }
    const known = this.#address(id)?.download;
    if (known !== undefined) return known;
    await this.#loading.get(id);
    return this.#addresses.get(id)?.download;
  }

  /**
   * The local id to show `id` from: the file itself while it is local, or
   * the file a media id was uploaded from until the server's copy is ready.
   */
  #preferLocal(id: string): string | undefined {
    if (!id.startsWith("med_")) return this.#transfers.has(id) ? id : undefined;
    let local: string | undefined;
    for (const [localId, transfer] of this.#transfers) {
      if (transfer.mediaId === id) local = localId;
    }
    if (local === undefined) return undefined;
    // Asks for the server's view, which says when its copy is processed.
    const view = this.#address(id);
    return view?.status === "ready" && view.download !== undefined
      ? undefined
      : local;
  }

  #localUrl(localId: string): string | undefined {
    const known = this.#locals.get(localId);
    if (known !== undefined) return known;
    if (!this.#localLoading.has(localId)) void this.#fetchLocal(localId);
    return undefined;
  }

  #fetchLocal(localId: string): Promise<string | undefined> {
    const known = this.#locals.get(localId);
    if (known !== undefined) return Promise.resolve(known);
    // A picture the page made is shown from its own bytes.
    const held = this.#transfers.get(localId)?.held;
    if (held !== undefined) {
      const url = URL.createObjectURL(held.blob);
      this.#locals.set(localId, url);
      return Promise.resolve(url);
    }
    let loading = this.#localLoading.get(localId);
    if (loading === undefined) {
      const ask = this.#o.bridge.localUrl;
      loading = (ask === undefined ? Promise.resolve(undefined) : ask(localId))
        .then((url) => {
          // Dropped meanwhile: the address must not come back.
          if (url !== undefined && this.#transfers.has(localId)) {
            this.#locals.set(localId, url);
            return url;
          }
          return undefined;
        })
        // No local address (an old shell, a file gone): the server's copy.
        .catch(() => undefined)
        .finally(() => this.#changed());
      this.#localLoading.set(localId, loading);
    }
    return loading;
  }

  #address(mediaId: string): Address | undefined {
    if (!mediaId.startsWith("med_")) return undefined;
    const held = this.#addresses.get(mediaId);
    const now = this.#o.now();
    // A file the server is still processing is looked at again, more and
    // more slowly, so its own copy shows without a reload (and at once when
    // the feed says it is ready, see `refresh`).
    const fresh = held !== undefined &&
      Temporal.Instant.compare(held.expiresAt.subtract(EXPIRY_MARGIN), now) >
        0 &&
      (held.recheckAt === undefined ||
        Temporal.Instant.compare(held.recheckAt, now) > 0);
    if (!fresh && !this.#loading.has(mediaId)) {
      const failed = this.#failedAt.get(mediaId);
      if (
        failed === undefined ||
        Temporal.Instant.compare(failed.add(RETRY_AFTER), now) <= 0
      ) this.#load(mediaId);
    }
    // An address that is about to end still works while the new one loads.
    return held;
  }

  #load(mediaId: string): void {
    const request = this.#o.api.get({ id: mediaId }).then((view) => {
      const ends = [view.thumb?.expiresAt, view.download?.expiresAt]
        .filter((t) => t !== undefined)
        .map((t) => Temporal.Instant.from(t));
      const settled = view.status === undefined ||
        FINAL_STATUSES.has(view.status);
      const checks = settled ? 0 : (this.#checks.get(mediaId) ?? 0) + 1;
      if (settled) this.#checks.delete(mediaId);
      else this.#checks.set(mediaId, checks);
      this.#addresses.set(mediaId, {
        thumb: view.thumb?.url,
        download: view.download?.url,
        status: view.status,
        ...(settled ? {} : {
          recheckAt: this.#o.now().add(
            backoffDelay(PROCESSING_BACKOFF, checks - 1, systemRandom),
          ),
        }),
        expiresAt: ends.length === 0
          ? this.#o.now().add({ minutes: 5 })
          : ends.reduce((a, b) => Temporal.Instant.compare(a, b) < 0 ? a : b),
      });
      this.#failedAt.delete(mediaId);
    }).catch(() => {
      this.#failedAt.set(mediaId, this.#o.now());
    }).finally(() => {
      this.#loading.delete(mediaId);
      this.#changed();
    });
    this.#loading.set(mediaId, request);
  }
}

/** The shell no longer has the file, or it changed or cannot be read. */
const isUnreadable = (error: unknown): boolean =>
  isBridgeError(error, "notFound") ||
  (isBridgeError(error) &&
    /file changed|no file|file\.read/i.test(error.message));

/** A short code for a refused upload, for the record's problem. */
function codeOf(error: unknown): string {
  if (isBridgeError(error)) {
    return /url not allowed/i.test(error.message)
      ? "url.not_allowed"
      : `bridge.${error.code}`;
  }
  return "unknown";
}

type Created = Awaited<ReturnType<MediaApi["create"]>>;
type Resumed = Awaited<ReturnType<MediaApi["upload"]>>;

/** The bridge's plan from either answer of the server. */
function planOf(mediaId: string, answer: Created | Resumed): MultipartPlan {
  const thumb = answer.thumb === null
    ? null
    : { url: answer.thumb.url, headers: answer.thumb.headers };
  const upload = answer.upload;
  if (upload.kind === "single") {
    return {
      mediaId,
      thumb,
      upload: { kind: "single", url: upload.url, headers: upload.headers },
    };
  }
  const parts = "remaining" in upload ? upload.remaining : upload.parts;
  return {
    mediaId,
    thumb,
    upload: {
      kind: "multipart",
      uploadId: upload.uploadId,
      partSize: upload.partSize,
      expiresAt: upload.expiresAt as never,
      parts: parts.map((p) => ({ n: p.n, url: p.url })),
      ...("completed" in upload
        ? {
          completed: upload.completed.map((c) => ({ n: c.n, etag: c.etag })),
        }
        : {}),
    },
  };
}
