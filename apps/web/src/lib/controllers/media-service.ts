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
import type {
  Api,
  BlobCache,
  FeedMedia,
  LocalMedia,
  SendContext,
} from "@jetlag/client";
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
import {
  BUBBLE_WIDTH,
  cacheKey,
  FILE,
  ORIGINAL,
  OWN_THUMB,
  pickVariants,
  rankOf,
  sizeFor,
  variantName,
} from "./media-variants.ts";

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
  /**
   * The files seen on this device, by media id and name, so that an address
   * that expired, or no connection, does not lose a picture. Resolves to
   * `undefined` when there is no account or no storage: files then stay in
   * memory for the session.
   */
  cache?: () => Promise<BlobCache | undefined>;
  /** Device pixels per CSS pixel, for the size of picture a bubble needs. */
  pixelRatio?: () => number;
  /** Addresses of bytes held in memory. A test passes fakes. */
  objectUrls?: {
    create(blob: Blob): string;
    revoke(url: string): void;
  };
}

/** What a picture shows: a sharp file, and a small one while it loads. */
export interface Picture {
  /** The picture itself, from this device, once it is there. */
  src?: string;
  /** A small, blurred one to show until `src` is there. */
  placeholder?: string;
  /**
   * `src` is the server's small preview and nothing sharper exists yet (the
   * worker has not made it): it is drawn blurred, as a preview, not as the
   * picture.
   */
  preview?: true;
}

/** How the server's own copy of a file is doing. */
export type Health = "processing" | "failed" | "ready";

/** What is known of one file on its way. */
interface Transfer {
  file: MediaFile;
  mediaId?: string;
  /** Not before the file is sent: a file only attached to a draft has none. */
  info: UploadInfo | undefined;
  /** The bytes, for a file the page made. Others are the bridge's. */
  held?: { readonly blob: Blob; readonly thumb: Blob };
}

interface Address {
  thumb: string | undefined;
  download: string | undefined;
  /** The file of each name the server offers, by name (`1024.avif`). */
  files: ReadonlyMap<string, string>;
  /** The server's state of the file; `ready` once its own copy is made. */
  status: string | undefined;
  /** When the file was sent for processing (the server's time). */
  committedAt: Temporal.Instant | undefined;
  /** While the server is processing it: when to look again. */
  recheckAt?: Temporal.Instant | undefined;
  expiresAt: Temporal.Instant;
}

type Listener = () => void;

/** Fresh addresses are asked for this long before the old ones end. */
const EXPIRY_MARGIN = Temporal.Duration.from({ seconds: 30 });
/**
 * A file that is still being processed this long after it was sent is shown
 * as failed, with a retry, and not as processing for ever: the worker is down
 * or gave up. The media worker takes seconds, a long video a few minutes.
 */
