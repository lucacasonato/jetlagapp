// The evidence of a curse: the photos and videos the hider shows to pay a
// cost, and the ones the seekers send to clear a curse (03 §2.9.6, §2.9.7,
// §9.6). A file is made on the device by the shell (its metadata is gone, D6),
// then committed and uploaded with the purpose `evidence`. The intent that
// needs it follows once every file is on the server and names the media ids.
// An upload that fails stops and says so; it is tried again only when the
// player presses Try again.
import { isBridgeError } from "@jetlag/bridge";
import type { MediaFile } from "@jetlag/bridge";
import type { MsgRef } from "@jetlag/i18n";
import type { EvidenceItem, EvidenceSource } from "@jetlag/ui";
import { ref } from "../screens.ts";
import type { MediaService } from "./media-service.ts";

/** What the screen asks of the shell to get a file. */
export interface EvidenceBridge {
  capturePhoto(options: {
    lens: "default";
    maxEdge: number;
    quality: number;
  }): Promise<MediaFile>;
  captureVideo?(options: {
    maxDuration: string;
    maxEdge: number;
  }): Promise<MediaFile>;
  pickFromLibrary(options: {
    kinds: ("image" | "video")[];
    multiple: boolean;
    maxEdge: number;
    quality: number;
  }): Promise<MediaFile[]>;
}

/** The same size limits as the chat's pictures. */
const MAX_EDGE = 1600;
const QUALITY = 0.8;
const MAX_VIDEO = "PT2M";

interface Entry {
  readonly localId: string;
  readonly kind: "photo" | "video";
  upload: EvidenceItem["upload"];
  mediaId: string | undefined;
}

export interface EvidenceUploadsOptions {
  gameId: string;
  bridge: EvidenceBridge;
  media: MediaService;
}

type Listener = () => void;

/** What a scope holds, by what the screen is for ("cast", "clear:<curse>"). */
export class EvidenceUploads {
  readonly #o: EvidenceUploadsOptions;
  readonly #scopes = new Map<string, Entry[]>();
  readonly #listeners = new Set<Listener>();
  readonly #abort = new AbortController();
  #failure: MsgRef | undefined;

  constructor(options: EvidenceUploadsOptions) {
    this.#o = options;
    options.media.onChange(() => this.#changed());
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** A file could not be got from the shell, in words. */
  get failure(): MsgRef | undefined {
    return this.#failure;
  }

  dismissFailure(): void {
    this.#failure = undefined;
    this.#changed();
  }

  /** What the evidence component shows for a scope. */
  items(scope: string): readonly EvidenceItem[] {
    return (this.#scopes.get(scope) ?? []).map((entry, index) => {
      const info = this.#o.media.uploadOf(entry.localId);
      const src = this.#o.media.thumb(entry.localId);
      const upload: EvidenceItem["upload"] = entry.mediaId !== undefined &&
          info?.state === "ready"
        ? "submitted"
        : entry.upload;
      return {
        id: entry.localId,
        kind: entry.kind,
        ...(src === undefined ? {} : { src }),
        alt: ref(
          entry.kind === "video"
            ? "game.evidence.alt.video"
            : "game.evidence.alt.photo",
          { n: index + 1 },
        ),
        upload,
        ...(info?.state === "uploading" && (info.totalBytes ?? 0) > 0
          ? { progress: (info.sentBytes ?? 0) / (info.totalBytes ?? 1) }
          : {}),
      };
    });
  }

  /** The server's media ids of the files of a scope, once all are there. */
  ready(
    scope: string,
  ): { kind: "photo" | "video"; mediaId: string }[] | undefined {
    const list = this.#scopes.get(scope) ?? [];
    const out: { kind: "photo" | "video"; mediaId: string }[] = [];
    for (const entry of list) {
      if (entry.mediaId === undefined || entry.upload !== "submitted") {
        return undefined;
      }
      out.push({ kind: entry.kind, mediaId: entry.mediaId });
    }
    return out;
  }

  /** Whether anything of the scope is still on its way or failed. */
  pending(scope: string): boolean {
    return (this.#scopes.get(scope) ?? []).some((e) =>
      e.upload !== "submitted"
    );
  }

  /** Gets files from the shell and starts uploading them. */
  async pick(scope: string, source: EvidenceSource): Promise<void> {
    let files: MediaFile[];
    try {
      files = await this.#get(source);
    } catch (error) {
      // Cancelling the camera is not a failure; anything else is said.
      if (!isBridgeError(error, "cancelled")) {
        console.error(error);
        this.#failure = ref("game.evidence.pickFailed");
        this.#changed();
      }
      return;
    }
    const entries = this.#scopes.get(scope) ?? [];
    const added = files.flatMap((file): Entry[] => {
      if (file.kind !== "image" && file.kind !== "video") return [];
      this.#o.media.remember(file);
      return [{
        localId: file.id,
        kind: file.kind === "video" ? "video" : "photo",
        upload: "uploading",
        mediaId: undefined,
      }];
    });
    this.#scopes.set(scope, [...entries, ...added]);
    this.#changed();
    for (const entry of added) void this.#send(entry);
  }

  async #get(source: EvidenceSource): Promise<MediaFile[]> {
    const { bridge } = this.#o;
    switch (source) {
      case "camera":
        return [
          await bridge.capturePhoto({
            lens: "default",
            maxEdge: MAX_EDGE,
            quality: QUALITY,
          }),
        ];
      case "video":
        if (bridge.captureVideo === undefined) {
          return await bridge.pickFromLibrary({
            kinds: ["video"],
            multiple: false,
            maxEdge: MAX_EDGE,
            quality: QUALITY,
          });
        }
        return [
          await bridge.captureVideo({
            maxDuration: MAX_VIDEO,
            maxEdge: MAX_EDGE,
          }),
        ];
      case "library":
        return await bridge.pickFromLibrary({
          kinds: ["image", "video"],
          multiple: true,
          maxEdge: MAX_EDGE,
          quality: QUALITY,
        });
    }
  }

  async #send(entry: Entry): Promise<void> {
    entry.upload = "uploading";
    this.#changed();
    try {
      const [mediaId] = await this.#o.media.upload(
        this.#o.gameId,
        [{
          id: entry.localId,
          kind: entry.kind === "video" ? "video" : "image",
        }],
        { signal: this.#abort.signal },
        "evidence",
      );
      entry.mediaId = mediaId;
      entry.upload = "submitted";
    } catch (error) {
      if (this.#abort.signal.aborted) return;
      console.error(error);
      entry.upload = "failed";
    }
    this.#changed();
  }

  /** Tries a file that failed once more, when the player asks. */
  retry(scope: string, localId: string): void {
    const entry = this.#scopes.get(scope)?.find((e) => e.localId === localId);
    if (entry === undefined || entry.upload !== "failed") return;
    void this.#send(entry);
  }

  remove(scope: string, localId: string): void {
    const list = this.#scopes.get(scope);
    if (list === undefined) return;
    this.#scopes.set(scope, list.filter((e) => e.localId !== localId));
    void this.#o.media.drop(localId);
    this.#changed();
  }

  /** Forgets a scope, the files with it (a cast that was cancelled). */
  clear(scope: string): void {
    for (const entry of this.#scopes.get(scope) ?? []) {
      void this.#o.media.drop(entry.localId);
    }
    this.#scopes.delete(scope);
    this.#changed();
  }

  /** The files stay on the server; the device lets them go. */
  release(scope: string): void {
    this.#scopes.delete(scope);
    this.#changed();
  }

  stop(): void {
    this.#abort.abort();
    this.#listeners.clear();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