const PROCESSING_PATIENCE = Temporal.Duration.from({ minutes: 5 });
/** States of a file of the sender's that the server is still working on. */
const WORKING_STATUSES: ReadonlySet<string> = new Set([
  "uploaded",
  "processing",
]);
/** The sender's own picture is kept in the cache up to this size. */
const MAX_OWN_BYTES = 8 * 1024 * 1024;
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
  // The files of pictures on this device: loaded ones with their address
  // (`blob:`), by media id and name; and the names the cache holds.
  readonly #loaded = new Map<string, Map<string, string>>();
  /** What is being fetched or read, by cache key. */
  readonly #busy = new Set<string>();
  /** The address a file failed from, so the same one is not asked again. */
  readonly #failedFrom = new Map<string, string>();
  /** When "Try again" was last pressed on a file, by media id. */
  readonly #rechecked = new Map<string, Temporal.Instant>();
  #avif = false;
  #cache: BlobCache | undefined;
  #cacheState: "closed" | "opening" | "open" = "closed";
  #cacheOpening: Promise<void> | undefined;
  /** Counts the accounts the service has been for (`reset`). */
  #generation = 0;

  constructor(options: MediaServiceOptions) {
    this.#o = options;
  }

  /**
   * The account is gone: the addresses of its files (links that name its
   * games), the pictures held for sending and their object URLs are dropped,
   * and the shell's copies of the files not sent are discarded. A look at a
   * file that was on its way answers into nothing.
   */
  reset(): void {
    this.#generation += 1;
    for (const [localId, url] of this.#locals) {
      if (this.#transfers.get(localId)?.held !== undefined) {
        URL.revokeObjectURL(url);
      }
    }
    for (const [localId, transfer] of this.#transfers) {
      if (transfer.held === undefined) {
        void this.#o.bridge.discard(localId).catch(() => undefined);
      }
    }
    this.#transfers.clear();
    this.#addresses.clear();
    this.#loading.clear();
    this.#failedAt.clear();
    this.#checks.clear();
    this.#locals.clear();
    this.#localLoading.clear();
    this.#rechecked.clear();
    this.#changed();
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
    this.#transfers.set(file.id, { file, info: undefined });
  }

  /** The file the bridge made, while the device has it. */
  fileOf(localId: string): MediaFile | undefined {
    return this.#transfers.get(localId)?.file;
  }

  /** A picture the page made: its bytes stay here until it is sent. */
  rememberHeld(file: MediaFile, blob: Blob, thumb: Blob): void {
    this.#transfers.set(file.id, {
      file,
      info: undefined,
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
    context: Pick<SendContext, "signal">,
    purpose: "chat" | "evidence" = "chat",
  ): Promise<string[]> {
    const ids: string[] = [];
    // One at a time: the connection that is there serves the first file best.
    for (const file of files) {
      try {
        ids.push(await this.#one(gameId, file, context.signal, purpose));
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
    purpose: "chat" | "evidence",
  ): Promise<string> {
    const transfer = this.#transfers.get(local.id);
    if (transfer === undefined) throw new LocalFileLost();
    const { file } = transfer;
    // The file is on its way from here: the screen says so while the server
    // is asked for the addresses, not "waiting".
    this.#set(transfer, {
      state: "uploading",
      sentBytes: 0,
      totalBytes: file.bytes,
    });
    try {
      let plan: MultipartPlan;
      if (transfer.mediaId === undefined) {
        const made = await this.#o.api.create({
          purpose,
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
        void this.#keepOwn(transfer);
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
          void this.#keepOwn(transfer);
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
      if (transfer.info?.state !== "ready") {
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
      if (!response.ok) throw new TransferError(`http.${response.status}`);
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

  // -- pictures ---------------------------------------------------------------
  //
  // A bubble shows the small preview at once, blurred, then the size that is
  // sharp at this screen's pixel density. A larger file already on this device
  // (opened in the viewer, or in the cache) is used straight away. Files are
  // kept by media id and name, not by the signed address that fetched them.

  /**
   * What to draw for a picture `cssWidth` CSS pixels wide. Asks for what is
   * missing: the address of the files, the cache, the file itself.
   */
  picture(id: string, cssWidth: number = BUBBLE_WIDTH): Picture {
    const local = this.#preferLocal(id);
    if (local !== undefined) {
      // A local video is a file to play, not a picture to show.
      if (this.#transfers.get(local)?.file.kind === "video") return {};
      const src = this.#localUrl(local);
      return src === undefined ? {} : { src };
    }
    const picked = this.#pictureOf(id, sizeFor(cssWidth, this.#ratio()));
    if (picked.src !== undefined) return picked;
    // The server's copy is ready but not loaded yet: the sender keeps their
    // own picture on screen meanwhile, never the small preview.
    const own = this.#ownLocalUrl(id);
    return own === undefined ? picked : { src: own };
  }

  /** The address of the file this device uploaded for `mediaId`, if loaded. */
  #ownLocalUrl(mediaId: string): string | undefined {
    for (const [localId, transfer] of this.#transfers) {
      if (transfer.mediaId === mediaId && transfer.file.kind !== "video") {
        return this.#locals.get(localId);
      }
    }
    return undefined;
  }

  /**
   * The picture for the viewer: the largest there is. `placeholder` is what
   * the bubble shows, so nothing blank comes between.
   */
  large(id: string): Picture {
    const local = this.#preferLocal(id);
    if (local !== undefined) return this.picture(id);
    const large = this.#pictureOf(id, 2048);
    if (large.src !== undefined) return large;
    const bubble = this.#pictureOf(id, sizeFor(BUBBLE_WIDTH, this.#ratio()));
    const placeholder = bubble.src ?? bubble.placeholder ?? large.placeholder;
    return placeholder === undefined ? {} : { placeholder };
  }

  /**
   * How the server's copy of a file is doing, once it has said: processing,
   * failed (refused, or still processing past the patience) or ready.
   */
  health(mediaId: string): Health | undefined {
    const address = this.#addresses.get(mediaId);
    const status = address?.status;
    if (address === undefined || status === undefined) return undefined;
    if (status === "ready") return "ready";
    if (status === "rejected" || status === "deleted") return "failed";
    if (!WORKING_STATUSES.has(status)) return undefined;
    const now = this.#o.now();
    const since = [address.committedAt, this.#rechecked.get(mediaId)]
      .filter((t) => t !== undefined)
      .reduce<Temporal.Instant | undefined>(
        (a, b) => a === undefined || Temporal.Instant.compare(a, b) < 0 ? b : a,
        undefined,
      );
    return since !== undefined &&
        Temporal.Instant.compare(since.add(PROCESSING_PATIENCE), now) <= 0
      ? "failed"
      : "processing";
  }

  /**
   * "Try again" on a file the server could not process: asks for its state
   * anew, and gives it another stretch of patience.
   */
  recheck(mediaId: string): void {
    this.#rechecked.set(mediaId, this.#o.now());
    this.#addresses.delete(mediaId);
    this.#checks.delete(mediaId);
    this.#failedAt.delete(mediaId);
    this.#changed();
  }

  /** This browser decodes AVIF: pictures are loaded as AVIF from now on. */
  supportAvif(supported: boolean): void {
    if (this.#avif === supported) return;
    this.#avif = supported;
    this.#changed();
  }

  #ratio(): number {
    return this.#o.pixelRatio?.() ?? globalThis.devicePixelRatio ?? 1;
  }

  #pictureOf(id: string, target: 320 | 1024 | 2048): Picture {
    if (!id.startsWith("med_")) return {};
    const address = this.#address(id);
    this.#openCache();
    // Until the cache is open the files on this device are not known, and a
    // download would be for nothing.
    if (this.#cacheState !== "open" && this.#o.cache !== undefined) return {};
    const loaded = this.#loaded.get(id);
    const cached =
      this.#cache?.keys(cacheKey(id, "")).map((k) => k.slice(id.length + 1)) ??
        [];
    const have = new Set([...cached, ...(loaded?.keys() ?? [])]);
    const files = address?.files ?? new Map<string, string>();
    const picked = pickVariants({
      offered: [...files.keys()],
      have,
      target,
      avif: this.#avif,
    });
    if (picked.load !== undefined) {
      this.#fetchFile(id, picked.load, files.get(picked.load));
    }
    const shownName = picked.show ?? picked.load;
    const preview = shownName !== undefined && rankOf(shownName) <= 320 &&
      target > 320;
    const urlOf = (name: string | undefined): string | undefined => {
      if (name === undefined) return undefined;
      const known = loaded?.get(name);
      if (known !== undefined) return known;
      // On this device but not read yet, or only at the server: get it.
      if (have.has(name)) this.#readFile(id, name);
      else this.#fetchFile(id, name, files.get(name));
      return undefined;
    };
    const src = urlOf(picked.show);
    // The small one: from this device once it is loaded, the server's address
    // while it is not, so the first frame has something.
    const small = picked.placeholder;
    let placeholder = urlOf(small) ??
      (small === undefined ? undefined : files.get(small));
    if (placeholder === src) placeholder = undefined;
    return {
      ...(src === undefined ? {} : { src }),
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(preview ? { preview: true as const } : {}),
    };
  }

  /**
   * The picture this device sent is kept in the cache, by the media id it
   * got, so that after a reload, when the device's own file is gone, the
   * sender still sees it with no connection and before the worker is done.
   */
  async #keepOwn(transfer: Transfer): Promise<void> {
    const { mediaId, file } = transfer;
    if (mediaId === undefined || file.kind !== "image") return;
    try {
      await this.#openCache();
      if (this.#cache === undefined) return;
      let blob = transfer.held?.blob;
      if (blob === undefined) {
        const url = await this.#fetchLocal(file.id);
        if (url === undefined) return;
        blob = await (await (this.#o.fetch ?? fetch)(url)).blob();
      }
      if (blob.size > MAX_OWN_BYTES) return;
      await this.#cache.put(cacheKey(mediaId, ORIGINAL), blob);
    } catch {
      // Kept for next time, no more: a full disk or no storage is not an error.
    }
  }

  /** Opens the account's cache, once. */
  #openCache(): Promise<void> {
    if (this.#cacheState !== "closed" || this.#o.cache === undefined) {
      return this.#cacheOpening ?? Promise.resolve();
    }
    this.#cacheState = "opening";
    this.#cacheOpening = this.#o.cache().then((cache) => {
      this.#cache = cache;
    }).catch(() => {
      // No storage (a private window): files stay in memory.
    }).finally(() => {
      this.#cacheState = "open";
      this.#changed();
    });
    return this.#cacheOpening;
  }

  /** Reads a file the cache holds, and makes its address. */
  #readFile(id: string, name: string): void {
    const key = cacheKey(id, name);
    const cache = this.#cache;
    if (cache === undefined || this.#busy.has(key)) return;
    this.#busy.add(key);
    const generation = this.#generation;
    void cache.get(key).then((blob) => {
      if (blob !== undefined && generation === this.#generation) {
        this.#keep(id, name, blob);
      }
    }).catch(() => {}).finally(() => {
      this.#busy.delete(key);
      this.#changed();
    });
  }

  /** Fetches a file from its address, and keeps it by name. */
  #fetchFile(id: string, name: string, url: string | undefined): void {
    const key = cacheKey(id, name);
    if (
      url === undefined || this.#busy.has(key) ||
      this.#loaded.get(id)?.has(name) === true ||
      this.#failedFrom.get(key) === url
    ) return;
    this.#busy.add(key);
    const generation = this.#generation;
    const fetcher = this.#o.fetch ?? fetch;
    void fetcher(url).then(async (response) => {
      if (!response.ok) throw new Error(`http.${response.status}`);
      const blob = await response.blob();
      // The account changed meanwhile: its file is neither shown nor kept.
      if (generation !== this.#generation) return;
      this.#keep(id, name, blob);
      // The same bytes are kept for next time, and for no connection.
      await this.#cache?.put(cacheKey(id, name), blob).catch(() => {});
    }).catch(() => {
      // Not asked from the same address again: a new one (the address list
      // is asked for again when it ends) is another try.
      this.#failedFrom.set(key, url);
    }).finally(() => {
      this.#busy.delete(key);
      this.#changed();
    });
  }

  #keep(id: string, name: string, blob: Blob): void {
    let files = this.#loaded.get(id);
    if (files === undefined) this.#loaded.set(id, files = new Map());
    if (files.has(name)) return;
    const make = this.#o.objectUrls?.create ??
      ((b: Blob) => URL.createObjectURL(b));
    files.set(name, make(blob));
  }

  /**
   * Forgets every picture on this device: the addresses in memory and the
   * cache. For a person who signs out.
   */
  async forget(): Promise<void> {
    const revoke = this.#o.objectUrls?.revoke ??
      ((url: string) => URL.revokeObjectURL(url));
    for (const files of this.#loaded.values()) {
      for (const url of files.values()) revoke(url);
    }
    this.#loaded.clear();
    this.#addresses.clear();
    this.#failedFrom.clear();
    await this.#cacheOpening?.catch(() => {});
    await this.#cache?.clear().catch(() => {});
    this.#cache?.close();
    this.#cache = undefined;
    this.#cacheState = "closed";
    this.#cacheOpening = undefined;
    this.#changed();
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
    const generation = this.#generation;
    const request = this.#o.api.get({ id: mediaId }).then((view) => {
      if (generation !== this.#generation) return;
      const ends = [
        view.thumb?.expiresAt,
        view.download?.expiresAt,
        ...(view.variants ?? []).map((v) => v.expiresAt),
      ]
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
        files: filesOf(view),
        status: view.status,
        committedAt: view.committedAt === null || view.committedAt === undefined
          ? undefined
          : Temporal.Instant.from(view.committedAt),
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
      if (generation === this.#generation) {
        this.#failedAt.set(mediaId, this.#o.now());
      }
    }).finally(() => {
      if (generation !== this.#generation) return;
      this.#loading.delete(mediaId);
      this.#changed();
    });
    this.#loading.set(mediaId, request);
  }
}

/**
 * The files of a media record by name: the worker's sizes, and what only the
 * sender is given while the worker has not made them (the client's own
 * preview, the upload itself).
 */
function filesOf(
  view: Awaited<ReturnType<MediaApi["get"]>>,
): Map<string, string> {
  const files = new Map<string, string>();
  for (const variant of view.variants ?? []) {
    files.set(variantName(variant.size, variant.format), variant.url);
  }
  const hasSmall = [...files.keys()].some((n) => n.startsWith("320."));
  if (view.thumb !== null && view.thumb !== undefined && !hasSmall) {
    files.set(OWN_THUMB, view.thumb.url);
  }
  const hasLarge = files.has("2048.jpg");
  if (view.download !== null && view.download !== undefined && !hasLarge) {
    files.set(
      view.mime?.startsWith("image/") === true ? ORIGINAL : FILE,
      view.download.url,
    );
  }
  return files;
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
